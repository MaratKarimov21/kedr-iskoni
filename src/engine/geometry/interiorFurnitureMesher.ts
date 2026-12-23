import type {
  FloorSpec,
  HouseMaterialRole,
  RoofPlaneSpec,
  RoomSpec,
  Vec2,
  Vec3,
} from '@/contracts';
import {
  evaluateRoofHeightAt,
  MeshBatcher,
  pointInPolygonXZ,
} from './geometryUtils';
import type {
  FloorInteriorContext,
  KitchenRunSpec,
  ResolvedFurnitureItem,
  ResolvedKitchenLayout,
} from './interiorSpatialSolver';
import { overlapsAnyDoorway } from './interiorSpatialSolver';

const ROOF_SANDWICH_CLEARANCE_M = 0.3;

function clampOrder(order: number): number {
  return Math.max(0, Math.min(0.99, order));
}

function minRoofCeilingAtCorners(
  cornersXZ: readonly Vec2[],
  roofPlanes?: readonly RoofPlaneSpec[],
): number {
  if (!roofPlanes || roofPlanes.length === 0) {
    return Infinity;
  }
  let minCeil = Infinity;
  for (const [px, pz] of cornersXZ) {
    const ry = evaluateRoofHeightAt(px, pz, roofPlanes);
    if (ry !== null && ry - ROOF_SANDWICH_CLEARANCE_M < minCeil) {
      minCeil = ry - ROOF_SANDWICH_CLEARANCE_M;
    }
  }
  return minCeil;
}

/**
 * Emits an oriented box guaranteed to use a right-handed orthonormal basis `(axisX, [0,1,0], axisZ)`
 * and automatically clamped below sloped roof soffits when `topY > baseY + 1.05m`.
 */
function emitRoofSafeHorizontalBox(
  batcher: MeshBatcher,
  role: HouseMaterialRole,
  wx: number,
  baseY: number,
  wz: number,
  lyBottom: number,
  height: number,
  dirT: Vec2,
  dirN: Vec2,
  sizeT: number,
  sizeN: number,
  stage: number,
  buildOrder: number,
  anchor: Vec3,
  roofPlanes?: readonly RoofPlaneSpec[],
): void {
  if (sizeT <= 1e-4 || height <= 1e-4 || sizeN <= 1e-4) {
    return;
  }
  const botY = baseY + lyBottom;
  let topY = botY + height;

  if (roofPlanes && roofPlanes.length > 0 && lyBottom + height > 1.05) {
    const ht = sizeT * 0.5;
    const hn = sizeN * 0.5;
    const corners: Vec2[] = [
      [wx - dirT[0] * ht - dirN[0] * hn, wz - dirT[1] * ht - dirN[1] * hn],
      [wx + dirT[0] * ht - dirN[0] * hn, wz + dirT[1] * ht - dirN[1] * hn],
      [wx + dirT[0] * ht + dirN[0] * hn, wz + dirT[1] * ht + dirN[1] * hn],
      [wx - dirT[0] * ht + dirN[0] * hn, wz - dirT[1] * ht + dirN[1] * hn],
    ];
    const ceilY = minRoofCeilingAtCorners(corners, roofPlanes);
    if (Number.isFinite(ceilY)) {
      topY = Math.min(topY, ceilY);
    }
  }

  const wasClippedByRoof = topY < botY + height - 1e-4;
  const clampedH = topY - botY;
  if (clampedH < (wasClippedByRoof ? 0.025 : 0.002)) {
    return;
  }

  // Guarantee right-handed basis: (tx, 0, tz) x (0, 1, 0) = (-tz, 0, tx); dot with (nx, 0, nz) = tx*nz - tz*nx
  const det = dirT[0] * dirN[1] - dirT[1] * dirN[0];
  const signT = det >= 0 ? 1 : -1;
  const axisX: Vec3 = [dirT[0] * signT, 0, dirT[1] * signT];
  const axisY: Vec3 = [0, 1, 0];
  const axisZ: Vec3 = [dirN[0], 0, dirN[1]];

  batcher.bucket(role).addOrientedBox(
    [wx, botY + clampedH * 0.5, wz],
    axisX,
    axisY,
    axisZ,
    sizeT,
    clampedH,
    sizeN,
    stage,
    clampOrder(buildOrder),
    anchor,
  );
}

/* -------------------------------------------------------------------------- */
/*  Wall- & Window-Aware Architectural Kitchen Millwork (`kitchen_L`)         */
/* -------------------------------------------------------------------------- */

function computeSolidUpperIntervals(
  run: KitchenRunSpec,
  excludeSpans: readonly [number, number][],
): [number, number][] {
  const blocked: [number, number][] = [];
  for (const win of run.windows) {
    blocked.push([Math.max(0, win.t0 - 0.08), Math.min(run.length, win.t1 + 0.08)]);
  }
  for (const [e0, e1] of excludeSpans) {
    blocked.push([Math.max(0, e0), Math.min(run.length, e1)]);
  }
  blocked.sort((a, b) => a[0] - b[0]);

  const merged: [number, number][] = [];
  for (const seg of blocked) {
    const prev = merged[merged.length - 1];
    if (prev && seg[0] <= prev[1] + 0.04) {
      prev[1] = Math.max(prev[1], seg[1]);
    } else {
      merged.push([seg[0], seg[1]]);
    }
  }

  const free: [number, number][] = [];
  let cursor = 0.02;
  for (const [b0, b1] of merged) {
    if (b0 - cursor >= 0.46) {
      free.push([cursor, b0]);
    }
    cursor = Math.max(cursor, b1);
  }
  if (run.length - 0.02 - cursor >= 0.46) {
    free.push([cursor, run.length - 0.02]);
  }
  return free;
}

