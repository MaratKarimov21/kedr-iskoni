import { Line } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { damp } from 'maath/easing';
import { useEffect, useMemo, useRef } from 'react';
import type { MutableRefObject } from 'react';
import * as THREE from 'three';
import type {
  CompiledHouseAssembly,
  HouseBlueprint,
  HouseVisualConfig,
  RoofPlaneSpec,
  Vec2,
} from '../../contracts';
import { playWoodClickSound } from '../../engine/audio';
import { compileHouseGeometry, pointInPolygonXZ } from '../../engine/geometry';
import {
  GlobalSeasonalUniforms,
  defaultHouseMaterialProvider,
  triggerCraftsmanshipScannerWave,
} from '../../engine/materials';
import { MILESTONE_ASSEMBLY_TARGETS, useSceneStore } from '../../store';

export type HouseCutawayMode = 'EXTERIOR' | 'FLOORPLAN_F2' | 'FLOORPLAN_F1';

export interface ParametricHouseProps {
  readonly blueprint: HouseBlueprint;
  readonly config: HouseVisualConfig;
  readonly cutawayMode: HouseCutawayMode;
  /**
   * Controls how `compiled.assemblyUniform.value` is driven each frame:
   * - `'showcase'`: `7.0` in overview/floorplan/POV, or damped toward `MILESTONE_ASSEMBLY_TARGETS[activeMilestoneStage]`
   *   when actively inspecting THIS house in `HOUSE_EXTERIOR`.
   * - `'external'`: driven imperatively from `externalAssemblyRef` (Plot #4 live assembly).
   */
  readonly assemblyDriver?: 'showcase' | 'external';
  readonly isInspectedInExterior?: boolean;
  readonly initialAssemblyProgress?: number;
  readonly externalAssemblyRef?: MutableRefObject<number>;
  readonly onCompiledChange?: (compiled: CompiledHouseAssembly | null) => void;
}

const CUTAWAY_LIFT_F2_Y = 5.5;
const CUTAWAY_LIFT_F1_Y = 5.8;
const CUTAWAY_HIDE_THRESHOLD_Y = 4.6;

type Segment3D = readonly [
  readonly [number, number, number],
  readonly [number, number, number],
];

/** Computes signed 2D polygon area in `(x, -z)` right-handed ground plane to determine winding. */
function computeSignedAreaXNegZ(poly: readonly Vec2[]): number {
  let sum = 0;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % n]!;
    sum += a[0] * -b[1] - b[0] * -a[1];
  }
  return sum * 0.5;
}

/**
 * Extracts clean exterior roof-eave overhang projection segments at `Y = 0.06`
 * while filtering out internal ridge/valley overlap seams using `pointInPolygonXZ`.
 */
function computeExteriorRoofEaveSegments(
  roofPlanes: readonly RoofPlaneSpec[],
  elevationY = 0.06,
): Segment3D[] {
  const segments: Segment3D[] = [];
  const stepSizeM = 0.28;
  const probeOffsetM = 0.045;

  roofPlanes.forEach((plane, planeIdx) => {
    const poly = plane.footprintPolygon;
    const n = poly.length;
    if (n < 3) return;

    const isCCWInXNegZ = computeSignedAreaXNegZ(poly) >= 0;

    for (let i = 0; i < n; i++) {
      const p0 = poly[i]!;
      const p1 = poly[(i + 1) % n]!;
      const dx = p1[0] - p0[0];
      const dz = p1[1] - p0[1];
      const len = Math.hypot(dx, dz);
      if (len < 0.05) continue;

      const ux = dx / len;
      const uz = dz / len;
      // Outward horizontal normal in XZ
      const outX = isCCWInXNegZ ? -uz : uz;
      const outZ = isCCWInXNegZ ? ux : -ux;

      const subdivisions = Math.max(1, Math.ceil(len / stepSizeM));
      let runStartT: number | null = null;

      for (let s = 0; s <= subdivisions; s++) {
        let isOuterSub = false;
        if (s < subdivisions) {
          const tMid = (s + 0.5) / subdivisions;
          const probeX = p0[0] + dx * tMid + outX * probeOffsetM;
          const probeZ = p0[1] + dz * tMid + outZ * probeOffsetM;

          let coveredByOtherPlane = false;
          for (let j = 0; j < roofPlanes.length; j++) {
            if (j === planeIdx) continue;
            if (pointInPolygonXZ(probeX, probeZ, roofPlanes[j]!.footprintPolygon)) {
              coveredByOtherPlane = true;
              break;
            }
          }
          isOuterSub = !coveredByOtherPlane;
        }

        if (isOuterSub && runStartT === null) {
          runStartT = s / subdivisions;
        } else if (!isOuterSub && runStartT !== null) {
          const runEndT = s / subdivisions;
          segments.push([
            [p0[0] + dx * runStartT, elevationY, p0[1] + dz * runStartT],
            [p0[0] + dx * runEndT, elevationY, p0[1] + dz * runEndT],
          ]);
          runStartT = null;
        }
      }
    }
  });

  return segments;
}

