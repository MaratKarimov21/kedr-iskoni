import type {
  FloorSpec,
  HouseBlueprint,
  HouseMaterialRole,
  HouseVisualConfig,
  OpeningSpec,
  RoofPlaneSpec,
  Vec2,
  Vec3,
  WallSpec,
} from '@/contracts';
import { ASSEMBLY_STAGES } from './assemblyShaderHook';
import {
  clipLineToPolygonXZ,
  evaluateSingleRoofPlaneY,
  getWallSystemMetrics,
  MeshBatcher,
  offsetPolygonXZ,
  pointInPolygonXZ,
} from './geometryUtils';

const INV_SQRT2 = Math.SQRT1_2;
const CLT_PANEL_WIDTH = 1.2;

export interface WallFrame {
  readonly start: Vec2;
  readonly end: Vec2;
  readonly length: number;
  readonly tx: number;
  readonly tz: number;
  readonly nx: number;
  readonly nz: number;
  readonly thickness: number;
  readonly halfThickness: number;
  /** `+1` if `+N` faces exterior, `-1` if `-N` faces exterior, `0` if both sides share the same role. */
  readonly outSign: 1 | -1 | 0;
}

export interface OpeningProfile {
  readonly opening: OpeningSpec;
  readonly s0: number;
  readonly s1: number;
  readonly yBot: number;
  readonly leftTopY: number;
  readonly rightTopY: number;
  readonly apexTopY: number;
  readonly maxTopY: number;
  readonly isGableTriangle: boolean;
  readonly topYAt: (s: number) => number;
  readonly crossingSAtY: (y: number) => number[];
  readonly contour2D: () => readonly [number, number][];
  readonly horizontalSpanAtY: (y: number) => [number, number] | null;
}

/**
 * Computes orthonormal right-handed local frame `(T, U, N)` and exterior face direction for a wall.
 */
export function computeWallFrame(
  wall: WallSpec,
  floor: FloorSpec,
  config: HouseVisualConfig,
): WallFrame | null {
  const dx = wall.end[0] - wall.start[0];
  const dz = wall.end[1] - wall.start[1];
  const length = Math.hypot(dx, dz);
  if (length < 1e-4) {
    return null;
  }

  const tx = dx / length;
  const tz = dz / length;
  // T × U = (tx, 0, tz) × (0, 1, 0) = (-tz, 0, tx) -> right-handed basis (T, U, N)
  const nx = -tz;
  const nz = tx;

  const metrics = getWallSystemMetrics(config.wallSystem);
  const thickness =
    wall.thicknessOverride ?? (wall.role === 'partition' ? 0.12 : metrics.thicknessM);
  const halfThickness = thickness * 0.5;

  let outSign: 1 | -1 | 0 = 0;
  if (wall.role === 'exterior' && floor.slabPolygon.length >= 3) {
    const midX = (wall.start[0] + wall.end[0]) * 0.5;
    const midZ = (wall.start[1] + wall.end[1]) * 0.5;
    const probe = Math.max(0.32, thickness * 1.4);
    const plusInside = pointInPolygonXZ(
      midX + nx * probe,
      midZ + nz * probe,
      floor.slabPolygon,
      0.01,
    );
    const minusInside = pointInPolygonXZ(
      midX - nx * probe,
      midZ - nz * probe,
      floor.slabPolygon,
      0.01,
    );
    if (plusInside && !minusInside) {
      outSign = -1;
    } else if (!plusInside && minusInside) {
      outSign = 1;
    }
  }

  return {
    start: wall.start,
    end: wall.end,
    length,
    tx,
    tz,
    nx,
    nz,
    thickness,
    halfThickness,
    outSign,
  };
}

/** Transforms local `(s, y, w)` wall coordinates to house-local 3D coordinates. */
export function wallPoint(frame: WallFrame, s: number, y: number, w: number): Vec3 {
  return [
    frame.start[0] + frame.tx * s + frame.nx * w,
    y,
    frame.start[1] + frame.tz * s + frame.nz * w,
  ];
}

/**
 * Canonical analytical profile for any `OpeningSpec` (`rectangular`, `trapezoid_left`,
 * `trapezoid_right`, `gable_triangle`), shared between `wallMesher` and `openingMesher`.
 */
export function getOpeningProfile(
  opening: OpeningSpec,
  floorElevationY: number,
): OpeningProfile {
  const s0 = opening.offsetAlongWall;
  const width = Math.max(0.05, opening.width);
  const s1 = s0 + width;
  const sMid = (s0 + s1) * 0.5;
  const yBot = floorElevationY + opening.sillHeight;
  const shape = opening.topShape ?? 'rectangular';

  let leftH: number;
  let rightH: number;
  let apexH: number;
  const isGableTriangle = shape === 'gable_triangle';

  switch (shape) {
    case 'trapezoid_left': {
      const rise = opening.topRiseHeight ?? 0.55;
      leftH = opening.leftTopHeight ?? opening.height + rise;
      rightH = opening.rightTopHeight ?? opening.height;
      apexH = Math.max(leftH, rightH);
      break;
    }
    case 'trapezoid_right': {
      const rise = opening.topRiseHeight ?? 0.55;
      leftH = opening.leftTopHeight ?? opening.height;
      rightH = opening.rightTopHeight ?? opening.height + rise;
      apexH = Math.max(leftH, rightH);
      break;
    }
    case 'gable_triangle': {
      leftH = opening.leftTopHeight ?? opening.height;
      rightH = opening.rightTopHeight ?? opening.height;
      const baseH = Math.max(leftH, rightH);
      apexH = baseH + (opening.topRiseHeight ?? Math.max(0.35, opening.height * 0.42));
      break;
    }
    case 'rectangular':
    default: {
      leftH = opening.leftTopHeight ?? opening.height;
      rightH = opening.rightTopHeight ?? opening.height;
      apexH = Math.max(leftH, rightH);
      break;
    }
  }

  const leftTopY = yBot + leftH;
  const rightTopY = yBot + rightH;
  const apexTopY = yBot + apexH;
  const maxTopY = Math.max(leftTopY, rightTopY, apexTopY);

  const topYAt = (s: number): number => {
    const u = Math.max(0, Math.min(1, (s - s0) / width));
    if (!isGableTriangle) {
      return leftTopY + (rightTopY - leftTopY) * u;
    }
    if (u <= 0.5) {
      return leftTopY + (apexTopY - leftTopY) * (u * 2);
    }
    return apexTopY + (rightTopY - apexTopY) * ((u - 0.5) * 2);
  };

  const crossingSAtY = (y: number): number[] => {
    const out: number[] = [];
    if (!isGableTriangle) {
      const dy = rightTopY - leftTopY;
      if (Math.abs(dy) > 1e-5) {
        const u = (y - leftTopY) / dy;
        if (u > 1e-4 && u < 1 - 1e-4) {
          out.push(s0 + u * width);
        }
      }
      return out;
    }
    const dyL = apexTopY - leftTopY;
    if (Math.abs(dyL) > 1e-5) {
      const t = (y - leftTopY) / dyL;
      if (t > 1e-4 && t < 1 - 1e-4) {
        out.push(s0 + t * (width * 0.5));
      }
    }
    const dyR = rightTopY - apexTopY;
    if (Math.abs(dyR) > 1e-5) {
      const t = (y - apexTopY) / dyR;
      if (t > 1e-4 && t < 1 - 1e-4) {
        out.push(sMid + t * (width * 0.5));
      }
    }
    return out;
  };

  const contour2D = (): readonly [number, number][] => {
    if (!isGableTriangle) {
      return [
        [s0, yBot],
        [s1, yBot],
        [s1, rightTopY],
        [s0, leftTopY],
      ];
    }
    if (leftH <= 0.02 && rightH <= 0.02) {
      return [
        [s0, yBot],
        [s1, yBot],
        [sMid, apexTopY],
      ];
    }
    return [
      [s0, yBot],
      [s1, yBot],
      [s1, rightTopY],
      [sMid, apexTopY],
      [s0, leftTopY],
    ];
  };

  const horizontalSpanAtY = (y: number): [number, number] | null => {
    if (y <= yBot + 1e-4 || y >= maxTopY - 1e-4) {
      return null;
    }
    if (!isGableTriangle) {
      let sL = s0;
      let sR = s1;
      if (y > leftTopY && y < rightTopY) {
        sL = s0 + ((y - leftTopY) / (rightTopY - leftTopY)) * width;
      } else if (y > rightTopY && y < leftTopY) {
        sR = s0 + ((y - leftTopY) / (rightTopY - leftTopY)) * width;
      } else if (y >= leftTopY && y >= rightTopY) {
        return null;
      }
      return sR - sL > 1e-3 ? [sL, sR] : null;
    }
    let sL = s0;
    let sR = s1;
    if (y > leftTopY && apexTopY > leftTopY + 1e-5) {
      sL = s0 + ((y - leftTopY) / (apexTopY - leftTopY)) * (width * 0.5);
    }
    if (y > rightTopY && apexTopY > rightTopY + 1e-5) {
      sR = s1 - ((y - rightTopY) / (apexTopY - rightTopY)) * (width * 0.5);
    }
    return sR - sL > 1e-3 ? [sL, sR] : null;
  };

  return {
    opening,
    s0,
    s1,
    yBot,
    leftTopY,
    rightTopY,
    apexTopY,
    maxTopY,
    isGableTriangle,
    topYAt,
    crossingSAtY,
    contour2D,
    horizontalSpanAtY,
  };
}

