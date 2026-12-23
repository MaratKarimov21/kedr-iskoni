import type {
  FloorSpec,
  RoofPlaneSpec,
  StairSpec,
  Vec2,
  Vec3,
} from '@/contracts';
import { evaluateRoofHeightAt, MeshBatcher } from './geometryUtils';
import type { FloorInteriorContext } from './interiorSpatialSolver';

export interface ResolvedStairBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
  readonly minY: number;
  readonly maxY: number;
  readonly flight1SpanX: readonly [number, number];
  readonly flight2SpanX: readonly [number, number];
}

function clampOrder(order: number): number {
  return Math.max(0, Math.min(0.99, order));
}

function measureWallClearanceAlongRay(
  px: number,
  pz: number,
  dx: number,
  dz: number,
  ctx: FloorInteriorContext,
  maxSearch: number,
): number | null {
  let best: number | null = null;
  for (const w of ctx.walls) {
    const ex = w.end[0] - w.start[0];
    const ez = w.end[1] - w.start[1];
    const denom = dx * ez - dz * ex;
    if (Math.abs(denom) < 1e-6) continue;
    const rx = w.start[0] - px;
    const rz = w.start[1] - pz;
    const t = (rx * ez - rz * ex) / denom;
    const u = (rx * dz - rz * dx) / denom;
    if (t > 0.04 && t <= maxSearch && u >= -0.03 && u <= 1.03) {
      const clear = Math.max(0.1, t - w.nominalHalfThickness - 0.01);
      if (best === null || clear < best) {
        best = clear;
      }
    }
  }
  return best;
}

interface StairFrame {
  readonly ox: number;
  readonly oz: number;
  readonly baseY: number;
  /** Canonical local X axis `(cosR, -sinR)`. */
  readonly ax: Vec2;
  /** Canonical local Z forward axis `(sinR, cosR)`. */
  readonly az: Vec2;
  readonly turnSign: -1 | 1;
  /** Lateral center offset in local X (0 for centered catalog stairs; auto-centered when custom stairs hug one wall). */
  readonly centerXOffset: number;
  readonly totalW: number;
  readonly flightW: number;
  readonly totalD: number;
  readonly rise: number;
  readonly totalSteps: number;
  readonly landingRatio: number;
}

function resolveStairFrame(
  stair: StairSpec,
  floor: FloorSpec,
  ctx: FloorInteriorContext,
): StairFrame {
  const totalSteps = Math.max(4, Math.round(stair.stepsCount));
  const rise = Math.max(0.5, stair.riseHeight);
  const nominalFlightW = Math.max(0.62, Math.min(stair.flightWidth, stair.totalWidth));
  const nominalTotalW = Math.max(nominalFlightW, stair.totalWidth);
  const nominalTotalD = Math.max(1.0, stair.totalDepth);
  const turnSign: -1 | 1 = stair.turnDirection === 'left' ? -1 : 1;
  const landingRatio = Math.max(0.25, Math.min(0.75, stair.landingElevationRatio ?? 0.5));

  const cosR = Math.cos(stair.rotationY);
  const sinR = Math.sin(stair.rotationY);
  const ax: Vec2 = [cosR, -sinR];
  const az: Vec2 = [sinR, cosR];

  const ox = stair.origin[0];
  const oz = stair.origin[1];

  let totalW = nominalTotalW;
  let totalD = nominalTotalD;
  let centerXOffset = 0;

  if (stair.kind === 'u_shaped') {
    const midX = ox + az[0] * (nominalTotalD * 0.5);
    const midZ = oz + az[1] * (nominalTotalD * 0.5);
    const clearPosAx = measureWallClearanceAlongRay(
      midX,
      midZ,
      ax[0],
      ax[1],
      ctx,
      nominalTotalW + 0.3,
    );
    const clearNegAx = measureWallClearanceAlongRay(
      midX,
      midZ,
      -ax[0],
      -ax[1],
      ctx,
      nominalTotalW + 0.3,
    );

    const hw = nominalTotalW * 0.5;
    if (clearPosAx !== null && clearNegAx !== null) {
      // Only recenter if origin was placed on Flight 1 centerline rather than stairwell center (e.g. custom generator)
      if (clearPosAx < hw - 0.04 || clearNegAx < hw - 0.04) {
        const span = clearPosAx + clearNegAx;
        if (span >= 1.25) {
          totalW = Math.min(nominalTotalW, span);
          centerXOffset = (clearPosAx - clearNegAx) * 0.5;
        }
      }
    }
  }

  const probeX = ox + ax[0] * centerXOffset;
  const probeZ = oz + ax[1] * centerXOffset;
  const backClear = measureWallClearanceAlongRay(
    probeX,
    probeZ,
    az[0],
    az[1],
    ctx,
    nominalTotalD + 0.25,
  );
  if (backClear !== null && backClear >= 1.2 && backClear < nominalTotalD - 0.02) {
    totalD = backClear;
  }

  const flightW =
    stair.kind === 'u_shaped'
      ? Math.min(nominalFlightW, Math.max(0.58, (totalW - 0.04) * 0.5))
      : Math.min(nominalFlightW, totalW);

  return {
    ox,
    oz,
    baseY: floor.elevationY,
    ax,
    az,
    turnSign,
    centerXOffset,
    totalW,
    flightW,
    totalD,
    rise,
    totalSteps,
    landingRatio,
  };
}

