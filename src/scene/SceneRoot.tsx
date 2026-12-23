import { PerformanceMonitor } from '@react-three/drei';
import type { PerformanceMonitorApi } from '@react-three/drei';
import { Canvas } from '@react-three/fiber';
import { Suspense, useCallback, useMemo } from 'react';
import * as THREE from 'three';
import type { QualityTier } from '../contracts';
import { SoundscapeController } from '../engine/audio';
import { useSceneStore } from '../store';
import { CustomPlotHouse } from './builder';
import { CameraRig } from './camera';
import { KedrQuarterEnvironment } from './environment';
import { ShowcaseStreetHouses, SunInsolationCompass3D } from './houses';

function resolveDprRange(tier: QualityTier): [number, number] {
  switch (tier) {
    case 'high':
      return [1, 2];
    case 'medium':
      return [1, 1.5];
    case 'low':
      return [0.85, 1];
  }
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

  const handlePerfChange = useCallback(
    (api: PerformanceMonitorApi) => {
      setFpsEstimate(api.fps);
    },
    [setFpsEstimate],
  );

  const handlePerfIncline = useCallback(
    (api: PerformanceMonitorApi) => {
      setFpsEstimate(api.fps);
      setQualityTier(api.factor >= 0.7 ? 'high' : 'medium');
    },
    [setFpsEstimate, setQualityTier],
  );

  const handlePerfDecline = useCallback(
    (api: PerformanceMonitorApi) => {
      setFpsEstimate(api.fps);
      setQualityTier(api.factor <= 0.35 ? 'low' : 'medium');
    },
    [setFpsEstimate, setQualityTier],
  );

  const handlePerfFallback = useCallback(
    (api: PerformanceMonitorApi) => {
      setFpsEstimate(api.fps);
      setQualityTier('low');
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
          preserveDrawingBuffer: true,
          localClippingEnabled: true,
          powerPreference: 'high-performance',
          toneMapping: THREE.ACESFilmicToneMapping,
          toneMappingExposure: 1.08,
        }}
        camera={{
          fov: 40,
          near: 0.25,
          far: 240,
          position: [-12, 11.5, 22],
        }}
        onPointerMissed={handlePointerMissed}
      >
        <PerformanceMonitor
          onChange={handlePerfChange}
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
        <SoundscapeController />
      </Canvas>
    </div>
  );
}
