import { Line } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import { useCallback, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { CompiledHouseAssembly, HouseVisualConfig } from '../../contracts';
import { generateCustomBlueprint } from '../../domain/custom-generator';
import { playDraftingTickSound, playWoodClickSound } from '../../engine/audio';
import { MAX_ASSEMBLY_PROGRESS, useSceneStore } from '../../store';
import { STREET_PLOTS } from '../environment';
import { FloorplanOverlay, ParametricHouse } from '../houses';
import type { HouseCutawayMode } from '../houses';

// Full 0.0 -> 7.0 construction sweep in ~2.6 seconds with cushioned final landing
const ASSEMBLY_CRUISE_SPEED = 2.78;

/**
 * Plot #4 («Участок №4 · Ваш будущий дом» at `[0, 0, 16.0]`, `rotationY = Math.PI`):
 * - Memoizes `generateCustomBlueprint(customParams)` and live visual configuration;
 * - Drives `assemblyProgress` smoothly toward `assemblyPlaybackTarget` (~2.6s full 0->7 build)
 *   with tactile Siberian cedar clicks (`playWoodClickSound()`) across stages `1..6`;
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
  const assemblyProgress = useSceneStore((s) => s.assemblyProgress);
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

  const externalAssemblyRef = useRef<number>(useSceneStore.getState().assemblyProgress);
  const compiledRef = useRef<CompiledHouseAssembly | null>(null);
  const houseWrapperRef = useRef<THREE.Group>(null);

  const handleCompiledChange = useCallback((compiled: CompiledHouseAssembly | null) => {
    compiledRef.current = compiled;
    if (compiled) {
      const val = externalAssemblyRef.current;
      compiled.assemblyUniform.value = val;
      compiled.interiorLights.visible = val >= 3.2;
    }
  }, []);

  useFrame((_, delta) => {
    const dt = Math.min(Math.max(delta, 0), 0.1);
    const state = useSceneStore.getState();

    let current = state.assemblyProgress;
    const target = state.assemblyPlaybackTarget;

    if (state.isAssembling) {
      const diff = target - current;
      const absDiff = Math.abs(diff);

      if (absDiff <= 0.008) {
        current = target;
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

        current = next;
        const stillRunning = Math.abs(next - target) > 0.008;
        state.setAssemblyProgress(next, stillRunning);
      }
    }

    const inFloorplan =
      state.mode === 'CUSTOM_PLOT_FLOORPLAN_F1' || state.mode === 'CUSTOM_PLOT_FLOORPLAN_F2';
    const effectiveUniformValue = inFloorplan ? MAX_ASSEMBLY_PROGRESS : current;

    externalAssemblyRef.current = effectiveUniformValue;

    if (compiledRef.current) {
      compiledRef.current.assemblyUniform.value = effectiveUniformValue;
      // Activate warm 2700K room lights once walls enclose the house (stage >= 3.2)
      compiledRef.current.interiorLights.visible = effectiveUniformValue >= 3.2;
    }

    if (houseWrapperRef.current) {
      houseWrapperRef.current.visible = effectiveUniformValue > 0.015;
    }
  });

  // Subtle ghost foundation plinth wireframe on Plot #4 before user starts building
  const ghostFoundationLoop = useMemo(() => {
    const ring = blueprint.foundation.mainFootprint;
    if (ring.length < 3) return null;
    const h = blueprint.foundation.heightAboveGround;
    const basePts: Array<readonly [number, number, number]> = ring.map(([x, z]) => [x, 0.05, z]);
    basePts.push([ring[0]![0], 0.05, ring[0]![1]]);

    const topPts: Array<readonly [number, number, number]> = ring.map(([x, z]) => [x, h, z]);
    topPts.push([ring[0]![0], h, ring[0]![1]]);

    const verticals = ring.map(
      ([x, z]) =>
        [
          [x, 0.05, z],
          [x, h, z],
        ] as const,
    );

    return { basePts, topPts, verticals };
  }, [blueprint.foundation.mainFootprint, blueprint.foundation.heightAboveGround]);

  const showGhostFoundation = assemblyProgress < 0.05 && !isFloorplanActive;

  const handlePointerOver = (e: ThreeEvent<PointerEvent>) => {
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
      position={[plot.position[0], plot.position[1], plot.position[2]]}
      rotation={[0, plot.rotationY, 0]}
      name="plot-4-custom-house"
      onPointerOver={handlePointerOver}
      onPointerOut={handlePointerOut}
      onClick={handleClick}
    >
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

      <group ref={houseWrapperRef} visible={assemblyProgress > 0.015 || isFloorplanActive}>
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
