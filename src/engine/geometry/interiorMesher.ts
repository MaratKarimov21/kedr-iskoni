import * as THREE from 'three';
import type {
  FloorMaterialId,
  FloorSpec,
  FurnitureKind,
  FurnitureSlotSpec,
  HouseMaterialRole,
  HouseVisualConfig,
  RoofPlaneSpec,
  RoomSpec,
  StairSpec,
  Vec2,
  Vec3,
} from '@/contracts';
import { ASSEMBLY_STAGES } from './assemblyShaderHook';
import {
  evaluateRoofHeightAt,
  MeshBatcher,
  offsetPolygonXZ,
  polygonCentroid,
  polygonSignedAreaUV,
  triangulatePolygonXZ,
} from './geometryUtils';
import { computeExteriorDoorSconcePose } from './openingMesher';
import { computeWallFrame } from './wallMesher';

const FLOOR_MATERIAL_TO_ROLE: Readonly<Record<FloorMaterialId, HouseMaterialRole>> = {
  oak_parquet: 'floor_oak',
  ceramic_tile: 'floor_tile',
  larch_deck: 'floor_deck',
  cedar_slats: 'floor_sauna',
  stone: 'plinth_stone',
};

/**
 * Compiles a floor's structural slab (with exact `voidCutouts` hole punching),
 * finished room floor surfaces, staircases, and architectural maquette furniture silhouettes.
 */
export function buildFloorInterior(
  batcher: MeshBatcher,
  floor: FloorSpec,
  roofPlanes?: readonly RoofPlaneSpec[],
): void {
  // 1. Structural floor slab with `voidCutouts` punched via THREE.ShapeUtils holes
  emitStructuralSlab(batcher, floor);

  // 2. Room finished floor surfaces (`+0.006m` above slab, interior rooms only — exterior decks rendered by foundationMesher)
  const roomStage =
    floor.level === 1 ? ASSEMBLY_STAGES.FLOOR1_INTERIOR : ASSEMBLY_STAGES.FLOOR2_AND_GABLES;
  const roomCount = Math.max(1, floor.rooms.length);

  floor.rooms.forEach((room, roomIdx) => {
    emitRoomFloorSurface(
      batcher,
      room,
      floor.elevationY,
      roomStage,
      floor.level === 1
        ? 0.04 + (roomIdx / roomCount) * 0.25
        : 0.42 + (roomIdx / roomCount) * 0.18,
    );

    // 3. Architectural maquette silhouettes for every furniture slot in the room
    const furnBaseY = room.isExterior ? floor.elevationY : floor.elevationY + 0.008;
    const furnCount = Math.max(1, room.furniture.length);
    room.furniture.forEach((slot, furnIdx) => {
      const order =
        floor.level === 1
          ? 0.52 + ((roomIdx + furnIdx / furnCount) / roomCount) * 0.44
          : 0.68 + ((roomIdx + furnIdx / furnCount) / roomCount) * 0.28;
      emitFurnitureSilhouette(batcher, slot, furnBaseY, roomStage, order, roofPlanes);
    });
  });

  // 4. Inter-floor staircases (`straight`, `l_shaped`, `u_shaped`)
  const stairStage =
    floor.level === 1 ? ASSEMBLY_STAGES.FLOOR1_INTERIOR : ASSEMBLY_STAGES.FLOOR2_AND_GABLES;
  floor.stairs.forEach((stair, idx) => {
    emitStaircase(batcher, stair, floor.elevationY, stairStage, 0.28 + idx * 0.15);
  });
}