/** Computes exact world-space AABB and flight X spans of the resolved staircase. */
export function computeStaircaseFootprintBounds(
  stair: StairSpec,
  floor: FloorSpec,
  ctx: FloorInteriorContext,
): ResolvedStairBounds {
  const f = resolveStairFrame(stair, floor, ctx);
  const toWorldXZ = (lx: number, lz: number): Vec2 => [
    f.ox + f.ax[0] * (f.centerXOffset + lx) + f.az[0] * lz,
    f.oz + f.ax[1] * (f.centerXOffset + lx) + f.az[1] * lz,
  ];
  const hw = (stair.kind === 'straight' ? f.flightW : f.totalW) * 0.5;
  const corners: Vec2[] = [
    toWorldXZ(-hw, 0),
    toWorldXZ(hw, 0),
    toWorldXZ(hw, f.totalD),
    toWorldXZ(-hw, f.totalD),
  ];

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of corners) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  const x1 =
    stair.kind === 'straight'
      ? 0
      : -f.turnSign * (f.totalW * 0.5 - f.flightW * 0.5);
  const x2 =
    stair.kind === 'straight'
      ? 0
      : f.turnSign * (f.totalW * 0.5 - f.flightW * 0.5);

  const f1a = toWorldXZ(x1 - f.flightW * 0.5, 0)[0];
  const f1b = toWorldXZ(x1 + f.flightW * 0.5, 0)[0];
  const f2a = toWorldXZ(x2 - f.flightW * 0.5, 0)[0];
  const f2b = toWorldXZ(x2 + f.flightW * 0.5, 0)[0];

  return {
    minX,
    maxX,
    minZ,
    maxZ,
    minY: f.baseY,
    maxY: f.baseY + f.rise + 0.96,
    flight1SpanX: [Math.min(f1a, f1b), Math.max(f1a, f1b)],
    flight2SpanX: [Math.min(f2a, f2b), Math.max(f2a, f2b)],
  };
}

/**
 * Emits a detailed Scandinavian timber & brushed-steel architectural staircase
 * (`straight`, `l_shaped`, `u_shaped`) with bullnose oak treads, recessed light risers,
 * mitered twin carriage stringers, oak landing deck, square newels, vertical steel spindles,
 * and continuous sloped oak handrails.
 */
