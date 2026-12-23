import { PerformanceMonitor } from '@react-three/drei';
import type { PerformanceMonitorApi } from '@react-three/drei';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { QualityTier } from '../contracts';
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
  if (detail.ready) {
    win.__kedrSceneReady = true;
  }
  window.dispatchEvent(new CustomEvent<KedrLoadProgressDetail>('kedr-load-progress', { detail }));
}

/**
 * Runs non-blocking rAF-paced procedural PBR texture prewarming, notifies the UI preloader
 * via `window.__kedrLoadProgress` + `'kedr-load-progress'` events, mounts the 3D village with
 * 100% warm caches, and signals `ready: true` (`window.__kedrSceneReady = true`) strictly after
 * 2 rendered WebGL frames so the preloader dissolves cleanly onto a fully painted village.
 */
function FirstFrameReadyBeacon({
  materialsReady,
  onMaterialsReady,
}: {
  readonly materialsReady: boolean;
  readonly onMaterialsReady: () => void;
}) {
  const readyEmittedRef = useRef(false);
  const postMountFramesRef = useRef(0);
  const materialsReadyRef = useRef(materialsReady);
  materialsReadyRef.current = materialsReady;

  useEffect(() => {
    let cancelled = false;
    publishLoadProgress({ pct: 8, label: 'Инициализация 3D-сцены…', ready: false });

    void prewarmAllMaterialsAsync((pct, label) => {
      if (!cancelled) {
        publishLoadProgress({ pct, label, ready: false });
      }
    }).then(() => {
      if (cancelled) return;
      publishLoadProgress({ pct: 95, label: 'Сборка кедрового квартала…', ready: false });
      onMaterialsReady();
    });

    return () => {
      cancelled = true;
    };
  }, [onMaterialsReady]);

  useFrame(() => {
    if (readyEmittedRef.current || !materialsReadyRef.current) {
      return;
    }
    postMountFramesRef.current += 1;
    if (postMountFramesRef.current >= 2) {
      readyEmittedRef.current = true;
      publishLoadProgress({ pct: 100, label: 'Кедровый квартал готов', ready: true });
    }
  });

  return null;
}

function resolveDprRange(tier: QualityTier): [number, number] {
  switch (tier) {
    case 'high':
      return [1, 1.5];
    case 'medium':
      return [1, 1.25];
    case 'low':
      return [0.85, 1];
  }
}

/**
 * Registers an on-demand WebGL frame capture hook (`window.__captureKedrSnapshot`)
 * so PDF Passport screenshots stay crisp with `preserveDrawingBuffer: false`
 * (eliminating per-frame backbuffer copy stalls on Retina displays).
 */
function CanvasSnapshotBridge() {
  const { gl, scene, camera } = useThree();

  useEffect(() => {
    const captureSnapshot = (): string | null => {
      try {
        const prevTarget = gl.getRenderTarget();
        gl.setRenderTarget(null);
        gl.render(scene, camera);
        const dataUrl = gl.domElement.toDataURL('image/png');
        gl.setRenderTarget(prevTarget);
        return dataUrl.startsWith('data:image/') ? dataUrl : null;
      } catch {
        return null;
      }
    };

    const win = window as unknown as { __captureKedrSnapshot?: () => string | null };
    win.__captureKedrSnapshot = captureSnapshot;

    // Also refresh snapshot whenever Passport modal opens so direct canvas.toDataURL() callers never see a cleared buffer
    const unsubscribe = useSceneStore.subscribe(
      (s) => s.passportModalOpen,
      (isOpen) => {
        if (isOpen) {
          const snap = captureSnapshot();
          if (snap) {
            useSceneStore.getState().setCapturedSnapshotDataUrl(snap);
          }
        }
      },
    );

    return () => {
      unsubscribe();
      if (win.__captureKedrSnapshot === captureSnapshot) {
        delete win.__captureKedrSnapshot;
      }
    };
  }, [gl, scene, camera]);

  return null;
}

/**
 * Full-viewport WebGL 3D architectural stage for «Кедр × Искони».
 * Integrates the Blue-Hour village environment, 1:1 Iskoni showcase houses,
 * Plot #4 live parametric builder, 3D Solar Insolation Compass, cinematic CameraRig,
 * adaptive PerformanceMonitor governor, and procedural WebAudio SoundscapeController.
 */
export function SceneRoot() {
  const qualityTier = useSceneStore((s) => s.qualityTier);
  const setQualityTier = useSceneStore((s) => s.setQualityTier);
  const setFpsEstimate = useSceneStore((s) => s.setFpsEstimate);
  const [materialsReady, setMaterialsReady] = useState(false);

  // Auto-detect mobile viewports on mount for responsive 60 FPS shading & memory footprint
  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      setQualityTier('medium');
    }
  }, [setQualityTier]);

  const handleMaterialsReady = useCallback(() => {
    setMaterialsReady(true);
  }, []);

  const dpr = useMemo(() => resolveDprRange(qualityTier), [qualityTier]);

  const handlePerfIncline = useCallback(
    (api: PerformanceMonitorApi) => {
      const nextTier: QualityTier = api.factor >= 0.7 ? 'high' : 'medium';
      if (useSceneStore.getState().qualityTier !== nextTier) {
        setQualityTier(nextTier);
        setFpsEstimate(api.fps);
      }
    },
    [setFpsEstimate, setQualityTier],
  );

  const handlePerfDecline = useCallback(
    (api: PerformanceMonitorApi) => {
      const nextTier: QualityTier = api.factor <= 0.35 ? 'low' : 'medium';
      if (useSceneStore.getState().qualityTier !== nextTier) {
        setQualityTier(nextTier);
        setFpsEstimate(api.fps);
      }
    },
    [setFpsEstimate, setQualityTier],
  );

  const handlePerfFallback = useCallback(
    (api: PerformanceMonitorApi) => {
      if (useSceneStore.getState().qualityTier !== 'low') {
        setQualityTier('low');
        setFpsEstimate(api.fps);
      }
    },
    [setFpsEstimate, setQualityTier],
  );

  const handlePointerMissed = useCallback(() => {
    const state = useSceneStore.getState();
    if (state.hoveredRoom) {
      state.setHoveredRoom(null);
    }
  }, []);

  return (
    <div
      id="kedr-webgl-canvas"
      className="fixed inset-0 h-screen w-screen touch-none overflow-hidden bg-[#0B1014]"
    >
      <Canvas
        shadows
        dpr={dpr}
        gl={{
          antialias: true,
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
        <CanvasSnapshotBridge />
        <FirstFrameReadyBeacon
          materialsReady={materialsReady}
          onMaterialsReady={handleMaterialsReady}
        />

        <PerformanceMonitor
          onIncline={handlePerfIncline}
          onDecline={handlePerfDecline}
          onFallback={handlePerfFallback}
        />

        {materialsReady && (
          <Suspense fallback={null}>
            <KedrQuarterEnvironment />
            <ShowcaseStreetHouses />
            <CustomPlotHouse />
            <SunInsolationCompass3D />
          </Suspense>
        )}

        <CameraRig />
      </Canvas>
    </div>
  );
}