function emitStructuralSlab(batcher: MeshBatcher, floor: FloorSpec): void {
  const holes = floor.voidCutouts ?? [];
  // Inset outer slab rim by -12mm so slab perimeter never Z-fights with flush exterior timber walls
  const insetOuter = offsetPolygonXZ(floor.slabPolygon, -0.012);
  const outerPoly =
    insetOuter.length >= 3 && Math.abs(polygonSignedAreaUV(insetOuter)) > 0.25
      ? insetOuter
      : floor.slabPolygon;
  const tri = triangulatePolygonXZ(outerPoly, holes);
  if (tri.triangles.length === 0) {
    return;
  }

  const yTop = floor.elevationY;
  const yBot = floor.elevationY - Math.max(0.08, floor.slabThickness);
  const stage =
    floor.level === 1 ? ASSEMBLY_STAGES.FLOOR1_SLAB : ASSEMBLY_STAGES.FLOOR2_AND_GABLES;
  const buildOrder = floor.level === 1 ? 0.15 : 0.08;
  const anchor: Vec3 = [tri.centroid[0], yBot, tri.centroid[1]];

  // Top subfloor deck & underside timber ceiling
  const topBucket = batcher.bucket('floor_oak');
  const bottomBucket = batcher.bucket('interior_wall');

  for (const [ia, ib, ic] of tri.triangles) {
    const a = tri.points[ia]!;
    const b = tri.points[ib]!;
    const c = tri.points[ic]!;
    topBucket.addTriangle(
      [a[0], yTop, a[1]],
      [b[0], yTop, b[1]],
      [c[0], yTop, c[1]],
      [a[0], a[1]],
      [b[0], b[1]],
      [c[0], c[1]],
      stage,
      buildOrder,
      anchor,
      [0, 1, 0],
    );
    bottomBucket.addTriangle(
      [a[0], yBot, a[1]],
      [c[0], yBot, c[1]],
      [b[0], yBot, b[1]],
      [a[0], a[1]],
      [c[0], c[1]],
      [b[0], b[1]],
      stage,
      buildOrder,
      anchor,
      [0, -1, 0],
    );
  }

  const slabH = yTop - yBot;
  const outerRimBucket = batcher.bucket(
    floor.level === 2 ? 'facade_timber' : 'plinth_stone',
  );
  const voidRimBucket = batcher.bucket('interior_wall');

  const emitRingWalls = (ring: readonly Vec2[], bucket: ReturnType<MeshBatcher['bucket']>): void => {
    const n = ring.length;
    for (let i = 0; i < n; i++) {
      const p0 = ring[i]!;
      const p1 = ring[(i + 1) % n]!;
      const segLen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      if (segLen < 1e-4) continue;
      bucket.addQuad(
        [p0[0], yBot, p0[1]],
        [p1[0], yBot, p1[1]],
        [p1[0], yTop, p1[1]],
        [p0[0], yTop, p0[1]],
        [0, 0],
        [segLen, 0],
        [segLen, slabH],
        [0, slabH],
        stage,
        buildOrder,
        anchor,
      );
    }
  };

  // Outer perimeter rim band
  emitRingWalls(tri.outerCCW, outerRimBucket);
  // Inner void-cutout fascia walls (e.g. Acacia's Второй свет & stairwell cutout rim)
  for (const holeCW of tri.holesCW) {
    emitRingWalls(holeCW, voidRimBucket);
  }
}

function emitRoomFloorSurface(
  batcher: MeshBatcher,
  room: RoomSpec,
  floorElevationY: number,
  stage: number,
  buildOrder: number,
): void {
  // Never cover a double-height `second_light` void or exterior deck/porch (`foundationMesher` renders slatted larch decks!)
  if (room.kind === 'second_light' || room.isExterior === true || room.polygon.length < 3) {
    return;
  }

  const role = FLOOR_MATERIAL_TO_ROLE[room.floorMaterial];
  // Inset interior finished floor -0.02m from wall centerlines & sit +0.006m above slab top (zero Z-fighting!)
  const insetPoly = offsetPolygonXZ(room.polygon, -0.02);
  const effectivePoly =
    insetPoly.length >= 3 && Math.abs(polygonSignedAreaUV(insetPoly)) > 0.04
      ? insetPoly
      : room.polygon;
  const yFloor = floorElevationY + 0.006;
  batcher.bucket(role).addHorizontalPolygon(
    effectivePoly,
    [],
    yFloor,
    true,
    stage,
    buildOrder,
    undefined,
    1.0,
  );
}

/* -------------------------------------------------------------------------- */
/*  Staircase Builder (`straight`, `l_shaped`, `u_shaped`)                    */
/* -------------------------------------------------------------------------- */