/** Computes the 4 main heated building corners from `blueprint.foundation.mainFootprint`. */
function computeMainBuildingCorners(footprint: readonly Vec2[]): readonly Vec2[] {
  if (footprint.length === 0) {
    return [
      [-4.5, -4.0],
      [4.5, -4.0],
      [4.5, 4.0],
      [-4.5, 4.0],
    ];
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of footprint) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return [
    [minX, minZ],
    [maxX, minZ],
    [maxX, maxZ],
    [minX, maxZ],
  ];
}

/**
 * Compiles a `HouseBlueprint` + `HouseVisualConfig` into hierarchical 3D timber/CLT geometry
 * and drives the "Swiss Watch" Dollhouse roof/floor disassembly, section caps, lift guide lines,
 * golden craftsmanship scanner wave, and GPU stage-by-stage assembly uniform.
 */
export function ParametricHouse({
  blueprint,
  config,
  cutawayMode,
  assemblyDriver = 'showcase',
  isInspectedInExterior = false,
  initialAssemblyProgress = 7.0,
  externalAssemblyRef,
  onCompiledChange,
}: ParametricHouseProps) {
  const hostGroupRef = useRef<THREE.Group>(null);
  const compiledRef = useRef<CompiledHouseAssembly | null>(null);
  const interiorPointLightsRef = useRef<THREE.PointLight[]>([]);
  const onCompiledChangeRef = useRef(onCompiledChange);
  onCompiledChangeRef.current = onCompiledChange;

  // Preserve current assembly & Swiss-watch lift offsets seamlessly across material/wall recompiles
  const latestAssemblyValueRef = useRef<number>(
    externalAssemblyRef ? externalAssemblyRef.current : initialAssemblyProgress,
  );
  const liftStateRef = useRef({
    upperRoofY: 0,
    lowerRoofY: 0,
    gableY: 0,
    floor2Y: 0,
  });

  // Trigger golden "Wave of Craftsmanship" scanner + tactile cedar click when wallSystem changes after mount
  const prevWallSystemRef = useRef(config.wallSystem);
  useEffect(() => {
    if (prevWallSystemRef.current !== config.wallSystem) {
      prevWallSystemRef.current = config.wallSystem;
      triggerCraftsmanshipScannerWave();
      playWoodClickSound();
    }
  }, [config.wallSystem]);

  // StrictMode-safe imperative compilation & guaranteed GPU disposal on recompile/unmount
  useEffect(() => {
    const host = hostGroupRef.current;
    if (!host) return;

    const currentAssembly = externalAssemblyRef
      ? externalAssemblyRef.current
      : latestAssemblyValueRef.current;

    const compiled = compileHouseGeometry(blueprint, config, {
      materialProvider: defaultHouseMaterialProvider,
      initialAssemblyProgress: currentAssembly,
    });

    // Apply current Swiss-watch lift positions immediately so recompiling in floorplan mode never flashes
    const lift = liftStateRef.current;
    compiled.gableUpperWalls.position.y = lift.gableY;
    compiled.gableUpperWalls.visible = lift.gableY <= CUTAWAY_HIDE_THRESHOLD_Y;

    compiled.floor2.position.y = lift.floor2Y;
    compiled.floor2.visible = lift.floor2Y <= CUTAWAY_HIDE_THRESHOLD_Y;

    compiled.floor2SectionCaps.position.y = lift.floor2Y;

    for (const child of compiled.roof.children) {
      const layer = child.userData.belongsToFloorLayer === 1 ? 1 : 2;
      const y = layer === 1 ? lift.lowerRoofY : lift.upperRoofY;
      child.position.y = y;
      child.visible = y <= CUTAWAY_HIDE_THRESHOLD_Y;
    }

    // Collect & immediately cull interior PointLights so non-selected houses never add GPU lighting cost
    const pointLights: THREE.PointLight[] = [];
    for (const child of compiled.interiorLights.children) {
      if (child instanceof THREE.PointLight) {
        child.visible = false;
        pointLights.push(child);
      }
    }
    interiorPointLightsRef.current = pointLights;

    host.add(compiled.root);
    compiledRef.current = compiled;
    onCompiledChangeRef.current?.(compiled);

    return () => {
      host.remove(compiled.root);
      interiorPointLightsRef.current = [];
      if (compiledRef.current === compiled) {
        compiledRef.current = null;
      }
      onCompiledChangeRef.current?.(null);
      compiled.dispose();
    };
  }, [blueprint, config, externalAssemblyRef]);

  // Normalize cutaway mode for 1-story houses (e.g. Begonia or 1-story custom builds)
  const effectiveCutaway: HouseCutawayMode =
    cutawayMode === 'FLOORPLAN_F2' && blueprint.specs.floors === 1
      ? 'FLOORPLAN_F1'
      : cutawayMode;

  useFrame((_, delta) => {
    const compiled = compiledRef.current;
    if (!compiled) return;

    const dt = Math.min(Math.max(delta, 0), 0.1);

    // 1. Update GPU stage-by-stage assembly uniform
    if (assemblyDriver === 'external' && externalAssemblyRef) {
      compiled.assemblyUniform.value = externalAssemblyRef.current;
      latestAssemblyValueRef.current = externalAssemblyRef.current;
    } else {
      const milestoneStage = useSceneStore.getState().activeMilestoneStage;
      const targetAssembly =
        effectiveCutaway === 'EXTERIOR' && isInspectedInExterior
          ? MILESTONE_ASSEMBLY_TARGETS[milestoneStage]
          : 7.0;

      if (Math.abs(compiled.assemblyUniform.value - targetAssembly) > 0.002) {
        damp(compiled.assemblyUniform, 'value', targetAssembly, 0.32, dt);
      } else {
        compiled.assemblyUniform.value = targetAssembly;
      }
      latestAssemblyValueRef.current = compiled.assemblyUniform.value;
    }

    // 2. "Swiss Watch" Hierarchical Roof & Floor Disassembly
    const targetUpperRoofY =
      effectiveCutaway === 'FLOORPLAN_F1'
        ? CUTAWAY_LIFT_F1_Y
        : effectiveCutaway === 'FLOORPLAN_F2'
          ? CUTAWAY_LIFT_F2_Y
          : 0;

    const targetLowerRoofY = effectiveCutaway === 'FLOORPLAN_F1' ? CUTAWAY_LIFT_F1_Y : 0;

    const targetGableY =
      effectiveCutaway === 'FLOORPLAN_F1'
        ? CUTAWAY_LIFT_F1_Y
        : effectiveCutaway === 'FLOORPLAN_F2'
          ? CUTAWAY_LIFT_F2_Y
          : 0;

    const targetFloor2Y = effectiveCutaway === 'FLOORPLAN_F1' ? CUTAWAY_LIFT_F1_Y : 0;

    // Staggered mechanical damping: roof lifts slightly ahead on open, seats last on close
    const isOpening = targetUpperRoofY > 0;
    const roofSmooth = isOpening ? 0.28 : 0.38;
    const gableSmooth = 0.33;
    const floor2Smooth = isOpening ? 0.37 : 0.28;

    const lift = liftStateRef.current;
    damp(lift, 'upperRoofY', targetUpperRoofY, roofSmooth, dt);
    damp(lift, 'lowerRoofY', targetLowerRoofY, roofSmooth, dt);
    damp(lift, 'gableY', targetGableY, gableSmooth, dt);
    damp(lift, 'floor2Y', targetFloor2Y, floor2Smooth, dt);

    if (Math.abs(lift.upperRoofY - targetUpperRoofY) < 0.002) lift.upperRoofY = targetUpperRoofY;
    if (Math.abs(lift.lowerRoofY - targetLowerRoofY) < 0.002) lift.lowerRoofY = targetLowerRoofY;
    if (Math.abs(lift.gableY - targetGableY) < 0.002) lift.gableY = targetGableY;
    if (Math.abs(lift.floor2Y - targetFloor2Y) < 0.002) lift.floor2Y = targetFloor2Y;

    // Apply to tagged roof sub-groups (`belongsToFloorLayer === 1` vs `2`)
    for (const child of compiled.roof.children) {
      const isLayer1 = child.userData.belongsToFloorLayer === 1;
      const nextY = isLayer1 ? lift.lowerRoofY : lift.upperRoofY;
      child.position.y = nextY;
      child.visible = nextY <= CUTAWAY_HIDE_THRESHOLD_Y;
    }

    // Apply to upper gable triangles
    compiled.gableUpperWalls.position.y = lift.gableY;
    compiled.gableUpperWalls.visible = lift.gableY <= CUTAWAY_HIDE_THRESHOLD_Y;

    // Apply to Floor 2 assembly
    compiled.floor2.position.y = lift.floor2Y;
    compiled.floor2.visible = lift.floor2Y <= CUTAWAY_HIDE_THRESHOLD_Y;

    // Section caps visibility & elevation
    compiled.floor2SectionCaps.position.y = lift.floor2Y;
    if (effectiveCutaway === 'FLOORPLAN_F2' && blueprint.specs.floors > 1) {
      compiled.floor2SectionCaps.visible = lift.upperRoofY > 0.06 || lift.gableY > 0.06;
    } else if (effectiveCutaway === 'FLOORPLAN_F1' && blueprint.specs.floors > 1) {
      compiled.floor2SectionCaps.visible =
        lift.floor2Y > 0.06 && lift.floor2Y <= CUTAWAY_HIDE_THRESHOLD_Y;
    } else {
      compiled.floor2SectionCaps.visible = false;
    }

    if (effectiveCutaway === 'FLOORPLAN_F1') {
      const clearance = blueprint.specs.floors > 1 ? lift.floor2Y : lift.upperRoofY;
      compiled.floor1SectionCaps.visible = clearance > 0.06;
    } else {
      compiled.floor1SectionCaps.visible = false;
    }

    // Keep interiorLights group visible so constant NUM_POINT_LIGHTS=2 never triggers shader recompiles;
    // hide emissive ceiling lamp discs during cutaway or before Plot #4 walls enclose (stage >= 3.2).
    const state = useSceneStore.getState();
    const isAssemblyLit =
      assemblyDriver !== 'external' || compiled.assemblyUniform.value >= 3.2;
    compiled.interiorLights.visible = true;

    const ceilingFixtures = compiled.interiorLights.getObjectByName('interior_ceiling_fixtures');
    if (ceilingFixtures) {
      ceilingFixtures.visible = effectiveCutaway === 'EXTERIOR' && isAssemblyLit;
    }

    // Smart Interior Light Culling with constant NUM_POINT_LIGHTS=2 invariant across all modes:
    // Non-selected houses disable all PointLights; the focused house enables exactly 2 priority PointLights
    // (1 on low quality), scaling intensity smoothly to 0 before Plot #4 walls enclose (zero shader recompiles!).
    const isFocusedHouse =
      assemblyDriver === 'external'
        ? state.mode === 'CUSTOM_PLOT_BUILDER' ||
          state.mode === 'CUSTOM_PLOT_FLOORPLAN_F1' ||
          state.mode === 'CUSTOM_PLOT_FLOORPLAN_F2' ||
          (state.mode === 'HOUSE_POV' && state.selectedHouseId === null)
        : state.mode !== 'STREET_OVERVIEW' && state.selectedHouseId === blueprint.id;

    const lights = interiorPointLightsRef.current;
    if (lights.length > 0) {
      if (!isFocusedHouse) {
        for (let i = 0; i < lights.length; i++) {
          lights[i]!.visible = false;
        }
      } else {
        const isInteriorInspect =
          effectiveCutaway !== 'EXTERIOR' || state.mode === 'HOUSE_POV';
        const maxActiveLights = state.qualityTier === 'low' ? 1 : 2;
        const glowFactor = !isAssemblyLit
          ? 0
          : isInteriorInspect
            ? 0.96
            : 0.34 + 0.80 * GlobalSeasonalUniforms.uInteriorGlow.value;

        // First pass: prioritize lights on the active floor during floorplan/POV inspection
        let enabledCount = 0;
        for (let pass = 0; pass < 2; pass++) {
          for (let i = 0; i < lights.length; i++) {
            const light = lights[i]!;
            const onPreferredFloor =
              !isInteriorInspect || light.userData.floorLevel === state.activeFloorView;
            if ((pass === 0 && !onPreferredFloor) || (pass === 1 && onPreferredFloor)) {
              continue;
            }
            if (enabledCount < maxActiveLights) {
              const baseIntensity =
                typeof light.userData.baseIntensity === 'number'
                  ? light.userData.baseIntensity
                  : 2.6;
              light.visible = true;
              light.intensity = baseIntensity * glowFactor;
              enabledCount++;
            } else {
              light.visible = false;
            }
          }
        }
      }
    }
  });

  // Precompute 4 vertical corner lift guide lines & exterior roof-eave overhang projection at Y = 0.06
  const buildingCorners = useMemo(
    () => computeMainBuildingCorners(blueprint.foundation.mainFootprint),
    [blueprint.foundation.mainFootprint],
  );

  const roofEaveSegments = useMemo(
    () => computeExteriorRoofEaveSegments(blueprint.roof, 0.06),
    [blueprint.roof],
  );

  const showFloorplanGuides = effectiveCutaway !== 'EXTERIOR';

  return (
    <group name={`parametric-house-${blueprint.id}`}>
      <group ref={hostGroupRef} />

      {showFloorplanGuides && (
        <group name="dollhouse-architectural-guides">
          {/* 4 ultra-thin vertical dashed architectural lift guide lines at building corners */}
          {buildingCorners.map(([cx, cz], idx) => (
            <group key={idx}>
              <Line
                points={[
                  [cx, 0.06, cz],
                  [cx, 5.35, cz],
                ]}
                color="#F2ECE1"
                lineWidth={1.0}
                dashed
                dashSize={0.22}
                gapSize={0.16}
                transparent
                opacity={0.34}
              />
              {/* Subtle architectural corner crosshair tick at ground Y = 0.06 */}
              <Line
                points={[
                  [cx - 0.24, 0.062, cz],
                  [cx + 0.24, 0.062, cz],
                ]}
                color="#EDA958"
                lineWidth={1.2}
                transparent
                opacity={0.55}
              />
              <Line
                points={[
                  [cx, 0.062, cz - 0.24],
                  [cx, 0.062, cz + 0.24],
                ]}
                color="#EDA958"
                lineWidth={1.2}
                transparent
                opacity={0.55}
              />
            </group>
          ))}

          {/* Subtle amber/cream dashed roof-eave overhang projection outline on ground (Y = 0.06) */}
          {roofEaveSegments.map((seg, idx) => (
            <Line
              key={idx}
              points={seg}
              color="#EDA958"
              lineWidth={1.35}
              dashed
              dashSize={0.32}
              gapSize={0.2}
              transparent
              opacity={0.48}
            />
          ))}
        </group>
      )}
    </group>
  );
}
