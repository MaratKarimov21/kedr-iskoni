import { usePlotVisibility } from '../camera/usePlotVisibility';
import { Line } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import { useCallback, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { CompiledHouseAssembly, HouseVisualConfig } from '../../contracts';
import { generateCustomBlueprint } from '../../domain/custom-generator';
import { playDraftingTickSound, playWoodClickSound } from '../../engine/audio';
import { GlobalSeasonalUniforms } from '../../engine/materials';
import { MAX_ASSEMBLY_PROGRESS, useSceneStore } from '../../store';
import { STREET_PLOTS } from '../environment';
import { FloorplanOverlay, ParametricHouse } from '../houses';
import type { HouseCutawayMode } from '../houses';

// Full 0.0 -> 7.0 construction sweep in ~2.6 seconds with cushioned final landing
const ASSEMBLY_CRUISE_SPEED = 2.78;
// Throttle React/Zustand HUD sync to ~7Hz (140ms) while GPU assembly animates at locked 60 FPS
const STORE_SYNC_INTERVAL_S = 0.14;

const PLOT4_AO_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`;

const PLOT4_AO_FRAGMENT = /* glsl */ `
uniform float uAoOpacity;
uniform float uSnowAmount;
varying vec2 vUv;

void main() {
  vec2 p = abs( vUv - 0.5 ) * 2.0;
  float feather = 0.34;
  vec2 q = max( p - vec2( 1.0 - feather ), 0.0 );
  float d = length( q ) / feather;
  if ( d >= 1.0 ) discard;

  float ao = pow( 1.0 - smoothstep( 0.0, 1.0, d ), 1.65 );
  float alpha = ao * uAoOpacity;
  if ( alpha < 0.004 ) discard;

  vec3 summerAo = vec3( 0.04, 0.06, 0.04 );
  vec3 winterAo = vec3( 0.04, 0.07, 0.12 );
  vec3 col = mix( summerAo, winterAo, clamp( uSnowAmount, 0.0, 1.0 ) );
  gl_FragColor = vec4( col, alpha );
}
`;

/**
 * Plot #4 («Участок №4 · Ваш будущий дом» at `[0, 0, 16.0]`, `rotationY = Math.PI`):
 * - Memoizes `generateCustomBlueprint(customParams)` and live visual configuration;
 * - Animates GPU `assemblyUniform` smoothly at locked 60 FPS via a local `progressRef`,
 *   syncing Zustand HUD state at ~140ms cadence (eliminating 60Hz React re-render storms)
 *   with tactile Siberian cedar clicks (`playWoodClickSound()`) across stages `1..6`;
 * - Projects a feathered Contact-AO shadow apron under the rising house foundation;
 * - Remains visible on Plot #4 even from `STREET_OVERVIEW` once built (and displays an
 *   architectural ghost foundation wireframe prior to first build);
 * - Clicking in `STREET_OVERVIEW` invokes `enterCustomBuilder()`;
 * - Embeds `<FloorplanOverlay />` in `CUSTOM_PLOT_FLOORPLAN_F1` / `F2`.
 */
export function CustomPlotHouse() {
  const plot = STREET_PLOTS[3]!;

  const mode = useSceneStore((s) => s.mode);
  const customParams = useSceneStore((s) => s.customParams);
  const activeFloorView = useSceneStore((s) => s.activeFloorView);
  const compareWallSystem = useSceneStore((s) => s.compareWallSystem);
  // Coarse boolean selector so CustomPlotHouse itself never re-renders during assembly ticks
  const isUnbuiltGhost = useSceneStore((s) => s.assemblyProgress < 0.05);
  const enterCustomBuilder = useSceneStore((s) => s.enterCustomBuilder);
  const setHoveredHouseId = useSceneStore((s) => s.setHoveredHouseId);

  const blueprint = useMemo(() => generateCustomBlueprint(customParams), [customParams]);

  const isCustomMode =
    mode === 'CUSTOM_PLOT_BUILDER' ||
    mode === 'CUSTOM_PLOT_FLOORPLAN_F1' ||
    mode === 'CUSTOM_PLOT_FLOORPLAN_F2';

  const config = useMemo<HouseVisualConfig>(
    () => ({
      wallSystem:
        isCustomMode && compareWallSystem ? compareWallSystem : customParams.wallSystem,
      facadeColor: customParams.facadeColor,
      roofColor: customParams.roofColor,
      trimColor: customParams.trimColor,
      roofMaterial: customParams.roofMaterial,
      foundationType: customParams.foundationType,
    }),
    [
      isCustomMode,
      compareWallSystem,
      customParams.wallSystem,
      customParams.facadeColor,
      customParams.roofColor,
      customParams.trimColor,
      customParams.roofMaterial,
      customParams.foundationType,
    ],
  );

  const cutawayMode: HouseCutawayMode = useMemo(() => {
    if (mode === 'CUSTOM_PLOT_FLOORPLAN_F2') return 'FLOORPLAN_F2';
    if (mode === 'CUSTOM_PLOT_FLOORPLAN_F1') return 'FLOORPLAN_F1';
    return 'EXTERIOR';
  }, [mode]);

  const isFloorplanActive =
    mode === 'CUSTOM_PLOT_FLOORPLAN_F1' || mode === 'CUSTOM_PLOT_FLOORPLAN_F2';

  const initialStoreProgress = useSceneStore.getState().assemblyProgress;
  const progressRef = useRef<number>(initialStoreProgress);
  const lastSyncedStoreProgressRef = useRef<number>(initialStoreProgress);
  const syncElapsedRef = useRef<number>(0);
  const wasAssemblingRef = useRef<boolean>(useSceneStore.getState().isAssembling);
  const externalAssemblyRef = useRef<number>(initialStoreProgress);
  const compiledRef = useRef<CompiledHouseAssembly | null>(null);
  const aoMeshRef = useRef<THREE.Mesh>(null);

  const aoUniforms = useMemo(
    () => ({
      uAoOpacity: { value: 0 },
      uSnowAmount: GlobalSeasonalUniforms.uSnowAmount,
    }),
    [],
  );

  const handleCompiledChange = useCallback((compiled: CompiledHouseAssembly | null) => {
    compiledRef.current = compiled;
    if (compiled) {
      compiled.assemblyUniform.value = externalAssemblyRef.current;
    }
  }, []);

  useFrame(({ gl }, delta) => {
    const dt = Math.min(Math.max(delta, 0), 0.1);
    const state = useSceneStore.getState();

    // Detect external store actions (replayAssembly, snapToCatalogProject, milestone scrub, URL hydrate)
    if (
      Math.abs(state.assemblyProgress - lastSyncedStoreProgressRef.current) > 0.0005 ||
      (state.isAssembling && !wasAssemblingRef.current)
    ) {
      progressRef.current = state.assemblyProgress;
      lastSyncedStoreProgressRef.current = state.assemblyProgress;
      syncElapsedRef.current = 0;
    }
    wasAssemblingRef.current = state.isAssembling;

    const target = state.assemblyPlaybackTarget;
    let current = progressRef.current;

    if (state.isAssembling) {
      const diff = target - current;
      const absDiff = Math.abs(diff);

      if (absDiff <= 0.008) {
        current = target;
        progressRef.current = target;
        lastSyncedStoreProgressRef.current = target;
        syncElapsedRef.current = 0;
        state.setAssemblyProgress(target, false);
      } else {
        const easeFactor = absDiff < 0.45 ? 0.25 + 0.75 * (absDiff / 0.45) : 1.0;
        const step = Math.sign(diff) * ASSEMBLY_CRUISE_SPEED * easeFactor * dt;
        const next =
          Math.abs(step) >= absDiff
            ? target
            : THREE.MathUtils.clamp(current + step, 0, MAX_ASSEMBLY_PROGRESS);

        const prevStage = Math.floor(current);
        const nextStage = Math.floor(next);
        if (prevStage !== nextStage) {
          const crossedStage = Math.max(prevStage, nextStage);
          if (crossedStage >= 1 && crossedStage <= 6) {
            playWoodClickSound();
          }
        }

        const crossedGhostThreshold = (current < 0.05 && next >= 0.05) || (current >= 0.05 && next < 0.05);
        current = next;
        progressRef.current = next;
        syncElapsedRef.current += dt;

        const stillRunning = Math.abs(next - target) > 0.008;
        if (!stillRunning || crossedGhostThreshold || syncElapsedRef.current >= STORE_SYNC_INTERVAL_S) {
          lastSyncedStoreProgressRef.current = next;
          syncElapsedRef.current = 0;
          state.setAssemblyProgress(next, stillRunning);
        }
      }
    }

    const inFloorplan =
      state.mode === 'CUSTOM_PLOT_FLOORPLAN_F1' || state.mode === 'CUSTOM_PLOT_FLOORPLAN_F2';
    const effectiveUniformValue = inFloorplan ? MAX_ASSEMBLY_PROGRESS : current;

    externalAssemblyRef.current = effectiveUniformValue;

    if (compiledRef.current) {
      if (compiledRef.current.assemblyUniform.value !== effectiveUniformValue) gl.shadowMap.needsUpdate = true;
      compiledRef.current.assemblyUniform.value = effectiveUniformValue;
    }

    // Fade Plot #4 feathered Contact-AO shadow apron in cleanly as foundation & walls materialize
    const aoTarget = THREE.MathUtils.clamp(effectiveUniformValue / 2.2, 0, 1) * 0.56;
    aoUniforms.uAoOpacity.value = aoTarget;
    if (aoMeshRef.current) {
      aoMeshRef.current.visible = aoTarget > 0.01;
    }
  });

  // Subtle ghost foundation plinth wireframe on Plot #4 before user starts building
  const ghostFoundationLoop = useMemo(() => {
    const ring = blueprint.foundation.mainFootprint;
    if (ring.length < 3) return null;
    const h = blueprint.foundation.heightAboveGround;
    const basePts: Array<readonly [number, number, number]> = ring.map(([x, z]) => [x, 0.06, z]);
    basePts.push([ring[0]![0], 0.06, ring[0]![1]]);

    const topPts: Array<readonly [number, number, number]> = ring.map(([x, z]) => [x, h, z]);
    topPts.push([ring[0]![0], h, ring[0]![1]]);

    const verticals = ring.map(
      ([x, z]) =>
        [
          [x, 0.06, z],
          [x, h, z],
        ] as const,
    );

    return { basePts, topPts, verticals };
  }, [blueprint.foundation.mainFootprint, blueprint.foundation.heightAboveGround]);

  const showGhostFoundation = isUnbuiltGhost && !isFloorplanActive;

  const plotRef = usePlotVisibility(plot);
  const handlePointerOver = (e: ThreeEvent<PointerEvent>) => {
    if (e.pointerType === 'touch') return;
    if (useSceneStore.getState().mode !== 'STREET_OVERVIEW') return;
    e.stopPropagation();
    if (useSceneStore.getState().hoveredHouseId !== 'custom') {
      playDraftingTickSound();
      setHoveredHouseId('custom');
    }
    if (typeof document !== 'undefined') {
      document.body.style.cursor = 'pointer';
    }
  };

  const handlePointerOut = (e: ThreeEvent<PointerEvent>) => {
    if (useSceneStore.getState().mode !== 'STREET_OVERVIEW') return;
    e.stopPropagation();
    if (useSceneStore.getState().hoveredHouseId === 'custom') {
      setHoveredHouseId(null);
    }
    if (typeof document !== 'undefined') {
      document.body.style.cursor = '';
    }
  };

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 5) return;
    if (useSceneStore.getState().mode !== 'STREET_OVERVIEW') return;
    e.stopPropagation();
    if (typeof document !== 'undefined') {
      document.body.style.cursor = '';
    }
    playWoodClickSound();
    enterCustomBuilder();
  };

  return (
    <group
      ref={plotRef}
      position={[plot.position[0], plot.position[1], plot.position[2]]}
      rotation={[0, plot.rotationY, 0]}
      name="plot-4-custom-house"
      onPointerOver={handlePointerOver}
      onPointerOut={handlePointerOut}
      onClick={handleClick}
    >
      {/* Dynamic soft feathered Contact-AO shadow apron grounding Plot #4 as it builds */}
      <mesh
        ref={aoMeshRef}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0.008, 0]}
        renderOrder={1}
        visible={false}
      >
        <planeGeometry
          args={[blueprint.specs.overallWidthM + 2.8, blueprint.specs.overallDepthM + 2.8]}
        />
        <shaderMaterial
          vertexShader={PLOT4_AO_VERTEX}
          fragmentShader={PLOT4_AO_FRAGMENT}
          uniforms={aoUniforms}
          transparent
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-1}
          polygonOffsetUnits={-1}
        />
      </mesh>

      {/* Subtle architectural ghost plinth before first assembly */}
      {showGhostFoundation && ghostFoundationLoop && (
        <group name="plot-4-ghost-foundation">
          <Line
            points={ghostFoundationLoop.basePts}
            color="#EDA958"
            lineWidth={1.4}
            dashed
            dashSize={0.32}
            gapSize={0.22}
            transparent
            opacity={0.44}
          />
          <Line
            points={ghostFoundationLoop.topPts}
            color="#F2ECE1"
            lineWidth={1.2}
            dashed
            dashSize={0.28}
            gapSize={0.22}
            transparent
            opacity={0.35}
          />
          {ghostFoundationLoop.verticals.map((seg, idx) => (
            <Line
              key={idx}
              points={seg}
              color="#EDA958"
              lineWidth={1.1}
              dashed
              dashSize={0.14}
              gapSize={0.12}
              transparent
              opacity={0.38}
            />
          ))}
        </group>
      )}

      {/* Keep mounted & visible so constant NUM_POINT_LIGHTS=2 never stalls GPU on Plot #4 assembly start;
          patchAssemblyMaterial cleanly collapses unbuilt vertices when assemblyUniform <= 0.001 */}
      <group>
        <ParametricHouse
          blueprint={blueprint}
          config={config}
          cutawayMode={cutawayMode}
          assemblyDriver="external"
          initialAssemblyProgress={externalAssemblyRef.current}
          externalAssemblyRef={externalAssemblyRef}
          onCompiledChange={handleCompiledChange}
        />
      </group>

      <FloorplanOverlay
        blueprint={blueprint}
        activeFloor={activeFloorView}
        active={isFloorplanActive}
      />
    </group>
  );
}