/* -------------------------------------------------------------------------- */
/*  Piecewise-Linear Roof Profile Along a Wall                                */
/* -------------------------------------------------------------------------- */

interface LinearRoofSpan {
  readonly sStart: number;
  readonly sEnd: number;
  readonly y0: number;
  readonly slope: number;
}

interface WallRoofProfile {
  readonly spans: readonly LinearRoofSpan[];
  readonly breakpoints: readonly number[];
  readonly roofYAt: (s: number) => number | null;
  readonly crossingSAtY: (y: number) => number[];
}

function buildWallRoofProfile(
  frame: WallFrame,
  floor: FloorSpec,
  roofPlanes: readonly RoofPlaneSpec[],
  maxTopY?: number,
  totalFloors = 1,
  clipMode: 'seal' | 'maxSafe' = 'seal',
): WallRoofProfile {
  const spans: LinearRoofSpan[] = [];

  const collectFromPlanes = (planes: readonly RoofPlaneSpec[]): void => {
    for (const plane of planes) {
      const intervals = clipLineToPolygonXZ(frame.start, [frame.tx, frame.tz], plane.footprintPolygon);
      if (intervals.length === 0) {
        continue;
      }
      const dLen = Math.hypot(plane.slopeDirection[0], plane.slopeDirection[1]) || 1;
      const sdx = plane.slopeDirection[0] / dLen;
      const sdz = plane.slopeDirection[1] / dLen;
      const pitchRad = (plane.pitchDeg * Math.PI) / 180;
      const thickness = plane.thickness ?? 0.24;
      // Match roofMesher's 6cm birdsmouth soffit seating: soffit = yPlane - 0.06, cladding = yPlane + thickness - 0.06
      const crossSlopeAlign = Math.abs(frame.nx * sdx + frame.nz * sdz);
      const slopeDropHalfT = frame.halfThickness * crossSlopeAlign * Math.tan(pitchRad);
      // yMinSeal: +2.5cm above uphill soffit (sealed on both wall faces); yMaxSafe: 3.5cm below downhill cladding
      const sealOffset = -0.035 + slopeDropHalfT;
      const maxSafeOffset = thickness - 0.095 - slopeDropHalfT;
      const appliedOffset = clipMode === 'maxSafe' ? maxSafeOffset : Math.min(maxSafeOffset, sealOffset);

      const yAtStart =
        evaluateSingleRoofPlaneY(plane, frame.start[0], frame.start[1]) + appliedOffset;
      const yAtStartPlus1 =
        evaluateSingleRoofPlaneY(
          plane,
          frame.start[0] + frame.tx,
          frame.start[1] + frame.tz,
        ) + appliedOffset;
      const slope = yAtStartPlus1 - yAtStart;

      for (const [a, b] of intervals) {
        spans.push({ sStart: a, sEnd: b, y0: yAtStart, slope });
      }
    }
  };

  // For Floor-1 annex walls on a 2-story house (e.g. Junko rear sauna wing), prioritize belongsToFloorLayer === 1
  // roof planes so annex cheeks clip to the 1-story annex roof (~3.4..4.3m) rather than the 2nd-floor main roof (~6m+).
  if (floor.level === 1 && totalFloors > 1) {
    const exactLayer1Planes = roofPlanes.filter((p) => (p.belongsToFloorLayer ?? 2) === 1);
    collectFromPlanes(exactLayer1Planes);
  }
  if (spans.length === 0) {
    const layerPlanes = roofPlanes.filter((p) => (p.belongsToFloorLayer ?? 2) >= floor.level);
    collectFromPlanes(layerPlanes);
    if (spans.length === 0 && layerPlanes.length < roofPlanes.length) {
      collectFromPlanes(roofPlanes);
    }
  }

  const bpSet: number[] = [];
  for (const sp of spans) {
    bpSet.push(sp.sStart, sp.sEnd);
    if (maxTopY !== undefined && Math.abs(sp.slope) > 1e-5) {
      const sCap = (maxTopY - sp.y0) / sp.slope;
      if (sCap > sp.sStart + 1e-4 && sCap < sp.sEnd - 1e-4) {
        bpSet.push(sCap);
      }
    }
  }

  // Pairwise ridge / valley intersections between overlapping roof planes
  for (let i = 0; i < spans.length; i++) {
    const a = spans[i]!;
    for (let j = i + 1; j < spans.length; j++) {
      const b = spans[j]!;
      const overlapStart = Math.max(a.sStart, b.sStart);
      const overlapEnd = Math.min(a.sEnd, b.sEnd);
      if (overlapEnd <= overlapStart + 1e-4) {
        continue;
      }
      const dSlope = a.slope - b.slope;
      if (Math.abs(dSlope) > 1e-5) {
        const sCross = (b.y0 - a.y0) / dSlope;
        if (sCross > overlapStart + 1e-4 && sCross < overlapEnd - 1e-4) {
          bpSet.push(sCross);
        }
      }
    }
  }

  const roofYAt = (s: number): number | null => {
    let best: number | null = null;
    for (const sp of spans) {
      if (s >= sp.sStart - 1e-4 && s <= sp.sEnd + 1e-4) {
        const y = sp.y0 + sp.slope * s;
        if (best === null || y > best) {
          best = y;
        }
      }
    }
    if (best !== null && maxTopY !== undefined) {
      best = Math.min(best, maxTopY);
    }
    return best;
  };

  const crossingSAtY = (y: number): number[] => {
    const res: number[] = [];
    for (const sp of spans) {
      if (Math.abs(sp.slope) > 1e-5) {
        const sCross = (y - sp.y0) / sp.slope;
        if (sCross > sp.sStart + 1e-4 && sCross < sp.sEnd - 1e-4) {
          res.push(sCross);
        }
      }
    }
    return res;
  };

  return { spans, breakpoints: bpSet, roofYAt, crossingSAtY };
}

