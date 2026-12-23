import { addAfterEffect, Canvas, useThree } from '@react-three/fiber';
import { Component, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { ReactNode, RefObject } from 'react';
import { createCanvasCopy, needsCanvasCopy, snapshotFromCopy } from './canvasPresentation';
import { drawingPixelRatio } from './renderProfile';
import * as THREE from 'three';
import { prewarmAllMaterialsAsync } from '../engine/materials';
import { useSceneStore } from '../store';
import { CustomPlotHouse } from './builder';
import { CameraRig } from './camera';
import { KedrQuarterEnvironment } from './environment';
import { ShowcaseStreetHouses, SunInsolationCompass3D } from './houses';

interface KedrLoadProgressDetail {
  readonly pct: number;
  readonly label: string;
  readonly ready: boolean;
}

type KedrProgressWindow = Window & {
  __kedrLoadProgress?: KedrLoadProgressDetail;
  __kedrSceneReady?: boolean;
};

function publishLoadProgress(detail: KedrLoadProgressDetail): void {
  if (typeof window === 'undefined') return;
  const win = window as KedrProgressWindow;
  win.__kedrLoadProgress = detail;
  win.__kedrSceneReady = detail.ready;
  window.dispatchEvent(new CustomEvent<KedrLoadProgressDetail>('kedr-load-progress', { detail }));
}

// Mount inside Suspense, after the village. Only count completed draws from this
// renderer, never the empty Canvas frames during prewarming or font loading.
type CopySurface = RefObject<HTMLCanvasElement | null>;

function FirstFrameReadyBeacon({ surface, onFallback }: { surface: CopySurface; onFallback: () => void }) {
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    let lastFrame = gl.info.render.frame;
    let frames = 0;
    let copy: (() => void) | undefined;
    const context = gl.getContext();
    const unsubscribe = addAfterEffect(() => {
      if (gl.info.render.frame === lastFrame || !gl.info.render.calls || context.isContextLost()) return;
      lastFrame = gl.info.render.frame;
      if (copy) return copy();
      if (++frames < 2) return;
      if (!surface.current) return;
      const prevTarget = gl.getRenderTarget();
      let requiresCopy = false;
      try {
        if (prevTarget) gl.setRenderTarget(null);
        requiresCopy = needsCanvasCopy(context);
      } finally {
        if (prevTarget) gl.setRenderTarget(prevTarget);
      }
      if (requiresCopy) {
        copy = createCanvasCopy(context, surface.current);
        copy();
        onFallback();
      } else {
        unsubscribe();
      }
      publishLoadProgress({ pct: 100, label: 'Кедровый квартал готов', ready: true });
    });
    return unsubscribe;
  }, [gl, surface, onFallback]);
  return null;
}

function SceneUnavailable() {
  return (
    <div role="alert" className="fixed inset-0 z-[100] grid place-content-center bg-[#101820] px-8 text-center">
      <h1 className="font-serif text-3xl">Не удалось открыть квартал</h1>
      <p className="my-4 max-w-sm text-sm text-white/75">Для просмотра домов нужна поддержка WebGL 2. Попробуйте перезагрузить страницу или открыть её в другом браузере.</p>
      <button className="mx-auto rounded-md bg-[#d2a16b] px-5 py-3 text-black" onClick={() => window.location.reload()}>Перезагрузить</button>
    </div>
  );
}

class SceneBoundary extends Component<{ children: ReactNode }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() { return this.state.failed ? <SceneUnavailable /> : this.props.children; }
}

function ContextRecovery() {
  const gl = useThree((s) => s.gl);
  const [lost, setLost] = useState(false);
  useEffect(() => {
    const canvas = gl.domElement;
    const onLoss = (e: Event) => {
      e.preventDefault();
      setLost(true);
    };
    canvas.addEventListener('webglcontextlost', onLoss);
    return () => canvas.removeEventListener('webglcontextlost', onLoss);
  }, [gl]);
  if (lost) throw new Error('WebGL context lost');
  return null;
}

/**
 * Registers an on-demand WebGL frame capture hook (`window.__captureKedrSnapshot`)
 * so PDF Passport screenshots stay crisp with `preserveDrawingBuffer: false`
 * (eliminating per-frame backbuffer copy stalls on Retina displays).
 */