function emitKitchenAssembly(
  batcher: MeshBatcher,
  layout: ResolvedKitchenLayout,
  baseY: number,
  stage: number,
  buildOrder: number,
  anchor: Vec3,
  roofPlanes?: readonly RoofPlaneSpec[],
): void {
  const { counterDepth, primaryRun, secondaryRun, fridgePlacement, sinkPlacement, cooktopPlacement } =
    layout;
  const ord = clampOrder(buildOrder);

  const emitRun = (runId: 'primary' | 'secondary', run: KitchenRunSpec): void => {
    const hasFridgeHere = fridgePlacement?.run === runId;
    const fridgeW = hasFridgeHere ? fridgePlacement!.width : 0;
    const counterLen = hasFridgeHere
      ? Math.max(0.45, run.length - fridgeW - 0.015)
      : run.length;

    const ptOnRun = (tAlong: number, depthOffset: number): Vec2 => [
      run.start[0] + run.dir[0] * tAlong + run.inwardNormal[0] * depthOffset,
      run.start[1] + run.dir[1] * tAlong + run.inwardNormal[1] * depthOffset,
    ];

    const boxAt = (
      role: HouseMaterialRole,
      tCenter: number,
      depthCenter: number,
      yBot: number,
      h: number,
      lenT: number,
      lenN: number,
    ): void => {
      const [wx, wz] = ptOnRun(tCenter, depthCenter);
      emitRoofSafeHorizontalBox(
        batcher,
        role,
        wx,
        baseY,
        wz,
        yBot,
        h,
        run.dir,
        run.inwardNormal,
        lenT,
        lenN,
        stage,
        ord,
        anchor,
        roofPlanes,
      );
    };

    // 1. Recessed dark plinth toe-kick + modular base cabinet bays + quartz worktop
    if (counterLen >= 0.4) {
      const plinthD = counterDepth - 0.07;
      boxAt('furniture_metal', counterLen * 0.5, plinthD * 0.5 + 0.01, 0, 0.09, counterLen - 0.02, plinthD);

      // Base cabinet carcass subdivided into ~0.60m modular doors/drawers
      const bayCount = Math.max(1, Math.round(counterLen / 0.6));
      const bayW = counterLen / bayCount;
      const carcassD = counterDepth - 0.025;
      boxAt('furniture_wood', counterLen * 0.5, carcassD * 0.5, 0.09, 0.75, counterLen, carcassD);

      for (let b = 0; b < bayCount; b++) {
        const bt = (b + 0.5) * bayW;
        const isOvenBay =
          cooktopPlacement.run === runId && Math.abs(bt - cooktopPlacement.centerT) < bayW * 0.55;

        if (isOvenBay) {
          // Built-in dark glass convection oven front + brushed metal handle
          boxAt('furniture_metal', bt, carcassD + 0.01, 0.16, 0.58, bayW - 0.03, 0.018);
          boxAt('glass', bt, carcassD + 0.021, 0.22, 0.38, bayW - 0.1, 0.008);
          boxAt('furniture_ceramic', bt, carcassD + 0.026, 0.67, 0.022, bayW - 0.12, 0.02);
        } else {
          // Twin stacked drawer / cabinet door fronts with subtle horizontal pull
          boxAt('furniture_wood', bt, carcassD + 0.009, 0.1, 0.36, bayW - 0.016, 0.016);
          boxAt('furniture_wood', bt, carcassD + 0.009, 0.47, 0.36, bayW - 0.016, 0.016);
          boxAt('furniture_metal', bt, carcassD + 0.02, 0.815, 0.016, Math.min(0.24, bayW * 0.48), 0.018);
          boxAt('furniture_metal', bt, carcassD + 0.02, 0.44, 0.014, Math.min(0.24, bayW * 0.48), 0.016);
        }
      }

      // Crisp satin quartz countertop (overhanging +20mm) + subtle 45mm stone backsplash upstand
      const hasSinkHere = sinkPlacement.run === runId && sinkPlacement.centerT < counterLen - 0.28;
      if (!hasSinkHere) {
        boxAt('furniture_ceramic', counterLen * 0.5, (counterDepth + 0.02) * 0.5, 0.84, 0.042, counterLen + 0.01, counterDepth + 0.02);
      } else {
        // Split quartz countertop around recessed stainless sink bowl so sink is genuinely hollow!
        const st = Math.max(0.34, Math.min(counterLen - 0.34, sinkPlacement.centerT));
        const sinkW = 0.54;
        const sinkD = 0.42;
        const leftLen = Math.max(0, st - sinkW * 0.5);
        const rightLen = Math.max(0, counterLen - (st + sinkW * 0.5));
        if (leftLen > 0.02) {
          boxAt('furniture_ceramic', leftLen * 0.5, (counterDepth + 0.02) * 0.5, 0.84, 0.042, leftLen, counterDepth + 0.02);
        }
        if (rightLen > 0.02) {
          boxAt('furniture_ceramic', counterLen - rightLen * 0.5, (counterDepth + 0.02) * 0.5, 0.84, 0.042, rightLen, counterDepth + 0.02);
        }
        // Back & front quartz strips framing sink + recessed dark stainless basin + high-arc mixer tap
        const backStrip = 0.1;
        const frontStrip = Math.max(0.06, counterDepth + 0.02 - backStrip - sinkD);
        boxAt('furniture_ceramic', st, backStrip * 0.5, 0.84, 0.042, sinkW, backStrip);
        boxAt('furniture_ceramic', st, counterDepth + 0.02 - frontStrip * 0.5, 0.84, 0.042, sinkW, frontStrip);
        // Sink basin floor & inner walls
        boxAt('furniture_metal', st, backStrip + sinkD * 0.5, 0.72, 0.02, sinkW - 0.02, sinkD - 0.02);
        // High-arc gooseneck kitchen faucet
        boxAt('furniture_metal', st, backStrip - 0.02, 0.882, 0.27, 0.032, 0.032);
        boxAt('furniture_metal', st, backStrip + 0.07, 1.135, 0.028, 0.03, 0.18);
        boxAt('furniture_metal', st, backStrip + 0.15, 1.07, 0.06, 0.026, 0.026);
      }

      // Quartz upstand backsplash along wall
      boxAt('furniture_ceramic', counterLen * 0.5, 0.014, 0.882, 0.048, counterLen, 0.024);
    }

    // 2. 4-zone flush black induction cooktop + sculptural range hood (when placed on this run)
    const upperExclusions: [number, number][] = [];
    if (hasFridgeHere) {
      upperExclusions.push([
        fridgePlacement!.centerT - fridgeW * 0.5 - 0.03,
        fridgePlacement!.centerT + fridgeW * 0.5 + 0.03,
      ]);
    }

    if (cooktopPlacement.run === runId && cooktopPlacement.centerT <= counterLen - 0.28) {
      const ct = cooktopPlacement.centerT;
      boxAt('furniture_metal', ct, counterDepth * 0.52, 0.883, 0.012, 0.58, 0.48);
      // 4 subtle induction zone accents
      for (const sx of [-0.14, 0.14]) {
        for (const sz of [-0.11, 0.11]) {
          boxAt('floor_tile', ct + sx, counterDepth * 0.52 + sz, 0.89, 0.005, 0.14, 0.14);
        }
      }
      // Architectural range hood only if not blocking a window
      const hitsWindow = run.windows.some((w) => ct + 0.3 > w.t0 && ct - 0.3 < w.t1);
      if (!hitsWindow) {
        boxAt('furniture_metal', ct, 0.24, 1.54, 0.11, 0.6, 0.46);
        boxAt('furniture_metal', ct, 0.16, 1.65, 0.48, 0.26, 0.26);
        upperExclusions.push([ct - 0.34, ct + 0.34]);
      }
    }

    // 3. Tall integrated refrigerator / freezer tower
    if (hasFridgeHere) {
      const ft = fridgePlacement!.centerT;
      const fd = counterDepth + 0.03;
      // Sleek oak side cabinet housing + satin metal/ceramic split doors + vertical pulls
      boxAt('furniture_wood', ft, fd * 0.5, 0, 2.08, fridgeW, fd - 0.02);
      boxAt('furniture_ceramic', ft, fd - 0.005, 0.08, 0.72, fridgeW - 0.024, 0.022);
      boxAt('furniture_ceramic', ft, fd - 0.005, 0.82, 1.24, fridgeW - 0.024, 0.022);
      boxAt('furniture_metal', ft - fridgeW * 0.36, fd + 0.015, 0.52, 0.22, 0.02, 0.022);
      boxAt('furniture_metal', ft - fridgeW * 0.36, fd + 0.015, 1.16, 0.38, 0.02, 0.022);
    }

    // 4. Window-free floating upper wall cabinets (Y = 1.44..2.10m, depth = 0.35m)
    const upperSpans = computeSolidUpperIntervals(run, upperExclusions);
    for (const [u0, u1] of upperSpans) {
      const spanLen = u1 - u0;
      const uMid = (u0 + u1) * 0.5;
      const upperD = 0.35;
      boxAt('furniture_wood', uMid, upperD * 0.5, 1.44, 0.66, spanLen, upperD - 0.018);
      // Warm under-cabinet LED diffuser strip
      boxAt('furniture_ceramic', uMid, upperD * 0.55, 1.428, 0.012, spanLen - 0.04, 0.04);

      const doors = Math.max(1, Math.round(spanLen / 0.52));
      const dw = spanLen / doors;
      for (let dIdx = 0; dIdx < doors; dIdx++) {
        const dt = u0 + (dIdx + 0.5) * dw;
        boxAt('interior_wall', dt, upperD - 0.004, 1.45, 0.64, dw - 0.014, 0.016);
      }
    }
  };

  emitRun('primary', primaryRun);
  if (secondaryRun) {
    emitRun('secondary', secondaryRun);
  }
}

/* -------------------------------------------------------------------------- */
/*  Room-Level Entryway Architectural Details (Doormats & Thresholds)         */
/* -------------------------------------------------------------------------- */

