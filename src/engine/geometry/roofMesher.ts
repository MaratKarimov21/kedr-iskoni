import * as THREE from 'three';
import { addTerraceAwning } from './terraceAwning';
import type {
  ColumnSpec,
  FloorLevel,
  FloorSpec,
  HouseBlueprint,
  HouseMaterialRole,
  HouseVisualConfig,
  RoofPlaneSpec,
  Vec2,
  Vec3,
  WallSpec,
} from '@/contracts';
import { ASSEMBLY_STAGES } from './assemblyShaderHook';
import {
  clipLineToPolygonXZ,
  ensurePolygonCCW,
  evaluateRoofHeightAt,
  evaluateSingleRoofPlaneY,
  getWallSystemMetrics,
  MeshBatcher,
  offsetPolygonXZ,
  pointInPolygonXZ,
  polygonCentroid,
  triangulatePolygonXZ,
} from './geometryUtils';
import { getOpeningProfile } from './wallMesher';

const INV_SQRT2 = Math.SQRT1_2;

export interface BuildRoofContext {
  readonly blueprint: HouseBlueprint;
  readonly config: HouseVisualConfig;
  readonly roofGroup: THREE.Group;
  readonly getMaterial: (role: HouseMaterialRole) => THREE.Material;
  readonly depthMaterial: THREE.MeshDepthMaterial;
  readonly ownedGeometries: THREE.BufferGeometry[];
}

interface ExteriorCornerAnchor {
  readonly x: number;
  readonly z: number;
  readonly halfThickness: number;
}

interface ExteriorWallRecord {
  readonly wall: WallSpec;
  readonly floor: FloorSpec;
  readonly halfThickness: number;
  readonly length: number;
  readonly tx: number;
  readonly tz: number;
  readonly nx: number;
  readonly nz: number;
  readonly effectivePererubStart: boolean;
  readonly effectivePererubEnd: boolean;
  readonly startPererubMinY: number;
  readonly endPererubMinY: number;
  readonly maxTopY: number;
}

interface OrientedRectXZ {
  readonly cx: number;
  readonly cz: number;
  readonly ux: number;
  readonly uz: number;
  readonly halfU: number;
  readonly halfV: number;
  readonly yMin: number;
  readonly yMax: number;
  readonly kind:
    | 'wall'
    | 'pererub'
    | 'white_cap'
    | 'opening'
    | 'column'
    | 'railing'
    | 'steps'
    | 'bracket';
}

interface PlinthPolyObstacle {
  readonly poly: readonly Vec2[];
  readonly yMin: number;
  readonly yMax: number;
  readonly kind: 'plinth' | 'drip_flashing' | 'terrace_plinth' | 'terrace_deck';
}

interface InwardWallHit {
  readonly record: ExteriorWallRecord;
  readonly distToCenterline: number;
  readonly distToOuterFace: number;
  readonly sAlongWall: number;
}

interface RoofCompilationHelpers {
  readonly exteriorCorners: readonly ExteriorCornerAnchor[];
  readonly exteriorWalls: readonly WallSpec[];
  readonly exteriorWallRecords: readonly ExteriorWallRecord[];
  readonly structuralWallRecords: readonly ExteriorWallRecord[];
  readonly facadeObstacles: OrientedRectXZ[];
  readonly plinthPolygons: readonly PlinthPolyObstacle[];
  readonly floor1Columns: readonly ColumnSpec[];
  readonly floor1ElevationY: number;
  readonly placedDownspouts: Vec2[];
}

/**
 * Compiles every `RoofPlaneSpec` into its own tagged sub-group (`userData.belongsToFloorLayer`)
 * with watertight valley/hip seams, sloped cladding, 3D fascia/bargeboards & rake wind flashing,
 * peaked V-ridge caps, clean wall-abutment flashing, anchored eave gutters & collector-hopper
 * downspouts, exterior gable purlin brackets + central ridge purlins, closed porch gable tympanums
 * & column header beams, and roof-flashed chimney stack.
 */
export function buildRoofAssembly(ctx: BuildRoofContext): void {
  const { blueprint, config, roofGroup, getMaterial, depthMaterial, ownedGeometries } = ctx;

  const soffitRole: HouseMaterialRole = blueprint.architecturalStyle.hasWhiteSoffits
    ? 'white_accent'
    : 'soffit_wood';
  const fasciaRole: HouseMaterialRole =
    blueprint.architecturalStyle.hasWhiteSoffits &&
    (config.trimColor === 'white_ral9003' || config.trimColor === 'chocolate_ears')
      ? 'white_accent'
      : blueprint.architecturalStyle.hasWhiteSoffits
        ? 'trim'
        : 'soffit_wood';

  const helpers = buildRoofCompilationHelpers(blueprint, config);
  const planeCount = Math.max(1, blueprint.roof.length);

  // Create one MeshBatcher per RoofPlaneSpec so porch gable tympanums & header beams
  // attach cleanly into their own roof plane's layer group without adding extra scene groups!
  const planeBatchers = blueprint.roof.map(() => new MeshBatcher());

  // Share one canonical timber-release batcher per floor layer (for `facade_timber` & `end_grain_timber`
  // stepped gable beams) to keep draw calls minimal (<= 60 meshes) while preserving exact Dollhouse layers!
  const layerTimberBatcher = new Map<FloorLevel, MeshBatcher>();
  blueprint.roof.forEach((plane, idx) => {
    const layer: FloorLevel = plane.belongsToFloorLayer ?? 2;
    if (!layerTimberBatcher.has(layer)) {
      layerTimberBatcher.set(layer, planeBatchers[idx]!);
    }
  });

  blueprint.roof.forEach((plane, planeIdx) => {
    const layer: FloorLevel = plane.belongsToFloorLayer ?? 2;
    compileSingleRoofPlane(
      planeBatchers[planeIdx]!,
      layerTimberBatcher.get(layer) ?? planeBatchers[planeIdx]!,
      plane,
      blueprint,
      config,
      soffitRole,
      fasciaRole,
      planeIdx / planeCount,
      helpers,
    );
  });

  // Automatically close freestanding cross-gable porch tympanums (Begonia/Junko) &
  // emit horizontal column header beams for freestanding porch & terrace canopies
  emitPorchGableTympanumsAndHeaders(
    planeBatchers,
    blueprint,
    config,
    soffitRole,
    fasciaRole,
    helpers,
  );

  // Share the porch's metal batch and its floor-1 cutaway animation.
  const awningLayer = blueprint.roof.findIndex((plane) => plane.id === 'acacia-roof-canopy-porch');
  if (awningLayer >= 0) addTerraceAwning(planeBatchers[awningLayer]!);

  blueprint.roof.forEach((plane, planeIdx) => {
    const subGroup = new THREE.Group();
    subGroup.name = `roof_plane_${plane.id}`;
    subGroup.userData.belongsToFloorLayer = plane.belongsToFloorLayer ?? 2;
    subGroup.userData.roofPlaneId = plane.id;

    const geos = planeBatchers[planeIdx]!.flushToGroup(
      subGroup,
      getMaterial,
      depthMaterial,
      `roof_${plane.id}`,
      true,
      true,
    );
    ownedGeometries.push(...geos);
    roofGroup.add(subGroup);
  });

  // Optional chimney stack (e.g. Acacia fireplace / Junko sauna flue)
  if (blueprint.architecturalStyle.hasChimney) {
    const chimneyGroup = new THREE.Group();
    chimneyGroup.name = 'roof_chimney';

    const chimneyBatcher = new MeshBatcher();
    const chimneyLayer = emitChimney(chimneyBatcher, blueprint);
    chimneyGroup.userData.belongsToFloorLayer = chimneyLayer;

    const geos = chimneyBatcher.flushToGroup(
      chimneyGroup,
      getMaterial,
      depthMaterial,
      'roof_chimney',
      true,
      true,
    );
    ownedGeometries.push(...geos);
    roofGroup.add(chimneyGroup);
  }
}

function buildRoofCompilationHelpers(
  blueprint: HouseBlueprint,
  config: HouseVisualConfig,
): RoofCompilationHelpers {
  const metrics = getWallSystemMetrics(config.wallSystem);
  const isClt = metrics.constructionMode === 'clt_panels';
  const pererubExt = isClt ? 0 : metrics.pererubLengthM;
  const usesWhitePlank = !isClt && blueprint.architecturalStyle.cornerCapMode === 'white_plank';
  const floor1 = blueprint.floors[0];
  const floor1ElevationY = floor1?.elevationY ?? blueprint.foundation.heightAboveGround;
  const floor1Columns = floor1?.columns ?? [];

  const exteriorWalls: WallSpec[] = [];
  const exteriorWallRecords: ExteriorWallRecord[] = [];
  const structuralWallRecords: ExteriorWallRecord[] = [];
  const facadeObstacles: OrientedRectXZ[] = [];

  const isEndpointCollinear = (
    wall: WallSpec,
    pt: Vec2,
    tx: number,
    tz: number,
    floorWalls: readonly WallSpec[],
  ): boolean => {
    for (const other of floorWalls) {
      if (other.id === wall.id) continue;
      if (other.role !== 'exterior' && other.role !== 'load_bearing') continue;
      const nearStart = Math.hypot(other.start[0] - pt[0], other.start[1] - pt[1]) < 0.06;
      const nearEnd = Math.hypot(other.end[0] - pt[0], other.end[1] - pt[1]) < 0.06;
      if (!nearStart && !nearEnd) continue;
      const odx = other.end[0] - other.start[0];
      const odz = other.end[1] - other.start[1];
      const olen = Math.hypot(odx, odz) || 1;
      if (Math.abs((odx / olen) * tx + (odz / olen) * tz) > 0.96) {
        return true;
      }
    }
    return false;
  };

  const computeLowerRoofTailClipY = (
    floor: FloorSpec,
    px: number,
    pz: number,
    plateY: number,
  ): number => {
    if (floor.level < 2) return floor.elevationY;
    let clipY = floor.elevationY;
    for (const plane of blueprint.roof) {
      if ((plane.belongsToFloorLayer ?? 2) >= floor.level) continue;
      if (pointInPolygonXZ(px, pz, plane.footprintPolygon, 0.02)) {
        const yLower = evaluateSingleRoofPlaneY(plane, px, pz);
        if (yLower > clipY + 0.02 && yLower < plateY - 0.02) {
          clipY = yLower;
        }
      }
    }
    return clipY;
  };

  for (const floor of blueprint.floors) {
    const hasSlab = floor.slabPolygon.length >= 3;
    const plateY = floor.elevationY + floor.wallHeight;

    for (const wall of floor.walls) {
      if (wall.role !== 'exterior' && wall.role !== 'load_bearing') continue;
      const dx = wall.end[0] - wall.start[0];
      const dz = wall.end[1] - wall.start[1];
      const length = Math.hypot(dx, dz);
      if (length <= 1e-4) continue;
      const tx = dx / length;
      const tz = dz / length;
      const nx = -tz;
      const nz = tx;
      const halfThickness = (wall.thicknessOverride ?? metrics.thicknessM) * 0.5;

      const startTailX = wall.start[0] - tx * 0.14;
      const startTailZ = wall.start[1] - tz * 0.14;
      const endTailX = wall.end[0] + tx * 0.14;
      const endTailZ = wall.end[1] + tz * 0.14;

      const effectivePererubStart =
        !isClt &&
        Boolean(wall.pererubStart) &&
        (!hasSlab || !pointInPolygonXZ(startTailX, startTailZ, floor.slabPolygon, 0.02)) &&
        !isEndpointCollinear(wall, wall.start, tx, tz, floor.walls);
      const effectivePererubEnd =
        !isClt &&
        Boolean(wall.pererubEnd) &&
        (!hasSlab || !pointInPolygonXZ(endTailX, endTailZ, floor.slabPolygon, 0.02)) &&
        !isEndpointCollinear(wall, wall.end, tx, tz, floor.walls);

      const startPererubMinY = effectivePererubStart
        ? computeLowerRoofTailClipY(
            floor,
            wall.start[0] - tx * pererubExt * 0.65,
            wall.start[1] - tz * pererubExt * 0.65,
            plateY,
          )
        : floor.elevationY;
      const endPererubMinY = effectivePererubEnd
        ? computeLowerRoofTailClipY(
            floor,
            wall.end[0] + tx * pererubExt * 0.65,
            wall.end[1] + tz * pererubExt * 0.65,
            plateY,
          )
        : floor.elevationY;

      let maxTopY = wall.maxTopY !== undefined ? Math.min(plateY, wall.maxTopY) : plateY;
      if (wall.extendsToRoof) {
        let bestY = plateY;
        for (const t of [0, 0.25, 0.5, 0.75, 1]) {
          const sx = wall.start[0] + dx * t;
          const sz = wall.start[1] + dz * t;
          const ry = evaluateRoofHeightAt(
            sx,
            sz,
            blueprint.roof,
            floor.level === 1 && blueprint.specs.floors > 1 ? 1 : undefined,
            0.15,
          );
          if (ry !== null && ry > bestY) bestY = ry;
        }
        maxTopY = wall.maxTopY !== undefined ? Math.min(bestY, wall.maxTopY) : bestY;
      }

      const record: ExteriorWallRecord = {
        wall,
        floor,
        halfThickness,
        length,
        tx,
        tz,
        nx,
        nz,
        effectivePererubStart,
        effectivePererubEnd,
        startPererubMinY,
        endPererubMinY,
        maxTopY,
      };
      structuralWallRecords.push(record);
      if (wall.role === 'exterior') {
        exteriorWalls.push(wall);
        exteriorWallRecords.push(record);
      }

      // Main wall obstacle rect (include halfThickness corner wrap at non-pererub exterior ends)
      const sObs0 = wall.role === 'exterior' ? -halfThickness : 0;
      const sObs1 = wall.role === 'exterior' ? length + halfThickness : length;
      const sMid = (sObs0 + sObs1) * 0.5;
      facadeObstacles.push({
        cx: wall.start[0] + tx * sMid,
        cz: wall.start[1] + tz * sMid,
        ux: tx,
        uz: tz,
        halfU: (sObs1 - sObs0) * 0.5,
        halfV: halfThickness,
        yMin: floor.elevationY,
        yMax: maxTopY,
        kind: 'wall',
      });

      // Active pererub tails & white corner planks
      if (effectivePererubStart && pererubExt > 0) {
        const tailMid = -pererubExt * 0.5;
        facadeObstacles.push({
          cx: wall.start[0] + tx * tailMid,
          cz: wall.start[1] + tz * tailMid,
          ux: tx,
          uz: tz,
          halfU: pererubExt * 0.5,
          halfV: halfThickness,
          yMin: startPererubMinY,
          yMax: maxTopY,
          kind: 'pererub',
        });
        if (usesWhitePlank) {
          const capS = -pererubExt - 0.015;
          facadeObstacles.push({
            cx: wall.start[0] + tx * capS,
            cz: wall.start[1] + tz * capS,
            ux: tx,
            uz: tz,
            halfU: 0.014,
            halfV: halfThickness + 0.012,
            yMin: startPererubMinY,
            yMax: maxTopY,
            kind: 'white_cap',
          });
        }
      }
      if (effectivePererubEnd && pererubExt > 0) {
        const tailMid = length + pererubExt * 0.5;
        facadeObstacles.push({
          cx: wall.start[0] + tx * tailMid,
          cz: wall.start[1] + tz * tailMid,
          ux: tx,
          uz: tz,
          halfU: pererubExt * 0.5,
          halfV: halfThickness,
          yMin: endPererubMinY,
          yMax: maxTopY,
          kind: 'pererub',
        });
        if (usesWhitePlank) {
          const capS = length + pererubExt + 0.015;
          facadeObstacles.push({
            cx: wall.start[0] + tx * capS,
            cz: wall.start[1] + tz * capS,
            ux: tx,
            uz: tz,
            halfU: 0.014,
            halfV: halfThickness + 0.012,
            yMin: endPererubMinY,
            yMax: maxTopY,
            kind: 'white_cap',
          });
        }
      }

      // Exterior window/door openings including casings & exterior drip sills
      if (wall.role === 'exterior' && wall.openings.length > 0) {
        for (const op of wall.openings) {
          const profile = getOpeningProfile(op, floor.elevationY);
          const casingStyle = op.casingStyle ?? blueprint.architecturalStyle.defaultCasingStyle;
          const casingPad =
            casingStyle === 'eared_dark' ? 0.275 : casingStyle === 'minimal_modern' ? 0.075 : 0.105;
          const opMid = (profile.s0 + profile.s1) * 0.5;
          facadeObstacles.push({
            cx: wall.start[0] + tx * opMid,
            cz: wall.start[1] + tz * opMid,
            ux: tx,
            uz: tz,
            halfU: (profile.s1 - profile.s0) * 0.5 + casingPad,
            halfV: halfThickness + 0.082,
            yMin: profile.yBot - (casingStyle === 'eared_dark' ? 0.21 : 0.13),
            yMax: profile.maxTopY + (casingStyle === 'eared_dark' ? 0.18 : 0.11),
            kind: 'opening',
          });
        }
      }
    }

    // Columns & exterior railings as obstacles
    for (const col of floor.columns) {
      const baseY = floor.elevationY + (col.baseY ?? 0);
      facadeObstacles.push({
        cx: col.position[0],
        cz: col.position[1],
        ux: 1,
        uz: 0,
        halfU: col.sectionSize * 0.5,
        halfV: col.sectionSize * 0.5,
        yMin: baseY,
        yMax: baseY + col.height,
        kind: 'column',
      });
    }
    for (const rail of floor.railings) {
      if (rail.isInterior) continue;
      const rdx = rail.end[0] - rail.start[0];
      const rdz = rail.end[1] - rail.start[1];
      const rLen = Math.hypot(rdx, rdz);
      if (rLen < 0.05) continue;
      facadeObstacles.push({
        cx: (rail.start[0] + rail.end[0]) * 0.5,
        cz: (rail.start[1] + rail.end[1]) * 0.5,
        ux: rdx / rLen,
        uz: rdz / rLen,
        halfU: rLen * 0.5 + 0.04,
        halfV: 0.045,
        yMin: floor.elevationY,
        yMax: floor.elevationY + rail.height + 0.04,
        kind: 'railing',
      });
    }
  }

  // Entry steps (including stone cheek walls of width 0.088m on each side per foundationMesher.ts!)
  const defaultTopY = Math.max(0.12, blueprint.foundation.heightAboveGround);
  for (const step of blueprint.foundation.entrySteps) {
    const cosR = Math.cos(step.rotationY);
    const sinR = Math.sin(step.rotationY);
    const outStepX = sinR;
    const outStepZ = cosR;
    const rightStepX = cosR;
    const rightStepZ = -sinR;
    const totalW = step.width + 2 * 0.088;
    const totalD = step.depth + 0.024;
    const topY = Math.max(0.12, step.topElevationY ?? defaultTopY) + 0.03;
    facadeObstacles.push({
      cx: step.origin[0] + outStepX * (totalD * 0.5),
      cz: step.origin[1] + outStepZ * (totalD * 0.5),
      ux: rightStepX,
      uz: rightStepZ,
      halfU: totalW * 0.5,
      halfV: totalD * 0.5,
      yMin: -0.14,
      yMax: topY,
      kind: 'steps',
    });
  }

  // Exact stone plinth, drip flashing, terrace stone socle, and terrace deck polygon obstacles
  // matching foundationMesher.ts to the millimeter!
  const plinthPolygons: PlinthPolyObstacle[] = [];
  const mainPolyCCW = ensurePolygonCCW(blueprint.foundation.mainFootprint);
  const fh = Math.max(0.15, blueprint.foundation.heightAboveGround);
  const plinthCoreTopY = Math.max(0.08, fh - 0.064);
  if (mainPolyCCW.length >= 3) {
    if (config.foundationType === 'pile_grillage') {
      plinthPolygons.push({
        poly: offsetPolygonXZ(mainPolyCCW, 0.022),
        yMin: -0.14,
        yMax: plinthCoreTopY,
        kind: 'plinth',
      });
      plinthPolygons.push({
        poly: offsetPolygonXZ(mainPolyCCW, 0.048),
        yMin: plinthCoreTopY - 0.02,
        yMax: fh,
        kind: 'drip_flashing',
      });
    } else if (config.foundationType === 'monolith_slab') {
      const splitY = Math.max(0.08, fh - 0.072);
      plinthPolygons.push({
        poly: offsetPolygonXZ(mainPolyCCW, 0.12),
        yMin: -0.16,
        yMax: splitY,
        kind: 'plinth',
      });
      plinthPolygons.push({
        poly: offsetPolygonXZ(mainPolyCCW, 0.048),
        yMin: splitY,
        yMax: fh,
        kind: 'plinth',
      });
    } else {
      plinthPolygons.push({
        poly: offsetPolygonXZ(mainPolyCCW, 0.024),
        yMin: -0.2,
        yMax: plinthCoreTopY,
        kind: 'plinth',
      });
      plinthPolygons.push({
        poly: offsetPolygonXZ(mainPolyCCW, 0.054),
        yMin: plinthCoreTopY - 0.02,
        yMax: fh,
        kind: 'drip_flashing',
      });
    }
  }

  for (const tf of blueprint.foundation.terraceFootprints) {
    const tPoly = ensurePolygonCCW(tf.polygon);
    if (tPoly.length < 3) continue;
    const deckTopY = Math.max(0.12, tf.deckElevationY - 0.002);
    const rimBotY = Math.max(0.04, deckTopY - 0.092);
    const soclePoly = offsetPolygonXZ(tPoly, -0.026);
    plinthPolygons.push({
      poly: soclePoly.length >= 3 ? soclePoly : tPoly,
      yMin: -0.14,
      yMax: rimBotY,
      kind: 'terrace_plinth',
    });
    plinthPolygons.push({
      poly: tPoly,
      yMin: rimBotY,
      yMax: deckTopY + 0.004,
      kind: 'terrace_deck',
    });
  }

  // Extract unique Floor 1 exterior wall corners (excluding collinear mid-wall joins)
  const f1ExteriorWalls = floor1?.walls.filter((w) => w.role === 'exterior') ?? [];
  const exteriorCorners: ExteriorCornerAnchor[] = [];

  const tryAddCorner = (pt: Vec2, wall: WallSpec): void => {
    for (const existing of exteriorCorners) {
      if (Math.hypot(existing.x - pt[0], existing.z - pt[1]) < 0.08) {
        return;
      }
    }
    const wdx = wall.end[0] - wall.start[0];
    const wdz = wall.end[1] - wall.start[1];
    const wlen = Math.hypot(wdx, wdz) || 1;
    const wtx = wdx / wlen;
    const wtz = wdz / wlen;

    // Reject collinear continuation joints (e.g. two aligned wall segments along one flat facade)
    for (const other of f1ExteriorWalls) {
      if (other.id === wall.id) continue;
      const nearStart = Math.hypot(other.start[0] - pt[0], other.start[1] - pt[1]) < 0.08;
      const nearEnd = Math.hypot(other.end[0] - pt[0], other.end[1] - pt[1]) < 0.08;
      if (!nearStart && !nearEnd) continue;
      const odx = other.end[0] - other.start[0];
      const odz = other.end[1] - other.start[1];
      const olen = Math.hypot(odx, odz) || 1;
      if (Math.abs((odx / olen) * wtx + (odz / olen) * wtz) > 0.96) {
        return;
      }
    }

    const halfThickness = (wall.thicknessOverride ?? metrics.thicknessM) * 0.5;
    exteriorCorners.push({ x: pt[0], z: pt[1], halfThickness });
  };

  for (const wall of f1ExteriorWalls) {
    tryAddCorner(wall.start, wall);
    tryAddCorner(wall.end, wall);
  }

  return {
    exteriorCorners,
    exteriorWalls,
    exteriorWallRecords,
    structuralWallRecords,
    facadeObstacles,
    plinthPolygons,
    floor1Columns,
    floor1ElevationY,
    placedDownspouts: [],
  };
}