function emitStaircase(
  batcher: MeshBatcher,
  stair: StairSpec,
  floorElevationY: number,
  stage: number,
  buildOrder: number,
): void {
  const totalSteps = Math.max(4, Math.round(stair.stepsCount));
  const rise = Math.max(0.5, stair.riseHeight);
  const flightW = Math.max(0.65, Math.min(stair.flightWidth, stair.totalWidth));
  const totalW = Math.max(flightW, stair.totalWidth);
  const totalD = Math.max(1.0, stair.totalDepth);
  const turnSign = stair.turnDirection === 'left' ? -1 : 1;
  const landingRatio = Math.max(0.25, Math.min(0.75, stair.landingElevationRatio ?? 0.5));

  const cosR = Math.cos(stair.rotationY);
  const sinR = Math.sin(stair.rotationY);
  const axisX: Vec3 = [cosR, 0, -sinR];
  const axisY: Vec3 = [0, 1, 0];
  const axisZ: Vec3 = [sinR, 0, cosR];

  const ox = stair.origin[0];
  const oz = stair.origin[1];
  const toWorld = (lx: number, ly: number, lz: number): Vec3 => [
    ox + axisX[0] * lx + axisZ[0] * lz,
    floorElevationY + ly,
    oz + axisX[2] * lx + axisZ[2] * lz,
  ];
  const anchor = toWorld(0, 0, 0);

  const woodBucket = batcher.bucket('furniture_wood');
  const riserBucket = batcher.bucket('interior_wall');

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
    orderBase: number,
  ): void => {
    const n = Math.max(2, steps);
    const stepD = runLen / n;
    const stepH = (yEnd - yStart) / n;

    // Right-handed flight basis: flightRight = (-dirZ, 0, dirX) in local XZ -> check:
    // dir = (0, 1) -> right = (-1, 0)? Wait: in Three.js Y-up, local +X = (1, 0), local +Z = (0, 1).
    // (rx, 0, rz) × (0, 1, 0) = (-rz, 0, rx) = (dirX, 0, dirZ) => rx = dirZ, rz = -dirX!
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

    for (let i = 0; i < n; i++) {
      const sy = yStart + (i + 1) * stepH;
      const dist = (i + 0.5) * stepD;
      const cx = startX + dirX * dist;
      const cz = startZ + dirZ * dist;
      const stepOrder = orderBase + (i / n) * 0.14;

      // Wooden tread
      woodBucket.addOrientedBox(
        toWorld(cx, sy - 0.022, cz),
        fAxisX,
        axisY,
        fAxisZ,
        width,
        0.044,
        stepD + 0.025,
        stage,
        stepOrder,
        anchor,
      );

      // Clean riser board
      riserBucket.addOrientedBox(
        toWorld(cx - dirX * (stepD * 0.48), sy - stepH * 0.5, cz - dirZ * (stepD * 0.48)),
        fAxisX,
        axisY,
        fAxisZ,
        width - 0.02,
        Math.max(0.02, stepH - 0.03),
        0.024,
        stage,
        stepOrder,
        anchor,
      );
    }

    // Twin sloped side stringers & handrail along open side
    for (const side of [-1, 1] as const) {
      const offX = fRightLocalX * side * (width * 0.5 - 0.025);
      const offZ = fRightLocalZ * side * (width * 0.5 - 0.025);
      woodBucket.addBeam(
        toWorld(startX + offX, yStart + 0.05, startZ + offZ),
        toWorld(startX + dirX * runLen + offX, yEnd - 0.04, startZ + dirZ * runLen + offZ),
        0.05,
        0.2,
        stage,
        orderBase + 0.02,
        anchor,
      );
    }
    const railOffX = fRightLocalX * turnSign * (width * 0.46);
    const railOffZ = fRightLocalZ * turnSign * (width * 0.46);
    woodBucket.addBeam(
      toWorld(startX + railOffX, yStart + 0.92, startZ + railOffZ),
      toWorld(startX + dirX * runLen + railOffX, yEnd + 0.92, startZ + dirZ * runLen + railOffZ),
      0.055,
      0.045,
      stage,
      orderBase + 0.14,
      anchor,
    );
  };

  if (stair.kind === 'straight') {
    emitFlight(0, 0, 0, 1, flightW, totalD, 0, rise, totalSteps, buildOrder);
    return;
  }

  const landingY = rise * landingRatio;
  const steps1 = Math.max(2, Math.round(totalSteps * landingRatio));
  const steps2 = Math.max(2, totalSteps - steps1);

  if (stair.kind === 'u_shaped') {
    const landingD = Math.min(flightW, totalD * 0.38);
    const runLen = Math.max(0.5, totalD - landingD);
    // Flight 1 on one side, landing across full width, Flight 2 returning parallel
    const x1 = -turnSign * (totalW * 0.5 - flightW * 0.5);
    const x2 = turnSign * (totalW * 0.5 - flightW * 0.5);

    emitFlight(x1, 0, 0, 1, flightW, runLen, 0, landingY, steps1, buildOrder);

    // Intermediate landing platform
    woodBucket.addOrientedBox(
      toWorld(0, landingY - 0.06, runLen + landingD * 0.5),
      axisX,
      axisY,
      axisZ,
      totalW,
      0.12,
      landingD,
      stage,
      buildOrder + 0.15,
      anchor,
    );

    emitFlight(x2, runLen, 0, -1, flightW, runLen, landingY, rise, steps2, buildOrder + 0.16);
    return;
  }

  // 'l_shaped'
  const landingSize = Math.min(flightW, totalD * 0.45);
  const run1 = Math.max(0.45, totalD - landingSize);
  const run2 = Math.max(0.45, totalW - landingSize);
  const x1 = -turnSign * (totalW * 0.5 - flightW * 0.5);

  emitFlight(x1, 0, 0, 1, flightW, run1, 0, landingY, steps1, buildOrder);

  // Corner landing square
  woodBucket.addOrientedBox(
    toWorld(x1, landingY - 0.06, run1 + landingSize * 0.5),
    axisX,
    axisY,
    axisZ,
    flightW,
    0.12,
    landingSize,
    stage,
    buildOrder + 0.15,
    anchor,
  );

  // Flight 2 turning 90° left or right
  emitFlight(
    x1 + turnSign * (flightW * 0.5),
    run1 + landingSize * 0.5,
    turnSign,
    0,
    flightW,
    run2,
    landingY,
    rise,
    steps2,
    buildOrder + 0.16,
  );
}

/* -------------------------------------------------------------------------- */
/*  All 19 Architectural Maquette Furniture Silhouettes                       */
/* -------------------------------------------------------------------------- */

