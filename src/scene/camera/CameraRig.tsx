import { CameraControls, CameraControlsImpl } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { damp, damp2 } from 'maath/easing';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useSceneStore } from '../../store';
import {
  STREET_PARALLAX_MAX_X_M,
  STREET_PARALLAX_MAX_Y_M,
  TAN_HALF_EXTERIOR_FOV,
  buildCameraTransitionKey,
  computeDollyZoomDistance,
  resolveCameraPreset,
} from './cameraPresets';
import type { CameraPresetSpec } from './cameraPresets';

/**
 * Master cinematic camera choreographer built around `@react-three/drei`'s `<CameraControls>`.
 *
 * Delivers:
 * - Silky transitions (`smoothTime = 0.58..0.72`) across all 8 `SceneMode` states;
 * - True Vertigo / Dolly-Zoom FOV morphing (`40° <-> 19°`) with synchronized distance compensation
 *   `d = baseDist * (tan(20°) / tan(fov / 2))` for zero-distortion 1:1 architectural floorplans;
 * - Subtle pointer depth parallax (`±0.6m`) in `STREET_OVERVIEW` when the user isn't dragging;
 * - First-person `1.65m` eye-level `52°` POV portal immersion with wall-safe 360° head look-around.
 */
export function CameraRig() {
  const controlsRef = useRef<CameraControlsImpl>(null);
  const { camera, gl } = useThree();

  const mode = useSceneStore((s) => s.mode);
  const selectedHouseId = useSceneStore((s) => s.selectedHouseId);
  const activeFloorView = useSceneStore((s) => s.activeFloorView);
  const activePovPortalId = useSceneStore((s) => s.activePovPortalId);
  const customParams = useSceneStore((s) => s.customParams);

  const transitionKey = useMemo(
    () =>
      buildCameraTransitionKey({
        mode,
        selectedHouseId,
        activeFloorView,
        activePovPortalId,
        customParams,
      }),
    [mode, selectedHouseId, activeFloorView, activePovPortalId, customParams],
  );

  const activePresetRef = useRef<CameraPresetSpec | null>(null);
  const hasInitializedRef = useRef(false);
  const isDollyZoomMorphingRef = useRef(false);
  const currentDollyBaseDistRef = useRef(18.0);
  const targetDollyBaseDistRef = useRef(18.0);
  const isUserDraggingRef = useRef(false);

  // Normalized window pointer in [-1, 1] for subtle STREET_OVERVIEW focal parallax
  const pointerNdcRef = useRef(new THREE.Vector2(0, 0));
  const parallaxOffsetRef = useRef(new THREE.Vector2(0, 0));

  useEffect(() => {
    const domEl = gl.domElement;
    const handlePointerMove = (e: PointerEvent) => {
      const rect = domEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      const ny = -(((e.clientY - rect.top) / rect.height) * 2 - 1);
      pointerNdcRef.current.set(
        THREE.MathUtils.clamp(nx, -1, 1),
        THREE.MathUtils.clamp(ny, -1, 1),
      );
    };

    const handleWheel = () => {
      // Immediately hand distance authority back to user wheel-zoom if they scroll mid-transition
      isDollyZoomMorphingRef.current = false;
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    domEl.addEventListener('wheel', handleWheel, { passive: true });
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      domEl.removeEventListener('wheel', handleWheel);
    };
  }, [gl.domElement]);

  useEffect(() => {
    const controls = controlsRef.current;
    if (!controls) return;

    const state = useSceneStore.getState();
    const preset = resolveCameraPreset({
      mode: state.mode,
      selectedHouseId: state.selectedHouseId,
      activeFloorView: state.activeFloorView,
      activePovPortalId: state.activePovPortalId,
      customParams: state.customParams,
    });

    const prevPreset = activePresetRef.current;
    activePresetRef.current = preset;

    const isFirstMount = !hasInitializedRef.current;
    hasInitializedRef.current = true;

    controls.smoothTime = preset.smoothTime;
    controls.draggingSmoothTime = 0.14;
    controls.dollySpeed = preset.dollySpeed;
    controls.truckSpeed = preset.truckSpeed;
    controls.azimuthRotateSpeed = preset.azimuthRotateSpeed;
    controls.polarRotateSpeed = preset.polarRotateSpeed;
    controls.minPolarAngle = preset.minPolarAngle;
    controls.maxPolarAngle = preset.maxPolarAngle;
    controls.minAzimuthAngle = preset.minAzimuthAngle;
    controls.maxAzimuthAngle = preset.maxAzimuthAngle;

    const persp = camera instanceof THREE.PerspectiveCamera ? camera : null;
    const currentFov = persp ? persp.fov : preset.fov;
    const fovChanging = Math.abs(currentFov - preset.fov) > 0.35;

    // Activate synchronized Dolly-Zoom compensation whenever morphing into/out of 19° floorplan
    const shouldRunDollyZoom =
      !isFirstMount &&
      fovChanging &&
      preset.enableDollyZoom &&
      (prevPreset?.enableDollyZoom ?? false);

    if (shouldRunDollyZoom && persp) {
      const startTanHalf = Math.tan(THREE.MathUtils.degToRad(persp.fov * 0.5));
      const startDist = Math.max(0.5, controls.distance);
      currentDollyBaseDistRef.current = startDist * (startTanHalf / TAN_HALF_EXTERIOR_FOV);
      targetDollyBaseDistRef.current = preset.dollyBaseDist;
      isDollyZoomMorphingRef.current = true;

      // Widen distance bounds transiently during FOV morph so high-distance 19° poses never clamp early
      controls.minDistance = Math.min(preset.minDistance, prevPreset?.minDistance ?? 6, 6);
      controls.maxDistance = Math.max(preset.maxDistance, prevPreset?.maxDistance ?? 88, 88);
    } else {
      isDollyZoomMorphingRef.current = false;
      currentDollyBaseDistRef.current = preset.dollyBaseDist;
      targetDollyBaseDistRef.current = preset.dollyBaseDist;
      // Widen bounds transiently when transitioning from POV (0.16m) or Floorplan (42m) to another mode
      if (!isFirstMount && prevPreset) {
        controls.minDistance = Math.min(preset.minDistance, prevPreset.minDistance);
        controls.maxDistance = Math.max(preset.maxDistance, prevPreset.maxDistance);
      } else {
        controls.minDistance = preset.minDistance;
        controls.maxDistance = preset.maxDistance;
      }
    }

    if (isFirstMount && persp) {
      persp.fov = preset.fov;
      persp.updateProjectionMatrix();
    }

    if (!preset.enableStreetParallax) {
      void controls.setFocalOffset(0, 0, 0, !isFirstMount);
    }

    void controls.setLookAt(
      preset.position[0],
      preset.position[1],
      preset.position[2],
      preset.target[0],
      preset.target[1],
      preset.target[2],
      !isFirstMount,
    );
  }, [transitionKey, camera]);

  useFrame((_, delta) => {
    const controls = controlsRef.current;
    const preset = activePresetRef.current;
    if (!controls || !preset) return;

    const dt = Math.min(Math.max(delta, 0), 0.1);

    // 1. Smooth FOV damping & coupled Dolly-Zoom distance compensation
    if (camera instanceof THREE.PerspectiveCamera) {
      const fovDiff = Math.abs(camera.fov - preset.fov);
      if (fovDiff > 0.015) {
        damp(camera, 'fov', preset.fov, 0.34, dt);
        if (Math.abs(camera.fov - preset.fov) <= 0.015) {
          camera.fov = preset.fov;
        }
        camera.updateProjectionMatrix();
      }

      if (isDollyZoomMorphingRef.current) {
        if (isUserDraggingRef.current) {
          isDollyZoomMorphingRef.current = false;
        } else {
          const baseObj = { value: currentDollyBaseDistRef.current };
          damp(baseObj, 'value', targetDollyBaseDistRef.current, 0.34, dt);
          currentDollyBaseDistRef.current = baseObj.value;

          const compensatedDist = computeDollyZoomDistance(
            currentDollyBaseDistRef.current,
            camera.fov,
          );
          controls.distance = THREE.MathUtils.clamp(
            compensatedDist,
            controls.minDistance,
            controls.maxDistance,
          );

          if (
            Math.abs(camera.fov - preset.fov) <= 0.03 &&
            Math.abs(currentDollyBaseDistRef.current - targetDollyBaseDistRef.current) <= 0.04
          ) {
            isDollyZoomMorphingRef.current = false;
            controls.minDistance = preset.minDistance;
            controls.maxDistance = preset.maxDistance;
          }
        }
      } else if (
        !controls.active &&
        (controls.minDistance !== preset.minDistance || controls.maxDistance !== preset.maxDistance)
      ) {
        // Restore exact final distance limits once transition settles
        controls.minDistance = preset.minDistance;
        controls.maxDistance = preset.maxDistance;
      }
    }

    // 2. Subtle mouse pointer parallax (±0.6m) in STREET_OVERVIEW when user isn't dragging
    const isActivelyControlling =
      isUserDraggingRef.current || controls.currentAction !== CameraControlsImpl.ACTION.NONE;
    const targetParallaxX =
      preset.enableStreetParallax && !isActivelyControlling
        ? pointerNdcRef.current.x * STREET_PARALLAX_MAX_X_M
        : 0;
    const targetParallaxY =
      preset.enableStreetParallax && !isActivelyControlling
        ? pointerNdcRef.current.y * STREET_PARALLAX_MAX_Y_M
        : 0;

    const pxDiff = Math.abs(parallaxOffsetRef.current.x - targetParallaxX);
    const pyDiff = Math.abs(parallaxOffsetRef.current.y - targetParallaxY);
    if (pxDiff > 0.001 || pyDiff > 0.001) {
      damp2(parallaxOffsetRef.current, [targetParallaxX, targetParallaxY], 0.42, dt);
      void controls.setFocalOffset(
        parallaxOffsetRef.current.x,
        parallaxOffsetRef.current.y,
        0,
        false,
      );
    }
  });

  return (
    <CameraControls
      ref={controlsRef}
      makeDefault
      dollyToCursor={false}
      infinityDolly={false}
      restThreshold={0.01}
      onControlStart={() => {
        isUserDraggingRef.current = true;
      }}
      onControlEnd={() => {
        isUserDraggingRef.current = false;
      }}
    />
  );
}