/**
 * Checks whether an outward probe point `(probeX, probeZ)` just outside an edge of `currentPlane`
 * lands inside an adjacent roof plane whose elevation matches `yHere` (a ridge, valley, hip,
 * or flush eave-to-awning continuation seam).
 */
function isProbeOnAdjacentRoofSeam(
  probeX: number,
  probeZ: number,
  yHere: number,
  currentPlane: RoofPlaneSpec,
  allPlanes: readonly RoofPlaneSpec[],
): boolean {
  for (const other of allPlanes) {
    if (other.id === currentPlane.id) {
      continue;
    }
    if (pointInPolygonXZ(probeX, probeZ, other.footprintPolygon, 0.02)) {
      const yOther = evaluateSingleRoofPlaneY(other, probeX, probeZ);
      if (Math.abs(yOther - yHere) < 0.35) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Splits an edge `p0 -> p1` into exposed sub-intervals `[t0, t1]` (`0..1`) whose outward side
 * does NOT abut another co-height roof plane (prevents gutters or fascia from spearing through
 * cross-gable valleys or flush-attached porch awnings).
 */
function computeExposedEdgeIntervals(
  p0: Vec2,
  p1: Vec2,
  outX: number,
  outZ: number,
  plane: RoofPlaneSpec,
  allPlanes: readonly RoofPlaneSpec[],
): [number, number][] {
  const ex = p1[0] - p0[0];
  const ez = p1[1] - p0[1];
  const edgeLen = Math.hypot(ex, ez);
  if (edgeLen < 1e-4) {
    return [];
  }

  const steps = Math.max(4, Math.min(48, Math.ceil(edgeLen / 0.25)));
  const probeDist = 0.12;
  const intervals: [number, number][] = [];
  let runStart: number | null = null;

  for (let s = 0; s <= steps; s++) {
    let exposed = false;
    if (s < steps) {
      const tMid = (s + 0.5) / steps;
      const mx = p0[0] + ex * tMid;
      const mz = p0[1] + ez * tMid;
      const yHere = evaluateSingleRoofPlaneY(plane, mx, mz);
      exposed = !isProbeOnAdjacentRoofSeam(
        mx + outX * probeDist,
        mz + outZ * probeDist,
        yHere,
        plane,
        allPlanes,
      );
    }

    if (exposed && runStart === null) {
      runStart = s / steps;
    } else if (!exposed && runStart !== null) {
      const runEnd = s / steps;
      if ((runEnd - runStart) * edgeLen > 0.12) {
        intervals.push([runStart, runEnd]);
      }
      runStart = null;
    }
  }

  return intervals;
}

/**
 * Raycasts inward from `(px, pz)` along `(inX, inZ)` at elevation `yTarget` to find the
 * matching exterior wall behind a gable rake edge, returning exact outer-face distance and
 * coordinate along the wall so purlin brackets anchor cleanly onto solid exterior timber
 * without ever penetrating inside the house or colliding with glazed openings.
 */
function findInwardWallHit(
  px: number,
  pz: number,
  inX: number,
  inZ: number,
  yTarget: number,
  exteriorWallRecords: readonly ExteriorWallRecord[],
  minDist: number,
  maxDist: number,
  endpointTolerance = -0.08,
): InwardWallHit | null {
  let bestHit: InwardWallHit | null = null;
  for (const record of exteriorWallRecords) {
    const { wall, floor, halfThickness, length } = record;
    if (yTarget < floor.elevationY - 0.1) {
      continue;
    }
    if (!wall.extendsToRoof && yTarget > floor.elevationY + floor.wallHeight + 0.35) {
      continue;
    }
    const ax = wall.start[0];
    const az = wall.start[1];
    const vx = wall.end[0] - ax;
    const vz = wall.end[1] - az;
    const denom = inX * vz - inZ * vx;
    if (Math.abs(denom) < 1e-6) {
      continue;
    }
    const rx = ax - px;
    const rz = az - pz;
    const t = (rx * vz - rz * vx) / denom;
    const u = (rx * inZ - rz * inX) / denom;
    const sAlongWall = u * length;
    if (
      t >= minDist &&
      t <= maxDist &&
      sAlongWall >= -endpointTolerance &&
      sAlongWall <= length + endpointTolerance
    ) {
      const distToOuterFace = t - halfThickness;
      if (
        bestHit === null ||
        t < bestHit.distToCenterline - 0.02 ||
        (Math.abs(t - bestHit.distToCenterline) <= 0.02 && floor.level > bestHit.record.floor.level)
      ) {
        bestHit = {
          record,
          distToCenterline: t,
          distToOuterFace,
          sAlongWall,
        };
      }
    }
  }
  return bestHit;
}

/**
 * Checks whether an uphill lean-to roof edge (`p0 -> p1`) abuts a vertical house wall rising
 * above `yEdgeTop` (e.g. Junko sauna wing against Floor 2 rear wall, Acacia porch canopies,
 * Junko right terrace canopy).
 */
function isEdgeAbuttingHigherWall(
  p0: Vec2,
  p1: Vec2,
  yEdgeTop: number,
  exteriorWallRecords: readonly ExteriorWallRecord[],
): boolean {
  const mx = (p0[0] + p1[0]) * 0.5;
  const mz = (p0[1] + p1[1]) * 0.5;
  for (const rec of exteriorWallRecords) {
    const { wall, floor, halfThickness } = rec;
    const wallTopMax = wall.extendsToRoof ? floor.elevationY + floor.wallHeight + 3.5 : floor.elevationY + floor.wallHeight;
    if (yEdgeTop < floor.elevationY - 0.2 || yEdgeTop > wallTopMax + 0.1) {
      continue;
    }
    if (pointToSegmentDistXZ(mx, mz, wall.start, wall.end) <= halfThickness + 0.18) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether a stepped gable purlin stack spanning `[stackBotY, stackTopY]` with lateral
 * half-width `halfBeamW` centered at `sAlongWall` clears every glazed/cased opening on `record.wall`.
 */
function evaluatePurlinOpeningClearance(
  record: ExteriorWallRecord,
  sAlongWall: number,
  stackBotY: number,
  stackTopY: number,
  halfBeamW: number,
  blueprint: HouseBlueprint,
): boolean {
  for (const op of record.wall.openings) {
    const profile = getOpeningProfile(op, record.floor.elevationY);
    const casingStyle = op.casingStyle ?? blueprint.architecturalStyle.defaultCasingStyle;
    const casingPadS =
      casingStyle === 'eared_dark' ? 0.24 : casingStyle === 'minimal_modern' ? 0.07 : 0.1;
    const clearanceS = halfBeamW + casingPadS;
    if (sAlongWall < profile.s0 - clearanceS || sAlongWall > profile.s1 + clearanceS) {
      continue;
    }
    // Check worst-case (highest) opening head across the beam width overlap
    const sSampleL = Math.max(profile.s0, Math.min(profile.s1, sAlongWall - halfBeamW));
    const sSampleC = Math.max(profile.s0, Math.min(profile.s1, sAlongWall));
    const sSampleR = Math.max(profile.s0, Math.min(profile.s1, sAlongWall + halfBeamW));
    const opTopY = Math.max(
      profile.topYAt(sSampleL),
      profile.topYAt(sSampleC),
      profile.topYAt(sSampleR),
    );
    const opBotY = profile.yBot;
    const headPad = casingStyle === 'eared_dark' ? 0.16 : 0.12;
    const sillPad = casingStyle === 'eared_dark' ? 0.18 : 0.11;

    if (stackBotY < opTopY + headPad && stackTopY > opBotY - sillPad) {
      return false;
    }
  }
  return true;
}

/**
 * Emits one beveled horizontal cantilevered timber course (`facade_timber`) extending along
 * `(outX, outZ)` from `dIn` to `dOut`, with roof-clipped upper surface on the top course,
 * optional `end_grain_timber` outer end face (Acacia), or separate 26mm `white_accent` / `trim`
 * vertical end-cap plank strictly outside `dOut` (Begonia / Junko).
 */
function emitSteppedTimberCourse(
  timberBatcher: MeshBatcher,
  capBatcher: MeshBatcher,
  px: number,
  pz: number,
  outX: number,
  outZ: number,
  latX: number,
  latZ: number,
  dIn: number,
  dOut: number,
  dBotStart: number,
  yBot: number,
  yTopNeg: number,
  yTopPos: number,
  yTopPeak: number | null,
  halfW: number,
  chamfer: number,
  emitTopCap: boolean,
  endCapMode: 'white_plank' | 'end_grain' | 'facade',
  whiteCapRole: HouseMaterialRole,
  yCapTopNeg: number,
  yCapTopPos: number,
  yCapTopPeak: number | null,
  stage: number,
  buildOrder: number,
): void {
  const segLen = dOut - dIn;
  const hNeg = yTopNeg - yBot;
  const hPos = yTopPos - yBot;
  if (segLen < 0.04 || hNeg < 0.02 || hPos < 0.02) {
    return;
  }

  const timberBucket = timberBatcher.bucket('facade_timber');
  const ht = Math.max(0.025, halfW);
  const cNeg = Math.min(chamfer, hNeg * 0.25, ht * 0.25);
  const cPos = Math.min(chamfer, hPos * 0.25, ht * 0.25);
  const cBot = Math.min(cNeg, cPos);

  const pt = (d: number, y: number, w: number): Vec3 => [
    px + outX * d + latX * w,
    y,
    pz + outZ * d + latZ * w,
  ];
  const anchor = pt((dIn + dOut) * 0.5, yBot, 0);

  const nPos: Vec3 = [latX, 0, latZ];
  const nNeg: Vec3 = [-latX, 0, -latZ];
  const nOut: Vec3 = [outX, 0, outZ];
  const nIn: Vec3 = [-outX, 0, -outZ];
  const nPosTop: Vec3 = [latX * INV_SQRT2, INV_SQRT2, latZ * INV_SQRT2];
  const nPosBot: Vec3 = [latX * INV_SQRT2, -INV_SQRT2, latZ * INV_SQRT2];
  const nNegTop: Vec3 = [-latX * INV_SQRT2, INV_SQRT2, -latZ * INV_SQRT2];
  const nNegBot: Vec3 = [-latX * INV_SQRT2, -INV_SQRT2, -latZ * INV_SQRT2];

  // +lat vertical face & 45° horizontal log bevels
  const topBevelPos = emitTopCap ? 0 : cPos;
  const topBevelNeg = emitTopCap ? 0 : cNeg;
  timberBucket.addQuad(
    pt(dIn, yBot + cBot, ht),
    pt(dOut, yBot + cBot, ht),
    pt(dOut, yTopPos - topBevelPos, ht),
    pt(dIn, yTopPos - topBevelPos, ht),
    [0, 0],
    [segLen, 0],
    [segLen, hPos],
    [0, hPos],
    stage,
    buildOrder,
    anchor,
    nPos,
  );
  if (topBevelPos > 1e-5) {
    timberBucket.addQuad(
      pt(dIn, yTopPos - topBevelPos, ht),
      pt(dOut, yTopPos - topBevelPos, ht),
      pt(dOut, yTopPos, ht - topBevelPos),
      pt(dIn, yTopPos, ht - topBevelPos),
      [0, 0],
      [segLen, 0],
      [segLen, topBevelPos],
      [0, topBevelPos],
      stage,
      buildOrder,
      anchor,
      nPosTop,
    );
  }
  if (cBot > 1e-5) {
    timberBucket.addQuad(
      pt(dIn, yBot, ht - cBot),
      pt(dOut, yBot, ht - cBot),
      pt(dOut, yBot + cBot, ht),
      pt(dIn, yBot + cBot, ht),
      [0, 0],
      [segLen, 0],
      [segLen, cBot],
      [0, cBot],
      stage,
      buildOrder,
      anchor,
      nPosBot,
    );
  }

  // -lat vertical face & 45° horizontal log bevels
  timberBucket.addQuad(
    pt(dOut, yBot + cBot, -ht),
    pt(dIn, yBot + cBot, -ht),
    pt(dIn, yTopNeg - topBevelNeg, -ht),
    pt(dOut, yTopNeg - topBevelNeg, -ht),
    [0, 0],
    [segLen, 0],
    [segLen, hNeg],
    [0, hNeg],
    stage,
    buildOrder,
    anchor,
    nNeg,
  );
  if (topBevelNeg > 1e-5) {
    timberBucket.addQuad(
      pt(dOut, yTopNeg - topBevelNeg, -ht),
      pt(dIn, yTopNeg - topBevelNeg, -ht),
      pt(dIn, yTopNeg, -ht + topBevelNeg),
      pt(dOut, yTopNeg, -ht + topBevelNeg),
      [0, 0],
      [segLen, 0],
      [segLen, topBevelNeg],
      [0, topBevelNeg],
      stage,
      buildOrder,
      anchor,
      nNegTop,
    );
  }
  if (cBot > 1e-5) {
    timberBucket.addQuad(
      pt(dOut, yBot, -ht + cBot),
      pt(dIn, yBot, -ht + cBot),
      pt(dIn, yBot + cBot, -ht),
      pt(dOut, yBot + cBot, -ht),
      [0, 0],
      [segLen, 0],
      [segLen, cBot],
      [0, cBot],
      stage,
      buildOrder,
      anchor,
      nNegBot,
    );
  }

  // Top face (emitted strictly on top course under roof soffit — sloped or peaked for ridge!)
  if (emitTopCap) {
    if (yTopPeak !== null && yTopPeak > Math.max(yTopNeg, yTopPos) + 1e-4) {
      timberBucket.addQuad(
        pt(dIn, yTopPos, ht),
        pt(dOut, yTopPos, ht),
        pt(dOut, yTopPeak, 0),
        pt(dIn, yTopPeak, 0),
        [0, 0],
        [segLen, 0],
        [segLen, ht],
        [0, ht],
        stage,
        buildOrder,
        anchor,
      );
      timberBucket.addQuad(
        pt(dIn, yTopPeak, 0),
        pt(dOut, yTopPeak, 0),
        pt(dOut, yTopNeg, -ht),
        pt(dIn, yTopNeg, -ht),
        [0, 0],
        [segLen, 0],
        [segLen, ht],
        [0, ht],
        stage,
        buildOrder,
        anchor,
      );
    } else {
      timberBucket.addQuad(
        pt(dIn, yTopPos, ht),
        pt(dOut, yTopPos, ht),
        pt(dOut, yTopNeg, -ht),
        pt(dIn, yTopNeg, -ht),
        [0, 0],
        [segLen, 0],
        [segLen, ht * 2],
        [0, ht * 2],
        stage,
        buildOrder,
        anchor,
      );
    }
  }

  // Exposed underside soffit face (`dBotStart .. dOut`) — avoids buried coplanar overlap with step below!
  const exposedBotLen = dOut - dBotStart;
  if (exposedBotLen > 0.005) {
    timberBucket.addQuad(
      pt(dBotStart, yBot, -ht + cBot),
      pt(dOut, yBot, -ht + cBot),
      pt(dOut, yBot, ht - cBot),
      pt(dBotStart, yBot, ht - cBot),
      [0, 0],
      [exposedBotLen, 0],
      [exposedBotLen, ht * 2],
      [0, ht * 2],
      stage,
      buildOrder,
      anchor,
      [0, -1, 0],
    );
  }

  // Outer vertical end-face treatment:
  // - 'end_grain' (Acacia): exposed timber end-grain quad directly on `dOut`
  // - 'facade' (CLT planed beam): clean timber end-face on `dOut`
  // - 'white_plank' (Begonia / Junko): 26mm architectural vertical end-cap plank strictly outside `dOut` (`[dOut+0.001 .. dOut+0.027]`)
  if (endCapMode === 'end_grain' || endCapMode === 'facade') {
    const endBucket = timberBatcher.bucket(endCapMode === 'end_grain' ? 'end_grain_timber' : 'facade_timber');
    endBucket.addQuad(
      pt(dOut, yBot, ht),
      pt(dOut, yBot, -ht),
      pt(dOut, yTopNeg, -ht),
      pt(dOut, yTopPos, ht),
      [0, 0],
      [ht * 2, 0],
      [ht * 2, hNeg],
      [0, hPos],
      stage,
      buildOrder,
      anchor,
      nOut,
    );
    if (yTopPeak !== null && yTopPeak > Math.max(yTopNeg, yTopPos) + 1e-4) {
      endBucket.addTriangle(
        pt(dOut, yTopPos, ht),
        pt(dOut, yTopNeg, -ht),
        pt(dOut, yTopPeak, 0),
        [0, 0],
        [ht * 2, 0],
        [ht, yTopPeak - yTopPos],
        stage,
        buildOrder,
        anchor,
        nOut,
      );
    }
  } else {
    // 26mm white end-cap board matching wallMesher vertical corner plank width (`thickness + 0.024`)
    const capBucket = capBatcher.bucket(whiteCapRole);
    const capDIn = dOut + 0.001;
    const capDOut = dOut + 0.027;
    const capThick = capDOut - capDIn;
    const capHt = ht + 0.012;
    const cTopNeg = Math.max(yBot + 0.02, yCapTopNeg);
    const cTopPos = Math.max(yBot + 0.02, yCapTopPos);
    const cPeak =
      yCapTopPeak !== null && yCapTopPeak > Math.max(cTopNeg, cTopPos) + 1e-4 ? yCapTopPeak : null;
    const capHAvg = ((cTopNeg - yBot) + (cTopPos - yBot)) * 0.5;

    // Front (+out) & back (-out) faces
    capBucket.addQuad(
      pt(capDOut, yBot, capHt),
      pt(capDOut, yBot, -capHt),
      pt(capDOut, cTopNeg, -capHt),
      pt(capDOut, cTopPos, capHt),
      [0, 0],
      [capHt * 2, 0],
      [capHt * 2, cTopNeg - yBot],
      [0, cTopPos - yBot],
      stage,
      buildOrder + 0.01,
      anchor,
      nOut,
    );
    capBucket.addQuad(
      pt(capDIn, yBot, -capHt),
      pt(capDIn, yBot, capHt),
      pt(capDIn, cTopPos, capHt),
      pt(capDIn, cTopNeg, -capHt),
      [0, 0],
      [capHt * 2, 0],
      [capHt * 2, cTopPos - yBot],
      [0, cTopNeg - yBot],
      stage,
      buildOrder + 0.01,
      anchor,
      nIn,
    );
    if (cPeak !== null) {
      capBucket.addTriangle(
        pt(capDOut, cTopPos, capHt),
        pt(capDOut, cTopNeg, -capHt),
        pt(capDOut, cPeak, 0),
        [0, 0],
        [capHt * 2, 0],
        [capHt, cPeak - cTopPos],
        stage,
        buildOrder + 0.01,
        anchor,
        nOut,
      );
      capBucket.addTriangle(
        pt(capDIn, cTopNeg, -capHt),
        pt(capDIn, cTopPos, capHt),
        pt(capDIn, cPeak, 0),
        [0, 0],
        [capHt * 2, 0],
        [capHt, cPeak - cTopNeg],
        stage,
        buildOrder + 0.01,
        anchor,
        nIn,
      );
      // Peaked top bevel faces of ridge white end-cap
      capBucket.addQuad(
        pt(capDIn, cTopPos, capHt),
        pt(capDOut, cTopPos, capHt),
        pt(capDOut, cPeak, 0),
        pt(capDIn, cPeak, 0),
        [0, 0],
        [capThick, 0],
        [capThick, capHt],
        [0, capHt],
        stage,
        buildOrder + 0.01,
        anchor,
      );
      capBucket.addQuad(
        pt(capDIn, cPeak, 0),
        pt(capDOut, cPeak, 0),
        pt(capDOut, cTopNeg, -capHt),
        pt(capDIn, cTopNeg, -capHt),
        [0, 0],
        [capThick, 0],
        [capThick, capHt],
        [0, capHt],
        stage,
        buildOrder + 0.01,
        anchor,
      );
    } else {
      // Flat/sloped top face of white end-cap
      capBucket.addQuad(
        pt(capDIn, cTopPos, capHt),
        pt(capDOut, cTopPos, capHt),
        pt(capDOut, cTopNeg, -capHt),
        pt(capDIn, cTopNeg, -capHt),
        [0, 0],
        [capThick, 0],
        [capThick, capHt * 2],
        [0, capHt * 2],
        stage,
        buildOrder + 0.01,
        anchor,
      );
    }
    // +lat, -lat, and bottom faces of white end-cap
    capBucket.addQuad(
      pt(capDIn, yBot, capHt),
      pt(capDOut, yBot, capHt),
      pt(capDOut, cTopPos, capHt),
      pt(capDIn, cTopPos, capHt),
      [0, 0],
      [capThick, 0],
      [capThick, capHAvg],
      [0, capHAvg],
      stage,
      buildOrder + 0.01,
      anchor,
      nPos,
    );
    capBucket.addQuad(
      pt(capDOut, yBot, -capHt),
      pt(capDIn, yBot, -capHt),
      pt(capDIn, cTopNeg, -capHt),
      pt(capDOut, cTopNeg, -capHt),
      [0, 0],
      [capThick, 0],
      [capThick, capHAvg],
      [0, capHAvg],
      stage,
      buildOrder + 0.01,
      anchor,
      nNeg,
    );
    capBucket.addQuad(
      pt(capDIn, yBot, -capHt),
      pt(capDOut, yBot, -capHt),
      pt(capDOut, yBot, capHt),
      pt(capDIn, yBot, capHt),
      [0, 0],
      [capThick, 0],
      [capThick, capHt * 2],
      [0, capHt * 2],
      stage,
      buildOrder + 0.01,
      anchor,
      [0, -1, 0],
    );
  }
}

function pointToSegmentDistXZ(px: number, pz: number, a: Vec2, b: Vec2): number {
  const vx = b[0] - a[0];
  const vz = b[1] - a[1];
  const lenSq = vx * vx + vz * vz;
  const t =
    lenSq > 1e-10 ? Math.max(0, Math.min(1, ((px - a[0]) * vx + (pz - a[1]) * vz) / lenSq)) : 0;
  return Math.hypot(px - (a[0] + t * vx), pz - (a[1] + t * vz));
}

/**
 * Emits a 3D beveled architectural fascia / bargeboard prism strictly outside `[fp0 -> fp1]`
 * (`outOffset = 0.002..0.026m` -> ZERO coplanar overlap with roof soffit or cladding edges!).
 */
function emitFasciaBoardPrism(
  bucket: ReturnType<MeshBatcher['bucket']>,
  fp0: Vec2,
  fp1: Vec2,
  outX: number,
  outZ: number,
  yB0: number,
  yT0: number,
  yB1: number,
  yT1: number,
  boardThick: number,
  innerClearance: number,
  stage: number,
  buildOrder: number,
  anchor: Vec3,
): void {
  const subLen = Math.hypot(fp1[0] - fp0[0], fp1[1] - fp0[1]);
  if (subLen < 0.02) return;
  const hAvg = ((yT0 - yB0) + (yT1 - yB1)) * 0.5;
  const ux = (fp1[0] - fp0[0]) / subLen;
  const uz = (fp1[1] - fp0[1]) / subLen;

  const pIn = (p: Vec2, y: number): Vec3 => [
    p[0] + outX * innerClearance,
    y,
    p[1] + outZ * innerClearance,
  ];
  const pOut = (p: Vec2, y: number): Vec3 => [
    p[0] + outX * (innerClearance + boardThick),
    y,
    p[1] + outZ * (innerClearance + boardThick),
  ];

  const nOut: Vec3 = [outX, 0, outZ];
  const nIn: Vec3 = [-outX, 0, -outZ];

  // Outer visible fascia face
  bucket.addQuad(
    pOut(fp0, yB0),
    pOut(fp1, yB1),
    pOut(fp1, yT1),
    pOut(fp0, yT0),
    [0, 0],
    [subLen, 0],
    [subLen, hAvg],
    [0, hAvg],
    stage,
    buildOrder,
    anchor,
    nOut,
  );
  // Inner face (facing roof edge)
  bucket.addQuad(
    pIn(fp1, yB1),
    pIn(fp0, yB0),
    pIn(fp0, yT0),
    pIn(fp1, yT1),
    [0, 0],
    [subLen, 0],
    [subLen, hAvg],
    [0, hAvg],
    stage,
    buildOrder,
    anchor,
    nIn,
  );
  // Top face
  bucket.addQuad(
    pOut(fp0, yT0),
    pOut(fp1, yT1),
    pIn(fp1, yT1),
    pIn(fp0, yT0),
    [0, 0],
    [subLen, 0],
    [subLen, boardThick],
    [0, boardThick],
    stage,
    buildOrder,
    anchor,
  );
  // Bottom drip edge
  bucket.addQuad(
    pIn(fp0, yB0),
    pIn(fp1, yB1),
    pOut(fp1, yB1),
    pOut(fp0, yB0),
    [0, 0],
    [subLen, 0],
    [subLen, boardThick],
    [0, boardThick],
    stage,
    buildOrder,
    anchor,
  );
  // Start & end caps
  bucket.addQuad(
    pIn(fp0, yB0),
    pOut(fp0, yB0),
    pOut(fp0, yT0),
    pIn(fp0, yT0),
    [0, 0],
    [boardThick, 0],
    [boardThick, yT0 - yB0],
    [0, yT0 - yB0],
    stage,
    buildOrder,
    anchor,
    [-ux, 0, -uz],
  );
  bucket.addQuad(
    pOut(fp1, yB1),
    pIn(fp1, yB1),
    pIn(fp1, yT1),
    pOut(fp1, yT1),
    [0, 0],
    [boardThick, 0],
    [boardThick, yT1 - yB1],
    [0, yT1 - yB1],
    stage,
    buildOrder,
    anchor,
    [ux, 0, uz],
  );
}

/**
 * Emits a true peaked V-profile folded metal/shingle ridge cap hugging BOTH opposing roof slopes
 * at exact `pitchDeg` (+16mm normal clearance above cladding deck -> zero floating gap & zero Z-fighting!).
 */
function emitPeakedRidgeCap(
  bucket: ReturnType<MeshBatcher['bucket']>,
  p0: Vec2,
  p1: Vec2,
  dx: number,
  dz: number,
  pitchRad: number,
  yTopAt: (x: number, z: number) => number,
  stage: number,
  buildOrder: number,
): void {
  const ex = p1[0] - p0[0];
  const ez = p1[1] - p0[1];
  const edgeLen = Math.hypot(ex, ez);
  if (edgeLen < 0.1) return;
  const ux = ex / edgeLen;
  const uz = ez / edgeLen;

  const cosP = Math.cos(pitchRad);
  const sinP = Math.sin(pitchRad);
  const wingSlopeW = 0.155;
  const capThick = 0.024;
  // Centerline elevation sits +0.022m above ridge deck intersection
  const liftY = 0.022;
  const midX = (p0[0] + p1[0]) * 0.5;
  const midZ = (p0[1] + p1[1]) * 0.5;
  const yRidge = yTopAt(midX, midZ) + liftY;
  const anchor: Vec3 = [midX, yRidge, midZ];

  for (const slopeSign of [-1, 1] as const) {
    const sdx = dx * slopeSign;
    const sdz = dz * slopeSign;
    // Right-handed basis for each wing: axisX along ridge, axisY = slope normalUp, axisZ = downhill
    const wNormal: Vec3 = [sdx * sinP, cosP, sdz * sinP];
    // Ensure ax × ay = az: if (ux,0,uz) × (sdx*sinP, cosP, sdz*sinP) points along +downhill or -downhill
    const downX = sdx * cosP;
    const downY = -sinP;
    const downZ = sdz * cosP;
    // Compute ax = wNormal × axisD? Wait: ax × ay = az => ax = ay × az
    const ax: Vec3 = [
      wNormal[1] * downZ - wNormal[2] * downY,
      wNormal[2] * downX - wNormal[0] * downZ,
      wNormal[0] * downY - wNormal[1] * downX,
    ];
    const az: Vec3 = [downX, downY, downZ];

    // Shift wing center halfway down the slope + half capThick along wNormal
    const halfSpan = wingSlopeW * 0.5;
    const cx = midX + downX * halfSpan + wNormal[0] * (capThick * 0.5);
    const cy = yRidge + downY * halfSpan + wNormal[1] * (capThick * 0.5);
    const cz = midZ + downZ * halfSpan + wNormal[2] * (capThick * 0.5);

    bucket.addOrientedBox(
      [cx, cy, cz],
      ax,
      wNormal,
      az,
      edgeLen + 0.02,
      capThick,
      wingSlopeW,
      stage,
      buildOrder,
      anchor,
    );
  }

  // Sleek triangular apex ridge spine sealing the peak seam cleanly between the two wings
  bucket.addOrientedBox(
    [midX, yRidge + capThick * 0.55, midZ],
    [ux, 0, uz],
    [0, 1, 0],
    [-uz, 0, ux],
    edgeLen + 0.025,
    0.032,
    0.048,
    stage,
    buildOrder,
    anchor,
  );
}

function compileSingleRoofPlane(
  batcher: MeshBatcher,
  timberBatcher: MeshBatcher,
  plane: RoofPlaneSpec,
  blueprint: HouseBlueprint,
  config: HouseVisualConfig,
  soffitRole: HouseMaterialRole,
  fasciaRole: HouseMaterialRole,
  planeOrderOffset: number,
  helpers: RoofCompilationHelpers,
): void {
  const stage = ASSEMBLY_STAGES.ROOF;
  const tri = triangulatePolygonXZ(plane.footprintPolygon);
  if (tri.triangles.length === 0) {
    return;
  }

  const dirLen = Math.hypot(plane.slopeDirection[0], plane.slopeDirection[1]) || 1;
  const dx = plane.slopeDirection[0] / dirLen;
  const dz = plane.slopeDirection[1] / dirLen;
  // Horizontal ridge axis R perpendicular to downhill direction D:
  // Choosing R = (dz, 0, -dx) guarantees right-handed basis (axisR × normalUp = +axisD)!
  const rx = dz;
  const rz = -dx;

  const pitchRad = (plane.pitchDeg * Math.PI) / 180;
  const cosP = Math.cos(pitchRad);
  const sinP = Math.sin(pitchRad);

  // Exact unit normal of sloped roof plane pointing upward/outward
  const normalUp: Vec3 = [dx * sinP, cosP, dz * sinP];
  const normalDown: Vec3 = [-normalUp[0], -normalUp[1], -normalUp[2]];

  // Right-handed 3D orthonormal frame aligned with slope surface
  const axisR: Vec3 = [rx, 0, rz];
  const axisD: Vec3 = [dx * cosP, -sinP, dz * cosP];

  const thickness = plane.thickness ?? 0.24;
  // Birdsmouth rafter seating: soffit sits 6cm below plane equation, cladding sits at +thickness - 6cm
  const seatOffset = 0.06;
  const yBotAt = (x: number, z: number) => evaluateSingleRoofPlaneY(plane, x, z) - seatOffset;
  const yTopAt = (x: number, z: number) =>
    evaluateSingleRoofPlaneY(plane, x, z) + thickness - seatOffset;

  const centroid = tri.centroid;
  const deckAnchor: Vec3 = [centroid[0], yBotAt(centroid[0], centroid[1]), centroid[1]];

  // Project polygon vertices onto (R, D) basis to identify ridge, eaves, gables, and rib bounds
  let rMin = Infinity;
  let rMax = -Infinity;
  let dMin = Infinity;
  let dMax = -Infinity;
  for (const pt of tri.outerCCW) {
    const r = pt[0] * rx + pt[1] * rz;
    const d = pt[0] * dx + pt[1] * dz;
    if (r < rMin) rMin = r;
    if (r > rMax) rMax = r;
    if (d < dMin) dMin = d;
    if (d > dMax) dMax = d;
  }

  const deckOrder = Math.min(0.82, 0.52 + planeOrderOffset * 0.25);
  const soffitOrder = Math.min(0.5, 0.28 + planeOrderOffset * 0.2);

  // 1. Top Roof Deck (`roof_cladding`) & Underside Soffit (`soffitRole`)
  const claddingBucket = batcher.bucket('roof_cladding');
  const soffitBucket = batcher.bucket(soffitRole);

  for (const [ia, ib, ic] of tri.triangles) {
    const a = tri.points[ia]!;
    const b = tri.points[ib]!;
    const c = tri.points[ic]!;

    const uvA: Vec2 = [a[0] * rx + a[1] * rz, (a[0] * dx + a[1] * dz) / Math.max(0.2, cosP)];
    const uvB: Vec2 = [b[0] * rx + b[1] * rz, (b[0] * dx + b[1] * dz) / Math.max(0.2, cosP)];
    const uvC: Vec2 = [c[0] * rx + c[1] * rz, (c[0] * dx + c[1] * dz) / Math.max(0.2, cosP)];

    // Top surface (CCW in (x, -z) -> +normalUp)
    claddingBucket.addTriangle(
      [a[0], yTopAt(a[0], a[1]), a[1]],
      [b[0], yTopAt(b[0], b[1]), b[1]],
      [c[0], yTopAt(c[0], c[1]), c[1]],
      uvA,
      uvB,
      uvC,
      stage,
      deckOrder,
      deckAnchor,
      normalUp,
    );

    // Underside soffit surface (reversed winding -> -normalUp)
    soffitBucket.addTriangle(
      [a[0], yBotAt(a[0], a[1]), a[1]],
      [c[0], yBotAt(c[0], c[1]), c[1]],
      [b[0], yBotAt(b[0], b[1]), b[1]],
      uvA,
      uvC,
      uvB,
      stage,
      soffitOrder,
      deckAnchor,
      normalDown,
    );
  }

  // 2. Two-pass perimeter compilation:
  //    Pass 2A: 3D Fascia/Bargeboards, Rake Wind Flashing, Peaked Ridge Cap, Wall-Abutment Flashing,
  //             and Authentic Stepped Timber Gable Cantilevers (`ступенчатые выпуски венцов бруса`).
  //    Pass 2B: Wall-trimmed Eave Gutters, Profiled Hoppers, Orthogonal Swan-Necks, Clamp-Mounted
  //             Downspouts & 45° Shoes (evaluated AFTER gable releases so downspouts clear them too!).
  const ring = tri.outerCCW;
  const ringN = ring.length;
  const fasciaBucket = batcher.bucket(fasciaRole);
  const gutterBucket = batcher.bucket('gutter_metal');
  const emitBrackets = Boolean(
    plane.gableBrackets ?? blueprint.architecturalStyle.hasGableBrackets,
  );
  const isLayer1 = (plane.belongsToFloorLayer ?? 2) === 1;
  const coversMainBuilding = pointInPolygonXZ(
    centroid[0],
    centroid[1],
    blueprint.foundation.mainFootprint,
    0.05,
  );
  const isCanonicalRidgeSlope = dx > 0.01 || (Math.abs(dx) <= 0.01 && dz > 0);

  interface EdgeCache {
    readonly p0: Vec2;
    readonly p1: Vec2;
    readonly ex: number;
    readonly ez: number;
    readonly edgeLen: number;
    readonly ux: number;
    readonly uz: number;
    readonly outX: number;
    readonly outZ: number;
    readonly midX: number;
    readonly midZ: number;
    readonly alignWithSlope: number;
    readonly midD: number;
    readonly midR: number;
    readonly isUphillEdge: boolean;
    readonly exposedIntervals: readonly [number, number][];
    readonly isFullInternalSeam: boolean;
    readonly abutsHigherWall: boolean;
  }

  const edges: EdgeCache[] = [];

  for (let i = 0; i < ringN; i++) {
    const p0 = ring[i]!;
    const p1 = ring[(i + 1) % ringN]!;
    const ex = p1[0] - p0[0];
    const ez = p1[1] - p0[1];
    const edgeLen = Math.hypot(ex, ez);
    if (edgeLen < 1e-4) {
      continue;
    }

    const ux = ex / edgeLen;
    const uz = ez / edgeLen;
    // Outward horizontal normal of CCW ring in (x, -z) is (-uz, ux)
    const outX = -uz;
    const outZ = ux;

    const midX = (p0[0] + p1[0]) * 0.5;
    const midZ = (p0[1] + p1[1]) * 0.5;
    const alignWithSlope = Math.abs(ux * dx + uz * dz);
    const midD = midX * dx + midZ * dz;
    const midR = midX * rx + midZ * rz;
    const isUphillEdge = alignWithSlope < 0.25 && midD <= dMin + 0.2;

    const exposedIntervals = computeExposedEdgeIntervals(
      p0,
      p1,
      outX,
      outZ,
      plane,
      blueprint.roof,
    );
    const isFullInternalSeam = exposedIntervals.length === 0;
    const abutsHigherWall =
      !isFullInternalSeam &&
      isEdgeAbuttingHigherWall(p0, p1, yTopAt(midX, midZ), helpers.exteriorWallRecords);

    edges.push({
      p0,
      p1,
      ex,
      ez,
      edgeLen,
      ux,
      uz,
      outX,
      outZ,
      midX,
      midZ,
      alignWithSlope,
      midD,
      midR,
      isUphillEdge,
      exposedIntervals,
      isFullInternalSeam,
      abutsHigherWall,
    });

    // Emit 3D fascia / bargeboard ONLY along genuinely exposed exterior intervals
    // (skip uphill wall-abutment edges tucked into a higher story wall so fascia never fights the timber wall!)
    if (!abutsHigherWall) {
      for (const [t0, t1] of exposedIntervals) {
        const fp0: Vec2 = [p0[0] + ex * t0, p0[1] + ez * t0];
        const fp1: Vec2 = [p0[0] + ex * t1, p0[1] + ez * t1];
        const yB0 = yBotAt(fp0[0], fp0[1]) - 0.014;
        const yT0 = yTopAt(fp0[0], fp0[1]) + 0.008;
        const yB1 = yBotAt(fp1[0], fp1[1]) - 0.014;
        const yT1 = yTopAt(fp1[0], fp1[1]) + 0.008;
        const edgeAnchor: Vec3 = [
          (fp0[0] + fp1[0]) * 0.5,
          (yB0 + yB1) * 0.5,
          (fp0[1] + fp1[1]) * 0.5,
        ];

        emitFasciaBoardPrism(
          fasciaBucket,
          fp0,
          fp1,
          outX,
          outZ,
          yB0,
          yT0,
          yB1,
          yT1,
          0.024,
          0.002,
          stage,
          soffitOrder + 0.08,
          edgeAnchor,
        );

        // Crisp dark metal wind-flashing trim (`ветровая планка`) capping exposed gable rake edges!
        if (alignWithSlope > 0.72) {
          emitFasciaBoardPrism(
            claddingBucket,
            fp0,
            fp1,
            outX,
            outZ,
            yT0 - 0.022,
            yT0 + 0.022,
            yT1 - 0.022,
            yT1 + 0.022,
            0.014,
            0.027,
            stage,
            deckOrder + 0.04,
            edgeAnchor,
          );
        }
      }
    }

    // Uphill edge treatment: true peaked V-ridge cap vs lean-to wall-abutment flashing vs mono-pitch high eave
    if (isUphillEdge) {
      if (isFullInternalSeam) {
        // Paired gable/hip ridge -> canonical slope emits a crisp peaked V-profile ridge cap!
        if (isCanonicalRidgeSlope) {
          emitPeakedRidgeCap(
            claddingBucket,
            p0,
            p1,
            dx,
            dz,
            pitchRad,
            yTopAt,
            stage,
            0.84,
          );
        }
      } else if (abutsHigherWall) {
        // Lean-to canopy / annex roof meeting a vertical house wall -> sleek sloped wall-flashing apron
        // strictly on the downhill exterior side (NEVER stabbing into the timber wall at 0.2mm Z-fighting!)
        const stripW = 0.14;
        const apronLift = 0.018;
        const cx = midX + axisD[0] * (stripW * 0.5 + 0.06) + normalUp[0] * apronLift;
        const cy = yTopAt(midX, midZ) + axisD[1] * (stripW * 0.5 + 0.06) + normalUp[1] * apronLift;
        const cz = midZ + axisD[2] * (stripW * 0.5 + 0.06) + normalUp[2] * apronLift;
        claddingBucket.addOrientedBox(
          [cx, cy, cz],
          axisR,
          normalUp,
          axisD,
          edgeLen,
          0.02,
          stripW,
          stage,
          0.84,
          [cx, cy, cz],
        );
      } else {
        // Freestanding mono-pitch shed roof high eave -> clean high-eave metal edge flashing cap
        const rMidY = yTopAt(midX, midZ) + 0.024;
        claddingBucket.addOrientedBox(
          [midX - outX * 0.05, rMidY, midZ - outZ * 0.05],
          [ux, 0, uz],
          [0, 1, 0],
          [outX, 0, outZ],
          edgeLen + 0.03,
          0.03,
          0.16,
          stage,
          0.84,
          [midX, rMidY, midZ],
        );
      }
    }

    // Authentic Iskoni stepped cantilevered timber releases (`ступенчатые выпуски венцов бруса`)
    // strictly aligned with real longitudinal exterior/load-bearing wall axes & paired gable ridges!
    const isOuterGableExtremity =
      !isFullInternalSeam &&
      alignWithSlope > 0.96 &&
      Math.abs(outX * rx + outZ * rz) > 0.96 &&
      (midR <= rMin + 0.22 || midR >= rMax - 0.22);

    if (emitBrackets && isOuterGableExtremity && edgeLen >= 1.6) {
      emitSteppedGableReleases(
        timberBatcher,
        batcher,
        p0,
        p1,
        outX,
        outZ,
        dx,
        dz,
        pitchRad,
        yBotAt,
        isCanonicalRidgeSlope,
        plane,
        blueprint,
        config,
        stage,
        helpers,
      );
    }
  }

  // Pass 2B: Eave gutters, profiled rainwater hoppers, strictly orthogonal swan-necks,
  // clamp-mounted downspouts & 45° bottom kickout shoes!
  for (const edge of edges) {
    const { p0, ex, ez, edgeLen, ux, uz, outX, outZ, alignWithSlope, midD, exposedIntervals } = edge;
    if (!plane.hasGutter || alignWithSlope >= 0.25 || midD < dMax - 0.25 || exposedIntervals.length === 0) {
      continue;
    }

    // Clear of 3D fascia outer face (`0.026m`): gutter center at `0.095m`, half-width `0.055m` -> inner face at `0.040m`!
    const gOff = 0.095;

    for (const [t0, t1] of exposedIntervals) {
      const gp0: Vec2 = [p0[0] + ex * t0, p0[1] + ez * t0];
      const gp1: Vec2 = [p0[0] + ex * t1, p0[1] + ez * t1];
      const gLen = (t1 - t0) * edgeLen;
      if (gLen < 0.35) {
        continue;
      }

      const gY = (yBotAt(gp0[0], gp0[1]) + yBotAt(gp1[0], gp1[1])) * 0.5 + 0.03;

      // Trim inner seam ends back by gutter offset + half-width so perpendicular eave gutters
      // at cross-gable valleys meet cleanly, AND trim back any end abutting a vertical house wall
      // (e.g. Junko front porch eaves meeting front timber wall) so gutters NEVER stab into walls!
      const innerCornerTrim = gOff + 0.058;
      let trimStart = t0 > 0.01 ? innerCornerTrim : -0.02;
      let trimEnd = t1 < 0.99 ? innerCornerTrim : -0.02;
      const wallTrim = trimGutterEndsForWallClearance(
        gp0,
        gLen,
        ux,
        uz,
        outX,
        outZ,
        gOff,
        gY,
        trimStart,
        trimEnd,
        helpers,
      );
      trimStart = wallTrim.trimStart;
      trimEnd = wallTrim.trimEnd;

      const adjLen = gLen - trimStart - trimEnd;
      if (adjLen < 0.25) {
        continue;
      }
      const midShift = (trimStart - trimEnd) * 0.5;
      const gMidX = (gp0[0] + gp1[0]) * 0.5 + ux * midShift + outX * gOff;
      const gMidZ = (gp0[1] + gp1[1]) * 0.5 + uz * midShift + outZ * gOff;

      // Eave trough gutter
      gutterBucket.addOrientedBox(
        [gMidX, gY, gMidZ],
        [ux, 0, uz],
        [0, 1, 0],
        [outX, 0, outZ],
        adjLen,
        0.09,
        0.11,
        stage,
        0.9,
        [gMidX, gY, gMidZ],
      );

      // Valid hopper placement span strictly inside physical gutter trough (`>= 0.10m` from ends)
      const hopperMinT = Math.max(trimStart + 0.1, 0.1);
      const hopperMaxT = Math.min(gLen - trimEnd - 0.1, gLen - 0.1);
      if (hopperMaxT < hopperMinT) {
        continue;
      }

      // Candidate downspout ends: long eaves check both ends, short eaves emit at most 1 anchored pipe
      const maxPipesOnSeg = gLen >= 3.5 ? 2 : 1;
      const candidateAnchors: Vec2[] = [
        [gp0[0] + ux * Math.min(0.22, gLen * 0.25), gp0[1] + uz * Math.min(0.22, gLen * 0.25)],
        [gp1[0] - ux * Math.min(0.22, gLen * 0.25), gp1[1] - uz * Math.min(0.22, gLen * 0.25)],
      ];

      let pipesEmitted = 0;
      for (const da of candidateAnchors) {
        if (pipesEmitted >= maxPipesOnSeg) {
          break;
        }
        const topPipeY = yBotAt(da[0], da[1]) + 0.02;
        if (topPipeY <= 1.2) {
          continue;
        }

        const resolved = resolveDownspoutAnchor(
          da,
          gp0,
          gLen,
          hopperMinT,
          hopperMaxT,
          ux,
          uz,
          outX,
          outZ,
          gOff,
          topPipeY,
          isLayer1,
          coversMainBuilding,
          plane,
          blueprint,
          helpers,
        );
        if (!resolved) {
          continue;
        }

        helpers.placedDownspouts.push([resolved.pipeX, resolved.pipeZ]);
        pipesEmitted++;

        emitDownspoutAssembly(gutterBucket, resolved, gOff, topPipeY, stage);
      }
    }
  }

  // 3. Exposed 50×200mm Rafters ONLY when `plane.overhangSoffit === false`!
  // When finished underside soffits are present (`overhangSoffit !== false`, all Iskoni showcase houses),
  // omitting buried interior rafter boxes saves ~2,000 wasted triangles & eliminates 23mm mobile soffit Z-fighting!
  if (plane.overhangSoffit === false) {
    const rafterSpacing = Math.max(0.35, plane.rafterSpacing ?? 0.6);
    const rafterBucket = batcher.bucket(soffitRole);
    const rafterSpanR = Math.max(0.01, rMax - rMin);
    const rafterCount = Math.max(2, Math.floor(rafterSpanR / rafterSpacing) + 1);

    for (let i = 0; i < rafterCount; i++) {
      const rVal = rMin + 0.12 + ((rafterSpanR - 0.24) * i) / Math.max(1, rafterCount - 1);
      const lineOrigin: Vec2 = [rx * rVal, rz * rVal];
      const intervals = clipLineToPolygonXZ(lineOrigin, [dx, dz], tri.outerCCW);
      const rafterOrder = 0.02 + (i / Math.max(1, rafterCount - 1)) * 0.24;

      const perpThickness = thickness * cosP;
      const rafterDepth = Math.max(0.08, Math.min(0.13, perpThickness * 0.6));
      const rafterNormalOffset = -rafterDepth * 0.5 - 0.002;

      for (const [d0, d1] of intervals) {
        const d0Clip = d0 + 0.16;
        const d1Clip = d1 - 0.16;
        const slopeLen = (d1Clip - d0Clip) / Math.max(0.2, cosP);
        if (slopeLen < 0.18) {
          continue;
        }
        const dMid = (d0Clip + d1Clip) * 0.5;
        const mx = rx * rVal + dx * dMid;
        const mz = rz * rVal + dz * dMid;
        const baseBotY = yBotAt(mx, mz);
        const cx = mx + normalUp[0] * rafterNormalOffset;
        const cy = baseBotY + normalUp[1] * rafterNormalOffset;
        const cz = mz + normalUp[2] * rafterNormalOffset;
        rafterBucket.addOrientedBox(
          [cx, cy, cz],
          axisR,
          normalUp,
          axisD,
          0.048,
          rafterDepth,
          slopeLen,
          stage,
          rafterOrder,
          [cx, cy - 0.08, cz],
        );
      }
    }
  }

  // 4. Material-Specific Cladding Relief Ribs (standing_seam lock ribs only — zero 3D grid boxes on metal_tile/soft_shingle!)
  emitRoofCladdingRelief(
    batcher,
    config.roofMaterial,
    tri.outerCCW,
    rx,
    rz,
    dx,
    dz,
    rMin,
    rMax,
    cosP,
    axisR,
    normalUp,
    axisD,
    yTopAt,
    stage,
    Math.min(0.86, deckOrder + 0.06),
  );
}

/**
 * Emits authentic Iskoni stepped cantilevered timber releases (`ступенчатые выпуски венцов бруса`)
 * along real longitudinal `exterior` / `load_bearing` wall axes (mauerlats, purlin walls) and paired
 * central gable ridges — ZERO artificial 45° diagonal braces!
 */
function emitSteppedGableReleases(
  timberBatcher: MeshBatcher,
  capBatcher: MeshBatcher,
  p0: Vec2,
  p1: Vec2,
  outX: number,
  outZ: number,
  dx: number,
  dz: number,
  pitchRad: number,
  yBotAt: (x: number, z: number) => number,
  isCanonicalRidgeSlope: boolean,
  plane: RoofPlaneSpec,
  blueprint: HouseBlueprint,
  config: HouseVisualConfig,
  stage: number,
  helpers: RoofCompilationHelpers,
): void {
  const metrics = getWallSystemMetrics(config.wallSystem);
  const isClt = metrics.constructionMode === 'clt_panels';
  const usesWhitePlank = !isClt && blueprint.architecturalStyle.cornerCapMode === 'white_plank';
  const usesExposedEnd = !isClt && blueprint.architecturalStyle.cornerCapMode === 'exposed_timber';
  const whiteCapRole: HouseMaterialRole =
    config.trimColor === 'white_ral9003' || config.trimColor === 'chocolate_ears'
      ? 'white_accent'
      : 'trim';

  const yAtP0 = yBotAt(p0[0], p0[1]);
  const yAtP1 = yBotAt(p1[0], p1[1]);
  const ridgeEnd = yAtP0 >= yAtP1 ? p0 : p1;
  const eaveEnd = yAtP0 >= yAtP1 ? p1 : p0;
  const edgeDx = eaveEnd[0] - ridgeEnd[0];
  const edgeDz = eaveEnd[1] - ridgeEnd[1];
  const edgeLen2D = Math.hypot(edgeDx, edgeDz);
  if (edgeLen2D < 0.8) {
    return;
  }

  const slopeHorizX = edgeDx / edgeLen2D;
  const slopeHorizZ = edgeDz / edgeLen2D;
  // Strictly right-handed lateral axis: (outX, 0, outZ) × (0, 1, 0) = (-outZ, 0, outX)
  const latX = -outZ;
  const latZ = outX;
  const tanP = Math.tan(pitchRad);

  interface ReleaseAxis {
    readonly px: number;
    readonly pz: number;
    readonly sEdge: number;
    readonly isRidge: boolean;
    readonly isLoadBearingInner: boolean;
    readonly hasActivePererub: boolean;
    readonly pererubTopY: number;
    readonly pererubMinY: number;
    readonly wallThickness: number;
    readonly wallHit: InwardWallHit;
  }

  const axes: ReleaseAxis[] = [];
  const hasNearbyAxis = (sEdge: number): boolean =>
    axes.some((a) => Math.abs(a.sEdge - sEdge) < 0.22);

  // Target story level owning the gable behind this roof plane
  const targetFloorLevel = Math.min(blueprint.specs.floors, plane.belongsToFloorLayer ?? 2);

  // A. Central paired gable ridge axis (`коньковый прогон`, canonical slope only!)
  if (isCanonicalRidgeSlope) {
    // Confirm a genuinely paired opposing roof slope meets at `ridgeEnd` (never mono-pitch high eaves)
    const hasPairedOppositeSlope = blueprint.roof.some((other) => {
      if (other.id === plane.id) return false;
      const oLen = Math.hypot(other.slopeDirection[0], other.slopeDirection[1]) || 1;
      const odx = other.slopeDirection[0] / oLen;
      const odz = other.slopeDirection[1] / oLen;
      if (dx * odx + dz * odz > -0.95) return false;
      if (!pointInPolygonXZ(ridgeEnd[0], ridgeEnd[1], other.footprintPolygon, 0.08)) return false;
      const yOther = evaluateSingleRoofPlaneY(other, ridgeEnd[0], ridgeEnd[1]);
      const ySelf = evaluateSingleRoofPlaneY(plane, ridgeEnd[0], ridgeEnd[1]);
      return Math.abs(yOther - ySelf) < 0.08;
    });

    if (hasPairedOppositeSlope) {
      const yRidgeCheck = yBotAt(ridgeEnd[0], ridgeEnd[1]) - 0.14;
      if (yRidgeCheck > 2.6) {
        const ridgeWallHit = findInwardWallHit(
          ridgeEnd[0],
          ridgeEnd[1],
          -outX,
          -outZ,
          yRidgeCheck,
          helpers.exteriorWallRecords,
          0.22,
          1.25,
          0.08,
        );
        if (ridgeWallHit && ridgeWallHit.distToOuterFace >= 0.16) {
          axes.push({
            px: ridgeEnd[0],
            pz: ridgeEnd[1],
            sEdge: 0,
            isRidge: true,
            isLoadBearingInner: false,
            hasActivePererub: false,
            pererubTopY: -Infinity,
            pererubMinY: ridgeWallHit.record.floor.elevationY,
            wallThickness: metrics.thicknessM,
            wallHit: ridgeWallHit,
          });
        }
      }
    }
  }

  // B. Real longitudinal structural walls (`exterior` & `load_bearing`) perpendicular to the gable wall
  for (const rec of helpers.structuralWallRecords) {
    if (rec.floor.level !== targetFloorLevel) {
      continue;
    }
    const dotOut = rec.tx * outX + rec.tz * outZ;
    if (Math.abs(dotOut) < 0.96) {
      continue;
    }

    // Choose the endpoint pointing toward this gable overhang (`+out`)
    const useEnd = dotOut > 0;
    const ep = useEnd ? rec.wall.end : rec.wall.start;
    const activePererub = useEnd ? rec.effectivePererubEnd : rec.effectivePererubStart;
    const pererubMinY = useEnd ? rec.endPererubMinY : rec.startPererubMinY;

    // Distance from endpoint outward to roof rake edge
    const dOut = (ridgeEnd[0] - ep[0]) * outX + (ridgeEnd[1] - ep[1]) * outZ;
    if (dOut < 0.22 || dOut > 1.25) {
      continue;
    }

    // Coordinate downhill from ridgeEnd along this slope's rake edge
    const sEdge = (ep[0] - ridgeEnd[0]) * slopeHorizX + (ep[1] - ridgeEnd[1]) * slopeHorizZ;
    if (sEdge <= 0.15 || sEdge >= edgeLen2D - 0.18) {
      continue;
    }
    if (hasNearbyAxis(sEdge)) {
      continue;
    }

    const px = ridgeEnd[0] + slopeHorizX * sEdge;
    const pz = ridgeEnd[1] + slopeHorizZ * sEdge;
    const yCheck = yBotAt(px, pz) - 0.12;
    if (yCheck < rec.floor.elevationY + 0.5) {
      continue;
    }

    // Verify a real exterior gable wall stands behind `(px, pz)` at this height (allow exact corner hit!)
    const wallHit = findInwardWallHit(
      px,
      pz,
      -outX,
      -outZ,
      yCheck,
      helpers.exteriorWallRecords,
      0.22,
      1.25,
      0.08,
    );
    if (!wallHit || wallHit.distToOuterFace < 0.16) {
      continue;
    }
    // Confirm the longitudinal wall endpoint actually meets this gable wall line (`<= 0.14m`)
    if (Math.abs(dOut - wallHit.distToCenterline) > 0.14) {
      continue;
    }

    const pererubTopY = activePererub
      ? rec.wall.extendsToRoof
        ? yBotAt(px, pz) + 0.2
        : rec.floor.elevationY + rec.floor.wallHeight
      : -Infinity;

    axes.push({
      px,
      pz,
      sEdge,
      isRidge: false,
      isLoadBearingInner: rec.wall.role === 'load_bearing',
      hasActivePererub: activePererub,
      pererubTopY,
      pererubMinY,
      wallThickness: rec.halfThickness * 2,
      wallHit,
    });
  }

  // Emit each validated release axis
  for (const axis of axes) {
    const {
      px,
      pz,
      isRidge,
      isLoadBearingInner,
      hasActivePererub,
      pererubTopY,
      pererubMinY,
      wallThickness,
      wallHit,
    } = axis;

    const beamW = isClt ? 0.14 : wallThickness;
    const ht = beamW * 0.5;
    const capHt = ht + (usesWhitePlank ? 0.012 : 0);

    // Exact roof soffit clipping heights across beam width (4mm strict clearance below soffit!)
    let yTopNeg: number;
    let yTopPos: number;
    let yTopPeak: number | null = null;
    let yCapTopNeg: number;
    let yCapTopPos: number;
    let yCapTopPeak: number | null = null;

    if (isRidge) {
      const yPeak = yBotAt(px, pz) - 0.004;
      yTopPeak = yPeak;
      yTopNeg = yPeak - ht * tanP;
      yTopPos = yPeak - ht * tanP;
      yCapTopPeak = yPeak;
      yCapTopNeg = yPeak - capHt * tanP;
      yCapTopPos = yPeak - capHt * tanP;
    } else {
      yTopNeg = yBotAt(px - latX * ht, pz - latZ * ht) - 0.004;
      yTopPos = yBotAt(px + latX * ht, pz + latZ * ht) - 0.004;
      yCapTopNeg = yBotAt(px - latX * capHt, pz - latZ * capHt) - 0.004;
      yCapTopPos = yBotAt(px + latX * capHt, pz + latZ * capHt) - 0.004;
    }
    const yTopMin = Math.min(yTopNeg, yTopPos);

    // 1. CLT-TERMO (`clt_panels`): sleek modern planed glued purlin beam without log steps or end caps
    if (isClt) {
      const beamH = 0.18;
      const yBot = yTopMin - beamH;
      if (yBot < wallHit.record.floor.elevationY + 0.25) continue;
      if (
        !evaluatePurlinOpeningClearance(
          wallHit.record,
          wallHit.sAlongWall,
          yBot,
          Math.max(yTopNeg, yTopPos),
          ht,
          blueprint,
        )
      ) {
        continue;
      }
      const rootDist = wallHit.distToOuterFace - 0.002;
      const tipDist = 0.055;
      if (rootDist - tipDist < 0.09) continue;

      emitSteppedTimberCourse(
        timberBatcher,
        capBatcher,
        px,
        pz,
        outX,
        outZ,
        latX,
        latZ,
        -rootDist,
        -tipDist,
        -rootDist,
        yBot,
        yTopNeg,
        yTopPos,
        yTopPeak,
        ht,
        0.003,
        true,
        'facade',
        whiteCapRole,
        yCapTopNeg,
        yCapTopPos,
        yCapTopPeak,
        stage,
        0.23,
      );

      const dMid = -(rootDist + tipDist) * 0.5;
      helpers.facadeObstacles.push({
        cx: px + outX * dMid,
        cz: pz + outZ * dMid,
        ux: outX,
        uz: outZ,
        halfU: (rootDist - tipDist) * 0.5,
        halfV: ht,
        yMin: yBot,
        yMax: Math.max(yTopNeg, yTopPos),
        kind: 'bracket',
      });
      continue;
    }

    // 2. Glued / Profiled Timber (`timber_courses`): authentic 2-3 course stepped cantilevered releases!
    const courseH = metrics.courseHeightM;
    const tipDist = usesWhitePlank ? 0.032 : 0.028;

    const existingPererubDistFromEdge =
      wallHit.distToCenterline - metrics.pererubLengthM - (usesWhitePlank ? 0.029 : 0);
    const hasPererubBehindTop = hasActivePererub && pererubTopY >= yTopMin - courseH * 0.5;
    const nominalRootDist = hasPererubBehindTop
      ? existingPererubDistFromEdge - 0.002
      : wallHit.distToOuterFace - 0.002;

    const projSpan = nominalRootDist - tipDist;
    if (projSpan < 0.08) {
      continue;
    }

    // Choose authentic Iskoni step profile (2 steps for ridges & white-plank corners/inner walls,
    // 3 full cantilevered timber steps for Acacia exposed-timber walls & bay side walls!)
    const availVertical = yTopMin - wallHit.record.floor.elevationY;
    let stepFracs: readonly number[];
    if (isRidge) {
      stepFracs = [1.0, 0.56];
    } else if (usesExposedEnd && availVertical >= 0.7 && projSpan >= 0.28) {
      stepFracs = [1.0, 0.66, 0.33];
    } else if (isLoadBearingInner && projSpan >= 0.34) {
      stepFracs = [1.0, 0.54];
    } else {
      stepFracs = [1.0, 0.52];
    }

    interface PlannedStep {
      readonly dIn: number;
      readonly dOut: number;
      readonly yBot: number;
      readonly yTopNeg: number;
      readonly yTopPos: number;
      readonly yTopPeak: number | null;
      readonly yCapTopNeg: number;
      readonly yCapTopPos: number;
      readonly yCapTopPeak: number | null;
    }

    const plannedSteps: PlannedStep[] = [];
    for (let k = 0; k < stepFracs.length; k++) {
      const frac = stepFracs[k]!;
      const yStepTopFlat = yTopMin - k * courseH;
      const yStepBot = yStepTopFlat - courseH;
      if (yStepBot < wallHit.record.floor.elevationY + 0.15) {
        break;
      }

      const stepTopNeg = k === 0 ? yTopNeg : yStepTopFlat;
      const stepTopPos = k === 0 ? yTopPos : yStepTopFlat;
      const stepTopPeak = k === 0 ? yTopPeak : null;
      const stepCapTopNeg = k === 0 ? yCapTopNeg : yStepTopFlat;
      const stepCapTopPos = k === 0 ? yCapTopPos : yStepTopFlat;
      const stepCapTopPeak = k === 0 ? yCapTopPeak : null;

      const clear = evaluatePurlinOpeningClearance(
        wallHit.record,
        wallHit.sAlongWall,
        yStepBot,
        Math.max(stepTopNeg, stepTopPos, stepTopPeak ?? stepTopNeg),
        capHt,
        blueprint,
      );
      if (!clear) {
        if (k === 0) {
          plannedSteps.length = 0;
        }
        break;
      }

      const pererubCoversStep = hasPererubBehindTop && yStepBot >= pererubMinY - 0.02;
      const stepRootDist = pererubCoversStep
        ? existingPererubDistFromEdge - 0.002
        : wallHit.distToOuterFace - 0.002;
      const stepTipDist = nominalRootDist - projSpan * frac;
      if (stepRootDist - stepTipDist < 0.06) {
        continue;
      }

      plannedSteps.push({
        dIn: -stepRootDist,
        dOut: -stepTipDist,
        yBot: yStepBot,
        yTopNeg: stepTopNeg,
        yTopPos: stepTopPos,
        yTopPeak: stepTopPeak,
        yCapTopNeg: stepCapTopNeg,
        yCapTopPos: stepCapTopPos,
        yCapTopPeak: stepCapTopPeak,
      });
    }

    const endCapMode: 'white_plank' | 'end_grain' | 'facade' = usesWhitePlank
      ? 'white_plank'
      : usesExposedEnd
        ? 'end_grain'
        : 'facade';

    for (let k = 0; k < plannedSteps.length; k++) {
      const step = plannedSteps[k]!;
      const nextStep = k + 1 < plannedSteps.length ? plannedSteps[k + 1]! : null;
      // Expose underside only past the shorter step directly beneath (zero buried horizontal coplanar overlap!)
      const dBotStart = nextStep ? Math.max(step.dIn, nextStep.dOut) : step.dIn;

      emitSteppedTimberCourse(
        timberBatcher,
        capBatcher,
        px,
        pz,
        outX,
        outZ,
        latX,
        latZ,
        step.dIn,
        step.dOut,
        dBotStart,
        step.yBot,
        step.yTopNeg,
        step.yTopPos,
        step.yTopPeak,
        ht,
        metrics.chamferM,
        k === 0,
        endCapMode,
        whiteCapRole,
        step.yCapTopNeg,
        step.yCapTopPos,
        step.yCapTopPeak,
        stage,
        0.22 + k * 0.02,
      );

      // Record bracket bounding box so downspouts & swan-necks stay 100% clear!
      const outerMostD = step.dOut + (usesWhitePlank ? 0.027 : 0);
      const dMid = (step.dIn + outerMostD) * 0.5;
      helpers.facadeObstacles.push({
        cx: px + outX * dMid,
        cz: pz + outZ * dMid,
        ux: outX,
        uz: outZ,
        halfU: (outerMostD - step.dIn) * 0.5,
        halfV: capHt,
        yMin: step.yBot,
        yMax: Math.max(step.yTopNeg, step.yTopPos, step.yTopPeak ?? step.yTopNeg),
        kind: 'bracket',
      });
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  Obstacle-Aware Zero-Collision Downspout, Hopper, Clamp & Shoe Engine      */
/* -------------------------------------------------------------------------- */

const DOWNSPOUT_PIPE_RADIUS = 0.036;
const DOWNSPOUT_AIR_GAP = 0.02;

function isCircleClearOfRect(
  px: number,
  pz: number,
  radius: number,
  yMin: number,
  yMax: number,
  rect: OrientedRectXZ,
): boolean {
  if (yMax <= rect.yMin + 1e-4 || yMin >= rect.yMax - 1e-4) {
    return true;
  }
  const rx = px - rect.cx;
  const rz = pz - rect.cz;
  const u = rx * rect.ux + rz * rect.uz;
  const v = rx * -rect.uz + rz * rect.ux;
  const cu = Math.max(-rect.halfU, Math.min(rect.halfU, u));
  const cv = Math.max(-rect.halfV, Math.min(rect.halfV, v));
  return Math.hypot(u - cu, v - cv) >= radius;
}

function minDistToPolygonEdgesXZ(px: number, pz: number, poly: readonly Vec2[]): number {
  let minD = Infinity;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const d = pointToSegmentDistXZ(px, pz, poly[i]!, poly[(i + 1) % n]!);
    if (d < minD) minD = d;
  }
  return minD;
}

function isCircleClearOfPlinth(
  px: number,
  pz: number,
  radius: number,
  yMin: number,
  yMax: number,
  plinth: PlinthPolyObstacle,
): boolean {
  if (yMax <= plinth.yMin + 1e-4 || yMin >= plinth.yMax - 1e-4) {
    return true;
  }
  if (pointInPolygonXZ(px, pz, plinth.poly, 0)) {
    return false;
  }
  return minDistToPolygonEdgesXZ(px, pz, plinth.poly) >= radius;
}

function isCircleClearOfAllObstacles(
  px: number,
  pz: number,
  radius: number,
  yMin: number,
  yMax: number,
  helpers: RoofCompilationHelpers,
): boolean {
  for (const obs of helpers.facadeObstacles) {
    if (!isCircleClearOfRect(px, pz, radius, yMin, yMax, obs)) {
      return false;
    }
  }
  for (const plinth of helpers.plinthPolygons) {
    if (!isCircleClearOfPlinth(px, pz, radius, yMin, yMax, plinth)) {
      return false;
    }
  }
  return true;
}

function isPointBlockedByLowerRoofOrAwning(
  px: number,
  pz: number,
  yTop: number,
  isLayer1: boolean,
  currentPlane: RoofPlaneSpec,
  blueprint: HouseBlueprint,
): boolean {
  if (!isLayer1) {
    for (const other of blueprint.roof) {
      if (other.id === currentPlane.id || (other.belongsToFloorLayer ?? 2) !== 1) {
        continue;
      }
      if (pointInPolygonXZ(px, pz, other.footprintPolygon, 0.14)) {
        const yLower = evaluateSingleRoofPlaneY(other, px, pz);
        if (yLower < yTop - 0.18) {
          return true;
        }
      }
    }
    // Acacia's curved rear-right terrace shade awning (`terraceAwning.ts`) occupies X ∈ [-0.25, 7.60], Z ∈ [-6.10, -1.65]
    if (
      blueprint.id === 'acacia' &&
      px >= -0.25 &&
      px <= 7.6 &&
      pz >= -6.1 &&
      pz <= -1.65 &&
      yTop > 3.2
    ) {
      return true;
    }
  }
  return false;
}

function isSegmentClearOfAllObstacles(
  p0: Vec3,
  p1: Vec3,
  radius: number,
  isLayer1: boolean,
  currentPlane: RoofPlaneSpec,
  blueprint: HouseBlueprint,
  helpers: RoofCompilationHelpers,
): boolean {
  const steps = 10;
  for (let s = 1; s < steps; s++) {
    const t = s / steps;
    const x = p0[0] + (p1[0] - p0[0]) * t;
    const y = p0[1] + (p1[1] - p0[1]) * t;
    const z = p0[2] + (p1[2] - p0[2]) * t;
    if (!isCircleClearOfAllObstacles(x, z, radius, y - radius, y + radius, helpers)) {
      return false;
    }
    if (isPointBlockedByLowerRoofOrAwning(x, z, y + 0.1, isLayer1, currentPlane, blueprint)) {
      return false;
    }
  }
  return true;
}

/**
 * Trims exposed eave gutter ends back slightly whenever a canopy eave starts directly against
 * a perpendicular vertical house wall (e.g. Junko front porch eaves abutting the front wall)
 * so eave troughs never penetrate exterior timber cladding across 140..240mm wall systems.
 */
function trimGutterEndsForWallClearance(
  gp0: Vec2,
  gLen: number,
  ux: number,
  uz: number,
  outX: number,
  outZ: number,
  gOff: number,
  gY: number,
  initialTrimStart: number,
  initialTrimEnd: number,
  helpers: RoofCompilationHelpers,
): { readonly trimStart: number; readonly trimEnd: number } {
  let trimStart = initialTrimStart;
  let trimEnd = initialTrimEnd;
  const gHalfW = 0.058;
  const gYMin = gY - 0.048;
  const gYMax = gY + 0.048;

  const hitsWallAt = (t: number): boolean => {
    const gx = gp0[0] + ux * t + outX * gOff;
    const gz = gp0[1] + uz * t + outZ * gOff;
    for (const obs of helpers.facadeObstacles) {
      if (obs.kind !== 'wall' && obs.kind !== 'pererub' && obs.kind !== 'white_cap') continue;
      if (!isCircleClearOfRect(gx, gz, gHalfW, gYMin, gYMax, obs)) {
        return true;
      }
    }
    return false;
  };

  while (trimStart < gLen * 0.45 && hitsWallAt(trimStart)) {
    trimStart += 0.015;
  }
  if (trimStart > initialTrimStart) {
    trimStart += 0.008;
  }
  while (trimEnd < gLen * 0.45 && hitsWallAt(gLen - trimEnd)) {
    trimEnd += 0.015;
  }
  if (trimEnd > initialTrimEnd) {
    trimEnd += 0.008;
  }

  return { trimStart, trimEnd };
}

/**
 * Finds the nearest exterior support surface distance along `(-dirX, -dirZ)` from `(pipeX, pipeZ)`
 * at elevation `yClamp`, so pipe clamp standoff pins terminate cleanly 2mm outside the real
 * white plank, pererub, CLT wall, or column face (optically flush, zero geometric penetration!).
 */
function findClampMountDistance(
  pipeX: number,
  pipeZ: number,
  dirX: number,
  dirZ: number,
  yClamp: number,
  helpers: RoofCompilationHelpers,
): number | null {
  let bestDist: number | null = null;
  for (const obs of helpers.facadeObstacles) {
    if (
      obs.kind !== 'wall' &&
      obs.kind !== 'pererub' &&
      obs.kind !== 'white_cap' &&
      obs.kind !== 'column'
    ) {
      continue;
    }
    if (yClamp < obs.yMin + 0.04 || yClamp > obs.yMax - 0.04) {
      continue;
    }
    // March inward from pipe center along (-dirX, -dirZ) in 2mm steps up to 0.22m to find exact contact face
    for (let d = DOWNSPOUT_PIPE_RADIUS; d <= 0.22; d += 0.004) {
      const sx = pipeX - dirX * d;
      const sz = pipeZ - dirZ * d;
      if (!isCircleClearOfRect(sx, sz, 0.004, yClamp - 0.015, yClamp + 0.015, obs)) {
        if (bestDist === null || d < bestDist) {
          bestDist = d;
        }
        break;
      }
    }
  }
  return bestDist;
}

interface ResolvedDownspout {
  readonly gutterX: number;
  readonly gutterZ: number;
  readonly pipeX: number;
  readonly pipeZ: number;
  readonly pipeBottomY: number;
  readonly elbowY: number;
  readonly mountDirX: number;
  readonly mountDirZ: number;
  readonly shoeDirX: number;
  readonly shoeDirZ: number;
  readonly outX: number;
  readonly outZ: number;
  readonly clampMounts: readonly { readonly y: number; readonly mountDist: number }[];
}

/**
 * Resolves a strictly orthogonal, zero-collision downspout anchor onto a real Floor 1 column or
 * exterior wall corner:
 * - Hopper `(gutterX, gutterZ)` shares the EXACT coordinate `tAlong` along the eave as `(pipeX, pipeZ)`,
 *   so the swan-neck bends strictly in the vertical plane perpendicular to the eave (ZERO diagonal skew!).
 * - Vertical pipe cylinder clears every wall, pererub, white corner cap, window/door casing, stone
 *   plinth, plinth drip flashing, terrace plinth/deck, entry step, column, and railing by >= 18..22mm!
 * - Computes exact clamp standoff distances back to the real supporting wall/pererub/column face.
 */
function resolveDownspoutAnchor(
  da: Vec2,
  gp0: Vec2,
  gLen: number,
  hopperMinT: number,
  hopperMaxT: number,
  ux: number,
  uz: number,
  outX: number,
  outZ: number,
  gOff: number,
  topPipeY: number,
  isLayer1: boolean,
  coversMainBuilding: boolean,
  currentPlane: RoofPlaneSpec,
  blueprint: HouseBlueprint,
  helpers: RoofCompilationHelpers,
): ResolvedDownspout | null {
  const isDuplicate = (px: number, pz: number): boolean =>
    helpers.placedDownspouts.some((prev) => Math.hypot(prev[0] - px, prev[1] - pz) < 0.45);

  const checkRadius = DOWNSPOUT_PIPE_RADIUS + DOWNSPOUT_AIR_GAP;
  const strictRadius = DOWNSPOUT_PIPE_RADIUS + 0.008;

  const evaluateCandidate = (
    originX: number,
    originZ: number,
    mountDirX: number,
    mountDirZ: number,
    minDist: number,
    maxDist: number,
    supportTopLimitY: number,
  ): ResolvedDownspout | null => {
    // Sweep outward along (mountDirX, mountDirZ) to clear walls, pererubs, white planks, plinths & decks
    for (let d = minDist; d <= maxDist + 1e-4; d += 0.006) {
      const pipeX = originX + mountDirX * d;
      const pipeZ = originZ + mountDirZ * d;
      if (isDuplicate(pipeX, pipeZ)) {
        continue;
      }

      // Strictly orthogonal hopper projection onto the physical eave gutter segment!
      const tPipe = (pipeX - gp0[0]) * ux + (pipeZ - gp0[1]) * uz;
      if (tPipe < hopperMinT || tPipe > hopperMaxT) {
        continue;
      }
      const gutterX = gp0[0] + ux * tPipe;
      const gutterZ = gp0[1] + uz * tPipe;
      const hopperX = gutterX + outX * gOff;
      const hopperZ = gutterZ + outZ * gOff;

      // Verify pipe sits strictly behind the hopper along out (so swan-neck leans back toward house)
      const horizBack = (hopperX - pipeX) * outX + (hopperZ - pipeZ) * outZ;
      if (horizBack < 0.04 || horizBack > 1.25) {
        continue;
      }

      // Guard against upper-story pipes spearing through lower 1-story roofs or Acacia's terrace awning
      if (
        isPointBlockedByLowerRoofOrAwning(pipeX, pipeZ, topPipeY, isLayer1, currentPlane, blueprint) ||
        isPointBlockedByLowerRoofOrAwning(hopperX, hopperZ, topPipeY, isLayer1, currentPlane, blueprint)
      ) {
        continue;
      }

      // Determine bottom elevation: terminate cleanly above terrace deck if standing directly on one
      let overDeckY: number | null = null;
      for (const tf of blueprint.foundation.terraceFootprints) {
        if (pointInPolygonXZ(pipeX, pipeZ, tf.polygon, 0.035)) {
          overDeckY = tf.deckElevationY;
          break;
        }
      }
      const pipeBottomY = overDeckY !== null ? overDeckY + 0.1 : 0.16;
      const swanDrop = Math.max(0.24, Math.min(0.52, horizBack * 0.85));
      const elbowY = Math.max(pipeBottomY + 0.28, topPipeY - swanDrop);
      if (elbowY >= topPipeY - 0.14) {
        continue;
      }

      // Verify full vertical shaft clearance against EVERY facade & plinth obstacle!
      if (!isCircleClearOfAllObstacles(pipeX, pipeZ, checkRadius, pipeBottomY - 0.04, elbowY + 0.04, helpers)) {
        continue;
      }

      // Verify collector hopper & orthogonal swan-neck segment clearance!
      if (
        !isCircleClearOfAllObstacles(hopperX, hopperZ, 0.068, topPipeY - 0.12, topPipeY + 0.02, helpers) ||
        !isSegmentClearOfAllObstacles(
          [hopperX, topPipeY - 0.095, hopperZ],
          [pipeX, elbowY, pipeZ],
          strictRadius,
          isLayer1,
          currentPlane,
          blueprint,
          helpers,
        )
      ) {
        continue;
      }

      // Choose clean outward 45° bottom shoe direction clear of steps, plinths, and decks
      let shoeDirX = mountDirX;
      let shoeDirZ = mountDirZ;
      const shoeTipY = overDeckY !== null ? overDeckY + 0.055 : Math.max(0.08, pipeBottomY - 0.055);
      const tryShoeDirs: readonly Vec2[] = [
        [outX, outZ],
        [mountDirX, mountDirZ],
        [-ux, -uz],
        [ux, uz],
      ];
      let shoeClear = false;
      for (const [sdx, sdz] of tryShoeDirs) {
        const sTipX = pipeX + sdx * 0.135;
        const sTipZ = pipeZ + sdz * 0.135;
        if (
          isCircleClearOfAllObstacles(sTipX, sTipZ, strictRadius, shoeTipY - 0.035, pipeBottomY + 0.06, helpers) &&
          isSegmentClearOfAllObstacles(
            [pipeX, pipeBottomY + 0.02, pipeZ],
            [sTipX, shoeTipY, sTipZ],
            strictRadius,
            isLayer1,
            currentPlane,
            blueprint,
            helpers,
          )
        ) {
          shoeDirX = sdx;
          shoeDirZ = sdz;
          shoeClear = true;
          break;
        }
      }
      if (!shoeClear) {
        continue;
      }

      // Compute 2–3 architectural pipe clamps anchored strictly to solid wall/pererub/column face!
      const minClampY = Math.max(pipeBottomY + 0.24, helpers.floor1ElevationY + 0.28);
      const maxClampY = Math.min(elbowY - 0.16, supportTopLimitY - 0.14);
      const clampMounts: { y: number; mountDist: number }[] = [];
      if (maxClampY > minClampY + 0.25) {
        const pipeSpan = maxClampY - minClampY;
        const fracs = pipeSpan >= 2.2 ? [0.08, 0.52, 0.94] : [0.15, 0.85];
        for (const f of fracs) {
          const cy = minClampY + pipeSpan * f;
          const md = findClampMountDistance(pipeX, pipeZ, mountDirX, mountDirZ, cy, helpers);
          if (md !== null && md > DOWNSPOUT_PIPE_RADIUS + 0.006 && md <= 0.18) {
            clampMounts.push({ y: cy, mountDist: md });
          }
        }
      }

      return {
        gutterX,
        gutterZ,
        pipeX,
        pipeZ,
        pipeBottomY,
        elbowY,
        mountDirX,
        mountDirZ,
        shoeDirX,
        shoeDirZ,
        outX,
        outZ,
        clampMounts,
      };
    }
    return null;
  };

  // 1. Check if a Floor 1 ColumnSpec stands directly behind this eave end (porches & covered terraces!)
  let bestCol: { readonly col: ColumnSpec; readonly dist: number } | null = null;
  for (const col of helpers.floor1Columns) {
    const tAlong = (col.position[0] - gp0[0]) * ux + (col.position[1] - gp0[1]) * uz;
    if (tAlong < -0.25 || tAlong > gLen + 0.25) {
      continue;
    }
    const clampedT = Math.max(0.08, Math.min(gLen - 0.08, tAlong));
    const projX = gp0[0] + ux * clampedT;
    const projZ = gp0[1] + uz * clampedT;
    const perpInset = (projX - col.position[0]) * outX + (projZ - col.position[1]) * outZ;
    if (perpInset < 0.04 || perpInset > 0.85) {
      continue;
    }
    const alongDist = Math.hypot(projX - da[0], projZ - da[1]);
    if (alongDist > 0.85) {
      continue;
    }
    const dist = Math.hypot(col.position[0] - da[0], col.position[1] - da[1]);
    if (!bestCol || dist < bestCol.dist) {
      bestCol = { col, dist };
    }
  }

  if (bestCol) {
    const { col } = bestCol;
    const colHalf = col.sectionSize * 0.5;
    const colTopY = helpers.floor1ElevationY + col.height;
    // Try eave-outward face first; if blocked (e.g. Acacia front porch steps), try lateral outer column faces!
    const tCol = (col.position[0] - gp0[0]) * ux + (col.position[1] - gp0[1]) * uz;
    const outerLatSign = tCol < gLen * 0.5 ? -1 : 1;
    const mountCandidates: readonly Vec2[] = [
      [outX, outZ],
      [outerLatSign * ux, outerLatSign * uz],
      [-outerLatSign * ux, -outerLatSign * uz],
    ];
    for (const [mx, mz] of mountCandidates) {
      const res = evaluateCandidate(
        col.position[0],
        col.position[1],
        mx,
        mz,
        colHalf + checkRadius,
        0.29, // keeps cylinder vertices <= 0.33m from column center (< 0.35m invariant!)
        colTopY,
      );
      if (res) {
        return res;
      }
    }
    return null;
  }

  // Open 1-story porch/terrace canopies NEVER fall back to distant wall corners -> omit floating pipe!
  if (isLayer1 && !coversMainBuilding) {
    return null;
  }

  // 2. Main building roofs & heated 1-story wings: find nearest exterior wall corner within 1.15m
  let bestCorner: { readonly corner: ExteriorCornerAnchor; readonly dist: number } | null = null;
  for (const corner of helpers.exteriorCorners) {
    const dist = Math.hypot(corner.x - da[0], corner.z - da[1]);
    if (dist <= 1.15 && (!bestCorner || dist < bestCorner.dist)) {
      bestCorner = { corner, dist };
    }
  }
  if (!bestCorner) {
    return null;
  }

  const { corner } = bestCorner;
  const maxSupportY = topPipeY - 0.25;
  return evaluateCandidate(
    corner.x,
    corner.z,
    outX,
    outZ,
    corner.halfThickness + checkRadius,
    0.365, // keeps cylinder vertices <= 0.405m from corner centerline (< 0.42m invariant across 140..240mm!)
    maxSupportY,
  );
}

/**
 * Emits a complete, zero-collision architectural rainwater downspout:
 * - Tapered profiled rainwater collector hopper (`воронка`) strictly aligned with the pipe
 * - Orthogonal swan-neck elbow strictly in the vertical plane perpendicular to the eave
 * - 8-sided vertical pipe shaft + elbow/shoe coupling collars
 * - 2–3 architectural clamp collar rings with horizontal standoff mounting pins to the support face
 * - Clean 45° bottom kickout shoe directed outward away from the building
 */
function emitDownspoutAssembly(
  gutterBucket: ReturnType<MeshBatcher['bucket']>,
  resolved: ResolvedDownspout,
  gOff: number,
  topPipeY: number,
  stage: number,
): void {
  const {
    gutterX,
    gutterZ,
    pipeX,
    pipeZ,
    pipeBottomY,
    elbowY,
    mountDirX,
    mountDirZ,
    shoeDirX,
    shoeDirZ,
    outX,
    outZ,
    clampMounts,
  } = resolved;

  const hopperX = gutterX + outX * gOff;
  const hopperZ = gutterZ + outZ * gOff;
  const hopperAnchor: Vec3 = [hopperX, topPipeY - 0.11, hopperZ];
  const pipeAnchor: Vec3 = [pipeX, pipeBottomY, pipeZ];

  // 1. Profiled architectural rainwater collector hopper (`воронка`) beneath eave gutter
  gutterBucket.addCylinder(
    hopperX,
    topPipeY - 0.032,
    topPipeY - 0.012,
    hopperZ,
    0.068,
    0.072,
    8,
    stage,
    0.92,
    hopperAnchor,
  );
  gutterBucket.addCylinder(
    hopperX,
    topPipeY - 0.112,
    topPipeY - 0.032,
    hopperZ,
    0.04,
    0.068,
    8,
    stage,
    0.93,
    hopperAnchor,
  );

  // 2. Orthogonal swan-neck elbow from collector hopper outlet straight back to vertical pipe top
  gutterBucket.addBeam(
    [hopperX, topPipeY - 0.095, hopperZ],
    [pipeX, elbowY, pipeZ],
    0.068,
    0.068,
    stage,
    0.94,
    [pipeX, elbowY, pipeZ],
  );

  // Upper elbow coupling collar
  gutterBucket.addCylinder(
    pipeX,
    elbowY - 0.025,
    elbowY + 0.025,
    pipeZ,
    0.042,
    0.042,
    8,
    stage,
    0.945,
    [pipeX, elbowY, pipeZ],
  );

  // 3. Vertical downspout pipe shaft (`72 mm` diameter, 8-sided crisp profile)
  gutterBucket.addCylinder(
    pipeX,
    pipeBottomY,
    elbowY,
    pipeZ,
    DOWNSPOUT_PIPE_RADIUS,
    DOWNSPOUT_PIPE_RADIUS,
    8,
    stage,
    0.95,
    pipeAnchor,
  );

  // 4. Architectural pipe clamp rings & horizontal standoff brackets (`хомуты крепления`)
  for (const clamp of clampMounts) {
    gutterBucket.addCylinder(
      pipeX,
      clamp.y - 0.016,
      clamp.y + 0.016,
      pipeZ,
      0.043,
      0.043,
      8,
      stage,
      0.955,
      [pipeX, clamp.y, pipeZ],
    );
    // Horizontal mounting pin bridging from collar back to 2mm outside the real support face
    const pinStartD = DOWNSPOUT_PIPE_RADIUS + 0.004;
    const pinEndD = Math.max(pinStartD + 0.008, clamp.mountDist - 0.002);
    gutterBucket.addBeam(
      [pipeX - mountDirX * pinStartD, clamp.y, pipeZ - mountDirZ * pinStartD],
      [pipeX - mountDirX * pinEndD, clamp.y, pipeZ - mountDirZ * pinEndD],
      0.016,
      0.016,
      stage,
      0.956,
      [pipeX, clamp.y, pipeZ],
    );
  }

  // 5. Lower coupling ring + crisp 45° bottom kickout shoe (`нижний отмет 45°`)
  gutterBucket.addCylinder(
    pipeX,
    pipeBottomY - 0.01,
    pipeBottomY + 0.036,
    pipeZ,
    0.042,
    0.042,
    8,
    stage,
    0.958,
    pipeAnchor,
  );
  const shoeTipY = Math.max(0.08, pipeBottomY - 0.055);
  gutterBucket.addBeam(
    [pipeX, pipeBottomY + 0.02, pipeZ],
    [pipeX + shoeDirX * 0.135, shoeTipY, pipeZ + shoeDirZ * 0.135],
    0.068,
    0.068,
    stage,
    0.96,
    pipeAnchor,
  );
}

/**
 * Automatically closes freestanding cross-gable porch tympanums (horizontal boarded gable wall
 * above a solid porch header lintel beam + side tie beams + finished flat ceiling soffit, e.g.
 * Begonia front/rear porches and Junko front/rear porches) and adds structural eave header beams
 * atop columns for single-slope lean-to porch/terrace canopies (Acacia loggia/porch, Junko terrace).
 */
function clampBeamDistanceBeforePererubs(
  originXZ: Vec2,
  dirXZ: Vec2,
  beamHalfW: number,
  nominalDist: number,
  blueprint: HouseBlueprint,
  config: HouseVisualConfig,
): number {
  const metrics = getWallSystemMetrics(config.wallSystem);
  const floor1 = blueprint.floors[0];
  if (!floor1) {
    return nominalDist;
  }

  const hasPererubs = metrics.constructionMode === 'timber_courses' && metrics.pererubLengthM > 0;
  const extraCapS =
    hasPererubs && blueprint.architecturalStyle.cornerCapMode === 'white_plank' ? 0.032 : 0;
  const extraCapW =
    hasPererubs && blueprint.architecturalStyle.cornerCapMode === 'white_plank' ? 0.016 : 0;
  const [ox, oz] = originXZ;
  const [vx, vz] = dirXZ;
  const px = -vz;
  const pz = vx;
  const uTol = beamHalfW + 0.018;
  let stopDist = nominalDist;

  for (const wall of floor1.walls) {
    if (wall.role !== 'exterior' && wall.role !== 'load_bearing') {
      continue;
    }
    const wdx = wall.end[0] - wall.start[0];
    const wdz = wall.end[1] - wall.start[1];
    const wLen = Math.hypot(wdx, wdz);
    if (wLen < 1e-4) continue;
    const tx = wdx / wLen;
    const tz = wdz / wLen;
    const nx = -tz;
    const nz = tx;
    const halfT = (wall.thicknessOverride ?? metrics.thicknessM) * 0.5;
    const wHalf = halfT + extraCapW;

    const boxes: Array<readonly [number, number, number]> = [];
    // Main exterior wall outer face (clamps CLT 220mm / glued 240mm wall faces protruding past mainFootprint!)
    if (wall.role === 'exterior') {
      boxes.push([-halfT, wLen + halfT, halfT]);
    }
    if (hasPererubs && wall.pererubStart) {
      boxes.push([-metrics.pererubLengthM - extraCapS, 0, wHalf]);
    }
    if (hasPererubs && wall.pererubEnd) {
      boxes.push([wLen, wLen + metrics.pererubLengthM + extraCapS, wHalf]);
    }

    for (const [s0, s1, bHalf] of boxes) {
      let tMin = Infinity;
      let tMax = -Infinity;
      let uMin = Infinity;
      let uMax = -Infinity;

      for (const sVal of [s0, s1]) {
        for (const nSign of [-1, 1]) {
          const cx = wall.start[0] + tx * sVal + nx * (nSign * bHalf);
          const cz = wall.start[1] + tz * sVal + nz * (nSign * bHalf);
          const rx = cx - ox;
          const rz = cz - oz;
          const t = rx * vx + rz * vz;
          const u = rx * px + rz * pz;
          if (t < tMin) tMin = t;
          if (t > tMax) tMax = t;
          if (u < uMin) uMin = u;
          if (u > uMax) uMax = u;
        }
      }

      if (uMax >= -uTol && uMin <= uTol && tMax > 0.05 && tMin > 0.05 && tMin < stopDist) {
        stopDist = Math.min(stopDist, tMin - 0.012);
      }
    }
  }

  return Math.max(0, stopDist);
}

function emitPorchGableTympanumsAndHeaders(
  planeBatchers: readonly MeshBatcher[],
  blueprint: HouseBlueprint,
  config: HouseVisualConfig,
  soffitRole: HouseMaterialRole,
  fasciaRole: HouseMaterialRole,
  helpers: RoofCompilationHelpers,
): void {
  const { floor1Columns, floor1ElevationY, exteriorWalls } = helpers;
  if (floor1Columns.length === 0) {
    return;
  }

  const stage = ASSEMBLY_STAGES.ROOF;
  const planes = blueprint.roof;
  const handledPlanes = new Set<number>();
  const mainFootprint = blueprint.foundation.mainFootprint;
  const mainCentroid = polygonCentroid(mainFootprint);

  // Header beam material: warm honey timber on Begonia/Acacia, crisp white on Junko
  const headerBeamRole: HouseMaterialRole =
    !blueprint.architecturalStyle.hasWhiteSoffits ||
    blueprint.architecturalStyle.defaultCasingStyle === 'eared_dark'
      ? 'facade_timber'
      : fasciaRole;

  // 1. Detect symmetric freestanding cross-gable porch roof pairs
  for (let i = 0; i < planes.length; i++) {
    if (handledPlanes.has(i)) continue;
    const planeA = planes[i]!;
    const layerA = planeA.belongsToFloorLayer ?? 2;
    const lenA = Math.hypot(planeA.slopeDirection[0], planeA.slopeDirection[1]) || 1;
    const dxA = planeA.slopeDirection[0] / lenA;
    const dzA = planeA.slopeDirection[1] / lenA;

    for (let j = i + 1; j < planes.length; j++) {
      if (handledPlanes.has(j)) continue;
      const planeB = planes[j]!;
      if ((planeB.belongsToFloorLayer ?? 2) !== layerA) continue;

      const lenB = Math.hypot(planeB.slopeDirection[0], planeB.slopeDirection[1]) || 1;
      const dxB = planeB.slopeDirection[0] / lenB;
      const dzB = planeB.slopeDirection[1] / lenB;
      // Opposite downhill slopes
      if (dxA * dxB + dzA * dzB > -0.98) continue;

      const rx = dzA;
      const rz = -dxA;

      let dMinA = Infinity;
      for (const pt of planeA.footprintPolygon) {
        const d = pt[0] * dxA + pt[1] * dzA;
        if (d < dMinA) dMinA = d;
      }
      let dMinB = Infinity;
      for (const pt of planeB.footprintPolygon) {
        const d = pt[0] * dxB + pt[1] * dzB;
        if (d < dMinB) dMinB = d;
      }
      if (Math.abs(dMinA + dMinB) > 0.08) continue;

      const toXZ = (r: number, uA: number): Vec2 => [
        rx * r + dxA * (dMinA + uA),
        rz * r + dzA * (dMinA + uA),
      ];

      const colsA = floor1Columns.filter((col) => {
        const uA = col.position[0] * dxA + col.position[1] * dzA - dMinA;
        return uA > 0.25 && pointInPolygonXZ(col.position[0], col.position[1], planeA.footprintPolygon, 0.15);
      });
      const colsB = floor1Columns.filter((col) => {
        const uA = col.position[0] * dxA + col.position[1] * dzA - dMinA;
        return uA < -0.25 && pointInPolygonXZ(col.position[0], col.position[1], planeB.footprintPolygon, 0.15);
      });
      if (colsA.length === 0 || colsB.length === 0) continue;

      let matchedPair: { readonly colA: ColumnSpec; readonly colB: ColumnSpec; readonly rCol: number } | null = null;
      for (const colA of colsA) {
        const rA = colA.position[0] * rx + colA.position[1] * rz;
        for (const colB of colsB) {
          const rB = colB.position[0] * rx + colB.position[1] * rz;
          if (Math.abs(rA - rB) < 0.25) {
            matchedPair = { colA, colB, rCol: (rA + rB) * 0.5 };
            break;
          }
        }
        if (matchedPair) break;
      }
      if (!matchedPair) continue;

      const { colA, colB, rCol } = matchedPair;
      const ridgePt = toXZ(rCol, 0);

      const yRidgeA = evaluateSingleRoofPlaneY(planeA, ridgePt[0], ridgePt[1]);
      const yRidgeB = evaluateSingleRoofPlaneY(planeB, ridgePt[0], ridgePt[1]);
      if (Math.abs(yRidgeA - yRidgeB) > 0.08) continue;

      const hasWallAtColLine = exteriorWalls.some(
        (w) => pointToSegmentDistXZ(ridgePt[0], ridgePt[1], w.start, w.end) < 0.35,
      );
      if (hasWallAtColLine) continue;

      handledPlanes.add(i);
      handledPlanes.add(j);

      const batcher = planeBatchers[i]!;
      const uColA = colA.position[0] * dxA + colA.position[1] * dzA - dMinA;
      const uColB = colB.position[0] * dxA + colB.position[1] * dzA - dMinA;

      const ySoffitA = evaluateSingleRoofPlaneY(planeA, colA.position[0], colA.position[1]) - 0.06;
      const ySoffitB = evaluateSingleRoofPlaneY(planeB, colB.position[0], colB.position[1]) - 0.06;
      const yRidgeSoffit = Math.min(yRidgeA, yRidgeB) - 0.06;
      const colTopY = floor1ElevationY + Math.max(colA.height, colB.height);

      const beamTopY = Math.min(ySoffitA, ySoffitB);
      let beamBotY = Math.max(floor1ElevationY + 2.2, Math.min(colTopY - 0.015, beamTopY - 0.16));
      if (beamTopY - beamBotY < 0.12) {
        beamBotY = beamTopY - 0.14;
      }
      const beamH = Math.max(0.1, beamTopY - beamBotY);

      const ax: Vec3 = [dxA, 0, dzA];
      const ay: Vec3 = [0, 1, 0];
      const az: Vec3 = [-rx, 0, -rz];

      // A. Horizontal porch lintel / header beam resting squarely across the two porch columns
      const uStart = uColB - colB.sectionSize * 0.55;
      const uEnd = uColA + colA.sectionSize * 0.55;
      const spanU = uEnd - uStart;
      const uMid = (uStart + uEnd) * 0.5;
      const headerCenterXZ = toXZ(rCol, uMid);
      const headerAnchor: Vec3 = [headerCenterXZ[0], beamBotY, headerCenterXZ[1]];

      batcher.bucket(headerBeamRole).addOrientedBox(
        [headerCenterXZ[0], beamBotY + beamH * 0.5, headerCenterXZ[1]],
        ax,
        ay,
        az,
        spanU,
        beamH,
        0.165,
        stage,
        0.34,
        headerAnchor,
      );

      // B. Closed triangular gable tympanum wall directly above header beam (watertight exact-slope horizontal boarding!)
      const tanA = Math.tan((planeA.pitchDeg * Math.PI) / 180);
      const tanB = Math.tan((planeB.pitchDeg * Math.PI) / 180);
      const courseH = 0.135;
      const halfBoardT = 0.068;
      const tympanumBucket = batcher.bucket(soffitRole);
      const nFront: Vec3 = [az[0], 0, az[2]];
      const nBack: Vec3 = [-az[0], 0, -az[2]];

      const pt3 = (uVal: number, yVal: number, zOff: number): Vec3 => {
        const xz = toXZ(rCol, uVal);
        return [xz[0] + az[0] * zOff, yVal, xz[1] + az[2] * zOff];
      };

      for (let y0 = beamTopY; y0 < yRidgeSoffit - 0.008; y0 += courseH) {
        const y1 = Math.min(yRidgeSoffit, y0 + courseH);
        const h = y1 - y0;
        if (h < 0.01) break;
        const yTopFace = Math.min(yRidgeSoffit, y1 - 0.003);

        const u0R = Math.min(uColA + 0.02, (yRidgeSoffit - y0) / tanA);
        const u0L = Math.max(uColB - 0.02, -(yRidgeSoffit - y0) / tanB);
        const u1R = Math.min(uColA + 0.02, Math.max(0, (yRidgeSoffit - yTopFace) / tanA));
        const u1L = Math.max(uColB - 0.02, Math.min(0, -(yRidgeSoffit - yTopFace) / tanB));
        if (u0R - u0L < 0.03) continue;

        const isTopApexTri = u1R - u1L < 0.02;
        if (isTopApexTri) {
          const uPeak = (u1L + u1R) * 0.5;
          tympanumBucket.addTriangle(
            pt3(u0L, y0, halfBoardT),
            pt3(u0R, y0, halfBoardT),
            pt3(uPeak, yTopFace, halfBoardT),
            [u0L, y0],
            [u0R, y0],
            [uPeak, yTopFace],
            stage,
            0.38,
            headerAnchor,
            nFront,
          );
          tympanumBucket.addTriangle(
            pt3(u0R, y0, -halfBoardT),
            pt3(u0L, y0, -halfBoardT),
            pt3(uPeak, yTopFace, -halfBoardT),
            [u0R, y0],
            [u0L, y0],
            [uPeak, yTopFace],
            stage,
            0.38,
            headerAnchor,
            nBack,
          );
        } else {
          tympanumBucket.addQuad(
            pt3(u0L, y0, halfBoardT),
            pt3(u0R, y0, halfBoardT),
            pt3(u1R, yTopFace, halfBoardT),
            pt3(u1L, yTopFace, halfBoardT),
            [u0L, y0],
            [u0R, y0],
            [u1R, yTopFace],
            [u1L, yTopFace],
            stage,
            0.38,
            headerAnchor,
            nFront,
          );
          tympanumBucket.addQuad(
            pt3(u0R, y0, -halfBoardT),
            pt3(u0L, y0, -halfBoardT),
            pt3(u1L, yTopFace, -halfBoardT),
            pt3(u1R, yTopFace, -halfBoardT),
            [u0R, y0],
            [u0L, y0],
            [u1L, yTopFace],
            [u1R, yTopFace],
            stage,
            0.38,
            headerAnchor,
            nBack,
          );
        }
      }

      // C. Side eave tie beams & finished flat porch ceiling soffit back to the main house wall
      const toMainX = mainCentroid[0] - ridgePt[0];
      const toMainZ = mainCentroid[1] - ridgePt[1];
      const backSign = toMainX * rx + toMainZ * rz >= 0 ? 1 : -1;
      const wallHits = clipLineToPolygonXZ(ridgePt, [backSign * rx, backSign * rz], mainFootprint);
      let backDist: number | null = null;
      for (const [t0] of wallHits) {
        if (t0 > 0.25 && t0 < 3.6 && (backDist === null || t0 < backDist)) {
          backDist = t0;
        }
      }

      if (backDist !== null) {
        const headerHalfD = 0.0825;
        const baseTieLen = Math.max(0.1, backDist - headerHalfD - 0.01);
        const tieH = Math.max(0.08, beamH - 0.006);

        for (const uSide of [uColA, uColB]) {
          const tieOrigin = toXZ(rCol + backSign * headerHalfD, uSide);
          const tieLen = clampBeamDistanceBeforePererubs(
            tieOrigin,
            [backSign * rx, backSign * rz],
            0.07,
            baseTieLen,
            blueprint,
            config,
          );
          if (tieLen < 0.12) continue;
          const sideXZ: Vec2 = [
            tieOrigin[0] + backSign * rx * (tieLen * 0.5),
            tieOrigin[1] + backSign * rz * (tieLen * 0.5),
          ];
          batcher.bucket(headerBeamRole).addOrientedBox(
            [sideXZ[0], beamBotY + beamH * 0.5, sideXZ[1]],
            ax,
            ay,
            az,
            0.14,
            tieH,
            tieLen,
            stage,
            0.35,
            [sideXZ[0], beamBotY, sideXZ[1]],
          );
        }

        const ceilSpanU = Math.max(0.2, uColA - uColB - 0.14);
        const ceilLen = Math.max(0.1, backDist - headerHalfD - 0.01);
        const ceilXZ = toXZ(rCol + backSign * (headerHalfD + ceilLen * 0.5), (uColA + uColB) * 0.5);
        tympanumBucket.addOrientedBox(
          [ceilXZ[0], beamTopY - 0.016, ceilXZ[1]],
          ax,
          ay,
          az,
          ceilSpanU,
          0.024,
          ceilLen,
          stage,
          0.37,
          [ceilXZ[0], beamTopY, ceilXZ[1]],
        );
      }

      break;
    }
  }

  // 2. Single-slope lean-to canopies supported on columns (e.g. Acacia loggia/porch, Junko right terrace, Custom porch)
  for (let i = 0; i < planes.length; i++) {
    if (handledPlanes.has(i)) continue;
    const plane = planes[i]!;
    if ((plane.belongsToFloorLayer ?? 2) !== 1) continue;

    const underCols = floor1Columns.filter((col) =>
      pointInPolygonXZ(col.position[0], col.position[1], plane.footprintPolygon, 0.15),
    );
    if (underCols.length === 0) continue;

    const dirLen = Math.hypot(plane.slopeDirection[0], plane.slopeDirection[1]) || 1;
    const dx = plane.slopeDirection[0] / dirLen;
    const dz = plane.slopeDirection[1] / dirLen;
    const rx = dz;
    const rz = -dx;
    const ax: Vec3 = [rx, 0, rz];
    const ay: Vec3 = [0, 1, 0];
    const az: Vec3 = [dx, 0, dz];

    const batcher = planeBatchers[i]!;
    const beamBucket = batcher.bucket(fasciaRole);

    if (underCols.length >= 2) {
      const sorted = [...underCols].sort(
        (a, b) => a.position[0] * rx + a.position[1] * rz - (b.position[0] * rx + b.position[1] * rz),
      );
      const cFirst = sorted[0]!;
      const cLast = sorted[sorted.length - 1]!;
      const r0 = cFirst.position[0] * rx + cFirst.position[1] * rz - cFirst.sectionSize * 0.55;
      const r1 = cLast.position[0] * rx + cLast.position[1] * rz + cLast.sectionSize * 0.55;
      const dAvg =
        sorted.reduce((acc, c) => acc + c.position[0] * dx + c.position[1] * dz, 0) / sorted.length;
      const spanR = r1 - r0;
      if (spanR > 0.4) {
        const rMid = (r0 + r1) * 0.5;
        const cx = rx * rMid + dx * dAvg;
        const cz = rz * rMid + dz * dAvg;
        const ySoffit = evaluateSingleRoofPlaneY(plane, cx, cz) - 0.06;
        const colTopY = floor1ElevationY + Math.max(...sorted.map((c) => c.height));
        const beamTopY = Math.max(colTopY + 0.04, ySoffit);
        const beamBotY = Math.min(colTopY - 0.015, beamTopY - 0.14);
        const beamH = Math.max(0.1, beamTopY - beamBotY);
        beamBucket.addOrientedBox(
          [cx, beamBotY + beamH * 0.5, cz],
          ax,
          ay,
          az,
          spanR,
          beamH,
          0.15,
          stage,
          0.34,
          [cx, beamBotY, cz],
        );

        const tieH = Math.max(0.08, beamH - 0.006);
        for (const endCol of [cFirst, cLast]) {
          const backHits = clipLineToPolygonXZ(endCol.position, [-dx, -dz], mainFootprint);
          if (backHits.length > 0 && backHits[0]![0] > 0.35 && backHits[0]![0] < 4.0) {
            const startClear = Math.max(0.075, endCol.sectionSize * 0.5 + 0.002);
            const tieOrigin: Vec2 = [
              endCol.position[0] - dx * startClear,
              endCol.position[1] - dz * startClear,
            ];
            const baseDistBack = Math.max(0.1, backHits[0]![0] - startClear - 0.01);
            const distBack = clampBeamDistanceBeforePererubs(
              tieOrigin,
              [-dx, -dz],
              0.07,
              baseDistBack,
              blueprint,
              config,
            );
            if (distBack < 0.12) continue;
            const tx = tieOrigin[0] - dx * (distBack * 0.5);
            const tz = tieOrigin[1] - dz * (distBack * 0.5);
            beamBucket.addOrientedBox(
              [tx, beamBotY + beamH * 0.5, tz],
              ax,
              ay,
              az,
              0.14,
              tieH,
              distBack,
              stage,
              0.35,
              [tx, beamBotY, tz],
            );
          }
        }
      }
    } else {
      const col = underCols[0]!;
      const colX = col.position[0];
      const colZ = col.position[1];
      const ySoffit = evaluateSingleRoofPlaneY(plane, colX, colZ) - 0.06;
      const colTopY = floor1ElevationY + col.height;
      const beamTopY = Math.max(colTopY + 0.04, ySoffit);
      const beamBotY = Math.min(colTopY - 0.015, beamTopY - 0.14);
      const beamH = Math.max(0.1, beamTopY - beamBotY);
      const colHalf = col.sectionSize * 0.5;
      const colPassesThroughBeam = beamBotY < colTopY - 0.004;

      const signR = (mainCentroid[0] - colX) * rx + (mainCentroid[1] - colZ) * rz >= 0 ? 1 : -1;
      const sideHits = clipLineToPolygonXZ([colX, colZ], [signR * rx, signR * rz], mainFootprint);
      if (sideHits.length > 0 && sideHits[0]![0] > 0.3 && sideHits[0]![0] < 4.5) {
        // When column rises past beamBotY, mortise beam cleanly against column inner face (+colHalf)
        // so it never shares coplanar side faces with the column shaft; otherwise rest across column top.
        const startOffset = colPassesThroughBeam ? colHalf + 0.002 : -colHalf;
        const beamStart: Vec2 = [
          colX + signR * rx * startOffset,
          colZ + signR * rz * startOffset,
        ];
        const baseSpanLen = sideHits[0]![0] - 0.015 - startOffset;
        const spanLen = clampBeamDistanceBeforePererubs(
          beamStart,
          [signR * rx, signR * rz],
          0.075,
          baseSpanLen,
          blueprint,
          config,
        );
        if (spanLen > 0.2) {
          const bx = beamStart[0] + signR * rx * (spanLen * 0.5);
          const bz = beamStart[1] + signR * rz * (spanLen * 0.5);
          beamBucket.addOrientedBox(
            [bx, beamBotY + beamH * 0.5, bz],
            ax,
            ay,
            az,
            spanLen,
            beamH,
            0.15,
            stage,
            0.34,
            [bx, beamBotY, bz],
          );
        }
      }

      const backHits = clipLineToPolygonXZ([colX, colZ], [-dx, -dz], mainFootprint);
      if (backHits.length > 0 && backHits[0]![0] > 0.35 && backHits[0]![0] < 4.0) {
        const startClear = Math.max(0.075, colHalf + 0.002);
        const tieOrigin: Vec2 = [colX - dx * startClear, colZ - dz * startClear];
        const baseDistBack = Math.max(0.1, backHits[0]![0] - startClear - 0.01);
        const distBack = clampBeamDistanceBeforePererubs(
          tieOrigin,
          [-dx, -dz],
          0.07,
          baseDistBack,
          blueprint,
          config,
        );
        if (distBack >= 0.12) {
          const tx = tieOrigin[0] - dx * (distBack * 0.5);
          const tz = tieOrigin[1] - dz * (distBack * 0.5);
          beamBucket.addOrientedBox(
            [tx, beamBotY + beamH * 0.5, tz],
            ax,
            ay,
            az,
            0.14,
            Math.max(0.08, beamH - 0.006),
            distBack,
            stage,
            0.35,
            [tx, beamBotY, tz],
          );
        }
      }
    }
  }
}

function emitRoofCladdingRelief(
  batcher: MeshBatcher,
  roofMaterial: HouseVisualConfig['roofMaterial'],
  polygon: readonly Vec2[],
  rx: number,
  rz: number,
  dx: number,
  dz: number,
  rMin: number,
  rMax: number,
  cosP: number,
  axisR: Vec3,
  normalUp: Vec3,
  axisD: Vec3,
  yTopAt: (x: number, z: number) => number,
  stage: number,
  buildOrder: number,
): void {
  // ONLY emit subtle narrow standing-seam lock ribs on `standing_seam` roofs.
  if (roofMaterial !== 'standing_seam') {
    return;
  }

  const claddingBucket = batcher.bucket('roof_cladding');
  const seamSpacing = 0.55;
  const ribWidth = 0.028;
  const ribHeight = 0.024;
  // Offset +0.015m strictly along normalUp -> bottom face sits +0.003m above sloped deck (zero Z-fighting at any pitch!)
  const ribNormalOffset = 0.015;

  for (let r = rMin + seamSpacing * 0.5; r < rMax - 0.1; r += seamSpacing) {
    const intervals = clipLineToPolygonXZ([rx * r, rz * r], [dx, dz], polygon);
    for (const [d0, d1] of intervals) {
      const d0c = d0 + 0.08;
      const d1c = d1 - 0.08;
      const slopeLen = (d1c - d0c) / Math.max(0.2, cosP);
      if (slopeLen < 0.2) continue;
      const dMid = (d0c + d1c) * 0.5;
      const mx = rx * r + dx * dMid;
      const mz = rz * r + dz * dMid;
      const baseTopY = yTopAt(mx, mz);
      const cx = mx + normalUp[0] * ribNormalOffset;
      const cy = baseTopY + normalUp[1] * ribNormalOffset;
      const cz = mz + normalUp[2] * ribNormalOffset;
      claddingBucket.addOrientedBox(
        [cx, cy, cz],
        axisR,
        normalUp,
        axisD,
        ribWidth,
        ribHeight,
        slopeLen,
        stage,
        buildOrder,
        [cx, cy, cz],
      );
    }
  }
}

function emitChimney(batcher: MeshBatcher, blueprint: HouseBlueprint): FloorLevel {
  const stage = ASSEMBLY_STAGES.ROOF;
  const fallbackPos = polygonCentroid(blueprint.foundation.mainFootprint);
  const pos: Vec2 = blueprint.architecturalStyle.chimneyPosition ?? [
    fallbackPos[0] + 0.8,
    fallbackPos[1] - 0.4,
  ];
  const cx = pos[0];
  const cz = pos[1];

  // Determine the governing roof plane & floor layer covering the chimney so 1-story annex chimneys
  // (e.g. Junko rear sauna wing) stay anchored to layer 1 while main-roof chimneys stay on layer 2.
  let bestRoofY: number | null = null;
  let chimneyLayer: FloorLevel = 2;
  for (const plane of blueprint.roof) {
    if (pointInPolygonXZ(cx, cz, plane.footprintPolygon, 0.5)) {
      const y = evaluateSingleRoofPlaneY(plane, cx, cz);
      if (bestRoofY === null || y > bestRoofY) {
        bestRoofY = y;
        chimneyLayer = plane.belongsToFloorLayer ?? 2;
      }
    }
  }

  const roofY = bestRoofY ?? evaluateRoofHeightAt(cx, cz, blueprint.roof, undefined, 0.5);
  const baseRoofY =
    roofY ??
    blueprint.foundation.heightAboveGround +
      blueprint.floors.reduce((acc, f) => acc + f.wallHeight, 0) +
      1.2;

  // Seat chimney flue core solidly down to Floor 1 slab level (`0.38 × 0.36m` stays strictly clear
  // of adjacent interior walls!), transitioning to full `0.62 × 0.52m` masonry stack above roof line!
  const floorAnchorY = blueprint.foundation.heightAboveGround + 0.08;
  const yBottom = Math.max(0.05, Math.min(floorAnchorY, baseRoofY - 1.8));
  const yRoofTransition = Math.max(yBottom + 0.4, baseRoofY - 0.14);
  const yShaftTop = baseRoofY + 1.08;
  const anchor: Vec3 = [cx, yBottom, cz];

  const stoneBucket = batcher.bucket('plinth_stone');
  const metalBucket = batcher.bucket('gutter_metal');

  // Sleek interior flue chase grounded down to Floor 1 slab (zero interior wall collision!)
  const lowerH = yRoofTransition - yBottom;
  if (lowerH > 0.05) {
    stoneBucket.addBox([cx, yBottom + lowerH * 0.5, cz], 0.38, lowerH, 0.36, stage, 0.86, 0, anchor);
  }

  // Full exterior masonry chimney stack above roof deck
  const upperH = Math.max(0.4, yShaftTop - yRoofTransition);
  stoneBucket.addBox(
    [cx, yRoofTransition + upperH * 0.5, cz],
    0.62,
    upperH,
    0.52,
    stage,
    0.88,
    0,
    anchor,
  );

  // Dark metal roof-penetration flashing collar (`оклад трубы`) around chimney base
  metalBucket.addBox([cx, baseRoofY + 0.08, cz], 0.72, 0.22, 0.62, stage, 0.89, 0, anchor);

  // Stepped concrete crown resting cleanly ON TOP of masonry stack (0.000m² overlap!)
  const crownH = 0.09;
  const crownTopY = yShaftTop + crownH;
  stoneBucket.addBox([cx, yShaftTop + crownH * 0.5, cz], 0.74, crownH, 0.64, stage, 0.91, 0, anchor);

  // Corner metal hood supports strictly between crown top & cap underside
  const postH = 0.2;
  const posts: readonly [number, number][] = [
    [-0.27, -0.21],
    [0.27, -0.21],
    [-0.27, 0.21],
    [0.27, 0.21],
  ];
  for (const [ox, oz] of posts) {
    metalBucket.addBox([cx + ox, crownTopY + postH * 0.5, cz + oz], 0.03, postH, 0.03, stage, 0.94, 0, anchor);
  }

  // Stepped dark metal weather hood strictly ON TOP of corner posts
  const capBotY = crownTopY + postH;
  metalBucket.addBox([cx, capBotY + 0.02, cz], 0.78, 0.04, 0.68, stage, 0.96, 0, anchor);
  metalBucket.addBox([cx, capBotY + 0.065, cz], 0.52, 0.05, 0.44, stage, 0.97, 0, anchor);

  return chimneyLayer;
}
