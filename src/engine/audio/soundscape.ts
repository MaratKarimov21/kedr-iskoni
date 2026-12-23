import { useEffect } from 'react';
import type { SceneMode, Season } from '../../contracts';
import { useSceneStore } from '../../store';

type WebkitWindow = Window & {
  webkitAudioContext?: typeof AudioContext;
};

function isHouseInspectionMode(mode: SceneMode): boolean {
  return (
    mode === 'HOUSE_EXTERIOR' ||
    mode === 'HOUSE_FLOORPLAN_F1' ||
    mode === 'HOUSE_FLOORPLAN_F2' ||
    mode === 'HOUSE_POV'
  );
}

/**
 * Zero-asset procedural WebAudio synthesizer delivering:
 * 1. Velvet winter snow-breeze / spring-summer forest crown rustle / autumn dry-leaf ambience.
 * 2. Cozy fireplace hearth rumble + stochastic dry cedar ember crackles when inspecting a house.
 * 3. Tactile Foley: `playWoodClickSound()` (Siberian cedar block click) & `playDraftingTickSound()`.
 */
class ProceduralSoundscapeEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private breezeFilter: BiquadFilterNode | null = null;
  private breezeGain: GainNode | null = null;
  private hearthRumbleGain: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private crackleTimerId: ReturnType<typeof setTimeout> | null = null;
  private enabled = false;
  private currentSeason: Season = 'winter';
  private currentMode: SceneMode = 'STREET_OVERVIEW';

  private lastWoodClickMs = 0;
  private lastDraftingTickMs = 0;

  private resolveAudioContextCtor(): typeof AudioContext | null {
    if (typeof window === 'undefined') {
      return null;
    }
    const win = window as WebkitWindow;
    return window.AudioContext ?? win.webkitAudioContext ?? null;
  }

  private ensureContext(): AudioContext | null {
    if (this.ctx) {
      return this.ctx;
    }

    const Ctor = this.resolveAudioContextCtor();
    if (!Ctor) {
      return null;
    }

    try {
      const ctx = new Ctor();
      this.ctx = ctx;

      const master = ctx.createGain();
      master.gain.value = 0.0001;
      master.connect(ctx.destination);
      this.masterGain = master;

      // Synthesize a seamless 4-second stereo pink/brown velvet noise buffer
      const sampleRate = ctx.sampleRate;
      const frameCount = sampleRate * 4;
      const buffer = ctx.createBuffer(2, frameCount, sampleRate);

      for (let ch = 0; ch < 2; ch++) {
        const data = buffer.getChannelData(ch);
        let b0 = 0;
        let b1 = 0;
        let b2 = 0;
        let brown = 0;
        for (let i = 0; i < frameCount; i++) {
          const white = Math.random() * 2 - 1;
          b0 = 0.99765 * b0 + white * 0.099046;
          b1 = 0.963 * b1 + white * 0.2965164;
          b2 = 0.57 * b2 + white * 1.0526913;
          const pink = (b0 + b1 + b2 + white * 0.1848) * 0.14;
          brown = (brown + 0.02 * white) / 1.02;
          // Cross-fade loop tail over last 0.25s for zero seam click
          const loopFade =
            i > frameCount - sampleRate * 0.25
              ? (frameCount - i) / (sampleRate * 0.25)
              : i < sampleRate * 0.25
                ? i / (sampleRate * 0.25)
                : 1;
          data[i] = (pink * 0.55 + brown * 0.85) * (0.7 + 0.3 * loopFade);
        }
      }
      this.noiseBuffer = buffer;

      // Layer 1: Seasonal wind / forest crown ambience with slow breathing LFO
      const breezeSource = ctx.createBufferSource();
      breezeSource.buffer = buffer;
      breezeSource.loop = true;

      const breezeFilter = ctx.createBiquadFilter();
      breezeFilter.type = 'bandpass';
      breezeFilter.frequency.value = 320;
      breezeFilter.Q.value = 0.65;

      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 0.085;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 95;
      lfo.connect(lfoGain);
      lfoGain.connect(breezeFilter.frequency);

      const breezeGain = ctx.createGain();
      breezeGain.gain.value = 0.028;

      breezeSource.connect(breezeFilter);
      breezeFilter.connect(breezeGain);
      breezeGain.connect(master);

      // Layer 2: Warm hearth low-frequency convection bed
      const hearthSource = ctx.createBufferSource();
      hearthSource.buffer = buffer;
      hearthSource.loop = true;
      hearthSource.playbackRate.value = 0.72;

      const hearthFilter = ctx.createBiquadFilter();
      hearthFilter.type = 'lowpass';
      hearthFilter.frequency.value = 145;

      const hearthGain = ctx.createGain();
      hearthGain.gain.value = 0.0;

      hearthSource.connect(hearthFilter);
      hearthFilter.connect(hearthGain);
      hearthGain.connect(master);

      breezeSource.start();
      hearthSource.start();
      lfo.start();

      this.breezeFilter = breezeFilter;
      this.breezeGain = breezeGain;
      this.hearthRumbleGain = hearthGain;

      return ctx;
    } catch {
      this.ctx = null;
      return null;
    }
  }

  private tryResume(ctx: AudioContext): void {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {
        // Autoplay policy blocked until next user gesture; safe no-op
      });
    }
  }

  public syncState(enabled: boolean, season: Season, mode: SceneMode): void {
    this.enabled = enabled;
    this.currentSeason = season;
    this.currentMode = mode;

    if (!enabled) {
      if (this.crackleTimerId !== null) {
        clearTimeout(this.crackleTimerId);
        this.crackleTimerId = null;
      }
      if (this.ctx && this.masterGain) {
        const now = this.ctx.currentTime;
        this.masterGain.gain.cancelScheduledValues(now);
        this.masterGain.gain.setTargetAtTime(0.0001, now, 0.22);
      }
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx || !this.masterGain || !this.breezeFilter || !this.breezeGain || !this.hearthRumbleGain) {
      return;
    }

    this.tryResume(ctx);
    const now = ctx.currentTime;

    // Master tasteful gallery-level gain
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(0.85, now, 0.35);

    // Seasonal breeze character
    const seasonParams: Record<Season, { freq: number; q: number; gain: number }> = {
      winter: { freq: 290, q: 0.75, gain: 0.026 },
      spring: { freq: 560, q: 0.58, gain: 0.030 },
      summer: { freq: 680, q: 0.52, gain: 0.032 },
      autumn: { freq: 440, q: 0.82, gain: 0.029 },
    };
    const sp = seasonParams[season];
    this.breezeFilter.frequency.setTargetAtTime(sp.freq, now, 0.6);
    this.breezeFilter.Q.setTargetAtTime(sp.q, now, 0.6);
    this.breezeGain.gain.setTargetAtTime(sp.gain, now, 0.6);

    // Hearth crackle layer active when inspecting a house
    const nearHearth = isHouseInspectionMode(mode);
    this.hearthRumbleGain.gain.setTargetAtTime(nearHearth ? 0.022 : 0.0, now, 0.45);

    if (nearHearth && this.crackleTimerId === null) {
      this.scheduleNextCrackle();
    } else if (!nearHearth && this.crackleTimerId !== null) {
      clearTimeout(this.crackleTimerId);
      this.crackleTimerId = null;
    }
  }

  private scheduleNextCrackle(): void {
    if (!this.enabled || !isHouseInspectionMode(this.currentMode)) {
      this.crackleTimerId = null;
      return;
    }

    const nextDelayMs = 160 + Math.random() * 680;
    this.crackleTimerId = setTimeout(() => {
      this.triggerHearthEmberPop();
      this.scheduleNextCrackle();
    }, nextDelayMs);
  }

  private triggerHearthEmberPop(): void {
    if (!this.enabled || !this.ctx || !this.masterGain || !this.noiseBuffer) {
      return;
    }
    if (this.ctx.state !== 'running') {
      return;
    }

    try {
      const ctx = this.ctx;
      const now = ctx.currentTime;
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1100 + Math.random() * 1700;
      bp.Q.value = 3.2 + Math.random() * 3.5;

      const env = ctx.createGain();
      const peak = 0.012 + Math.random() * 0.022;
      const decay = 0.009 + Math.random() * 0.018;

      env.gain.setValueAtTime(0.0001, now);
      env.gain.linearRampToValueAtTime(peak, now + 0.0015);
      env.gain.exponentialRampToValueAtTime(0.0001, now + decay);

      src.connect(bp);
      bp.connect(env);
      env.connect(this.masterGain);

      const offset = Math.random() * 3.5;
      src.start(now, offset, decay + 0.01);
    } catch {
      // Safe no-op
    }
  }

  /**
   * Warm, dry resonant Siberian cedar block click for wall-system, timber stain,
   * and Plot #4 builder interactions. Safe no-op when sound is muted or unavailable.
   */
  public playWoodClick(): void {
    if (!useSceneStore.getState().soundEnabled) {
      return;
    }

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (nowMs - this.lastWoodClickMs < 48) {
      return;
    }
    this.lastWoodClickMs = nowMs;

    const ctx = this.ensureContext();
    if (!ctx) {
      return;
    }
    this.tryResume(ctx);

    try {
      const t = ctx.currentTime;

      // Modal cedar wood body resonances (hollow warm knock: 295 Hz + 685 Hz + 1410 Hz)
      const modes: ReadonlyArray<readonly [number, number, number]> = [
        [295, 0.055, 0.048],
        [685, 0.036, 0.032],
        [1410, 0.016, 0.018],
      ];

      for (const [freq, amp, dur] of modes) {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq * 1.06, t);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.94, t + dur);

        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(amp, t + 0.002);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);

        osc.connect(g);
        g.connect(ctx.destination);
        osc.start(t);
        osc.stop(t + dur + 0.005);
      }

      // Crisp dry surface contact transient
      if (this.noiseBuffer) {
        const clickSrc = ctx.createBufferSource();
        clickSrc.buffer = this.noiseBuffer;

        const filter = ctx.createBiquadFilter();
        filter.type = 'bandpass';
        filter.frequency.value = 1650;
        filter.Q.value = 1.9;

        const clickGain = ctx.createGain();
        clickGain.gain.setValueAtTime(0.035, t);
        clickGain.gain.exponentialRampToValueAtTime(0.0001, t + 0.014);

        clickSrc.connect(filter);
        filter.connect(clickGain);
        clickGain.connect(ctx.destination);
        clickSrc.start(t, 0.2, 0.02);
      }
    } catch {
      // Safe no-op
    }
  }

  /**
   * Delicate Swiss architectural compass / floorplan detent tick.
   */
  public playDraftingTick(): void {
    if (!useSceneStore.getState().soundEnabled) {
      return;
    }

    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (nowMs - this.lastDraftingTickMs < 32) {
      return;
    }
    this.lastDraftingTickMs = nowMs;

    const ctx = this.ensureContext();
    if (!ctx) {
      return;
    }
    this.tryResume(ctx);

    try {
      const t = ctx.currentTime;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(2350, t);
      osc.frequency.exponentialRampToValueAtTime(1480, t + 0.018);

      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.024, t + 0.001);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.018);

      osc.connect(g);
      g.connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.022);
    } catch {
      // Safe no-op
    }
  }
}