const DEFAULT_FURNITURE_SIZES: Readonly<Record<FurnitureKind, readonly [number, number]>> = {
  sofa: [2.2, 0.94],
  armchair: [0.88, 0.86],
  coffee_table: [1.15, 0.65],
  tv_stand: [1.8, 0.44],
  dining_table: [1.8, 0.95],
  kitchen_L: [2.7, 1.85],
  bed_double: [1.8, 2.1],
  bed_single: [1.0, 2.02],
  wardrobe: [1.6, 0.6],
  desk: [1.35, 0.65],
  bath: [1.7, 0.78],
  shower: [0.95, 0.95],
  toilet: [0.4, 0.66],
  vanity: [0.88, 0.5],
  sauna_bench: [2.0, 1.05],
  sauna_stove: [0.55, 0.55],
  boiler_unit: [0.78, 0.56],
  fireplace: [1.05, 0.72],
  terrace_lounge: [2.1, 1.5],
};

function emitFurnitureSilhouette(
  batcher: MeshBatcher,
  slot: FurnitureSlotSpec,
  baseY: number,
  stage: number,
  buildOrder: number,
  roofPlanes?: readonly RoofPlaneSpec[],
): void {
  const defSize = DEFAULT_FURNITURE_SIZES[slot.kind];
  const w = slot.size?.[0] ?? defSize[0];
  const d = slot.size?.[1] ?? defSize[1];
  const cx = slot.position[0];
  const cz = slot.position[1];
  const ry = slot.rotationY;

  const cosR = Math.cos(ry);
  const sinR = Math.sin(ry);
  const ax: Vec3 = [cosR, 0, -sinR];
  const ay: Vec3 = [0, 1, 0];
  const az: Vec3 = [sinR, 0, cosR];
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
    const wx = cx + ax[0] * lx + az[0] * lz;
    const wz = cz + ax[2] * lx + az[2] * lz;
    const botY = baseY + lyCenter - sy * 0.5;
    let topY = baseY + lyCenter + sy * 0.5;

    if (roofPlanes && roofPlanes.length > 0 && lyCenter + sy * 0.5 > 1.15) {
      let minRoofCeil = Infinity;
      const hx = sx * 0.5;
      const hz = sz * 0.5;
      for (const sgnX of [-1, 1] as const) {
        for (const sgnZ of [-1, 1] as const) {
          const px = wx + ax[0] * (sgnX * hx) + az[0] * (sgnZ * hz);
          const pz = wz + ax[2] * (sgnX * hx) + az[2] * (sgnZ * hz);
          const ryAtCorner = evaluateRoofHeightAt(px, pz, roofPlanes);
          if (ryAtCorner !== null && ryAtCorner - 0.14 < minRoofCeil) {
            minRoofCeil = ryAtCorner - 0.14;
          }
        }
      }
      if (Number.isFinite(minRoofCeil)) {
        topY = Math.min(topY, minRoofCeil);
      }
    }

    const clampedSy = topY - botY;
    if (clampedSy < 0.025) {
      return;
    }

    batcher.bucket(role).addOrientedBox(
      [wx, botY + clampedSy * 0.5, wz],
      ax,
      ay,
      az,
      sx,
      clampedSy,
      sz,
      stage,
      buildOrder,
      anchor,
    );
  };

  switch (slot.kind) {
    case 'sofa': {
      // Timber plinth base + 3 seat cushions + backrest + armrests + 2 accent pillows
      box('furniture_wood', 0, 0.08, 0, w - 0.06, 0.16, d - 0.08);
      box('furniture_fabric', 0, 0.27, 0.05, w - 0.26, 0.22, d - 0.22);
      box('furniture_fabric', 0, 0.56, -d * 0.5 + 0.12, w - 0.04, 0.44, 0.22);
      box('furniture_fabric', -w * 0.5 + 0.08, 0.39, 0, 0.15, 0.46, d);
      box('furniture_fabric', w * 0.5 - 0.08, 0.39, 0, 0.15, 0.46, d);
      box('furniture_fabric', -w * 0.26, 0.5, -d * 0.22, 0.38, 0.26, 0.14);
      box('furniture_fabric', w * 0.26, 0.5, -d * 0.22, 0.38, 0.26, 0.14);
      break;
    }

    case 'armchair': {
      box('furniture_wood', 0, 0.08, 0, w - 0.08, 0.16, d - 0.08);
      box('furniture_fabric', 0, 0.27, 0.04, w - 0.24, 0.22, d - 0.22);
      box('furniture_fabric', 0, 0.56, -d * 0.5 + 0.11, w - 0.04, 0.44, 0.2);
      box('furniture_fabric', -w * 0.5 + 0.07, 0.38, 0, 0.14, 0.44, d);
      box('furniture_fabric', w * 0.5 - 0.07, 0.38, 0, 0.14, 0.44, d);
      break;
    }

    case 'coffee_table': {
      box('furniture_wood', 0, 0.39, 0, w, 0.045, d);
      box('furniture_wood', 0, 0.16, 0, w - 0.16, 0.03, d - 0.16);
      for (const sx of [-1, 1] as const) {
        for (const sz of [-1, 1] as const) {
          box('furniture_metal', sx * (w * 0.44), 0.19, sz * (d * 0.42), 0.035, 0.38, 0.035);
        }
      }
      break;
    }

    case 'tv_stand': {
      box('furniture_wood', 0, 0.26, 0, w, 0.36, d);
      for (const sx of [-0.42, 0.42]) {
        box('furniture_metal', sx * w, 0.04, 0, 0.04, 0.08, d - 0.1);
      }
      // Ultra-slim matte flat-screen TV silhouette
      box('furniture_metal', 0, 0.5, -d * 0.1, 0.35, 0.08, 0.12);
      box('furniture_metal', 0, 0.88, -d * 0.12, Math.min(w * 0.82, 1.38), 0.72, 0.035);
      break;
    }

    case 'dining_table': {
      // Solid oak tabletop + 4 legs + tucked dining chairs on both long sides
      box('furniture_wood', 0, 0.73, 0, w, 0.05, d);
      for (const sx of [-1, 1] as const) {
        for (const sz of [-1, 1] as const) {
          box('furniture_wood', sx * (w * 0.44), 0.36, sz * (d * 0.42), 0.06, 0.72, 0.06);
        }
      }
      const chairsPerSide = w >= 1.55 ? 3 : 2;
      for (let i = 0; i < chairsPerSide; i++) {
        const lx = -w * 0.36 + (w * 0.72 * i) / Math.max(1, chairsPerSide - 1);
        for (const side of [-1, 1] as const) {
          const czOff = side * (d * 0.5 + 0.16);
          box('furniture_wood', lx, 0.44, czOff, 0.42, 0.045, 0.42);
          box('furniture_fabric', lx, 0.48, czOff, 0.38, 0.04, 0.38);
          box('furniture_wood', lx, 0.68, czOff + side * 0.19, 0.42, 0.42, 0.04);
          box('furniture_wood', lx - 0.17, 0.22, czOff, 0.035, 0.44, 0.36);
          box('furniture_wood', lx + 0.17, 0.22, czOff, 0.035, 0.44, 0.36);
        }
      }
      break;
    }

    case 'kitchen_L': {
      const counterD = 0.62;
      // Back main counter run along -Z edge
      box('furniture_wood', 0, 0.42, -d * 0.5 + counterD * 0.5, w, 0.84, counterD);
      box('furniture_ceramic', 0, 0.865, -d * 0.5 + counterD * 0.5, w + 0.02, 0.05, counterD + 0.02);
      // L-return wing along -X edge
      const wingLen = Math.max(0.4, d - counterD);
      box('furniture_wood', -w * 0.5 + counterD * 0.5, 0.42, -d * 0.5 + counterD + wingLen * 0.5, counterD, 0.84, wingLen);
      box('furniture_ceramic', -w * 0.5 + counterD * 0.5, 0.865, -d * 0.5 + counterD + wingLen * 0.5, counterD + 0.02, 0.05, wingLen + 0.02);
      // Tall refrigerator tower on +X end
      box('furniture_metal', w * 0.5 - 0.32, 1.05, -d * 0.5 + counterD * 0.5, 0.62, 2.1, counterD);
      // Floating upper wall cabinets
      box('furniture_wood', -0.25, 1.76, -d * 0.5 + 0.18, Math.max(0.6, w - 0.72), 0.68, 0.34);
      // Cooktop & stainless sink accents
      box('furniture_metal', -0.1, 0.895, -d * 0.5 + counterD * 0.5, 0.62, 0.015, 0.5);
      box('furniture_metal', -w * 0.5 + counterD * 0.5, 0.895, 0.15, 0.48, 0.02, 0.54);
      break;
    }

    case 'bed_double': {
      // Timber bed frame + tall slatted headboard + crisp mattress + folded duvet + 2 pillows + 2 nightstands
      box('furniture_wood', 0, 0.16, 0, w, 0.28, d);
      box('furniture_wood', 0, 0.62, -d * 0.5 + 0.045, w + 0.08, 0.98, 0.08);
      box('furniture_fabric', 0, 0.39, 0.03, w - 0.08, 0.22, d - 0.14);
      box('furniture_fabric', 0, 0.51, 0.25, w - 0.04, 0.07, d * 0.62);
      box('furniture_ceramic', -w * 0.24, 0.55, -d * 0.32, w * 0.38, 0.12, 0.42);
      box('furniture_ceramic', w * 0.24, 0.55, -d * 0.32, w * 0.38, 0.12, 0.42);
      // Flanking nightstands
      box('furniture_wood', -w * 0.5 - 0.26, 0.24, -d * 0.5 + 0.24, 0.44, 0.48, 0.42);
      box('furniture_wood', w * 0.5 + 0.26, 0.24, -d * 0.5 + 0.24, 0.44, 0.48, 0.42);
      break;
    }

    case 'bed_single': {
      box('furniture_wood', 0, 0.16, 0, w, 0.28, d);
      box('furniture_wood', 0, 0.56, -d * 0.5 + 0.04, w + 0.06, 0.88, 0.07);
      box('furniture_fabric', 0, 0.38, 0.03, w - 0.08, 0.2, d - 0.14);
      box('furniture_fabric', 0, 0.49, 0.22, w - 0.04, 0.06, d * 0.62);
      box('furniture_ceramic', 0, 0.53, -d * 0.32, w * 0.64, 0.11, 0.4);
      box('furniture_wood', w * 0.5 + 0.24, 0.24, -d * 0.5 + 0.22, 0.4, 0.48, 0.4);
      break;
    }

    case 'wardrobe': {
      box('furniture_wood', 0, 1.08, 0, w, 2.16, d);
      // Subtle vertical door handles on front face
      const doors = Math.max(2, Math.round(w / 0.55));
      for (let i = 0; i < doors; i++) {
        const lx = -w * 0.5 + ((i + 0.5) * w) / doors + 0.14;
        box('furniture_metal', Math.min(w * 0.45, lx), 1.05, d * 0.5 + 0.015, 0.02, 0.34, 0.025);
      }
      break;
    }

    case 'desk': {
      box('furniture_wood', 0, 0.74, 0, w, 0.045, d);
      box('furniture_wood', w * 0.34, 0.36, 0, w * 0.28, 0.72, d - 0.06);
      box('furniture_metal', -w * 0.44, 0.36, 0, 0.045, 0.72, d - 0.08);
      // Slim monitor on desk
      box('furniture_metal', -0.08, 0.96, -d * 0.2, 0.54, 0.34, 0.03);
      box('furniture_metal', -0.08, 0.78, -d * 0.2, 0.12, 0.06, 0.12);
      // Tucked work chair
      box('furniture_fabric', -0.1, 0.45, d * 0.5 + 0.18, 0.48, 0.07, 0.46);
      box('furniture_fabric', -0.1, 0.74, d * 0.5 + 0.38, 0.46, 0.5, 0.06);
      box('furniture_metal', -0.1, 0.22, d * 0.5 + 0.18, 0.06, 0.42, 0.06);
      break;
    }

    case 'bath': {
      // Sculpted hollow ceramic bathtub + chrome faucet
      const wallT = 0.09;
      box('furniture_ceramic', 0, 0.08, 0, w, 0.16, d);
      box('furniture_ceramic', 0, 0.34, -d * 0.5 + wallT * 0.5, w, 0.44, wallT);
      box('furniture_ceramic', 0, 0.34, d * 0.5 - wallT * 0.5, w, 0.44, wallT);
      box('furniture_ceramic', -w * 0.5 + wallT * 0.5, 0.34, 0, wallT, 0.44, d - wallT * 2);
      box('furniture_ceramic', w * 0.5 - wallT * 0.5, 0.34, 0, wallT, 0.44, d - wallT * 2);
      box('furniture_metal', w * 0.5 - 0.08, 0.62, 0, 0.14, 0.05, 0.05);
      break;
    }

    case 'shower': {
      // Ceramic tray + 2 frameless L-glass panels + chrome rain shower column
      box('furniture_ceramic', 0, 0.06, 0, w, 0.12, d);
      box('glass', 0, 1.08, d * 0.5 - 0.02, w, 1.94, 0.018);
      box('glass', w * 0.5 - 0.02, 1.08, 0, 0.018, 1.94, d);
      box('furniture_metal', -w * 0.32, 1.15, -d * 0.44, 0.04, 1.9, 0.04);
      box('furniture_metal', -w * 0.32, 2.05, -d * 0.26, 0.22, 0.03, 0.22);
      break;
    }

    case 'toilet': {
      box('furniture_ceramic', 0, 0.54, -d * 0.5 + 0.11, w, 0.58, 0.2);
      box('furniture_ceramic', 0, 0.2, 0.04, w * 0.72, 0.4, d * 0.62);
      box('furniture_ceramic', 0, 0.41, 0.08, w * 0.92, 0.06, d * 0.68);
      break;
    }

    case 'vanity': {
      box('furniture_wood', 0, 0.41, 0, w, 0.82, d);
      box('furniture_ceramic', 0, 0.85, 0, w + 0.02, 0.06, d + 0.02);
      box('furniture_ceramic', 0, 0.92, 0.02, Math.min(0.52, w * 0.62), 0.12, Math.min(0.36, d * 0.72));
      box('furniture_metal', 0, 0.98, -d * 0.24, 0.04, 0.16, 0.1);
      box('glass', 0, 1.48, -d * 0.5 + 0.02, w * 0.88, 0.74, 0.02);
      break;
    }

    case 'sauna_bench': {
      // Iconic 2-tier slatted cedar sauna benches + backrest rail (Junko Парная!)
      const upperD = d * 0.52;
      const lowerD = d * 0.46;
      // Upper bench tier (+0.88m)
      box('floor_sauna', 0, 0.88, -d * 0.5 + upperD * 0.5, w, 0.075, upperD);
      // Lower bench tier (+0.44m)
      box('floor_sauna', 0, 0.44, d * 0.5 - lowerD * 0.5, w, 0.075, lowerD);
      // Vertical slatted backrest bar
      box('floor_sauna', 0, 1.24, -d * 0.5 + 0.04, w, 0.22, 0.04);
      // Support leg frames
      for (const sx of [-0.44, 0, 0.44]) {
        box('furniture_wood', sx * w, 0.42, -d * 0.5 + upperD * 0.5, 0.06, 0.84, upperD - 0.06);
        box('furniture_wood', sx * w, 0.21, d * 0.5 - lowerD * 0.5, 0.06, 0.42, lowerD - 0.06);
      }
      break;
    }

    case 'sauna_stove': {
      const r = Math.min(w, d) * 0.44;
      batcher.bucket('furniture_metal').addCylinder(cx, baseY, baseY + 0.86, cz, r, r, 8, stage, buildOrder, anchor);
      // Mound of dark sauna stones on top + flue pipe rising up
      batcher.bucket('plinth_stone').addCylinder(cx, baseY + 0.86, baseY + 0.98, cz, r * 0.86, r * 0.58, 8, stage, buildOrder, anchor);
      batcher.bucket('furniture_metal').addCylinder(cx, baseY + 0.94, baseY + 2.45, cz, 0.075, 0.075, 8, stage, buildOrder, anchor);
      break;
    }

    case 'boiler_unit': {
      // Wall-mounted boiler cabinet + vertical hot-water cylinder + manifolds
      box('furniture_ceramic', -w * 0.22, 1.38, -d * 0.22, w * 0.52, 0.78, 0.34);
      batcher.bucket('furniture_metal').addCylinder(
        cx + ax[0] * (w * 0.26),
        baseY,
        baseY + 1.55,
        cz + ax[2] * (w * 0.26),
        Math.min(w, d) * 0.28,
        Math.min(w, d) * 0.28,
        10,
        stage,
        buildOrder,
        anchor,
      );
      box('furniture_metal', -w * 0.22, 0.5, -d * 0.26, 0.04, 0.96, 0.04);
      break;
    }

    case 'fireplace': {
      // Scandinavian stone hearth pad + matte black steel firebox + glass door + flue pipe
      box('plinth_stone', 0, 0.04, 0.05, w + 0.16, 0.08, d + 0.18);
      box('furniture_metal', 0, 0.58, -0.02, w * 0.78, 1.0, d * 0.74);
      box('glass', 0, 0.6, d * 0.36, w * 0.52, 0.52, 0.02);
      // Warm ember glow bed inside hearth
      box('floor_sauna', 0, 0.42, 0.02, w * 0.42, 0.12, d * 0.32);
      batcher.bucket('furniture_metal').addCylinder(cx, baseY + 1.06, baseY + 2.65, cz, 0.1, 0.1, 8, stage, buildOrder, anchor);
      break;
    }

    case 'terrace_lounge': {
      // Outdoor slatted larch sofa + low coffee table + side lounge chair
      box('furniture_wood', 0, 0.12, -d * 0.3, w * 0.88, 0.22, 0.72);
      box('furniture_fabric', 0, 0.3, -d * 0.28, w * 0.8, 0.16, 0.62);
      box('furniture_wood', 0, 0.52, -d * 0.5 + 0.08, w * 0.88, 0.4, 0.12);
      box('furniture_wood', 0, 0.22, d * 0.26, w * 0.56, 0.05, 0.56);
      box('furniture_wood', -w * 0.22, 0.11, d * 0.26, 0.05, 0.22, 0.48);
      box('furniture_wood', w * 0.22, 0.11, d * 0.26, 0.05, 0.22, 0.48);
      break;
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  Warm 2700K Interior Lighting & Ceiling Fixtures                           */
/* -------------------------------------------------------------------------- */

const ROOM_LIGHT_PRIORITY: Readonly<Record<RoomSpec['kind'], number>> = {
  living: 10,
  kitchen_living: 10,
  kitchen: 8,
  bedroom: 7,
  sauna: 6,
  hallway: 5,
  washroom: 4,
  bathroom: 3,
  wardrobe: 2,
  vestibule: 2,
  boiler: 1,
  terrace: 0,
  porch: 0,
  loggia: 0,
  second_light: 0,
};

/**
 * Populates `interiorLights` with at most ONE central warm `2700K` (`#FFB469`) non-shadow
 * `THREE.PointLight` per house (for 60 FPS WebGL PBR efficiency across multi-house streets),
 * warm emissive ceiling light fixtures in every interior room, and warm emissive porch-entry
 * up-down sconce diffusers beside exterior doors.
 */
export function buildInteriorLights(
  interiorLightsGroup: THREE.Group,
  floors: readonly FloorSpec[],
  config: HouseVisualConfig,
  fixtureMaterial: THREE.Material,
  ownedGeometries: THREE.BufferGeometry[],
): void {
  const ceilingBucket = new MeshBatcher();
  const sconceGlowBucket = new MeshBatcher();

  let bestCandidate: {
    readonly floor: FloorSpec;
    readonly room: RoomSpec;
    readonly score: number;
    readonly centroid: Vec2;
  } | null = null;
  let hasSecondLight = false;

  for (const floor of floors) {
    if (floor.rooms.some((r) => r.kind === 'second_light')) {
      hasSecondLight = true;
    }

    const interiorRooms = floor.rooms.filter(
      (r) => !r.isExterior && r.kind !== 'second_light' && r.polygon.length >= 3,
    );

    const ceilingY = floor.elevationY + floor.wallHeight - 0.05;
    const fixtureStage =
      floor.level === 1 ? ASSEMBLY_STAGES.FLOOR1_INTERIOR : ASSEMBLY_STAGES.FLOOR2_AND_GABLES;

    // Subtle glowing ceiling lamp disc in every interior room (single merged draw call!)
    for (let idx = 0; idx < interiorRooms.length; idx++) {
      const room = interiorRooms[idx]!;
      const centroid =
        room.polygon.length >= 3 ? polygonCentroid(room.polygon) : room.labelPosition;
      ceilingBucket.bucket('white_accent').addCylinder(
        centroid[0],
        ceilingY - 0.035,
        ceilingY,
        centroid[1],
        0.14,
        0.16,
        10,
        fixtureStage,
        0.85 + (idx / Math.max(1, interiorRooms.length)) * 0.1,
        [centroid[0], ceilingY, centroid[1]],
      );

      // Prefer main Floor 1 living / kitchen_living / atrium centroid for the single house PointLight
      const floorBias = floor.level === 1 ? 25 : 0;
      const score = floorBias + ROOM_LIGHT_PRIORITY[room.kind] * 10 + room.declaredAreaM2;
      if (!bestCandidate || score > bestCandidate.score) {
        bestCandidate = { floor, room, score, centroid };
      }
    }

    // Warm emissive up-down architectural porch-entry sconce light slits beside Floor 1 exterior doors
    if (floor.level === 1) {
      for (const wall of floor.walls) {
        if (wall.role !== 'exterior' || wall.openings.length === 0) {
          continue;
        }
        const frame = computeWallFrame(wall, floor, config);
        if (!frame) {
          continue;
        }
        for (const opening of wall.openings) {
          if (opening.kind !== 'door_exterior') {
            continue;
          }
          const sconce = computeExteriorDoorSconcePose(wall, opening, frame, floor.elevationY);
          if (!sconce) {
            continue;
          }
          const anc: Vec3 = [sconce.center[0], sconce.center[1] - 0.12, sconce.center[2]];
          // Upper & lower glowing warm architectural lenses flanking the dark sconce body
          sconceGlowBucket.bucket('white_accent').addOrientedBox(
            [sconce.center[0], sconce.center[1] + 0.104, sconce.center[2]],
            sconce.axisT,
            sconce.axisU,
            sconce.axisN,
            0.072,
            0.016,
            0.068,
            ASSEMBLY_STAGES.OPENINGS_AND_RAILINGS,
            0.92,
            anc,
          );
          sconceGlowBucket.bucket('white_accent').addOrientedBox(
            [sconce.center[0], sconce.center[1] - 0.104, sconce.center[2]],
            sconce.axisT,
            sconce.axisU,
            sconce.axisN,
            0.072,
            0.016,
            0.068,
            ASSEMBLY_STAGES.OPENINGS_AND_RAILINGS,
            0.92,
            anc,
          );
        }
      }
    }
  }

  // Emit AT MOST 1 central warm non-shadow PointLight per house (0xffb469, distance 9.5, decay 1.8)
  if (bestCandidate) {
    const { floor, room, centroid } = bestCandidate;
    const intensity = 3.6;
    const lightY =
      hasSecondLight && floor.level === 1
        ? floor.elevationY + floor.wallHeight * 0.9
        : floor.elevationY + Math.min(2.25, floor.wallHeight * 0.82);

    const light = new THREE.PointLight(0xffb469, intensity, 9.5, 1.8);
    light.name = `interior_light_f${floor.level}_${room.id}`;
    light.position.set(centroid[0], lightY, centroid[1]);
    light.castShadow = false;
    light.userData = {
      baseIntensity: intensity,
      roomId: room.id,
      floorLevel: floor.level,
    };
    interiorLightsGroup.add(light);
  }

  const fixtureGeo = ceilingBucket.bucket('white_accent').toBufferGeometry();
  if (fixtureGeo) {
    ownedGeometries.push(fixtureGeo);
    const fixtureMesh = new THREE.Mesh(fixtureGeo, fixtureMaterial);
    fixtureMesh.name = 'interior_ceiling_fixtures';
    fixtureMesh.castShadow = false;
    fixtureMesh.receiveShadow = false;
    interiorLightsGroup.add(fixtureMesh);
  }

  const sconceGlowGeo = sconceGlowBucket.bucket('white_accent').toBufferGeometry();
  if (sconceGlowGeo) {
    ownedGeometries.push(sconceGlowGeo);
    const sconceGlowMesh = new THREE.Mesh(sconceGlowGeo, fixtureMaterial);
    sconceGlowMesh.name = 'exterior_entry_sconces';
    sconceGlowMesh.castShadow = false;
    sconceGlowMesh.receiveShadow = false;
    interiorLightsGroup.add(sconceGlowMesh);
  }
}
