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
  evaluateRoofHeightAt,
  evaluateSingleRoofPlaneY,
  getWallSystemMetrics,
  MeshBatcher,
  pointInPolygonXZ,
  polygonCentroid,
  triangulatePolygonXZ,
} from './geometryUtils';
import { getOpeningProfile } from './wallMesher';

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

  blueprint.roof.forEach((plane, planeIdx) => {
    compileSingleRoofPlane(
      planeBatchers[planeIdx]!,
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
  const floor1 = blueprint.floors[0];
  const floor1ElevationY = floor1?.elevationY ?? blueprint.foundation.heightAboveGround;
  const floor1Columns = floor1?.columns ?? [];

  const exteriorWalls: WallSpec[] = [];
  const exteriorWallRecords: ExteriorWallRecord[] = [];
  for (const floor of blueprint.floors) {
    for (const wall of floor.walls) {
      if (wall.role === 'exterior') {
        exteriorWalls.push(wall);
        const length = Math.hypot(wall.end[0] - wall.start[0], wall.end[1] - wall.start[1]);
        if (length > 1e-4) {
          exteriorWallRecords.push({
            wall,
            floor,
            halfThickness: (wall.thicknessOverride ?? metrics.thicknessM) * 0.5,
            length,
          });
        }
      }
    }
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
    if (t >= minDist && t <= maxDist && sAlongWall >= 0.08 && sAlongWall <= length - 0.08) {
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
 * Checks whether a purlin centered at `(sAlongWall, yUnder)` (with optional downward knee brace
 * reaching `braceBottomY`) would collide with or sit in front of any opening on `record.wall`.
 */
function evaluatePurlinOpeningClearance(
  record: ExteriorWallRecord,
  sAlongWall: number,
  yUnder: number,
  braceBottomY: number,
): { readonly purlinClear: boolean; readonly braceClear: boolean } {
  const purlinClearanceS = 0.155; // half purlin width (0.0625m) + casing margin (0.09m)
  let braceClear = true;

  for (const op of record.wall.openings) {
    const profile = getOpeningProfile(op, record.floor.elevationY);
    if (sAlongWall < profile.s0 - purlinClearanceS || sAlongWall > profile.s1 + purlinClearanceS) {
      continue;
    }
    const clampedS = Math.max(profile.s0, Math.min(profile.s1, sAlongWall));
    const opTopY = profile.topYAt(clampedS);
    const opBotY = profile.yBot;

    // Never place a purlin across or directly in front of a glazed/cased opening
    if (yUnder - 0.105 < opTopY + 0.16 && yUnder + 0.105 > opBotY - 0.12) {
      return { purlinClear: false, braceClear: false };
    }
    // Check whether the diagonal knee brace below the purlin would dip into the opening/casing
    if (braceBottomY - 0.06 < opTopY + 0.12 && yUnder > opBotY - 0.12) {
      braceClear = false;
    }
  }

  return { purlinClear: true, braceClear };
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

  // 2. 3D Fascia/Bargeboards + Rake Wind Flashing + Peaked Ridge Cap + Wall-Abutment Flashing + Gutters + Gable Purlins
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

    // Eave edge: perpendicular to slope and near dMax -> Gutters, Collector Hoppers & Strictly Anchored Downspouts
    if (plane.hasGutter && alignWithSlope < 0.25 && midD >= dMax - 0.25 && exposedIntervals.length > 0) {
      // Clear of 3D fascia outer face (`0.026m`): gutter center at `0.095m`, half-width `0.056m` -> inner face at `0.039m`!
      const gOff = 0.095;

      for (const [t0, t1] of exposedIntervals) {
        const gp0: Vec2 = [p0[0] + ex * t0, p0[1] + ez * t0];
        const gp1: Vec2 = [p0[0] + ex * t1, p0[1] + ez * t1];
        const gLen = (t1 - t0) * edgeLen;
        if (gLen < 0.35) {
          continue;
        }

        // Trim inner seam ends back by gutter offset + half-width so perpendicular eave gutters
        // at cross-gable valleys meet cleanly without top/bottom coplanar Z-fighting!
        const innerCornerTrim = gOff + 0.058;
        const trimStart = t0 > 0.01 ? innerCornerTrim : -0.02;
        const trimEnd = t1 < 0.99 ? innerCornerTrim : -0.02;
        const adjLen = gLen - trimStart - trimEnd;
        if (adjLen < 0.25) {
          continue;
        }
        const midShift = (trimStart - trimEnd) * 0.5;
        const gMidX = (gp0[0] + gp1[0]) * 0.5 + ux * midShift + outX * gOff;
        const gMidZ = (gp0[1] + gp1[1]) * 0.5 + uz * midShift + outZ * gOff;
        const gY = (yBotAt(gp0[0], gp0[1]) + yBotAt(gp1[0], gp1[1])) * 0.5 + 0.03;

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
            ux,
            uz,
            outX,
            outZ,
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

          const { gutterX, gutterZ, pipeX, pipeZ, pipeBottomY } = resolved;
          const elbowY = Math.max(pipeBottomY + 0.25, topPipeY - 0.32);

          helpers.placedDownspouts.push([pipeX, pipeZ]);
          pipesEmitted++;

          // Compact architectural rainwater collector hopper (`воронка`) beneath gutter outlet
          gutterBucket.addBox(
            [gutterX + outX * gOff, topPipeY - 0.055, gutterZ + outZ * gOff],
            0.125,
            0.095,
            0.125,
            stage,
            0.93,
            0,
            [gutterX + outX * gOff, topPipeY - 0.1, gutterZ + outZ * gOff],
          );

          // Angled swan-neck elbow from collector hopper back onto wall corner or column face
          gutterBucket.addBeam(
            [gutterX + outX * gOff, topPipeY - 0.07, gutterZ + outZ * gOff],
            [pipeX, elbowY, pipeZ],
            0.072,
            0.072,
            stage,
            0.94,
            [pipeX, elbowY, pipeZ],
          );
          // Vertical downspout pipe hugging wall corner or column post
          gutterBucket.addCylinder(
            pipeX,
            pipeBottomY,
            elbowY,
            pipeZ,
            0.038,
            0.038,
            6,
            stage,
            0.95,
            [pipeX, pipeBottomY, pipeZ],
          );
          // Bottom kickout elbow
          gutterBucket.addBeam(
            [pipeX, pipeBottomY + 0.04, pipeZ],
            [pipeX + outX * 0.16, Math.max(0.08, pipeBottomY - 0.05), pipeZ + outZ * 0.16],
            0.072,
            0.072,
            stage,
            0.96,
            [pipeX, pipeBottomY, pipeZ],
          );
        }
      }
    }

    // Strict exterior gable rake purlin brackets + central ridge purlin (`коньковый прогон`)!
    // Always parameterized symmetrically from RIDGE (high end) toward EAVE (low end) so left & right slopes match 1:1.
    const isOuterGableExtremity =
      !isFullInternalSeam &&
      alignWithSlope > 0.96 &&
      Math.abs(outX * rx + outZ * rz) > 0.96 &&
      (midR <= rMin + 0.22 || midR >= rMax - 0.22);

    if (emitBrackets && isOuterGableExtremity && edgeLen >= 1.8) {
      const bracketBucket = batcher.bucket(fasciaRole);
      const yAtP0 = yBotAt(p0[0], p0[1]);
      const yAtP1 = yBotAt(p1[0], p1[1]);
      const ridgeEnd = yAtP0 >= yAtP1 ? p0 : p1;
      const eaveEnd = yAtP0 >= yAtP1 ? p1 : p0;
      const rxEdge = eaveEnd[0] - ridgeEnd[0];
      const rzEdge = eaveEnd[1] - ridgeEnd[1];

      // A. Central ridge purlin beam (`коньковый прогон`) directly beneath gable peak (canonical slope only!)
      // Automatically skipped when a cathedral apex window reaches the peak (e.g. Acacia front bay!).
      if (isCanonicalRidgeSlope) {
        const yRidgeUnder = yBotAt(ridgeEnd[0], ridgeEnd[1]) - 0.125;
        if (yRidgeUnder > 2.6) {
          const ridgeWallHit = findInwardWallHit(
            ridgeEnd[0],
            ridgeEnd[1],
            -outX,
            -outZ,
            yRidgeUnder,
            helpers.exteriorWallRecords,
            0.22,
            1.05,
          );
          if (ridgeWallHit && ridgeWallHit.distToOuterFace >= 0.18) {
            const ridgeClearance = evaluatePurlinOpeningClearance(
              ridgeWallHit.record,
              ridgeWallHit.sAlongWall,
              yRidgeUnder,
              yRidgeUnder - 0.2,
            );
            if (ridgeClearance.purlinClear) {
              const tipInset = 0.08;
              const wallInset = Math.max(0.12, ridgeWallHit.distToOuterFace - 0.004);
              if (wallInset > tipInset + 0.08) {
                const inPt: Vec3 = [
                  ridgeEnd[0] - outX * wallInset,
                  yRidgeUnder,
                  ridgeEnd[1] - outZ * wallInset,
                ];
                const outPt: Vec3 = [
                  ridgeEnd[0] - outX * tipInset,
                  yRidgeUnder,
                  ridgeEnd[1] - outZ * tipInset,
                ];
                // Iconic double-deep Iskoni ridge purlin beam projecting under gable apex (yunko/facade_01.jpg!)
                bracketBucket.addBeam(inPt, outPt, 0.155, 0.2, stage, 0.22, inPt);
              }
            }
          }
        }
      }

      // B. Two symmetric side purlin bracket tiers (upper & lower); each picks the first candidate clear of glazed openings
      const candidateTiers: readonly (readonly number[])[] =
        edgeLen > 4.0
          ? [
              [0.24, 0.3, 0.18],
              [0.76, 0.7, 0.82],
            ]
          : [
              [0.24, 0.3, 0.18],
              [0.7, 0.76, 0.64],
            ];

      for (const tier of candidateTiers) {
        for (const frac of tier) {
          const px = ridgeEnd[0] + rxEdge * frac;
          const pz = ridgeEnd[1] + rzEdge * frac;
          const yUnder = yBotAt(px, pz) - 0.085;
          if (yUnder < 2.2) {
            continue;
          }

          // Verify a real exterior gable wall at yUnder stands behind this rake edge
          const wallHit = findInwardWallHit(
            px,
            pz,
            -outX,
            -outZ,
            yUnder,
            helpers.exteriorWallRecords,
            0.22,
            1.05,
          );
          if (wallHit === null) {
            continue;
          }

          const outerFaceDist = wallHit.distToOuterFace;
          if (outerFaceDist < 0.16) {
            continue;
          }

          const braceSpan = Math.min(0.42, outerFaceDist * 0.72);
          const clearance = evaluatePurlinOpeningClearance(
            wallHit.record,
            wallHit.sAlongWall,
            yUnder,
            yUnder - braceSpan,
          );
          if (!clearance.purlinClear) {
            continue;
          }

          // Terminate purlin cleanly AT the exterior wall outer face (NEVER penetrating wall interior or behind glass!)
          const tipInset = 0.08;
          const wallInset = Math.max(0.12, outerFaceDist - 0.004);
          if (wallInset <= tipInset + 0.06) {
            continue;
          }

          const inPt: Vec3 = [px - outX * wallInset, yUnder, pz - outZ * wallInset];
          const outPt: Vec3 = [px - outX * tipInset, yUnder, pz - outZ * tipInset];
          bracketBucket.addBeam(inPt, outPt, 0.125, 0.155, stage, 0.24, inPt);

          // 45° diagonal knee brace anchored strictly on the exterior wall outer face (only when clear of openings & floor base)
          if (clearance.braceClear && yUnder - braceSpan > wallHit.record.floor.elevationY + 0.35) {
            const braceWallInset = Math.max(0.12, outerFaceDist - 0.004);
            const braceTipInset = Math.max(tipInset + 0.06, outerFaceDist - braceSpan * 0.82);
            if (braceWallInset > braceTipInset + 0.05) {
              const braceWallPt: Vec3 = [
                px - outX * braceWallInset,
                yUnder - braceSpan,
                pz - outZ * braceWallInset,
              ];
              const braceTipPt: Vec3 = [
                px - outX * braceTipInset,
                yUnder - 0.02,
                pz - outZ * braceTipInset,
              ];
              bracketBucket.addBeam(braceWallPt, braceTipPt, 0.095, 0.105, stage, 0.26, braceWallPt);
            }
          }

          break;
        }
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

interface ResolvedDownspout {
  readonly gutterX: number;
  readonly gutterZ: number;
  readonly pipeX: number;
  readonly pipeZ: number;
  readonly pipeBottomY: number;
}

/**
 * Anchors downspouts strictly to real architectural supports (never floating in mid-air!):
 * - For porch/terrace canopies (`belongsToFloorLayer === 1` outside main footprint) or porch roofs
 *   with columns directly beneath their eave: snaps cleanly onto the outer face of the nearest
 *   `ColumnSpec` post (within 0.35m of the pipe center!).
 * - For main building roofs (`belongsToFloorLayer !== 1`) and 1-story heated wings: snaps cleanly
 *   onto the nearest Floor 1 exterior wall corner within 1.1m (omitting if blocked by a lower roof).
 */
function resolveDownspoutAnchor(
  da: Vec2,
  gp0: Vec2,
  gLen: number,
  ux: number,
  uz: number,
  outX: number,
  outZ: number,
  topPipeY: number,
  isLayer1: boolean,
  coversMainBuilding: boolean,
  currentPlane: RoofPlaneSpec,
  blueprint: HouseBlueprint,
  helpers: RoofCompilationHelpers,
): ResolvedDownspout | null {
  const isDuplicate = (px: number, pz: number): boolean =>
    helpers.placedDownspouts.some((prev) => Math.hypot(prev[0] - px, prev[1] - pz) < 0.45);

  // 1. Check if a Floor 1 ColumnSpec stands directly behind this eave end (porches & covered terraces!)
  let bestCol: { readonly col: ColumnSpec; readonly projX: number; readonly projZ: number; readonly dist: number } | null = null;
  for (const col of helpers.floor1Columns) {
    const tAlong = (col.position[0] - gp0[0]) * ux + (col.position[1] - gp0[1]) * uz;
    if (tAlong < -0.15 || tAlong > gLen + 0.15) {
      continue;
    }
    const clampedT = Math.max(0.08, Math.min(gLen - 0.08, tAlong));
    const projX = gp0[0] + ux * clampedT;
    const projZ = gp0[1] + uz * clampedT;
    const perpInset = (projX - col.position[0]) * outX + (projZ - col.position[1]) * outZ;
    if (perpInset < 0.04 || perpInset > 0.75) {
      continue;
    }
    const alongDist = Math.hypot(projX - da[0], projZ - da[1]);
    if (alongDist > 0.78) {
      continue;
    }
    const dist = Math.hypot(col.position[0] - da[0], col.position[1] - da[1]);
    if (!bestCol || dist < bestCol.dist) {
      bestCol = { col, projX, projZ, dist };
    }
  }

  if (bestCol) {
    const { col, projX, projZ } = bestCol;
    const colHalf = col.sectionSize * 0.5;
    const pipeX = col.position[0] + outX * (colHalf + 0.042);
    const pipeZ = col.position[1] + outZ * (colHalf + 0.042);
    if (isDuplicate(pipeX, pipeZ)) {
      return null;
    }
    const overTerraceDeck = blueprint.foundation.terraceFootprints.some((tf) =>
      pointInPolygonXZ(pipeX, pipeZ, tf.polygon, -0.02),
    );
    const pipeBottomY = overTerraceDeck ? helpers.floor1ElevationY + 0.08 : 0.16;
    return {
      gutterX: projX,
      gutterZ: projZ,
      pipeX,
      pipeZ,
      pipeBottomY,
    };
  }

  // Open 1-story porch/terrace canopies NEVER fall back to distant wall corners -> omit floating pipe!
  if (isLayer1 && !coversMainBuilding) {
    return null;
  }

  // 2. Main building roofs & heated 1-story wings: find nearest exterior wall corner within 1.1m
  let bestCorner: { readonly corner: ExteriorCornerAnchor; readonly dist: number } | null = null;
  for (const corner of helpers.exteriorCorners) {
    const dist = Math.hypot(corner.x - da[0], corner.z - da[1]);
    if (dist <= 1.1 && (!bestCorner || dist < bestCorner.dist)) {
      bestCorner = { corner, dist };
    }
  }

  if (!bestCorner) {
    return null;
  }

  const { corner } = bestCorner;
  const wallOffset = corner.halfThickness + 0.048;
  let pipeX = corner.x + outX * wallOffset;
  let pipeZ = corner.z + outZ * wallOffset;

  if (pointInPolygonXZ(pipeX, pipeZ, blueprint.foundation.mainFootprint, 0.01)) {
    const dxToEave = da[0] - corner.x;
    const dzToEave = da[1] - corner.z;
    const dLen = Math.hypot(dxToEave, dzToEave) || 1;
    pipeX = corner.x + (dxToEave / dLen) * (wallOffset + 0.04);
    pipeZ = corner.z + (dzToEave / dLen) * (wallOffset + 0.04);
  }

  if (isDuplicate(pipeX, pipeZ)) {
    return null;
  }

  // Guard: never let an upper-story downspout spear through a lower 1-story porch/terrace canopy!
  if (!isLayer1) {
    for (const other of blueprint.roof) {
      if (other.id === currentPlane.id || (other.belongsToFloorLayer ?? 2) !== 1) {
        continue;
      }
      if (pointInPolygonXZ(pipeX, pipeZ, other.footprintPolygon, 0.14)) {
        const yLower = evaluateSingleRoofPlaneY(other, pipeX, pipeZ);
        if (yLower < topPipeY - 0.25) {
          return null;
        }
      }
    }
  }

  return {
    gutterX: da[0],
    gutterZ: da[1],
    pipeX,
    pipeZ,
    pipeBottomY: 0.16,
  };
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
  if (metrics.constructionMode !== 'timber_courses' || metrics.pererubLengthM <= 0) {
    return nominalDist;
  }
  const floor1 = blueprint.floors[0];
  if (!floor1) {
    return nominalDist;
  }

  const extraCapS = blueprint.architecturalStyle.cornerCapMode === 'white_plank' ? 0.032 : 0;
  const extraCapW = blueprint.architecturalStyle.cornerCapMode === 'white_plank' ? 0.016 : 0;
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
    if (!wall.pererubStart && !wall.pererubEnd) {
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

    const stubs: Array<readonly [number, number]> = [];
    if (wall.pererubStart) {
      stubs.push([-halfT - metrics.pererubLengthM - extraCapS, -halfT]);
    }
    if (wall.pererubEnd) {
      stubs.push([wLen + halfT, wLen + halfT + metrics.pererubLengthM + extraCapS]);
    }

    for (const [s0, s1] of stubs) {
      let tMin = Infinity;
      let tMax = -Infinity;
      let uMin = Infinity;
      let uMax = -Infinity;

      for (const sVal of [s0, s1]) {
        for (const nSign of [-1, 1]) {
          const cx = wall.start[0] + tx * sVal + nx * (nSign * wHalf);
          const cz = wall.start[1] + tz * sVal + nz * (nSign * wHalf);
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