export const soundscape = new ProceduralSoundscapeEngine();

/** Plays a warm dry Siberian cedar block click when `soundEnabled` is active. */
export function playWoodClickSound(): void {
  soundscape.playWoodClick();
}

/** Plays a crisp precision architectural drafting tick when `soundEnabled` is active. */
export function playDraftingTickSound(): void {
  soundscape.playDraftingTick();
}

/**
 * React hook synchronizing the procedural WebAudio soundscape with `useSceneStore`
 * (`soundEnabled`, `season`, `mode`, and configurator/builder tactile clicks).
 */
export function useSoundscapeSync(): void {
  useEffect(() => {
    const initial = useSceneStore.getState();
    soundscape.syncState(initial.soundEnabled, initial.season, initial.mode);

    let prevSound = initial.soundEnabled;
    let prevSeason = initial.season;
    let prevMode = initial.mode;
    let prevConfigKey = JSON.stringify([initial.houseConfigs, initial.customParams]);
    let prevFloor = initial.activeFloorView;

    const unsubscribe = useSceneStore.subscribe((state) => {
      if (
        state.soundEnabled !== prevSound ||
        state.season !== prevSeason ||
        state.mode !== prevMode
      ) {
        const justEnabled = !prevSound && state.soundEnabled;
        prevSound = state.soundEnabled;
        prevSeason = state.season;
        prevMode = state.mode;
        soundscape.syncState(state.soundEnabled, state.season, state.mode);
        if (justEnabled) {
          soundscape.playWoodClick();
        }
      }

      if (state.soundEnabled) {
        const nextConfigKey = JSON.stringify([state.houseConfigs, state.customParams]);
        if (nextConfigKey !== prevConfigKey) {
          prevConfigKey = nextConfigKey;
          soundscape.playWoodClick();
        } else if (state.activeFloorView !== prevFloor) {
          prevFloor = state.activeFloorView;
          soundscape.playDraftingTick();
        }
      } else {
        prevConfigKey = JSON.stringify([state.houseConfigs, state.customParams]);
        prevFloor = state.activeFloorView;
      }
    });

    return () => {
      unsubscribe();
      soundscape.syncState(false, prevSeason, prevMode);
    };
  }, []);
}

/** Zero-UI controller component that keeps WebAudio synchronized with `useSceneStore`. */
export function SoundscapeController(): null {
  useSoundscapeSync();
  return null;
}