/* -------------------------------------------------------------------------- */
/*  Beveled Timber Course & CLT Panel Primitive Emitters                      */
/* -------------------------------------------------------------------------- */

function resolveFaceRoles(
  wall: WallSpec,
  frame: WallFrame,
  isPererubTail: boolean,
): { readonly posN: HouseMaterialRole; readonly negN: HouseMaterialRole; readonly core: HouseMaterialRole } {
  // Any projecting exterior pererub tail is exposed to weather and matches the exterior timber facade
  if (isPererubTail) {
    return { posN: 'facade_timber', negN: 'facade_timber', core: 'facade_timber' };
  }
  if (wall.role !== 'exterior') {
    return { posN: 'interior_wall', negN: 'interior_wall', core: 'interior_wall' };
  }
  if (frame.outSign === 0) {
    return { posN: 'facade_timber', negN: 'facade_timber', core: 'facade_timber' };
  }
  if (frame.outSign === 1) {
    return { posN: 'facade_timber', negN: 'interior_wall', core: 'facade_timber' };
  }
  return { posN: 'interior_wall', negN: 'facade_timber', core: 'facade_timber' };
}

function emitBeveledCoursePrism(
  batcher: MeshBatcher,
  frame: WallFrame,
  wall: WallSpec,
  sA: number,
  sB: number,
  yBotA: number,
  yTopA: number,
  yBotB: number,
  yTopB: number,
  nominalChamfer: number,
  capStartRole: HouseMaterialRole | null,
  capEndRole: HouseMaterialRole | null,
  stage: number,
  buildOrder: number,
  isPererubTail: boolean,
  thicknessInset = 0,
): void {
  const segLen = sB - sA;
  const hA = yTopA - yBotA;
  const hB = yTopB - yBotB;
  if (segLen < 1e-4 || (hA < 1e-4 && hB < 1e-4)) {
    return;
  }

  const ht = Math.max(0.02, frame.halfThickness - thicknessInset);
  const cA = hA > 1e-4 ? Math.min(nominalChamfer, hA * 0.28, ht * 0.25) : 0;
  const cB = hB > 1e-4 ? Math.min(nominalChamfer, hB * 0.28, ht * 0.25) : 0;

  const roles = resolveFaceRoles(wall, frame, isPererubTail);
  const posBucket = batcher.bucket(roles.posN);
  const negBucket = batcher.bucket(roles.negN);
  const coreBucket = batcher.bucket(roles.core);

  const sMid = (sA + sB) * 0.5;
  const yBotMid = Math.min(yBotA, yBotB);
  const anchor = wallPoint(frame, sMid, yBotMid, 0);

  const nPos: Vec3 = [frame.nx, 0, frame.nz];
  const nNeg: Vec3 = [-frame.nx, 0, -frame.nz];
  const nPosTop: Vec3 = [frame.nx * INV_SQRT2, INV_SQRT2, frame.nz * INV_SQRT2];
  const nPosBot: Vec3 = [frame.nx * INV_SQRT2, -INV_SQRT2, frame.nz * INV_SQRT2];
  const nNegTop: Vec3 = [-frame.nx * INV_SQRT2, INV_SQRT2, -frame.nz * INV_SQRT2];
  const nNegBot: Vec3 = [-frame.nx * INV_SQRT2, -INV_SQRT2, -frame.nz * INV_SQRT2];

  // +N main vertical face
  posBucket.addQuad(
    wallPoint(frame, sA, yBotA + cA, ht),
    wallPoint(frame, sB, yBotB + cB, ht),
    wallPoint(frame, sB, yTopB - cB, ht),
    wallPoint(frame, sA, yTopA - cA, ht),
    [sA, yBotA + cA],
    [sB, yBotB + cB],
    [sB, yTopB - cB],
    [sA, yTopA - cA],
    stage,
    buildOrder,
    anchor,
    nPos,
  );

  // +N top & bottom 45° bevels
  if (cA > 1e-5 || cB > 1e-5) {
    posBucket.addQuad(
      wallPoint(frame, sA, yTopA - cA, ht),
      wallPoint(frame, sB, yTopB - cB, ht),
      wallPoint(frame, sB, yTopB, ht - cB),
      wallPoint(frame, sA, yTopA, ht - cA),
      [sA, yTopA - cA],
      [sB, yTopB - cB],
      [sB, yTopB],
      [sA, yTopA],
      stage,
      buildOrder,
      anchor,
      nPosTop,
    );
    posBucket.addQuad(
      wallPoint(frame, sA, yBotA, ht - cA),
      wallPoint(frame, sB, yBotB, ht - cB),
      wallPoint(frame, sB, yBotB + cB, ht),
      wallPoint(frame, sA, yBotA + cA, ht),
      [sA, yBotA],
      [sB, yBotB],
      [sB, yBotB + cB],
      [sA, yBotA + cA],
      stage,
      buildOrder,
      anchor,
      nPosBot,
    );
  }

  // -N main vertical face
  negBucket.addQuad(
    wallPoint(frame, sB, yBotB + cB, -ht),
    wallPoint(frame, sA, yBotA + cA, -ht),
    wallPoint(frame, sA, yTopA - cA, -ht),
    wallPoint(frame, sB, yTopB - cB, -ht),
    [sB, yBotB + cB],
    [sA, yBotA + cA],
    [sA, yTopA - cA],
    [sB, yTopB - cB],
    stage,
    buildOrder,
    anchor,
    nNeg,
  );

  // -N top & bottom 45° bevels
  if (cA > 1e-5 || cB > 1e-5) {
    negBucket.addQuad(
      wallPoint(frame, sB, yTopB - cB, -ht),
      wallPoint(frame, sA, yTopA - cA, -ht),
      wallPoint(frame, sA, yTopA, -ht + cA),
      wallPoint(frame, sB, yTopB, -ht + cB),
      [sB, yTopB - cB],
      [sA, yTopA - cA],
      [sA, yTopA],
      [sB, yTopB],
      stage,
      buildOrder,
      anchor,
      nNegTop,
    );
    negBucket.addQuad(
      wallPoint(frame, sB, yBotB, -ht + cB),
      wallPoint(frame, sA, yBotA, -ht + cA),
      wallPoint(frame, sA, yBotA + cA, -ht),
      wallPoint(frame, sB, yBotB + cB, -ht),
      [sB, yBotB],
      [sA, yBotA],
      [sA, yBotA + cA],
      [sB, yBotB + cB],
      stage,
      buildOrder,
      anchor,
      nNegBot,
    );
  }

  // Top cap face
  coreBucket.addQuad(
    wallPoint(frame, sA, yTopA, ht - cA),
    wallPoint(frame, sB, yTopB, ht - cB),
    wallPoint(frame, sB, yTopB, -ht + cB),
    wallPoint(frame, sA, yTopA, -ht + cA),
    [sA, 0],
    [sB, 0],
    [sB, frame.thickness],
    [sA, frame.thickness],
    stage,
    buildOrder,
    anchor,
  );

  // Bottom cap face
  coreBucket.addQuad(
    wallPoint(frame, sA, yBotA, -ht + cA),
    wallPoint(frame, sB, yBotB, -ht + cB),
    wallPoint(frame, sB, yBotB, ht - cB),
    wallPoint(frame, sA, yBotA, ht - cA),
    [sA, 0],
    [sB, 0],
    [sB, frame.thickness],
    [sA, frame.thickness],
    stage,
    buildOrder,
    anchor,
  );

  // Start end-cap (-T)
  if (capStartRole && hA > 1e-4) {
    batcher.bucket(capStartRole).addQuad(
      wallPoint(frame, sA, yBotA, -ht),
      wallPoint(frame, sA, yBotA, ht),
      wallPoint(frame, sA, yTopA, ht),
      wallPoint(frame, sA, yTopA, -ht),
      [0, 0],
      [frame.thickness, 0],
      [frame.thickness, hA],
      [0, hA],
      stage,
      buildOrder,
      anchor,
      [-frame.tx, 0, -frame.tz],
    );
  }

  // End end-cap (+T)
  if (capEndRole && hB > 1e-4) {
    batcher.bucket(capEndRole).addQuad(
      wallPoint(frame, sB, yBotB, ht),
      wallPoint(frame, sB, yBotB, -ht),
      wallPoint(frame, sB, yTopB, -ht),
      wallPoint(frame, sB, yTopB, ht),
      [0, 0],
      [frame.thickness, 0],
      [frame.thickness, hB],
      [0, hB],
      stage,
      buildOrder,
      anchor,
      [frame.tx, 0, frame.tz],
    );
  }
}