export function emitArchitecturalStaircase(
  batcher: MeshBatcher,
  stair: StairSpec,
  floor: FloorSpec,
  ctx: FloorInteriorContext,
  stage: number,
  buildOrder: number,
  roofPlanes?: readonly RoofPlaneSpec[],
): void {
  const f = resolveStairFrame(stair, floor, ctx);
  const axisX: Vec3 = [f.ax[0], 0, f.ax[1]];
  const axisY: Vec3 = [0, 1, 0];
  const axisZ: Vec3 = [f.az[0], 0, f.az[1]];

  const toWorld = (lx: number, ly: number, lz: number): Vec3 => [
    f.ox + f.ax[0] * (f.centerXOffset + lx) + f.az[0] * lz,
    f.baseY + ly,
    f.oz + f.ax[1] * (f.centerXOffset + lx) + f.az[1] * lz,
  ];

  const clampTopToRoof = (wx: number, wz: number, desiredWorldY: number): number => {
    if (!roofPlanes || roofPlanes.length === 0) return desiredWorldY;
    const ry = evaluateRoofHeightAt(wx, wz, roofPlanes);
    if (ry === null) return desiredWorldY;
    return Math.min(desiredWorldY, ry - 0.3);
  };

  const anchor = toWorld(0, 0, f.totalD * 0.5);

  const treadBucket = batcher.bucket('floor_oak');
  const woodBucket = batcher.bucket('furniture_wood');
  const riserBucket = batcher.bucket('interior_wall');
  const metalBucket = batcher.bucket('furniture_metal');

  const emitNewelPost = (lx: number, lz: number, yBotLocal: number, yTopLocal: number, ord: number): void => {
    const pBot = toWorld(lx, yBotLocal, lz);
    const maxWorldY = clampTopToRoof(pBot[0], pBot[2], f.baseY + yTopLocal);
    const h = maxWorldY - pBot[1];
    if (h < 0.25) return;
    woodBucket.addOrientedBox(
      [pBot[0], pBot[1] + h * 0.5, pBot[2]],
      axisX,
      axisY,
      axisZ,
      0.066,
      h,
      0.066,
      stage,
      clampOrder(ord),
      anchor,
    );
    metalBucket.addOrientedBox(
      [pBot[0], maxWorldY + 0.008, pBot[2]],
      axisX,
      axisY,
      axisZ,
      0.072,
      0.015,
      0.072,
      stage,
      clampOrder(ord),
      anchor,
    );
  };

  const emitFlight = (
    startX: number,
    startZ: number,
    dirX: number,
    dirZ: number,
    width: number,
    runLen: number,
    yStart: number,
    yEnd: number,
    steps: number,
    railOffsetLocal: Vec2,
    orderBase: number,
  ): void => {
    const n = Math.max(2, steps);
    const stepD = runLen / n;
    const stepH = (yEnd - yStart) / n;

    // Right-handed basis for flight advancing along `(dirX, dirZ)` in stairwell `(lx, lz)`:
    // fRightLocal = (dirZ, -dirX) satisfies fAxisX x (0,1,0) = fAxisZ!
    const fRightLocalX = dirZ;
    const fRightLocalZ = -dirX;
    const fAxisX: Vec3 = [
      axisX[0] * fRightLocalX + axisZ[0] * fRightLocalZ,
      0,
      axisX[2] * fRightLocalX + axisZ[2] * fRightLocalZ,
    ];
    const fAxisZ: Vec3 = [
      axisX[0] * dirX + axisZ[0] * dirZ,
      0,
      axisX[2] * dirX + axisZ[2] * dirZ,
    ];

    const treadThick = 0.044;
    const nosing = 0.025;

    for (let i = 0; i < n; i++) {
      const sy = yStart + (i + 1) * stepH;
      const dist = (i + 0.5) * stepD;
      const cx = startX + dirX * dist;
      const cz = startZ + dirZ * dist;
      const stepOrder = clampOrder(orderBase + (i / n) * 0.12);

      // Solid oak tread with projecting front bullnose
      treadBucket.addOrientedBox(
        toWorld(cx - dirX * (nosing * 0.35), sy - treadThick * 0.5, cz - dirZ * (nosing * 0.35)),
        fAxisX,
        axisY,
        fAxisZ,
        width,
        treadThick,
        stepD + nosing,
        stage,
        stepOrder,
        anchor,
      );

      // Recessed light timber riser board
      const riserH = Math.max(0.024, stepH - treadThick * 0.65);
      riserBucket.addOrientedBox(
        toWorld(
          cx - dirX * (stepD * 0.5 - 0.014),
          sy - treadThick - riserH * 0.5 + 0.012,
          cz - dirZ * (stepD * 0.5 - 0.014),
        ),
        fAxisX,
        axisY,
        fAxisZ,
        width - 0.026,
        riserH,
        0.022,
        stage,
        stepOrder,
        anchor,
      );
    }

    // Twin sloped carriage stringers
    for (const side of [-1, 1] as const) {
      const offX = fRightLocalX * side * (width * 0.5 - 0.022);
      const offZ = fRightLocalZ * side * (width * 0.5 - 0.022);
      woodBucket.addBeam(
        toWorld(startX + offX, yStart + 0.05, startZ + offZ),
        toWorld(
          startX + dirX * runLen + offX,
          Math.max(yStart + 0.2, yEnd - 0.06),
          startZ + dirZ * runLen + offZ,
        ),
        0.042,
        0.185,
        stage,
        clampOrder(orderBase + 0.02),
        anchor,
      );
    }

    // Open-well balustrade: continuous sloped oak handrail + steel shoe rail + 1 vertical steel spindle per tread
    const rOffX = railOffsetLocal[0];
    const rOffZ = railOffsetLocal[1];
    const railH = 0.9;

    const pRailStart = toWorld(startX + rOffX, yStart + railH, startZ + rOffZ);
    const pRailEndRaw = toWorld(
      startX + dirX * runLen + rOffX,
      yEnd + railH,
      startZ + dirZ * runLen + rOffZ,
    );
    const pRailEnd: Vec3 = [
      pRailEndRaw[0],
      clampTopToRoof(pRailEndRaw[0], pRailEndRaw[2], pRailEndRaw[1]),
      pRailEndRaw[2],
    ];

    treadBucket.addBeam(
      pRailStart,
      pRailEnd,
      0.048,
      0.04,
      stage,
      clampOrder(orderBase + 0.13),
      anchor,
    );

    metalBucket.addBeam(
      toWorld(startX + rOffX, yStart + 0.12, startZ + rOffZ),
      toWorld(startX + dirX * runLen + rOffX, yEnd + 0.06, startZ + dirZ * runLen + rOffZ),
      0.024,
      0.02,
      stage,
      clampOrder(orderBase + 0.11),
      anchor,
    );

    for (let i = 0; i < n; i++) {
      const tFrac = (i + 0.5) / n;
      const dist = tFrac * runLen;
      const bx = startX + dirX * dist + rOffX;
      const bz = startZ + dirZ * dist + rOffZ;
      const bBot = toWorld(bx, yStart + (i + 1) * stepH, bz);
      const interpTopWorldY = pRailStart[1] + (pRailEnd[1] - pRailStart[1]) * tFrac - 0.02;
      const bH = interpTopWorldY - bBot[1];
      if (bH > 0.18) {
        metalBucket.addOrientedBox(
          [bBot[0], bBot[1] + bH * 0.5, bBot[2]],
          fAxisX,
          axisY,
          fAxisZ,
          0.018,
          bH,
          0.018,
          stage,
          clampOrder(orderBase + 0.12),
          anchor,
        );
      }
    }
  };

  const innerOffsetMag = f.flightW * 0.5 - 0.036;

  if (stair.kind === 'straight') {
    const rX = f.turnSign * innerOffsetMag;
    emitFlight(0, 0, 0, 1, f.flightW, f.totalD, 0, f.rise, f.totalSteps, [rX, 0], buildOrder);
    emitNewelPost(rX, 0.03, 0, 0.95, buildOrder + 0.13);
    emitNewelPost(rX, f.totalD - 0.03, Math.max(0, f.rise - 0.16), f.rise + 0.94, buildOrder + 0.14);
    return;
  }

  const landingY = f.rise * f.landingRatio;
  const steps1 = Math.max(2, Math.round(f.totalSteps * f.landingRatio));
  const steps2 = Math.max(2, f.totalSteps - steps1);

  if (stair.kind === 'u_shaped') {
    const landingD = Math.min(Math.max(0.74, f.flightW), f.totalD * 0.37);
    const runLen = Math.max(0.55, f.totalD - landingD);
    const x1 = -f.turnSign * (f.totalW * 0.5 - f.flightW * 0.5);
    const x2 = f.turnSign * (f.totalW * 0.5 - f.flightW * 0.5);

    // Flight 1 (inner well edge faces +turnSign)
    emitFlight(
      x1,
      0,
      0,
      1,
      f.flightW,
      runLen,
      0,
      landingY,
      steps1,
      [f.turnSign * innerOffsetMag, 0],
      buildOrder,
    );

    // Full-width oak landing deck + structural timber apron + light soffit
    const landThick = 0.13;
    const landCenterZ = runLen + landingD * 0.5;
    treadBucket.addOrientedBox(
      toWorld(0, landingY - 0.022, landCenterZ),
      axisX,
      axisY,
      axisZ,
      f.totalW,
      0.044,
      landingD,
      stage,
      clampOrder(buildOrder + 0.14),
      anchor,
    );
    woodBucket.addOrientedBox(
      toWorld(0, landingY - 0.044 - (landThick - 0.064) * 0.5, landCenterZ),
      axisX,
      axisY,
      axisZ,
      f.totalW - 0.012,
      landThick - 0.064,
      landingD - 0.012,
      stage,
      clampOrder(buildOrder + 0.14),
      anchor,
    );
    riserBucket.addOrientedBox(
      toWorld(0, landingY - landThick + 0.01, landCenterZ),
      axisX,
      axisY,
      axisZ,
      f.totalW - 0.02,
      0.02,
      landingD - 0.02,
      stage,
      clampOrder(buildOrder + 0.14),
      anchor,
    );

    // Flight 2 returning parallel (inner well edge faces -turnSign)
    emitFlight(
      x2,
      runLen,
      0,
      -1,
      f.flightW,
      runLen,
      landingY,
      f.rise,
      steps2,
      [-f.turnSign * innerOffsetMag, 0],
      clampOrder(buildOrder + 0.15),
    );

    const innerX1 = x1 + f.turnSign * innerOffsetMag;
    const innerX2 = x2 - f.turnSign * innerOffsetMag;
    emitNewelPost(innerX1, 0.04, 0, 0.95, buildOrder + 0.13);
    emitNewelPost(innerX1, runLen + 0.02, landingY - landThick, landingY + 0.93, buildOrder + 0.15);
    emitNewelPost(innerX2, runLen + 0.02, landingY - landThick, landingY + 0.93, buildOrder + 0.16);
    emitNewelPost(innerX2, 0.04, Math.max(0, f.rise - 0.22), f.rise + 0.94, buildOrder + 0.28);

    if (Math.abs(innerX2 - innerX1) > 0.04) {
      treadBucket.addBeam(
        toWorld(innerX1, landingY + 0.9, runLen + 0.02),
        toWorld(innerX2, landingY + 0.9, runLen + 0.02),
        0.048,
        0.04,
        stage,
        clampOrder(buildOrder + 0.16),
        anchor,
      );
    }
    return;
  }

  // 'l_shaped'
  const landingSize = Math.min(f.flightW, f.totalD * 0.45);
  const run1 = Math.max(0.45, f.totalD - landingSize);
  const run2 = Math.max(0.45, f.totalW - landingSize);
  const x1 = -f.turnSign * (f.totalW * 0.5 - f.flightW * 0.5);

  emitFlight(
    x1,
    0,
    0,
    1,
    f.flightW,
    run1,
    0,
    landingY,
    steps1,
    [f.turnSign * innerOffsetMag, 0],
    buildOrder,
  );

  treadBucket.addOrientedBox(
    toWorld(x1, landingY - 0.022, run1 + landingSize * 0.5),
    axisX,
    axisY,
    axisZ,
    f.flightW,
    0.044,
    landingSize,
    stage,
    clampOrder(buildOrder + 0.14),
    anchor,
  );
  woodBucket.addOrientedBox(
    toWorld(x1, landingY - 0.075, run1 + landingSize * 0.5),
    axisX,
    axisY,
    axisZ,
    f.flightW - 0.016,
    0.075,
    landingSize - 0.016,
    stage,
    clampOrder(buildOrder + 0.14),
    anchor,
  );

  emitFlight(
    x1 + f.turnSign * (f.flightW * 0.5),
    run1 + landingSize * 0.5,
    f.turnSign,
    0,
    landingSize,
    run2,
    landingY,
    f.rise,
    steps2,
    [0, -landingSize * 0.5 + 0.036],
    clampOrder(buildOrder + 0.15),
  );
}
