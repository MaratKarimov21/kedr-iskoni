import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

interface KedrLoadProgressPayload {
  readonly pct?: number;
  readonly label?: string;
  readonly ready?: boolean;
}

interface KedrPreloaderWindow {
  __kedrBootStartMs?: number;
  __kedrLoadProgress?: KedrLoadProgressPayload;
  __kedrSceneReady?: boolean;
}

function resolveArchitecturalStageNote(pct: number, externalLabel?: string): string {
  if (externalLabel && /[а-яё]/i.test(externalLabel)) {
    return externalLabel;
  }
  if (pct < 38) {
    return 'Построение осей квартала…';
  }
  if (pct < 74) {
    return 'Подготовка текстур сибирского кедра…';
  }
  return 'Настройка вечернего света…';
}

/**
 * Seamless React architectural curtain taking over from `#kedr-boot-preloader`
 * in `index.html` on the exact commit frame with zero jump or flash.
 *
 * Listens to `kedr-load-progress` events and polls `window.__kedrLoadProgress` /
 * `window.__kedrSceneReady` while running a smooth ~1.38s guaranteed fallback curve
 * so the curtain never stalls even if load events fired prior to mount.
 */
export function IntroPreloader() {
  const [pct, setPct] = useState<number>(18);
  const [externalLabel, setExternalLabel] = useState<string | undefined>(undefined);
  const [isExiting, setIsExiting] = useState(false);
  const [isDismissed, setIsDismissed] = useState(false);

  const externalPctRef = useRef<number>(0);
  const externalReadyRef = useRef<boolean>(false);
  const exitTriggeredRef = useRef<boolean>(false);

  const elapsedBootSec = useMemo(() => {
    if (typeof window === 'undefined') {
      return 0;
    }
    const bootMs = (window as unknown as KedrPreloaderWindow).__kedrBootStartMs;
    if (typeof bootMs !== 'number' || !Number.isFinite(bootMs)) {
      return 0.25;
    }
    return Math.min(2.0, Math.max(0, (Date.now() - bootMs) / 1000));
  }, []);

  // Remove the zero-JS HTML boot curtain synchronously before paint so there is 0ms seam
  useLayoutEffect(() => {
    if (typeof document === 'undefined') {
      return;
    }
    const bootEl = document.getElementById('kedr-boot-preloader');
    if (bootEl) {
      bootEl.remove();
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') {
      return;
    }

    const win = window as unknown as KedrPreloaderWindow;

    const syncFromPayload = (payload?: KedrLoadProgressPayload) => {
      if (!payload) {
        return;
      }
      if (typeof payload.pct === 'number' && Number.isFinite(payload.pct)) {
        externalPctRef.current = Math.max(
          externalPctRef.current,
          Math.min(100, Math.max(0, payload.pct)),
        );
      }
      if (typeof payload.label === 'string' && payload.label.trim().length > 0) {
        setExternalLabel(payload.label.trim());
      }
      if (payload.ready === true || (typeof payload.pct === 'number' && payload.pct >= 100)) {
        externalReadyRef.current = true;
      }
    };

    syncFromPayload(win.__kedrLoadProgress);
    if (win.__kedrSceneReady === true) {
      externalReadyRef.current = true;
    }

    const handleProgressEvent = (event: Event) => {
      const custom = event as CustomEvent<KedrLoadProgressPayload | undefined>;
      syncFromPayload(custom.detail ?? win.__kedrLoadProgress);
    };

    window.addEventListener('kedr-load-progress', handleProgressEvent);

    const mountTime = performance.now();
    const FALLBACK_DURATION_MS = 1360;
    const MIN_CURTAIN_MS = 780;

    let currentDisplayPct = 18;
    let rafId = 0;
    let exitTimer: ReturnType<typeof setTimeout> | null = null;
    let lastFrameTime = mountTime;

    const tick = (now: number) => {
      const dt = Math.min(80, Math.max(1, now - lastFrameTime));
      lastFrameTime = now;

      syncFromPayload(win.__kedrLoadProgress);
      if (win.__kedrSceneReady === true) {
        externalReadyRef.current = true;
      }

      const elapsedMs = now - mountTime;
      const t = Math.min(1, Math.max(0, elapsedMs / FALLBACK_DURATION_MS));
      // Smooth cubic ease-out fallback reaching 100% in ~1.36s unconditionally
      const easedT = 1 - Math.pow(1 - t, 2.4);
      const fallbackPct = 18 + easedT * 82;

      const minHoldSatisfied = elapsedMs >= MIN_CURTAIN_MS;
      let targetPct = Math.max(fallbackPct, externalPctRef.current);

      if (externalReadyRef.current && minHoldSatisfied) {
        targetPct = 100;
      } else if (!minHoldSatisfied) {
        targetPct = Math.min(94, targetPct);
      }

      const smoothing = targetPct >= 99.5 ? 0.24 : 0.16;
      const factor = 1 - Math.pow(1 - smoothing, dt / 16.67);
      currentDisplayPct += (targetPct - currentDisplayPct) * factor;

      if (targetPct >= 99.5 && currentDisplayPct >= 98.4) {
        currentDisplayPct = 100;
      }

      setPct(currentDisplayPct);

      if (currentDisplayPct >= 99.9 && !exitTriggeredRef.current) {
        exitTriggeredRef.current = true;
        setPct(100);
        setIsExiting(true);
        exitTimer = setTimeout(() => {
          setIsDismissed(true);
        }, 740);
        return;
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.removeEventListener('kedr-load-progress', handleProgressEvent);
      window.cancelAnimationFrame(rafId);
      if (exitTimer !== null) {
        clearTimeout(exitTimer);
      }
    };
  }, []);

  if (isDismissed) {
    return null;
  }

  const roundedPct = Math.min(100, Math.max(0, Math.round(pct)));
  const stageNote = resolveArchitecturalStageNote(roundedPct, externalLabel);

  const delayStyle = (baseDelaySec: number) => ({
    animationDelay: `${(baseDelaySec - elapsedBootSec).toFixed(3)}s`,
  });

  return (
    <div
      data-print="hide"
      role="status"
      aria-live="polite"
      aria-label="Загрузка интерактивного квартала Кедр × Искони"
      className={`no-print fixed inset-0 z-[90] flex flex-col items-center justify-center p-6 select-none ${
        isExiting ? 'pointer-events-none' : 'pointer-events-auto'
      }`}
      style={{
        backgroundColor: '#0B0E12',
        backgroundImage:
          'radial-gradient(circle at 50% 44%, rgba(196, 147, 95, 0.055) 0%, rgba(11, 14, 18, 0) 62%)',
        opacity: isExiting ? 0 : 1,
        transform: isExiting ? 'scale(1.016)' : 'scale(1)',
        transition:
          'opacity 700ms cubic-bezier(0.22, 1, 0.36, 1), transform 700ms cubic-bezier(0.22, 1, 0.36, 1)',
      }}
    >
      <div className="flex w-full max-w-[320px] flex-col items-center">
        {/* Architectural Timber Gable Elevation Sketch */}
        <svg
          viewBox="0 0 280 168"
          fill="none"
          className="h-[151px] w-[252px] overflow-visible"
          aria-hidden="true"
        >
          {/* Construction Grid Axes */}
          <line
            x1="64"
            y1="22"
            x2="64"
            y2="154"
            stroke="rgba(239,236,230,0.12)"
            strokeWidth="0.75"
            strokeDasharray="2.5 3.5"
          />
          <line
            x1="140"
            y1="10"
            x2="140"
            y2="156"
            stroke="rgba(239,236,230,0.14)"
            strokeWidth="0.75"
            strokeDasharray="2.5 3.5"
          />
          <line
            x1="216"
            y1="22"
            x2="216"
            y2="154"
            stroke="rgba(239,236,230,0.12)"
            strokeWidth="0.75"
            strokeDasharray="2.5 3.5"
          />

          {/* Foundation Axis & Plinth (±0,000) */}
          <path
            pathLength={1}
            style={delayStyle(0.03)}
            className="kedr-draft-line"
            d="M 16 144 H 264"
            stroke="rgba(239,236,230,0.26)"
            strokeWidth="0.85"
          />
          <path
            pathLength={1}
            style={delayStyle(0.03)}
            className="kedr-draft-line"
            d="M 22 144 L 26 138 H 35"
            stroke="rgba(239,236,230,0.38)"
            strokeWidth="0.75"
          />
          <path
            pathLength={1}
            style={delayStyle(0.03)}
            className="kedr-draft-line"
            d="M 44 144 V 137 H 236 V 144"
            stroke="#C4935F"
            strokeWidth="1"
          />

          {/* Outer Timber Walls & Pererub Corner Projections */}
          <path
            pathLength={1}
            style={delayStyle(0.16)}
            className="kedr-draft-line"
            d="M 64 137 V 76 M 216 137 V 76"
            stroke="#C4935F"
            strokeWidth="1"
          />
          <path
            pathLength={1}
            style={delayStyle(0.16)}
            className="kedr-draft-line"
            d="M 58 86 H 102 M 58 96 H 74 M 92 96 H 102 M 58 106 H 74 M 92 106 H 102 M 58 116 H 74 M 92 116 H 102 M 58 126 H 102 M 178 86 H 222 M 178 96 H 188 M 206 96 H 222 M 178 106 H 188 M 206 106 H 222 M 178 116 H 188 M 206 116 H 222 M 178 126 H 222"
            stroke="#C4935F"
            strokeOpacity="0.58"
            strokeWidth="0.75"
          />

          {/* Side Casement Windows */}
          <path
            pathLength={1}
            style={delayStyle(0.3)}
            className="kedr-draft-line"
            d="M 74 96 H 92 V 122 H 74 Z M 83 96 V 122 M 188 96 H 206 V 122 H 188 Z M 197 96 V 122"
            stroke="#C4935F"
            strokeOpacity="0.85"
            strokeWidth="0.85"
          />

          {/* Double-Height Glazed Central Gable & Mullions */}
          <path
            pathLength={1}
            style={delayStyle(0.3)}
            className="kedr-draft-line"
            d="M 102 137 V 65 L 140 37 L 178 65 V 137"
            stroke="#C4935F"
            strokeWidth="1"
          />
          <path
            pathLength={1}
            style={delayStyle(0.44)}
            className="kedr-draft-line"
            d="M 127 137 V 46.6 M 140 137 V 37 M 153 137 V 46.6 M 102 96 H 178 M 102 74 H 178"
            stroke="#C4935F"
            strokeOpacity="0.88"
            strokeWidth="0.85"
          />

          {/* Gable Roof Rafters, Deep Siberian Overhangs & Chimney */}
          <path
            pathLength={1}
            style={delayStyle(0.58)}
            className="kedr-draft-line"
            d="M 36 93 L 140 18 L 244 93 M 41 98 L 140 26.5 L 239 98 M 36 93 L 41 98 M 244 93 L 239 98 M 185 50.5 V 31 H 196 V 58.4"
            stroke="#C4935F"
            strokeWidth="1.1"
          />
        </svg>

        {/* Quiet Serif Wordmark */}
        <div className="mt-[18px] indent-[0.22em] font-serif text-[19px] font-medium tracking-[0.22em] text-[#EFECE6]">
          <span>КЕДР</span>
          <span className="mx-[7px] text-[#C4935F]">×</span>
          <span>ИСКОНИ</span>
        </div>

        <p className="mt-1.5 text-[11.5px] tracking-[0.05em] text-[#8C939B]">
          Архитектура живого дерева · с 1995
        </p>

        {/* Hair-Thin Bronze Progress Line */}
        <div
          aria-hidden="true"
          className="mt-6 h-px w-[236px] max-w-[74vw] overflow-hidden bg-white/[0.09]"
        >
          <div
            className="h-full bg-[#C4935F] transition-[width] duration-100 ease-out"
            style={{ width: `${roundedPct}%` }}
          />
        </div>

        {/* Calm Architectural Stage Note + Tabular Percentage */}
        <div className="mt-2.5 flex w-[236px] max-w-[74vw] items-baseline justify-between gap-3 text-[11px] text-[#8C939B]">
          <span className="truncate">{stageNote}</span>
          <span className="metric-mono shrink-0 text-[#EFECE6]/85">{roundedPct}%</span>
        </div>
      </div>
    </div>
  );
}