export function emitFloorThresholdStrips(
  batcher: MeshBatcher,
  floor: FloorSpec,
  ctx: FloorInteriorContext,
  stage: number,
  buildOrder: number,
): void {
  const holes = floor.voidCutouts ?? [];
  const ord = clampOrder(buildOrder);

  for (const wall of ctx.walls) {
    for (const door of wall.doors) {
      if (door.kind !== 'door_interior' && door.kind !== 'arch') {
        continue;
      }
      const cx = door.center[0];
      const cz = door.center[1];
      if (holes.some((h) => pointInPolygonXZ(cx, cz, h, 0.04))) {
        continue;
      }

      const role: HouseMaterialRole = door.kind === 'arch' ? 'floor_oak' : 'furniture_wood';
      const anchor: Vec3 = [cx, floor.elevationY, cz];
      emitRoofSafeHorizontalBox(
        batcher,
        role,
        cx,
        floor.elevationY,
        cz,
        0.001,
        0.006,
        [wall.tx, wall.tz],
        [wall.nx, wall.nz],
        Math.max(0.4, door.width - 0.04),
        wall.nominalHalfThickness * 2 + 0.05,
        stage,
        ord,
        anchor,
      );
    }
  }
}

export function emitVestibuleDoormat(
  batcher: MeshBatcher,
  room: RoomSpec,
  floor: FloorSpec,
  ctx: FloorInteriorContext,
  stage: number,
  buildOrder: number,
): void {
  if (room.kind !== 'vestibule' || room.isExterior || room.polygon.length < 3) {
    return;
  }
  const ord = clampOrder(buildOrder);

  for (const wall of ctx.walls) {
    if (wall.role !== 'exterior') continue;
    for (const door of wall.doors) {
      if (door.kind !== 'door_exterior') continue;
      // Probe 0.42m inside the room on both normal directions to find the vestibule side
      for (const sgn of [-1, 1] as const) {
        const mx = door.center[0] + wall.nx * sgn * (wall.clearHalfThickness + 0.32);
        const mz = door.center[1] + wall.nz * sgn * (wall.clearHalfThickness + 0.32);
        if (pointInPolygonXZ(mx, mz, room.polygon, -0.15)) {
          const matW = Math.min(0.92, Math.max(0.65, door.width - 0.06));
          const matD = 0.54;
          const anchor: Vec3 = [mx, floor.elevationY + 0.006, mz];
          emitRoofSafeHorizontalBox(
            batcher,
            'furniture_metal',
            mx,
            floor.elevationY + 0.006,
            mz,
            0,
            0.005,
            [wall.tx, wall.tz],
            [wall.nx * sgn, wall.nz * sgn],
            matW,
            matD,
            stage,
            ord,
            anchor,
          );
          emitRoofSafeHorizontalBox(
            batcher,
            'furniture_wood',
            mx,
            floor.elevationY + 0.006,
            mz,
            0.005,
            0.004,
            [wall.tx, wall.tz],
            [wall.nx * sgn, wall.nz * sgn],
            matW - 0.05,
            matD - 0.05,
            stage,
            ord,
            anchor,
          );
          return;
        }
      }
    }
  }
}

/**
 * Adds a compact slatted Siberian cedar relaxation bench in `washroom` spa anterooms
 * (e.g. Junko's 8.4 m² Моечная) along a verified door-free, collision-free wall segment.
 */