/** Emits a smooth vertical CLT panel slice `[sA, sB]` with subtle 3mm vertical joint bevels. */
function emitCltPanelSlice(
  batcher: MeshBatcher,
  frame: WallFrame,
  wall: WallSpec,
  sA: number,
  sB: number,
  yBotA: number,
  yTopA: number,
  yBotB: number,
  yTopB: number,
  seamLeft: boolean,
  seamRight: boolean,
  stage: number,
  buildOrder: number,
  thicknessInset = 0,
): void {
  const segLen = sB - sA;
  const hA = yTopA - yBotA;
  const hB = yTopB - yBotB;
  if (segLen < 1e-4 || (hA < 1e-4 && hB < 1e-4)) {
    return;
  }

  const jointInset = Math.min(0.0025, segLen * 0.1);
  const sAL = seamLeft ? sA + jointInset : sA;
  const sBR = seamRight ? sB - jointInset : sB;
  if (sBR <= sAL + 1e-4) {
    return;
  }

  const lerpY = (ya: number, yb: number, s: number) => ya + ((s - sA) / segLen) * (yb - ya);
  const yBotAL = lerpY(yBotA, yBotB, sAL);
  const yTopAL = lerpY(yTopA, yTopB, sAL);
  const yBotBR = lerpY(yBotA, yBotB, sBR);
  const yTopBR = lerpY(yTopA, yTopB, sBR);

  const ht = Math.max(0.02, frame.halfThickness - thicknessInset);
  const roles = resolveFaceRoles(wall, frame, false);
  const anchor = wallPoint(frame, (sA + sB) * 0.5, Math.min(yBotA, yBotB), 0);

  // Main flat faces
  batcher.bucket(roles.posN).addQuad(
    wallPoint(frame, sAL, yBotAL, ht),
    wallPoint(frame, sBR, yBotBR, ht),
    wallPoint(frame, sBR, yTopBR, ht),
    wallPoint(frame, sAL, yTopAL, ht),
    [sAL, yBotAL],
    [sBR, yBotBR],
    [sBR, yTopBR],
    [sAL, yTopAL],
    stage,
    buildOrder,
    anchor,
    [frame.nx, 0, frame.nz],
  );

  batcher.bucket(roles.negN).addQuad(
    wallPoint(frame, sBR, yBotBR, -ht),
    wallPoint(frame, sAL, yBotAL, -ht),
    wallPoint(frame, sAL, yTopAL, -ht),
    wallPoint(frame, sBR, yTopBR, -ht),
    [sBR, yBotBR],
    [sAL, yBotAL],
    [sAL, yTopAL],
    [sBR, yTopBR],
    stage,
    buildOrder,
    anchor,
    [-frame.nx, 0, -frame.nz],
  );

  // Top & bottom faces
  const core = batcher.bucket(roles.core);
  core.addQuad(
    wallPoint(frame, sAL, yTopAL, ht),
    wallPoint(frame, sBR, yTopBR, ht),
    wallPoint(frame, sBR, yTopBR, -ht),
    wallPoint(frame, sAL, yTopAL, -ht),
    [sAL, 0],
    [sBR, 0],
    [sBR, frame.thickness],
    [sAL, frame.thickness],
    stage,
    buildOrder,
    anchor,
  );
  core.addQuad(
    wallPoint(frame, sAL, yBotAL, -ht),
    wallPoint(frame, sBR, yBotBR, -ht),
    wallPoint(frame, sBR, yBotBR, ht),
    wallPoint(frame, sAL, yBotAL, ht),
    [sAL, 0],
    [sBR, 0],
    [sBR, frame.thickness],
    [sAL, frame.thickness],
    stage,
    buildOrder,
    anchor,
  );

  // End caps (creating clean 3mm architectural shadow joints between CLT panels)
  if (yTopAL - yBotAL > 1e-4) {
    core.addQuad(
      wallPoint(frame, sAL, yBotAL, -ht),
      wallPoint(frame, sAL, yBotAL, ht),
      wallPoint(frame, sAL, yTopAL, ht),
      wallPoint(frame, sAL, yTopAL, -ht),
      [0, 0],
      [frame.thickness, 0],
      [frame.thickness, yTopAL - yBotAL],
      [0, yTopAL - yBotAL],
      stage,
      buildOrder,
      anchor,
      [-frame.tx, 0, -frame.tz],
    );
  }
  if (yTopBR - yBotBR > 1e-4) {
    core.addQuad(
      wallPoint(frame, sBR, yBotBR, ht),
      wallPoint(frame, sBR, yBotBR, -ht),
      wallPoint(frame, sBR, yTopBR, -ht),
      wallPoint(frame, sBR, yTopBR, ht),
      [0, 0],
      [frame.thickness, 0],
      [frame.thickness, yTopBR - yBotBR],
      [0, yTopBR - yBotBR],
      stage,
      buildOrder,
      anchor,
      [frame.tx, 0, frame.tz],
    );
  }
}

