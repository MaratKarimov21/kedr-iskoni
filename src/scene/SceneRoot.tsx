import { PerformanceMonitor } from '@react-three/drei';
import type { PerformanceMonitorApi } from '@react-three/drei';
import { Canvas, useThree } from '@react-three/fiber';
import { Suspense, useCallback, useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { QualityTier } from '../contracts';
import { useSceneStore } from '../store';
import { CustomPlotHouse } from './builder';
import { CameraRig } from './camera';
import { KedrQuarterEnvironment } from './environment';
import { ShowcaseStreetHouses, SunInsolationCompass3D } from './houses';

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
      className="fixed inset-0 h-screen w-screen overflow-hidden bg-[#0B1014]"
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
          near: 0.3,
          far: 620,
          position: [-12, 11.5, 22],
        }}
        onPointerMissed={handlePointerMissed}
      >
        <CanvasSnapshotBridge />

        <PerformanceMonitor
          onIncline={handlePerfIncline}
          onDecline={handlePerfDecline}
          onFallback={handlePerfFallback}
        />

        <Suspense fallback={null}>
          <KedrQuarterEnvironment />
          <ShowcaseStreetHouses />
          <CustomPlotHouse />
          <SunInsolationCompass3D />
        </Suspense>

        <CameraRig />
      </Canvas>
    </div>
  );
}