export function emitWashroomSpaBench(
  batcher: MeshBatcher,
  room: RoomSpec,
  resolvedItems: readonly ResolvedFurnitureItem[],
  ctx: FloorInteriorContext,
  baseY: number,
  stage: number,
  buildOrder: number,
): void {
  if (room.kind !== 'washroom' || room.isExterior || room.polygon.length < 3) {
    return;
  }
  const benchW = 1.08;
  const benchD = 0.4;
  const ord = clampOrder(buildOrder);

  for (const wall of ctx.walls) {
    if (wall.length < benchW + 0.4) continue;
    for (let s = 0.75; s <= wall.length - 0.75; s += 0.45) {
      for (const sgn of [-1, 1] as const) {
        const bx =
          wall.start[0] +
          wall.tx * s +
          wall.nx * sgn * (wall.clearHalfThickness + benchD * 0.5 + 0.02);
        const bz =
          wall.start[1] +
          wall.tz * s +
          wall.nz * sgn * (wall.clearHalfThickness + benchD * 0.5 + 0.02);

        const hw = benchW * 0.5 + 0.06;
        const hd = benchD * 0.5 + 0.02;
        const cornersInside = [
          [bx - wall.tx * hw - wall.nx * hd, bz - wall.tz * hw - wall.nz * hd],
          [bx + wall.tx * hw - wall.nx * hd, bz + wall.tz * hw - wall.nz * hd],
          [bx + wall.tx * hw + wall.nx * hd, bz + wall.tz * hw + wall.nz * hd],
          [bx - wall.tx * hw + wall.nx * hd, bz - wall.tz * hw + wall.nz * hd],
        ].every(([px, pz]) => pointInPolygonXZ(px, pz, room.polygon, 0));
        if (!cornersInside) continue;

        const ry = Math.atan2(wall.nx * sgn, wall.nz * sgn);
        if (overlapsAnyDoorway(bx, bz, ry, benchW + 0.08, benchD + 0.08, ctx, 0.06)) {
          continue;
        }
        const hitsFurniture = resolvedItems.some(
          (it) =>
            Math.hypot(it.position[0] - bx, it.position[1] - bz) <
            Math.max(it.size[0], it.size[1]) * 0.5 + benchW * 0.5 + 0.25,
        );
        if (hitsFurniture) continue;

        const dirT: Vec2 = [wall.tx, wall.tz];
        const dirN: Vec2 = [wall.nx * sgn, wall.nz * sgn];
        const anchor: Vec3 = [bx, baseY, bz];

        // 3 slatted cedar bench boards + 2 oak leg frames
        for (let sl = 0; sl < 3; sl++) {
          const offN = -benchD * 0.5 + 0.065 + sl * 0.135;
          emitRoofSafeHorizontalBox(
            batcher,
            'floor_sauna',
            bx + dirN[0] * offN,
            baseY,
            bz + dirN[1] * offN,
            0.41,
            0.04,
            dirT,
            dirN,
            benchW,
            0.11,
            stage,
            ord,
            anchor,
          );
        }
        for (const sideT of [-0.42, 0.42]) {
          emitRoofSafeHorizontalBox(
            batcher,
            'furniture_wood',
            bx + dirT[0] * (benchW * sideT),
            baseY,
            bz + dirT[1] * (benchW * sideT),
            0,
            0.41,
            dirT,
            dirN,
            0.05,
            benchD - 0.06,
            stage,
            ord,
            anchor,
          );
        }
        return;
      }
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  All 19 Detailed Architectural Furniture Silhouettes                       */
/* -------------------------------------------------------------------------- */

export function emitResolvedFurnitureItem(
  batcher: MeshBatcher,
  item: ResolvedFurnitureItem,
  room: RoomSpec,
  ctx: FloorInteriorContext,
  baseY: number,
  stage: number,
  buildOrder: number,
  roofPlanes?: readonly RoofPlaneSpec[],
): void {
  const w = item.size[0];
  const d = item.size[1];
  const cx = item.position[0];
  const cz = item.position[1];
  const ry = item.rotationY;
  const ord = clampOrder(buildOrder);

  const cosR = Math.cos(ry);
  const sinR = Math.sin(ry);
  const ax2: Vec2 = [cosR, -sinR];
  const az2: Vec2 = [sinR, cosR];
  const anchor: Vec3 = [cx, baseY, cz];

  const box = (
    role: HouseMaterialRole,
    lx: number,
    lyCenter: number,
    lz: number,
    sx: number,
    sy: number,
    sz: number,
  ): void => {
    const wx = cx + ax2[0] * lx + az2[0] * lz;
    const wz = cz + ax2[1] * lx + az2[1] * lz;
    emitRoofSafeHorizontalBox(
      batcher,
      role,
      wx,
      baseY,
      wz,
      lyCenter - sy * 0.5,
      sy,
      ax2,
      az2,
      sx,
      sz,
      stage,
      ord,
      anchor,
      roofPlanes,
    );
  };

  switch (item.slot.kind) {
    case 'kitchen_L': {
      if (item.kitchen) {
        emitKitchenAssembly(batcher, item.kitchen, baseY, stage, ord, anchor, roofPlanes);
      }
      break;
    }

    case 'sofa': {
      // Recessed oak plinth + 4 corner block legs
      box('furniture_wood', 0, 0.1, 0, w - 0.05, 0.07, d - 0.06);
      for (const sx of [-1, 1] as const) {
        for (const sz of [-1, 1] as const) {
          box('furniture_wood', sx * (w * 0.5 - 0.08), 0.035, sz * (d * 0.5 - 0.08), 0.055, 0.07, 0.055);
        }
      }
      // Upholstered base deck + individually divided seat & back cushions (high readability from plan view!)
      const armW = 0.15;
      const innerW = Math.max(0.5, w - armW * 2);
      const seatCount = w >= 1.95 ? 3 : 2;
      const cushionW = (innerW - (seatCount - 1) * 0.018) / seatCount;
      for (let i = 0; i < seatCount; i++) {
        const lx = -innerW * 0.5 + cushionW * 0.5 + i * (cushionW + 0.018);
        box('furniture_fabric', lx, 0.27, 0.05, cushionW, 0.21, d - 0.2);
        box('furniture_fabric', lx, 0.58, -d * 0.5 + 0.19, cushionW - 0.01, 0.4, 0.18);
      }
      // Structural outer upholstered back & wrap armrests
      box('furniture_fabric', 0, 0.45, -d * 0.5 + 0.055, w - 0.02, 0.68, 0.11);
      box('furniture_fabric', -w * 0.5 + armW * 0.5, 0.37, 0, armW, 0.47, d - 0.02);
      box('furniture_fabric', w * 0.5 - armW * 0.5, 0.37, 0, armW, 0.47, d - 0.02);
      // Contrast accent throw pillows (crisp cream & warm cognac)
      box('furniture_ceramic', -innerW * 0.5 + 0.18, 0.5, -d * 0.16, 0.32, 0.24, 0.13);
      box('furniture_wood', innerW * 0.5 - 0.18, 0.49, -d * 0.15, 0.3, 0.22, 0.12);
      break;
    }

    case 'armchair': {
      const armW = 0.13;
      box('furniture_wood', 0, 0.1, 0, w - 0.06, 0.07, d - 0.06);
      for (const sx of [-1, 1] as const) {
        for (const sz of [-1, 1] as const) {
          box('furniture_wood', sx * (w * 0.5 - 0.08), 0.035, sz * (d * 0.5 - 0.08), 0.05, 0.07, 0.05);
        }
      }
      box('furniture_fabric', 0, 0.27, 0.04, Math.max(0.3, w - armW * 2), 0.21, d - 0.2);
      box('furniture_fabric', 0, 0.57, -d * 0.5 + 0.18, Math.max(0.28, w - armW * 2 - 0.02), 0.38, 0.17);
      box('furniture_fabric', 0, 0.44, -d * 0.5 + 0.05, w - 0.02, 0.65, 0.1);
      box('furniture_fabric', -w * 0.5 + armW * 0.5, 0.36, 0, armW, 0.45, d - 0.02);
      box('furniture_fabric', w * 0.5 - armW * 0.5, 0.36, 0, armW, 0.45, d - 0.02);
      box('furniture_ceramic', 0, 0.47, -d * 0.15, Math.min(0.34, w * 0.42), 0.2, 0.11);
      break;
    }

    case 'coffee_table': {
      // Framed woven bouclé area rug beneath coffee table when inside an interior room
      if (item.isInsideRoom && !room.isExterior) {
        let rugW = Math.min(w + 0.9, 2.35);
        let rugD = Math.min(d + 0.9, 1.85);
        // Shrink rug if needed so corners stay strictly inside room polygon and clear of doorways
        for (let step = 0; step < 5; step++) {
          const hw = rugW * 0.5;
          const hd = rugD * 0.5;
          const cornersOk = [
            [cx - ax2[0] * hw - az2[0] * hd, cz - ax2[1] * hw - az2[1] * hd],
            [cx + ax2[0] * hw - az2[0] * hd, cz + ax2[1] * hw - az2[1] * hd],
            [cx + ax2[0] * hw + az2[0] * hd, cz + ax2[1] * hw + az2[1] * hd],
            [cx - ax2[0] * hw + az2[0] * hd, cz - ax2[1] * hw + az2[1] * hd],
          ].every(([px, pz]) => pointInPolygonXZ(px, pz, room.polygon, -0.06));
          if (cornersOk && !overlapsAnyDoorway(cx, cz, ry, rugW, rugD, ctx, 0.25)) {
            break;
          }
          rugW = Math.max(w + 0.16, rugW - 0.18);
          rugD = Math.max(d + 0.16, rugD - 0.18);
        }
        box('furniture_metal', 0, 0.002, 0, rugW, 0.004, rugD);
        box('furniture_fabric', 0, 0.0055, 0, rugW - 0.09, 0.005, rugD - 0.09);
      }

      // Solid oak beveled coffee tabletop + lower slatted shelf + architectural sled legs
      box('furniture_wood', 0, 0.39, 0, w, 0.042, d);
      box('furniture_wood', 0, 0.15, 0, w - 0.14, 0.026, d - 0.14);
      for (const sx of [-1, 1] as const) {
        box('furniture_metal', sx * (w * 0.43), 0.19, 0, 0.032, 0.36, d - 0.12);
      }
      // Editorial art book & ceramic bowl centerpiece
      box('furniture_ceramic', -w * 0.16, 0.425, 0.02, Math.min(0.28, w * 0.26), 0.028, Math.min(0.22, d * 0.32));
      box('furniture_wood', w * 0.18, 0.428, -0.03, Math.min(0.2, w * 0.18), 0.036, Math.min(0.2, d * 0.26));
      break;
    }

    case 'tv_stand': {
      // Low-profile 3-bay Scandinavian oak credenza on brushed-metal sled legs
      box('furniture_wood', 0, 0.27, 0, w, 0.34, d);
      const bays = Math.max(2, Math.min(4, Math.round(w / 0.55)));
      const bayW = (w - 0.04) / bays;
      for (let i = 0; i < bays; i++) {
        const lx = -(w - 0.04) * 0.5 + (i + 0.5) * bayW;
        box('interior_wall', lx, 0.27, d * 0.5 + 0.007, bayW - 0.016, 0.3, 0.014);
      }
      for (const sx of [-0.42, 0.42]) {
        box('furniture_metal', sx * w, 0.05, 0, 0.036, 0.1, d - 0.08);
      }
      // Ultra-slim matte OLED TV screen + soundbar (skipped only if a low window sits right behind)
      const canMountTv = item.backWindowSillHeight === null || item.backWindowSillHeight >= 1.35;
      if (canMountTv) {
        const tvW = Math.min(w * 0.82, 1.42);
        box('furniture_metal', 0, 0.465, 0.05, Math.min(0.72, tvW * 0.58), 0.045, 0.09);
        box('furniture_metal', 0, 0.51, -d * 0.14, 0.26, 0.14, 0.08);
        box('furniture_metal', 0, 0.89, -d * 0.16, tvW, 0.74, 0.028);
      }
      break;
    }

    case 'dining_table': {
      // Solid oak dining tabletop + recessed structural apron + 4 tapered legs
      box('floor_oak', 0, 0.74, 0, w, 0.044, d);
      box('furniture_wood', 0, 0.695, 0, w - 0.14, 0.046, d - 0.14);
      for (const sx of [-1, 1] as const) {
        for (const sz of [-1, 1] as const) {
          box('furniture_wood', sx * (w * 0.5 - 0.09), 0.36, sz * (d * 0.5 - 0.09), 0.055, 0.72, 0.055);
        }
      }
      // Subtle ceramic table centerpiece bowl
      box('furniture_ceramic', 0, 0.78, 0, 0.22, 0.036, 0.22);

      // Tucked dining chairs only on clear, non-wall, non-doorway sides!
      const chairsCfg = item.diningChairs ?? {
        frontSide: true,
        backSide: true,
        leftEnd: false,
        rightEnd: false,
      };

      const emitChair = (lx: number, lz: number, chairFaceDirX: number, chairFaceDirZ: number): void => {
        // Chair faces toward table center along (chairFaceDirX, chairFaceDirZ) in local space
        const wx = cx + ax2[0] * lx + az2[0] * lz;
        const wz = cz + ax2[1] * lx + az2[1] * lz;
        const fwdW: Vec2 = [
          ax2[0] * chairFaceDirX + az2[0] * chairFaceDirZ,
          ax2[1] * chairFaceDirX + az2[1] * chairFaceDirZ,
        ];
        const rightW: Vec2 = [-fwdW[1], fwdW[0]];
        const cBox = (role: HouseMaterialRole, cxL: number, cyBot: number, czL: number, sx: number, sy: number, sz: number) => {
          emitRoofSafeHorizontalBox(
            batcher,
            role,
            wx + rightW[0] * cxL + fwdW[0] * czL,
            baseY,
            wz + rightW[1] * cxL + fwdW[1] * czL,
            cyBot,
            sy,
            rightW,
            fwdW,
            sx,
            sz,
            stage,
            ord,
            anchor,
            roofPlanes,
          );
        };
        cBox('furniture_wood', 0, 0.42, 0, 0.42, 0.035, 0.41);
        cBox('furniture_fabric', 0, 0.455, 0.01, 0.38, 0.035, 0.37);
        cBox('furniture_wood', 0, 0.45, -0.19, 0.42, 0.38, 0.034);
        for (const lsx of [-0.17, 0.17]) {
          for (const lsz of [-0.17, 0.17]) {
            cBox('furniture_wood', lsx, 0, lsz, 0.034, 0.42, 0.034);
          }
        }
      };

      const sideChairCount = w >= 1.75 ? 3 : 2;
      const spanRatio = sideChairCount === 3 ? 0.68 : 0.52;
      for (let i = 0; i < sideChairCount; i++) {
        const lx = -w * (spanRatio * 0.5) + (w * spanRatio * i) / (sideChairCount - 1);
        if (chairsCfg.frontSide) {
          emitChair(lx, d * 0.5 + 0.14, 0, -1);
        }
        if (chairsCfg.backSide) {
          emitChair(lx, -d * 0.5 - 0.14, 0, 1);
        }
      }
      if (chairsCfg.leftEnd) {
        emitChair(-w * 0.5 - 0.14, 0, 1, 0);
      }
      if (chairsCfg.rightEnd) {
        emitChair(w * 0.5 + 0.14, 0, -1, 0);
      }
      break;
    }

    case 'bed_double': {
      // Oak platform frame + recessed legs + framed upholstered headboard
      box('furniture_wood', 0, 0.06, 0, w - 0.16, 0.12, d - 0.16);
      box('furniture_wood', 0, 0.2, 0, w, 0.16, d);
      box('furniture_wood', 0, 0.56, -d * 0.5 + 0.04, w + 0.06, 0.96, 0.075);
      box('furniture_fabric', -w * 0.24, 0.62, -d * 0.5 + 0.088, w * 0.44, 0.56, 0.032);
      box('furniture_fabric', w * 0.24, 0.62, -d * 0.5 + 0.088, w * 0.44, 0.56, 0.032);

      // Crisp hotel-grade layered bedding: white fitted mattress + turned-down linen duvet + cognac throw + 4 pillows
      box('furniture_ceramic', 0, 0.37, 0.03, w - 0.07, 0.19, d - 0.13);
      box('furniture_fabric', 0, 0.485, 0.2, w - 0.03, 0.065, d * 0.64);
      box('furniture_ceramic', 0, 0.522, -d * 0.09, w - 0.04, 0.022, 0.16);
      box('furniture_wood', 0, 0.525, d * 0.34, w - 0.01, 0.026, 0.32);

      box('furniture_ceramic', -w * 0.24, 0.53, -d * 0.33, w * 0.38, 0.12, 0.36);
      box('furniture_ceramic', w * 0.24, 0.53, -d * 0.33, w * 0.38, 0.12, 0.36);
      box('furniture_fabric', -w * 0.24, 0.53, -d * 0.19, w * 0.3, 0.1, 0.16);
      box('furniture_fabric', w * 0.24, 0.53, -d * 0.19, w * 0.3, 0.1, 0.16);

      // Wall-clamped flanking nightstands + warm ceramic bedside table lamps
      const ns = item.nightstands ?? { leftWidth: 0.42, rightWidth: 0.42 };
      const emitNightstand = (side: -1 | 1, standW: number) => {
        if (standW < 0.26) return;
        const lx = side * (w * 0.5 + standW * 0.5 + 0.03);
        const lz = -d * 0.5 + 0.23;
        box('furniture_wood', lx, 0.23, lz, standW, 0.44, 0.4);
        box('interior_wall', lx, 0.29, lz + 0.205, standW - 0.04, 0.18, 0.014);
        box('furniture_metal', lx, 0.5, lz, 0.04, 0.1, 0.04);
        box('furniture_ceramic', lx, 0.62, lz, Math.min(0.2, standW * 0.52), 0.16, Math.min(0.2, standW * 0.52));
      };
      emitNightstand(-1, ns.leftWidth);
      emitNightstand(1, ns.rightWidth);
      break;
    }

    case 'bed_single': {
      box('furniture_wood', 0, 0.06, 0, w - 0.14, 0.12, d - 0.16);
      box('furniture_wood', 0, 0.2, 0, w, 0.16, d);
      box('furniture_wood', 0, 0.52, -d * 0.5 + 0.038, w + 0.05, 0.88, 0.07);
      box('furniture_fabric', 0, 0.58, -d * 0.5 + 0.082, w * 0.82, 0.48, 0.03);

      box('furniture_ceramic', 0, 0.36, 0.03, w - 0.06, 0.18, d - 0.13);
      box('furniture_fabric', 0, 0.47, 0.2, w - 0.03, 0.06, d * 0.64);
      box('furniture_wood', 0, 0.508, d * 0.33, w - 0.01, 0.024, 0.3);
      box('furniture_ceramic', 0, 0.51, -d * 0.32, w * 0.62, 0.11, 0.36);

      const ns = item.nightstands ?? { leftWidth: 0, rightWidth: 0.38 };
      const side: -1 | 1 = ns.rightWidth >= ns.leftWidth ? 1 : -1;
      const standW = side === 1 ? ns.rightWidth : ns.leftWidth;
      if (standW >= 0.26) {
        const lx = side * (w * 0.5 + standW * 0.5 + 0.03);
        const lz = -d * 0.5 + 0.22;
        box('furniture_wood', lx, 0.23, lz, standW, 0.44, 0.38);
        box('furniture_metal', lx, 0.5, lz, 0.038, 0.1, 0.038);
        box('furniture_ceramic', lx, 0.61, lz, 0.18, 0.15, 0.18);
      }
      break;
    }

    case 'wardrobe': {
      // Per-bay modular built-in wardrobe so mansard roofs step cleanly per door module!
      const doors = Math.max(2, Math.round(w / 0.54));
      const bayW = w / doors;
      box('furniture_metal', 0, 0.04, -0.02, w - 0.03, 0.08, Math.max(0.18, d - 0.06));
      for (let i = 0; i < doors; i++) {
        const lx = -w * 0.5 + (i + 0.5) * bayW;
        box('furniture_wood', lx, 1.12, -0.008, bayW - 0.006, 2.08, d - 0.018);
        box('interior_wall', lx, 1.12, d * 0.5 - 0.007, bayW - 0.024, 2.04, 0.014);
        const handleOff = (i % 2 === 0 ? 1 : -1) * (bayW * 0.36);
        box('furniture_metal', lx + handleOff, 1.04, d * 0.5 + 0.012, 0.018, 0.36, 0.022);
      }
      break;
    }

    case 'desk': {
      // Solid oak desktop + drawer pedestal + steel sled leg + widescreen monitor + tucked task chair
      box('furniture_wood', 0, 0.74, 0, w, 0.042, d);
      const pedW = Math.min(0.38, w * 0.3);
      box('furniture_wood', w * 0.5 - pedW * 0.5 - 0.03, 0.36, 0, pedW, 0.71, d - 0.05);
      box('interior_wall', w * 0.5 - pedW * 0.5 - 0.03, 0.52, d * 0.5 - 0.015, pedW - 0.03, 0.28, 0.012);
      box('furniture_metal', -w * 0.5 + 0.05, 0.36, 0, 0.04, 0.71, d - 0.08);

      const canMountMonitor =
        item.backWindowSillHeight === null || item.backWindowSillHeight >= 1.18;
      if (canMountMonitor) {
        box('furniture_metal', -0.08, 0.95, -d * 0.2, Math.min(0.56, w * 0.48), 0.33, 0.025);
        box('furniture_metal', -0.08, 0.78, -d * 0.2, 0.14, 0.05, 0.12);
      }
      box('furniture_ceramic', -0.08, 0.768, 0.08, 0.32, 0.012, 0.14);

      // Tucked ergonomic task chair
      const chairZ = d * 0.5 + 0.16;
      box('furniture_fabric', -0.08, 0.45, chairZ, 0.46, 0.065, 0.44);
      box('furniture_fabric', -0.08, 0.71, chairZ + 0.19, 0.44, 0.46, 0.055);
      box('furniture_metal', -0.08, 0.22, chairZ, 0.05, 0.42, 0.05);
      box('furniture_metal', -0.08, 0.03, chairZ, 0.44, 0.03, 0.05);
      box('furniture_metal', -0.08, 0.03, chairZ, 0.05, 0.03, 0.44);
      break;
    }

    case 'bath': {
      // Sculpted hollow ceramic bathtub with wider sloped head rim, recessed deep basin, drain & mixer faucet
      const sideRim = 0.085;
      const headRim = 0.15;
      const footRim = 0.09;
      // Basin floor
      box('furniture_ceramic', 0, 0.07, 0, w, 0.14, d);
      // 4 sculpted tub walls surrounding hollow water well
      box('furniture_ceramic', 0, 0.35, -d * 0.5 + sideRim * 0.5, w, 0.42, sideRim);
      box('furniture_ceramic', 0, 0.35, d * 0.5 - sideRim * 0.5, w, 0.42, sideRim);
      box('furniture_ceramic', -w * 0.5 + headRim * 0.5, 0.35, 0, headRim, 0.42, d - sideRim * 2);
      box('furniture_ceramic', w * 0.5 - footRim * 0.5, 0.35, 0, footRim, 0.42, d - sideRim * 2);
      // Subtle top rolled flange + chrome drain disc + deck-mounted faucet & hand-shower
      box('furniture_metal', w * 0.5 - footRim - 0.12, 0.145, 0, 0.06, 0.012, 0.06);
      box('furniture_metal', w * 0.5 - footRim * 0.5, 0.61, 0, 0.05, 0.1, 0.18);
      box('furniture_metal', w * 0.5 - footRim - 0.05, 0.64, 0, 0.12, 0.032, 0.036);
      break;
    }

    case 'shower': {
      const sh = item.shower ?? {
        cornerRotationY: ry,
        width: w,
        depth: d,
        neoAngleChamfer: false,
        doorWallChamferX: 0,
      };
      const scos = Math.cos(sh.cornerRotationY);
      const ssin = Math.sin(sh.cornerRotationY);
      const sax: Vec2 = [scos, -ssin];
      const saz: Vec2 = [ssin, scos];
      const sw = sh.width;
      const sd = sh.depth;
      const hw = sw * 0.5;
      const hd = sd * 0.5;

      const sPt = (lx: number, lz: number): Vec2 => [
        cx + sax[0] * lx + saz[0] * lz,
        cz + sax[1] * lx + saz[1] * lz,
      ];

      const sBox = (
        role: HouseMaterialRole,
        lx: number,
        lyBot: number,
        lz: number,
        sx: number,
        sy: number,
        sz: number,
      ) => {
        const [wx, wz] = sPt(lx, lz);
        emitRoofSafeHorizontalBox(
          batcher,
          role,
          wx,
          baseY,
          wz,
          lyBot,
          sy,
          sax,
          saz,
          sx,
          sz,
          stage,
          ord,
          anchor,
          roofPlanes,
        );
      };

      const emitGlassSegment = (aLocal: Vec2, bLocal: Vec2, withHandle: boolean) => {
        const pA = sPt(aLocal[0], aLocal[1]);
        const pB = sPt(bLocal[0], bLocal[1]);
        const segLen = Math.hypot(pB[0] - pA[0], pB[1] - pA[1]);
        if (segLen < 0.12) return;
        const dir: Vec2 = [(pB[0] - pA[0]) / segLen, (pB[1] - pA[1]) / segLen];
        const norm: Vec2 = [-dir[1], dir[0]];
        const midX = (pA[0] + pB[0]) * 0.5;
        const midZ = (pA[1] + pB[1]) * 0.5;
        emitRoofSafeHorizontalBox(
          batcher,
          'glass',
          midX,
          baseY,
          midZ,
          0.075,
          1.9,
          dir,
          norm,
          segLen,
          0.016,
          stage,
          ord,
          anchor,
          roofPlanes,
        );
        emitRoofSafeHorizontalBox(
          batcher,
          'furniture_metal',
          midX,
          baseY,
          midZ,
          1.96,
          0.024,
          dir,
          norm,
          segLen + 0.015,
          0.026,
          stage,
          ord,
          anchor,
          roofPlanes,
        );
        if (withHandle) {
          emitRoofSafeHorizontalBox(
            batcher,
            'furniture_metal',
            midX + dir[0] * (segLen * 0.22),
            baseY,
            midZ + dir[1] * (segLen * 0.22),
            0.88,
            0.28,
            dir,
            norm,
            0.02,
            0.045,
            stage,
            ord,
            anchor,
            roofPlanes,
          );
        }
      };

      if (sh.neoAngleChamfer) {
        const ch = Math.min(sw, sd) * 0.44;
        const dCh = sh.doorWallChamferX;
        // Build doorway-safe neo-angle shower tray & frameless glass enclosure
        const localPoly: Vec2[] =
          dCh > 0.05
            ? [
                [-hw, -hd],
                [hw - dCh, -hd],
                [hw, -hd + Math.min(sd * 0.62, dCh + 0.14)],
                [hw, hd - ch * 0.55],
                [hw - ch * 0.55, hd],
                [-hw, hd],
              ]
            : [
                [-hw, -hd],
                [hw, -hd],
                [hw, hd - ch],
                [hw - ch, hd],
                [-hw, hd],
              ];
        const worldPoly = localPoly.map(([lx, lz]) => sPt(lx, lz));
        batcher
          .bucket('furniture_ceramic')
          .addExtrudedPolygon(
            worldPoly,
            [],
            baseY,
            baseY + 0.075,
            stage,
            ord,
            undefined,
            undefined,
            anchor,
          );
        sBox('furniture_metal', -hw + 0.16, 0.076, -hd + 0.28, 0.045, 0.008, Math.min(0.42, sd * 0.45));

        if (dCh > 0.05) {
          const zMidA = -hd + Math.min(sd * 0.62, dCh + 0.14);
          emitGlassSegment([hw - dCh - 0.01, -hd + 0.018], [hw - 0.018, zMidA], false);
          emitGlassSegment([hw - 0.018, zMidA], [hw - 0.018, hd - ch * 0.55], true);
          emitGlassSegment([hw - 0.018, hd - ch * 0.55], [hw - ch * 0.55, hd - 0.018], false);
          emitGlassSegment([hw - ch * 0.55, hd - 0.018], [-hw + 0.018, hd - 0.018], false);
        } else {
          emitGlassSegment([hw - 0.018, -hd + 0.018], [hw - 0.018, hd - ch], false);
          emitGlassSegment([hw - 0.018, hd - ch], [hw - ch, hd - 0.018], true);
          emitGlassSegment([hw - ch, hd - 0.018], [-hw + 0.018, hd - 0.018], false);
        }
      } else {
        // Walk-in corner L-glass shower enclosure: solid walls at (-X, -Z), frameless glass at (+X, +Z)
        sBox('furniture_ceramic', 0, 0, 0, sw, 0.075, sd);
        sBox('furniture_metal', -hw + 0.14, 0.076, 0, 0.045, 0.008, Math.min(0.54, sd * 0.6));
        sBox('glass', 0, 0.075, hd - 0.018, sw - 0.02, 1.92, 0.016);
        sBox('glass', hw - 0.018, 0.075, 0, 0.016, 1.92, sd - 0.02);
        sBox('furniture_metal', 0, 1.98, hd - 0.018, sw, 0.022, 0.024);
        sBox('furniture_metal', hw - 0.018, 1.98, 0, 0.024, 0.022, sd);
        sBox('furniture_metal', hw - 0.018, 0.88, hd * 0.25, 0.045, 0.28, 0.02);
      }

      // Thermostatic rain-shower column mounted firmly on the solid `-X` corner wall
      sBox('furniture_metal', -hw + 0.045, 1.02, -hd * 0.18, 0.05, 0.045, 0.24);
      sBox('furniture_metal', -hw + 0.04, 1.04, -hd * 0.18, 0.03, 0.98, 0.03);
      sBox('furniture_metal', -hw + 0.18, 2.0, -hd * 0.18, 0.28, 0.024, 0.03);
      sBox('furniture_metal', -hw + 0.28, 1.97, -hd * 0.18, 0.22, 0.022, 0.22);
      break;
    }

    case 'toilet': {
      // Wall-backed porcelain cistern + dual-flush plate + sculpted rimless bowl & seat lid
      box('furniture_ceramic', 0, 0.52, -d * 0.5 + 0.095, w * 0.94, 0.56, 0.18);
      box('furniture_metal', 0, 0.805, -d * 0.5 + 0.095, 0.11, 0.012, 0.06);
      box('furniture_ceramic', 0, 0.18, 0.04, w * 0.72, 0.36, d * 0.64);
      box('furniture_ceramic', 0, 0.38, 0.07, w * 0.92, 0.065, d * 0.7);
      box('furniture_ceramic', 0, 0.425, 0.07, w * 0.9, 0.024, d * 0.68);
      break;
    }

    case 'vanity': {
      // Fluted oak drawer vanity + recessed porcelain basin + tall mixer + window-safe mirror!
      box('furniture_metal', 0, 0.05, -0.02, w - 0.06, 0.1, d - 0.06);
      box('furniture_wood', 0, 0.46, -0.01, w, 0.72, d - 0.02);
      box('interior_wall', 0, 0.3, d * 0.5 - 0.005, w - 0.04, 0.31, 0.014);
      box('interior_wall', 0, 0.63, d * 0.5 - 0.005, w - 0.04, 0.31, 0.014);
      box('furniture_metal', 0, 0.44, d * 0.5 + 0.01, Math.min(0.28, w * 0.38), 0.016, 0.018);
      box('furniture_metal', 0, 0.77, d * 0.5 + 0.01, Math.min(0.28, w * 0.38), 0.016, 0.018);

      // Porcelain countertop + raised vessel/integrated basin walls + dark drain + chrome faucet
      box('furniture_ceramic', 0, 0.84, 0, w + 0.02, 0.04, d + 0.02);
      const bw = Math.min(0.5, w * 0.64);
      const bd = Math.min(0.33, d * 0.68);
      box('furniture_ceramic', 0, 0.9, -bw * 0.0 + 0.02 - bd * 0.5 + 0.02, bw, 0.08, 0.035);
      box('furniture_ceramic', 0, 0.9, 0.02 + bd * 0.5 - 0.02, bw, 0.08, 0.035);
      box('furniture_ceramic', -bw * 0.5 + 0.02, 0.9, 0.02, 0.035, 0.08, bd - 0.07);
      box('furniture_ceramic', bw * 0.5 - 0.02, 0.9, 0.02, 0.035, 0.08, bd - 0.07);
      box('furniture_metal', 0, 0.864, 0.02, 0.045, 0.008, 0.045);
      box('furniture_metal', 0, 0.95, -d * 0.28, 0.034, 0.17, 0.034);
      box('furniture_metal', 0, 1.02, -d * 0.2, 0.028, 0.024, 0.14);

      // Architectural framed mirror ONLY when no window sits directly behind it
      const hasLowBackWindow =
        item.backWindowSillHeight !== null && item.backWindowSillHeight < 1.82;
      if (!hasLowBackWindow) {
        box('furniture_metal', 0, 1.48, -d * 0.5 + 0.014, w * 0.86, 0.76, 0.018);
        box('glass', 0, 1.48, -d * 0.5 + 0.026, w * 0.82, 0.72, 0.008);
        box('furniture_ceramic', 0, 1.89, -d * 0.5 + 0.035, w * 0.65, 0.026, 0.045);
      } else {
        // Low porcelain backsplash under window sill
        box('furniture_ceramic', 0, 0.9, -d * 0.5 + 0.015, w, 0.08, 0.022);
      }
      break;
    }

    case 'sauna_bench': {
      // Authentic 2-tier slatted Siberian cedar sauna benches + slatted backrest + cedar headrest
      const upperD = d * 0.53;
      const lowerD = d * 0.45;
      const upperSlats = 4;
      const lowerSlats = 3;

      const emitSlattedDeck = (zCenter: number, yCenter: number, deckD: number, slats: number) => {
        const gap = 0.018;
        const slatD = (deckD - gap * (slats - 1)) / slats;
        for (let s = 0; s < slats; s++) {
          const sz = zCenter - deckD * 0.5 + slatD * 0.5 + s * (slatD + gap);
          box('floor_sauna', 0, yCenter, sz, w, 0.048, slatD);
        }
        // Front cedar fascia apron
        box('floor_sauna', 0, yCenter - 0.048, zCenter + deckD * 0.5 - 0.02, w, 0.065, 0.032);
      };

      const upperZ = -d * 0.5 + upperD * 0.5;
      const lowerZ = d * 0.5 - lowerD * 0.5;
      emitSlattedDeck(upperZ, 0.88, upperD, upperSlats);
      emitSlattedDeck(lowerZ, 0.44, lowerD, lowerSlats);

      // Ergonomic 2-slat cedar backrest + angled cedar headrest pillow
      box('floor_sauna', 0, 1.16, -d * 0.5 + 0.03, w - 0.04, 0.085, 0.03);
      box('floor_sauna', 0, 1.28, -d * 0.5 + 0.03, w - 0.04, 0.085, 0.03);
      box('furniture_wood', -w * 0.28, 0.93, upperZ, Math.min(0.36, w * 0.22), 0.055, upperD * 0.72);

      // Vertical timber leg frames
      for (const sx of [-0.44, 0, 0.44]) {
        box('furniture_wood', sx * w, 0.42, upperZ, 0.055, 0.84, upperD - 0.06);
        box('furniture_wood', sx * w, 0.21, lowerZ, 0.055, 0.42, lowerD - 0.06);
      }
      break;
    }

    case 'sauna_stove': {
      // Heat-shield floor plate + dark steel Harvia stone-cage cylinder + olivine stones + roof-safe flue + cedar safety rail
      box('floor_tile', 0, 0.02, 0, w, 0.04, d);
      const r = Math.min(w, d) * 0.36;
      batcher
        .bucket('furniture_metal')
        .addCylinder(cx, baseY + 0.04, baseY + 0.86, cz, r, r, 10, stage, ord, anchor);
      batcher
        .bucket('plinth_stone')
        .addCylinder(cx, baseY + 0.86, baseY + 0.98, cz, r * 0.9, r * 0.62, 8, stage, ord, anchor);

      // Roof-clamped steel chimney flue
      const flueCeil = minRoofCeilingAtCorners([[cx, cz]], roofPlanes);
      const flueTopY = Math.min(baseY + 2.55, Number.isFinite(flueCeil) ? flueCeil : baseY + 2.55);
      if (flueTopY > baseY + 1.05) {
        batcher
          .bucket('furniture_metal')
          .addCylinder(cx, baseY + 0.94, flueTopY, cz, 0.07, 0.07, 8, stage, ord, anchor);
      }

      // Protective Siberian cedar safety guardrail around stove perimeter
      const railHalfX = w * 0.47;
      const railHalfZ = d * 0.47;
      for (const sx of [-1, 1] as const) {
        for (const sz of [-1, 1] as const) {
          box('furniture_wood', sx * railHalfX, 0.48, sz * railHalfZ, 0.042, 0.88, 0.042);
        }
      }
      box('floor_sauna', 0, 0.9, railHalfZ, w, 0.045, 0.036);
      box('floor_sauna', 0, 0.9, -railHalfZ, w, 0.045, 0.036);
      box('floor_sauna', -railHalfX, 0.9, 0, 0.036, 0.045, d);
      box('floor_sauna', railHalfX, 0.9, 0, 0.036, 0.045, d);
      break;
    }

    case 'boiler_unit': {
      // Technical room assembly: wall-hung white enamel boiler + digital controller + stainless DHW cylinder + manifolds
      box('furniture_ceramic', -w * 0.22, 1.38, -d * 0.5 + 0.18, w * 0.48, 0.76, 0.34);
      box('furniture_metal', -w * 0.22, 1.24, -d * 0.5 + 0.355, w * 0.24, 0.12, 0.015);

      const tankX = cx + ax2[0] * (w * 0.24);
      const tankZ = cz + ax2[1] * (w * 0.24);
      const tankR = Math.min(0.24, Math.min(w, d) * 0.28);
      const tankCeil = minRoofCeilingAtCorners([[tankX, tankZ]], roofPlanes);
      const tankTop = Math.min(baseY + 1.62, Number.isFinite(tankCeil) ? tankCeil : baseY + 1.62);
      if (tankTop > baseY + 0.5) {
        batcher
          .bucket('furniture_metal')
          .addCylinder(tankX, baseY, tankTop, tankZ, tankR, tankR, 12, stage, ord, anchor);
      }
      // Copper/steel supply & return manifold pipes
      for (const px of [-w * 0.3, -w * 0.22, -w * 0.14]) {
        box('furniture_metal', px, 0.52, -d * 0.5 + 0.1, 0.028, 0.96, 0.028);
      }
      break;
    }

    case 'fireplace': {
      // Snow-free slate hearth slab + Scandinavian steel firebox with firewood log alcove + glass door + glowing embers + flue
      box('floor_tile', 0, 0.025, 0.02, w, 0.05, d);
      const stoveW = w * 0.78;
      const stoveD = d * 0.76;
      // Lower log-storage pedestal walls + stacked split birch/pine firewood billets
      box('furniture_metal', -stoveW * 0.5 + 0.035, 0.23, -0.02, 0.07, 0.36, stoveD);
      box('furniture_metal', stoveW * 0.5 - 0.035, 0.23, -0.02, 0.07, 0.36, stoveD);
      box('furniture_metal', 0, 0.23, -0.02 - stoveD * 0.5 + 0.03, stoveW - 0.14, 0.36, 0.06);
      for (const lx of [-0.14, 0, 0.14]) {
        box('furniture_wood', lx, 0.11, -0.01, 0.09, 0.085, stoveD * 0.78);
        box('interior_wall', lx * 0.85, 0.2, -0.01, 0.085, 0.08, stoveD * 0.76);
      }

      // Hollow cast-iron firebox chamber (open front behind glass!) + glowing warm amber fire core
      const fbWall = 0.065;
      // Firebox floor + top hood plate + back wall + left/right cheek walls
      box('furniture_metal', 0, 0.44, -0.02, stoveW, 0.06, stoveD);
      box('furniture_metal', 0, 0.98, -0.02, stoveW, 0.09, stoveD);
      box('furniture_metal', 0, 0.71, -0.02 - stoveD * 0.5 + fbWall * 0.5, stoveW, 0.48, fbWall);
      box('furniture_metal', -stoveW * 0.5 + fbWall * 0.5, 0.71, -0.02, fbWall, 0.48, stoveD - fbWall);
      box('furniture_metal', stoveW * 0.5 - fbWall * 0.5, 0.71, -0.02, fbWall, 0.48, stoveD - fbWall);

      // Glowing ember bed & crossed burning logs visible straight through the ceramic-glass door!
      box('floor_sauna', 0, 0.51, -0.02, stoveW - fbWall * 2.2, 0.08, stoveD * 0.58);
      box('floor_sauna', -0.05, 0.59, -0.01, (stoveW - fbWall * 2.4) * 0.68, 0.075, 0.085);
      box('furniture_wood', 0.06, 0.62, -0.03, (stoveW - fbWall * 2.4) * 0.58, 0.065, 0.08);
      box('glass', 0, 0.71, -0.02 + stoveD * 0.5 - 0.012, stoveW - fbWall * 1.8, 0.46, 0.014);

      // Vertical black steel flue pipe clamped cleanly below roof ceiling
      const flueX = cx - az2[0] * 0.02;
      const flueZ = cz - az2[1] * 0.02;
      const flueCeil = minRoofCeilingAtCorners([[flueX, flueZ]], roofPlanes);
      const flueTop = Math.min(baseY + 2.85, Number.isFinite(flueCeil) ? flueCeil : baseY + 2.85);
      if (flueTop > baseY + 1.1) {
        batcher
          .bucket('furniture_metal')
          .addCylinder(flueX, baseY + 1.03, flueTop, flueZ, 0.095, 0.095, 10, stage, ord, anchor);
      }
      break;
    }

    case 'terrace_lounge': {
      // Slatted larch outdoor sofa + outdoor coffee table + side lounge chair
      const sofaW = w * 0.84;
      box('furniture_wood', 0, 0.13, -d * 0.3, sofaW, 0.18, 0.7);
      box('furniture_fabric', -sofaW * 0.23, 0.28, -d * 0.28, sofaW * 0.44, 0.14, 0.6);
      box('furniture_fabric', sofaW * 0.23, 0.28, -d * 0.28, sofaW * 0.44, 0.14, 0.6);
      box('furniture_wood', 0, 0.5, -d * 0.5 + 0.08, sofaW, 0.38, 0.1);
      box('furniture_fabric', -sofaW * 0.23, 0.48, -d * 0.5 + 0.18, sofaW * 0.42, 0.28, 0.12);
      box('furniture_fabric', sofaW * 0.23, 0.48, -d * 0.5 + 0.18, sofaW * 0.42, 0.28, 0.12);

      // Low slatted larch terrace table
      const tblW = Math.min(1.15, w * 0.54);
      box('furniture_wood', 0, 0.26, d * 0.24, tblW, 0.045, 0.58);
      for (const sx of [-1, 1] as const) {
        box('furniture_wood', sx * (tblW * 0.42), 0.12, d * 0.24, 0.048, 0.24, 0.5);
      }
      box('furniture_ceramic', 0, 0.3, d * 0.24, 0.18, 0.035, 0.18);
      break;
    }
  }
}