/* -------------------------------------------------------------------------- */
/*  Vertical Sub-Interval Solver Over a Horizontal Slice [yLow, yHigh]        */
/* -------------------------------------------------------------------------- */

function dedupeSorted(values: number[], minVal: number, maxVal: number): number[] {
  const filtered: number[] = [minVal, maxVal];
  for (const v of values) {
    if (v > minVal + 1e-4 && v < maxVal - 1e-4) {
      filtered.push(v);
    }
  }
  filtered.sort((a, b) => a - b);
  const out: number[] = [filtered[0]!];
  for (let i = 1; i < filtered.length; i++) {
    if (filtered[i]! - out[out.length - 1]! > 1e-4) {
      out.push(filtered[i]!);
    }
  }
  return out;
}

/**
 * Evaluates solid vertical sub-intervals `[yBot, yTop]` of a wall strip at coordinate `s`
 * within nominal vertical range `[sliceBot, sliceTop]`, analytically subtracting openings
 * and clipping against `roofProfile`.
 */
function evaluateVerticalSegmentsAtS(
  s: number,
  sliceBot: number,
  sliceTop: number,
  openings: readonly OpeningProfile[],
  roofProfile: WallRoofProfile | null,
  wallMaxTopY: number | undefined,
  requireRoofCoverage: boolean,
): [number, number][] {
  let top = sliceTop;
  if (wallMaxTopY !== undefined) {
    top = Math.min(top, wallMaxTopY);
  }
  if (roofProfile !== null) {
    const ry = roofProfile.roofYAt(s);
    if (ry === null) {
      if (requireRoofCoverage) {
        return [];
      }
    } else {
      top = Math.min(top, ry);
    }
  }
  if (top <= sliceBot + 1e-4) {
    return [];
  }

  let intervals: [number, number][] = [[sliceBot, top]];

  for (const op of openings) {
    if (s <= op.s0 + 1e-4 || s >= op.s1 - 1e-4) {
      continue;
    }
    const cutBot = op.yBot;
    const cutTop = op.topYAt(s);
    if (cutTop <= cutBot + 1e-4) {
      continue;
    }

    const next: [number, number][] = [];
    for (const [a, b] of intervals) {
      if (cutTop <= a + 1e-4 || cutBot >= b - 1e-4) {
        next.push([a, b]);
      } else {
        if (cutBot > a + 1e-4) {
          next.push([a, Math.min(b, cutBot)]);
        }
        if (cutTop < b - 1e-4) {
          next.push([Math.max(a, cutTop), b]);
        }
      }
    }
    intervals = next;
    if (intervals.length === 0) {
      break;
    }
  }

  return intervals;
}

/**
 * Analytically extrapolates linear vertical segments `[yBotA, yTopA, yBotB, yTopB]` across a
 * breakpoint-free sub-interval `[sA, sB]` by sampling two well-interior points (`10%` and `90%`).
 */