function CanvasSnapshotBridge({ surface }: { surface: CopySurface }) {
  const { gl, scene, camera } = useThree();

  useEffect(() => {
    const captureSnapshot = (): string | null => {
      if (surface.current && !surface.current.hidden) return snapshotFromCopy(surface.current);
      const prevTarget = gl.getRenderTarget();
      try {
        gl.setRenderTarget(null);
        gl.render(scene, camera);
        const dataUrl = gl.domElement.toDataURL('image/png');
        return dataUrl.startsWith('data:image/') ? dataUrl : null;
      } catch {
        return null;
      } finally {
        gl.setRenderTarget(prevTarget);
      }
    };

    const win = window as unknown as { __captureKedrSnapshot?: () => string | null };
    win.__captureKedrSnapshot = captureSnapshot;

    return () => {
      if (win.__captureKedrSnapshot === captureSnapshot) {
        delete win.__captureKedrSnapshot;
      }
    };
  }, [gl, scene, camera, surface]);

  return null;
}

function RoomReadout() {
  const floorplan = useSceneStore((s) => s.mode.includes('FLOORPLAN'));
  const room = useSceneStore((s) => s.hoveredRoom);
  if (!floorplan) return null;
  return (
    <output
      className="pointer-events-none absolute top-[90px] left-3 z-10 max-w-[65vw] rounded-lg bg-[#151b23]/90 px-3 py-2 text-xs text-[#efece6] sm:top-[56px] md:hidden"
      aria-live="polite"
    >
      {room ? <>{room.nameRu} · {room.areaM2.toLocaleString('ru-RU')} м²</> : 'Нажмите на комнату'}
    </output>
  );
}

function SceneCanvas() {
  const surface = useRef<HTMLCanvasElement>(null);
  const [copyRequired, setCopyRequired] = useState(false);
  const onFallback = useCallback(() => setCopyRequired(true), []);
  // Mobile uses direct multisampled rendering. Never swap composers or recreate
  // framebuffers in response to a transient FPS dip while orbiting.
  const [mobile] = useState(() => window.matchMedia('(pointer: coarse), (max-width: 767px)').matches);
  const getDpr = useCallback(() => drawingPixelRatio(
    window.innerWidth, window.innerHeight, window.devicePixelRatio, mobile,
  ), [mobile]);
  const [dpr, setDpr] = useState(getDpr);
  const [materialsReady, setMaterialsReady] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const resize = () => setDpr(getDpr());
    window.addEventListener('resize', resize);
    return () => window.removeEventListener('resize', resize);
  }, [getDpr]);

  useEffect(() => {
    let cancelled = false;
    useSceneStore.getState().setQualityTier(mobile ? 'medium' : 'high');
    publishLoadProgress({ pct: 8, label: 'Инициализация 3D-сцены…', ready: false });
    const { houseConfigs, customParams } = useSceneStore.getState();
    const configs = [...Object.values(houseConfigs), customParams];
    void prewarmAllMaterialsAsync((pct, label) => {
      if (!cancelled) publishLoadProgress({ pct, label, ready: false });
    }, {
      spruce: configs.some((cfg) => cfg.wallSystem === 'clt_thermo_220'),
      roofs: new Set(configs.map((cfg) => cfg.roofMaterial)),
    }).then(() => {
      if (cancelled) return;
      publishLoadProgress({ pct: 95, label: 'Сборка кедрового квартала…', ready: false });
      setMaterialsReady(true);
    }).catch((error: unknown) => {
      if (!cancelled) {
        console.error(error);
        setFailed(true);
      }
    });
    return () => { cancelled = true; };
  }, [mobile]);

  const handlePointerMissed = useCallback(() => {
    const state = useSceneStore.getState();
    if (state.hoveredRoom) {
      state.setHoveredRoom(null);
    }
  }, []);

  if (failed) throw new Error('Material initialization failed');
  return (
    <div
      id="kedr-webgl-canvas"
      className="fixed inset-0 touch-none overflow-hidden bg-[#0B1014]"
    >
      <Canvas
        shadows
        dpr={copyRequired ? Math.min(dpr, 1.5) : dpr}
        gl={{
          antialias: mobile,
          alpha: false,
          preserveDrawingBuffer: false,
          localClippingEnabled: true,
          powerPreference: 'high-performance',
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.08,
        }}
        camera={{
          fov: 40,
          near: 0.45,
          far: 550,
          position: [-12, 11.5, 22],
        }}
        onPointerMissed={handlePointerMissed}
      >
        <CanvasSnapshotBridge surface={surface} />
        <ContextRecovery />
        {materialsReady && (
          <Suspense fallback={null}>
            <KedrQuarterEnvironment />
            <ShowcaseStreetHouses />
            <CustomPlotHouse />
            <SunInsolationCompass3D />
            <FirstFrameReadyBeacon surface={surface} onFallback={onFallback} />
          </Suspense>
        )}

        <CameraRig />
      </Canvas>
      <canvas ref={surface} hidden aria-hidden="true"
        className="pointer-events-none absolute inset-0 h-full w-full -scale-y-100" />
      <RoomReadout />
    </div>
  );
}

export function SceneRoot() {
  return <SceneBoundary><SceneCanvas /></SceneBoundary>;
}