function sampleLinearVerticalSegments(
  sA: number,
  sB: number,
  sliceBot: number,
  sliceTop: number,
  openings: readonly OpeningProfile[],
  roofProfile: WallRoofProfile | null,
  wallMaxTopY: number | undefined,
  requireRoofCoverage: boolean,
): readonly {
  readonly yBotA: number;
  readonly yTopA: number;
  readonly yBotB: number;
  readonly yTopB: number;
}[] {
  const s1 = sA + (sB - sA) * 0.1;
  const s2 = sA + (sB - sA) * 0.9;
  const segs1 = evaluateVerticalSegmentsAtS(
    s1,
    sliceBot,
    sliceTop,
    openings,
    roofProfile,
    wallMaxTopY,
    requireRoofCoverage,
  );
  if (segs1.length === 0) {
    return [];
  }
  const segs2 = evaluateVerticalSegmentsAtS(
    s2,
    sliceBot,
    sliceTop,
    openings,
    roofProfile,
    wallMaxTopY,
    requireRoofCoverage,
  );

  const clampY = (y: number) => Math.max(sliceBot, Math.min(sliceTop, y));
  const out: { yBotA: number; yTopA: number; yBotB: number; yTopB: number }[] = [];

  for (let k = 0; k < segs1.length; k++) {
    const a = segs1[k]!;
    const b = segs2[k] ?? a;
    // Exact linear extrapolation from t=0.1 and t=0.9 to t=0 and t=1
    const yBotA = clampY(1.125 * a[0] - 0.125 * b[0]);
    const yTopA = Math.max(yBotA, clampY(1.125 * a[1] - 0.125 * b[1]));
    const yBotB = clampY(1.125 * b[0] - 0.125 * a[0]);
    const yTopB = Math.max(yBotB, clampY(1.125 * b[1] - 0.125 * a[1]));
    out.push({ yBotA, yTopA, yBotB, yTopB });
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/*  Public Wall Mesher Entrypoint                                             */
/* -------------------------------------------------------------------------- */

export interface BuildWallsContext {
  readonly blueprint: HouseBlueprint;
  readonly config: HouseVisualConfig;
  readonly floor: FloorSpec;
  readonly floorBatcher: MeshBatcher;
  readonly sectionCapBatcher: MeshBatcher;
  readonly gableUpperBatcher: MeshBatcher;
}

/**
 * Compiles all walls of `floor` into `floorBatcher` (below plate height),
 * `sectionCapBatcher` (dark Dollhouse cut strips at `elevationY + wallHeight`),
 * and `gableUpperBatcher` (triangular/sloped gable wall courses above plate height).
 */
export function buildFloorWalls(ctx: BuildWallsContext): void {
  const { blueprint, config, floor, floorBatcher, sectionCapBatcher, gableUpperBatcher } = ctx;
  const metrics = getWallSystemMetrics(config.wallSystem);
  const isClt = metrics.constructionMode === 'clt_panels';
  const floorBaseY = floor.elevationY;
  const floorPlateY = floor.elevationY + floor.wallHeight;

  const baseWallCount = Math.max(1, floor.walls.length);

  floor.walls.forEach((wall, wallIndex) => {
    const frame = computeWallFrame(wall, floor, config);
    if (!frame) {
      return;
    }

    const openings = wall.openings.map((op) => getOpeningProfile(op, floorBaseY));
    const roofProfile = wall.extendsToRoof
      ? buildWallRoofProfile(frame, floor, blueprint.roof, wall.maxTopY, blueprint.specs.floors, 'seal')
      : null;
    const roofMaxSafeProfile = wall.extendsToRoof
      ? buildWallRoofProfile(frame, floor, blueprint.roof, wall.maxTopY, blueprint.specs.floors, 'maxSafe')
      : null;

    // Determine exact horizontal span `[sMin, sMax]` along wall axis
    const ht = frame.halfThickness;
    const pererubExt = isClt ? 0 : metrics.pererubLengthM;
    // Deterministic axis-dependent micro-inset eliminates coplanar Z-fighting at 90° corners & pererubs
    const isZDominant = Math.abs(frame.tz) > Math.abs(frame.tx);
    const zAxisInset = isZDominant ? 0.0018 : 0;

    // Verify pererub tails actually project OUTSIDE `floor.slabPolygon` (never into concave corners or collinear joins!)
    const hasSlab = floor.slabPolygon.length >= 3;
    const startTailPt = wallPoint(frame, -0.14, 0, 0);
    const endTailPt = wallPoint(frame, frame.length + 0.14, 0, 0);
    const hasCollinearStructuralWallAt = (endpoint: Vec2): boolean => {
      if (wall.role !== 'exterior' && wall.role !== 'load_bearing') return false;
      for (const other of floor.walls) {
        if (other.id === wall.id) continue;
        if (other.role !== 'exterior' && other.role !== 'load_bearing') continue;
        const touchesStart = Math.hypot(other.start[0] - endpoint[0], other.start[1] - endpoint[1]) < 0.06;
        const touchesEnd = Math.hypot(other.end[0] - endpoint[0], other.end[1] - endpoint[1]) < 0.06;
        if (!touchesStart && !touchesEnd) continue;
        const odx = other.end[0] - other.start[0];
        const odz = other.end[1] - other.start[1];
        const olen = Math.hypot(odx, odz) || 1;
        const dot = Math.abs((odx / olen) * frame.tx + (odz / olen) * frame.tz);
        if (dot > 0.96) {
          return true;
        }
      }
      return false;
    };

    const collinearStart = hasCollinearStructuralWallAt(wall.start);
    const collinearEnd = hasCollinearStructuralWallAt(wall.end);

    const effectivePererubStart =
      Boolean(wall.pererubStart) &&
      (!hasSlab || !pointInPolygonXZ(startTailPt[0], startTailPt[2], floor.slabPolygon, 0.02)) &&
      !collinearStart;
    const effectivePererubEnd =
      Boolean(wall.pererubEnd) &&
      (!hasSlab || !pointInPolygonXZ(endTailPt[0], endTailPt[2], floor.slabPolygon, 0.02)) &&
      !collinearEnd;

    let sMin = 0;
    let sMax = frame.length;
    if (!isClt) {
      if (effectivePererubStart) {
        sMin = -pererubExt;
      } else if (wall.role === 'exterior' && !collinearStart) {
        sMin = -(ht - zAxisInset);
      }
      if (effectivePererubEnd) {
        sMax = frame.length + pererubExt;
      } else if (wall.role === 'exterior' && !collinearEnd) {
        sMax = frame.length + (ht - zAxisInset);
      }
    } else {
      // Modern flush 90° CLT corners — zero corner pererubs, clean butt joints at collinear continuations
      if ((wall.role === 'exterior' && !collinearStart) || effectivePererubStart) {
        sMin = -(ht - zAxisInset);
      }
      if ((wall.role === 'exterior' && !collinearEnd) || effectivePererubEnd) {
        sMax = frame.length + (ht - zAxisInset);
      }
    }

    // Stage assignment per assembly shader protocol
    const mainStage =
      floor.level === 1
        ? wall.role === 'partition'
          ? ASSEMBLY_STAGES.FLOOR1_INTERIOR
          : ASSEMBLY_STAGES.FLOOR1_EXTERIOR_WALLS
        : ASSEMBLY_STAGES.FLOOR2_AND_GABLES;

    const wallOrderBase = wallIndex / baseWallCount;
    const effectiveMainTopY =
      wall.maxTopY !== undefined ? Math.min(floorPlateY, wall.maxTopY) : floorPlateY;

    // On Floor 2+, prevent projecting exterior pererub tails & corner planks from stabbing down through
    // lower 1-story annex/canopy roofs (e.g. Junko sauna & terrace roofs, Acacia loggia & porch canopies).
    const computeLowerRoofTailClipY = (tailS: number): number => {
      if (floor.level < 2) return floorBaseY;
      const pt = wallPoint(frame, tailS, 0, 0);
      let clipY = floorBaseY;
      for (const plane of blueprint.roof) {
        if ((plane.belongsToFloorLayer ?? 2) >= floor.level) continue;
        if (pointInPolygonXZ(pt[0], pt[2], plane.footprintPolygon, 0.02)) {
          const yLower = evaluateSingleRoofPlaneY(plane, pt[0], pt[2]);
          if (yLower > clipY + 0.02 && yLower < effectiveMainTopY - 0.02) {
            clipY = yLower;
          }
        }
      }
      return clipY;
    };
    const startPererubMinY = effectivePererubStart
      ? computeLowerRoofTailClipY(-pererubExt * 0.65)
      : floorBaseY;
    const endPererubMinY = effectivePererubEnd
      ? computeLowerRoofTailClipY(frame.length + pererubExt * 0.65)
      : floorBaseY;

    if (isClt) {
      emitCltWallRegion(
        floorBatcher,
        frame,
        wall,
        sMin,
        sMax,
        floorBaseY,
        effectiveMainTopY,
        openings,
        wall.extendsToRoof ? roofMaxSafeProfile : null,
        wall.maxTopY,
        false,
        mainStage,
        wallOrderBase * 0.65,
        isZDominant,
      );
    } else {
      emitTimberCoursesRegion(
        floorBatcher,
        frame,
        wall,
        sMin,
        sMax,
        floorBaseY,
        effectiveMainTopY,
        metrics.courseHeightM,
        metrics.chamferM,
        openings,
        wall.extendsToRoof ? roofMaxSafeProfile : null,
        wall.maxTopY,
        false,
        mainStage,
        floor.level === 1 ? 0.0 : 0.2,
        floor.level === 1 ? 0.92 : 0.68,
        effectivePererubStart,
        effectivePererubEnd,
        isZDominant,
        startPererubMinY,
        endPererubMinY,
      );
    }

    // Upper gable/cheek portion above plate height -> gableUpperBatcher (lifts with its roof layer in Dollhouse!)
    if (wall.extendsToRoof && roofProfile && roofProfile.spans.length > 0) {
      const gableSMin = wall.role === 'exterior' && !collinearStart ? -(ht - zAxisInset) : 0;
      const gableSMax =
        wall.role === 'exterior' && !collinearEnd ? frame.length + (ht - zAxisInset) : frame.length;
      const isFloor1AnnexGable = floor.level === 1 && blueprint.specs.floors > 1;
      const gableStage = isFloor1AnnexGable
        ? wall.role === 'partition'
          ? ASSEMBLY_STAGES.FLOOR1_INTERIOR
          : ASSEMBLY_STAGES.FLOOR1_EXTERIOR_WALLS
        : ASSEMBLY_STAGES.FLOOR2_AND_GABLES;

      // Find peak height across the wall to bound gable courses
      let maxRoofY = floorPlateY;
      const samplePts = dedupeSorted(
        [...roofProfile.breakpoints, gableSMin, gableSMax, frame.length * 0.5],
        gableSMin,
        gableSMax,
      );
      for (const s of samplePts) {
        const ry = roofProfile.roofYAt(s);
        if (ry !== null && ry > maxRoofY) {
          maxRoofY = ry;
        }
      }

      if (maxRoofY > floorPlateY + 0.015) {
        if (isClt) {
          emitCltWallRegion(
            gableUpperBatcher,
            frame,
            wall,
            gableSMin,
            gableSMax,
            floorPlateY,
            maxRoofY,
            openings,
            roofProfile,
            wall.maxTopY,
            true,
            gableStage,
            isFloor1AnnexGable ? 0.85 + wallOrderBase * 0.12 : 0.72 + wallOrderBase * 0.25,
            isZDominant,
          );
        } else {
          emitTimberCoursesRegion(
            gableUpperBatcher,
            frame,
            wall,
            gableSMin,
            gableSMax,
            floorPlateY,
            maxRoofY,
            metrics.courseHeightM,
            metrics.chamferM,
            openings,
            roofProfile,
            wall.maxTopY,
            true,
            gableStage,
            isFloor1AnnexGable ? 0.92 : 0.7,
            isFloor1AnnexGable ? 0.99 : 0.98,
            false,
            false,
            isZDominant,
          );
        }
      }
    }

    // Section cap strip at `effectiveMainTopY` for Dollhouse cutaway mode (+0.004m above cut wall top)
    emitWallSectionCap(
      sectionCapBatcher,
      frame,
      sMin,
      sMax,
      effectiveMainTopY,
      openings,
      wall.extendsToRoof ? roofMaxSafeProfile : null,
      mainStage,
      isZDominant,
    );

    // Signature vertical white corner trim boards (Begonia & Junko `white_plank`)
    // Only on TRUE exterior convex corners (strictly outside slab, never collinear mid-wall or interior stubs),
    // cleanly offset proud (+0.008m outside wall/pererub faces) and clipped cleanly to lower/upper roofs!
    if (
      !isClt &&
      wall.role === 'exterior' &&
      blueprint.architecturalStyle.cornerCapMode === 'white_plank'
    ) {
      const cornerTrimRole: HouseMaterialRole =
        config.trimColor === 'white_ral9003' || config.trimColor === 'chocolate_ears'
          ? 'white_accent'
          : 'trim';

      const plankThickness = 0.028;
      // +0.008m proud on BOTH wall side faces (total +0.016m wider than wall thickness)
      const plankWidth = frame.thickness + 0.016;
      const axisT: Vec3 = [frame.tx, 0, frame.tz];
      const axisU: Vec3 = [0, 1, 0];
      const axisN: Vec3 = [frame.nx, 0, frame.nz];

      const emitCornerPlank = (sPos: number, minClipY: number): void => {
        const yBot = Math.max(floorBaseY + 0.002, minClipY);
        let yTop = effectiveMainTopY - 0.002;
        if (roofMaxSafeProfile) {
          const ry = roofMaxSafeProfile.roofYAt(sPos);
          if (ry !== null) {
            yTop = Math.min(yTop, ry);
          }
        }
        const plankHeight = yTop - yBot;
        if (plankHeight <= 0.05) {
          return;
        }
        const capCenter = wallPoint(frame, sPos, yBot + plankHeight * 0.5, 0);
        floorBatcher
          .bucket(cornerTrimRole)
          .addOrientedBox(
            capCenter,
            axisT,
            axisU,
            axisN,
            plankThickness,
            plankHeight,
            plankWidth,
            mainStage,
            0.96,
            [capCenter[0], yBot, capCenter[2]],
          );
      };

      if (effectivePererubStart) {
        // Center at sMin - 0.008 -> outer face at sMin - 0.022 (proud!), back face at sMin + 0.006 (non-coplanar!)
        emitCornerPlank(sMin - 0.008, startPererubMinY);
      }
      if (effectivePererubEnd) {
        emitCornerPlank(sMax + 0.008, endPererubMinY);
      }
    }
  });
}

function emitTimberCoursesRegion(
  batcher: MeshBatcher,
  frame: WallFrame,
  wall: WallSpec,
  sMin: number,
  sMax: number,
  yRegionBot: number,
  yRegionTop: number,
  courseHeight: number,
  chamferM: number,
  openings: readonly OpeningProfile[],
  roofProfile: WallRoofProfile | null,
  wallMaxTopY: number | undefined,
  requireRoofCoverage: boolean,
  stage: number,
  orderMin: number,
  orderMax: number,
  effectivePererubStart: boolean,
  effectivePererubEnd: boolean,
  isZDominant: boolean,
  startPererubMinY = yRegionBot,
  endPererubMinY = yRegionBot,
): void {
  const yInset = isZDominant ? 0.0018 : 0;
  const yEffBot = yRegionBot + yInset;
  const yEffTop = yRegionTop - yInset;
  const totalH = yEffTop - yEffBot;
  if (totalH <= 1e-4) {
    return;
  }
  const thicknessInset = isZDominant ? 0.0018 : 0;
  // Micro vertical course-seam shift on Z-dominant walls guarantees zero coplanar top/bottom caps or bevels at crossing corners
  const seamShift = isZDominant ? 0.0024 : 0;
  const numCourses = Math.max(1, Math.ceil((yRegionTop - yRegionBot) / courseHeight));
  const coreRole: HouseMaterialRole = wall.role === 'exterior' ? 'facade_timber' : 'interior_wall';

  for (let c = 0; c < numCourses; c++) {
    const rawY0 = c === 0 ? yEffBot : Math.max(yEffBot, yRegionBot + c * courseHeight + seamShift);
    const rawY1 =
      c === numCourses - 1
        ? yEffTop
        : Math.min(yEffTop, yRegionBot + (c + 1) * courseHeight + seamShift);
    const y0 = rawY0;
    const y1 = rawY1;
    if (y1 - y0 < 1e-4) {
      continue;
    }

    const frac = numCourses > 1 ? c / (numCourses - 1) : 0.5;
    const buildOrder = orderMin + (orderMax - orderMin) * frac;

    const rawBreakpoints: number[] = [0, frame.length];
    if (roofProfile) {
      rawBreakpoints.push(
        ...roofProfile.breakpoints,
        ...roofProfile.crossingSAtY(y0),
        ...roofProfile.crossingSAtY(y1),
      );
    }
    for (const op of openings) {
      if (y1 <= op.yBot + 1e-4 || y0 >= op.maxTopY - 1e-4) {
        continue;
      }
      rawBreakpoints.push(
        op.s0,
        op.s1,
        ...op.crossingSAtY(y0),
        ...op.crossingSAtY(y1),
      );
      if (op.isGableTriangle) {
        rawBreakpoints.push((op.s0 + op.s1) * 0.5);
      }
    }

    const bps = dedupeSorted(rawBreakpoints, sMin, sMax);
    for (let i = 0; i + 1 < bps.length; i++) {
      const sA = bps[i]!;
      const sB = bps[i + 1]!;
      const sMid = (sA + sB) * 0.5;
      if (sB - sA < 1e-4) {
        continue;
      }

      const isPererubTail = sMid < 0 || sMid > frame.length;
      const tailClipMinY =
        sMid < 0 ? startPererubMinY : sMid > frame.length ? endPererubMinY : y0;
      const effSegY0 = Math.max(y0, tailClipMinY);
      if (y1 - effSegY0 < 1e-4) {
        continue;
      }

      const linearSegs = sampleLinearVerticalSegments(
        sA,
        sB,
        effSegY0,
        y1,
        openings,
        roofProfile,
        wallMaxTopY,
        requireRoofCoverage,
      );
      if (linearSegs.length === 0) {
        continue;
      }

      const isStartBoundary = Math.abs(sA - sMin) < 1e-3;
      const isEndBoundary = Math.abs(sB - sMax) < 1e-3;

      const prevMid = i > 0 ? (bps[i - 1]! + sA) * 0.5 : null;
      const nextMid = i + 2 < bps.length ? (sB + bps[i + 2]!) * 0.5 : null;
      const leftExposed =
        isStartBoundary ||
        (prevMid !== null &&
          evaluateVerticalSegmentsAtS(
            prevMid,
            y0,
            y1,
            openings,
            roofProfile,
            wallMaxTopY,
            requireRoofCoverage,
          ).length === 0);
      const rightExposed =
        isEndBoundary ||
        (nextMid !== null &&
          evaluateVerticalSegmentsAtS(
            nextMid,
            y0,
            y1,
            openings,
            roofProfile,
            wallMaxTopY,
            requireRoofCoverage,
          ).length === 0);

      const capStartRole: HouseMaterialRole | null = leftExposed
        ? isStartBoundary && effectivePererubStart
          ? 'end_grain_timber'
          : isPererubTail
            ? 'facade_timber'
            : coreRole
        : null;
      const capEndRole: HouseMaterialRole | null = rightExposed
        ? isEndBoundary && effectivePererubEnd
          ? 'end_grain_timber'
          : isPererubTail
            ? 'facade_timber'
            : coreRole
        : null;

      for (const seg of linearSegs) {
        emitBeveledCoursePrism(
          batcher,
          frame,
          wall,
          sA,
          sB,
          seg.yBotA,
          seg.yTopA,
          seg.yBotB,
          seg.yTopB,
          chamferM,
          capStartRole,
          capEndRole,
          stage,
          buildOrder,
          isPererubTail,
          thicknessInset,
        );
      }
    }
  }
}

function emitCltWallRegion(
  batcher: MeshBatcher,
  frame: WallFrame,
  wall: WallSpec,
  sMin: number,
  sMax: number,
  yRegionBot: number,
  yRegionTop: number,
  openings: readonly OpeningProfile[],
  roofProfile: WallRoofProfile | null,
  wallMaxTopY: number | undefined,
  requireRoofCoverage: boolean,
  stage: number,
  buildOrderBase: number,
  isZDominant: boolean,
): void {
  const yInset = isZDominant ? 0.0018 : 0;
  const yEffBot = yRegionBot + yInset;
  const yEffTop = yRegionTop - yInset;
  if (yEffTop - yEffBot <= 1e-4) {
    return;
  }
  const thicknessInset = isZDominant ? 0.0018 : 0;

  const rawBreakpoints: number[] = [];
  const panelJointSet = new Set<number>();

  // Subtle vertical CLT panel joints every 1.20m
  for (let s = CLT_PANEL_WIDTH; s < frame.length - 0.15; s += CLT_PANEL_WIDTH) {
    rawBreakpoints.push(s);
    panelJointSet.add(Math.round(s * 1000));
  }

  if (roofProfile) {
    rawBreakpoints.push(
      ...roofProfile.breakpoints,
      ...roofProfile.crossingSAtY(yEffBot),
      ...roofProfile.crossingSAtY(yEffTop),
    );
  }
  for (const op of openings) {
    rawBreakpoints.push(
      op.s0,
      op.s1,
      ...op.crossingSAtY(yEffBot),
      ...op.crossingSAtY(yEffTop),
    );
    if (op.isGableTriangle) {
      rawBreakpoints.push((op.s0 + op.s1) * 0.5);
    }
  }

  const bps = dedupeSorted(rawBreakpoints, sMin, sMax);
  const segCount = Math.max(1, bps.length - 1);

  for (let i = 0; i + 1 < bps.length; i++) {
    const sA = bps[i]!;
    const sB = bps[i + 1]!;
    if (sB - sA < 1e-4) {
      continue;
    }

    const linearSegs = sampleLinearVerticalSegments(
      sA,
      sB,
      yEffBot,
      yEffTop,
      openings,
      roofProfile,
      wallMaxTopY,
      requireRoofCoverage,
    );
    if (linearSegs.length === 0) {
      continue;
    }

    const seamLeft = panelJointSet.has(Math.round(sA * 1000));
    const seamRight = panelJointSet.has(Math.round(sB * 1000));
    const order = Math.min(0.98, buildOrderBase + (i / segCount) * 0.3);

    for (const seg of linearSegs) {
      emitCltPanelSlice(
        batcher,
        frame,
        wall,
        sA,
        sB,
        seg.yBotA,
        seg.yTopA,
        seg.yBotB,
        seg.yTopB,
        seamLeft,
        seamRight,
        stage,
        order,
        thicknessInset,
      );
    }
  }
}

function emitWallSectionCap(
  sectionCapBatcher: MeshBatcher,
  frame: WallFrame,
  sMin: number,
  sMax: number,
  yCut: number,
  openings: readonly OpeningProfile[],
  roofProfile: WallRoofProfile | null,
  stage: number,
  isZDominant: boolean,
): void {
  const rawBps: number[] = [];
  for (const op of openings) {
    rawBps.push(op.s0, op.s1);
  }
  if (roofProfile) {
    rawBps.push(...roofProfile.breakpoints);
  }

  const bps = dedupeSorted(rawBps, sMin, sMax);
  const ht = frame.halfThickness + (isZDominant ? 0.001 : 0.002);
  // Offset +0.004m (+0.0055m for Z-dominant walls) above cut wall top so neither wall top nor crossing caps Z-fight!
  const yCap = yCut + (isZDominant ? 0.0055 : 0.004);
  const capBucket = sectionCapBatcher.bucket('section_cap');

  for (let i = 0; i + 1 < bps.length; i++) {
    const sA = bps[i]!;
    const sB = bps[i + 1]!;
    const sMid = (sA + sB) * 0.5;
    if (sB - sA < 1e-4) {
      continue;
    }

    // Check if an opening penetrates the cut plane at `yCut - 0.02`
    let cutByOpening = false;
    for (const op of openings) {
      if (sMid > op.s0 + 1e-4 && sMid < op.s1 - 1e-4) {
        if (yCut - 0.02 > op.yBot && yCut - 0.02 < op.topYAt(sMid)) {
          cutByOpening = true;
          break;
        }
      }
    }
    if (cutByOpening) {
      continue;
    }

    if (roofProfile) {
      const ry = roofProfile.roofYAt(sMid);
      if (ry !== null && ry < yCut - 0.05) {
        continue;
      }
    }

    const anchor = wallPoint(frame, sMid, yCap, 0);
    capBucket.addQuad(
      wallPoint(frame, sA, yCap, ht),
      wallPoint(frame, sB, yCap, ht),
      wallPoint(frame, sB, yCap, -ht),
      wallPoint(frame, sA, yCap, -ht),
      [sA, 0],
      [sB, 0],
      [sB, frame.thickness],
      [sA, frame.thickness],
      stage,
      0.98,
      anchor,
      [0, 1, 0],
    );
  }
}
