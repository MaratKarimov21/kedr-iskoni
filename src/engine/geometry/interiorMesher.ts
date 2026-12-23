import * as THREE from 'three';
import type {
  FloorMaterialId,
  FloorSpec,
  HouseMaterialRole,
  HouseVisualConfig,
  RoofPlaneSpec,
  RoomSpec,
  Vec2,
  Vec3,
} from '@/contracts';
import { ASSEMBLY_STAGES } from './assemblyShaderHook';
import {
  MeshBatcher,
  offsetPolygonXZ,
  polygonCentroid,
  polygonSignedAreaUV,
  triangulatePolygonXZ,
} from './geometryUtils';
import {
  emitFloorThresholdStrips,
  emitResolvedFurnitureItem,
  emitVestibuleDoormat,
  emitWashroomSpaBench,
} from './interiorFurnitureMesher';
import {
  buildFloorInteriorContext,
  overlapsAnyDoorway,
  resolveRoomFurnitureLayout,
} from './interiorSpatialSolver';
import {
  computeStaircaseFootprintBounds,
  emitArchitecturalStaircase,
} from './interiorStairMesher';
import { computeExteriorDoorSconcePose } from './openingMesher';
import { computeWallFrame } from './wallMesher';

export {
  buildFloorInteriorContext,
  computeStaircaseFootprintBounds,
  overlapsAnyDoorway,
  resolveRoomFurnitureLayout,
};
export type {
  DoorClearanceBox,
  FloorInteriorContext,
  FloorWallSegment,
  ResolvedFurnitureItem,
  ResolvedKitchenLayout,
  ResolvedShowerLayout,
} from './interiorSpatialSolver';
export type { ResolvedStairBounds } from './interiorStairMesher';

const TEXTILE = {
  sofa: new THREE.Color('#a7b6ac'),
  armchair: new THREE.Color('#c78d65'),
  coffee_table: new THREE.Color('#bdaea0'),
  dining_table: new THREE.Color('#88796d'),
  terrace_lounge: new THREE.Color('#a0aea7'),
  linen: new THREE.Color('#f6ede2'),
  sage: new THREE.Color('#9cafa2'),
  slate: new THREE.Color('#9baabc'),
};

const FLOOR_MATERIAL_TO_ROLE: Readonly<Record<FloorMaterialId, HouseMaterialRole>> = {
  oak_parquet: 'floor_oak',
  ceramic_tile: 'floor_tile',
  larch_deck: 'floor_deck',
  cedar_slats: 'floor_sauna',
  stone: 'plinth_stone',
};

/**
 * Compiles a floor's structural slab (with exact `voidCutouts` hole punching),
 * finished room floor surfaces, flush doorway thresholds, entry mats, architectural
 * staircases, and wall-/window-/doorway-aware interior furniture & millwork.
 */
export function buildFloorInterior(
  batcher: MeshBatcher,
  floor: FloorSpec,
  roofPlanes?: readonly RoofPlaneSpec[],
): void {
  // 1. Structural floor slab with `voidCutouts` punched via THREE.ShapeUtils holes
  emitStructuralSlab(batcher, floor);

  // 2. Spatial wall, opening, window-sill & doorway-clearance solver for this story
  const floorCtx = buildFloorInteriorContext(floor);

  const roomStage =
    floor.level === 1 ? ASSEMBLY_STAGES.FLOOR1_INTERIOR : ASSEMBLY_STAGES.FLOOR2_AND_GABLES;
  const roomCount = Math.max(1, floor.rooms.length);

  // 3. Flush threshold strips across interior doorways & archways
  emitFloorThresholdStrips(
    batcher,
    floor,
    floorCtx,
    roomStage,
    floor.level === 1 ? 0.27 : 0.58,
  );

  // 4. Finished room floors + resolved collision-free furniture, kitchens, bathrooms & spa suites
  floor.rooms.forEach((room, roomIdx) => {
    emitRoomFloorSurface(
      batcher,
      room,
      floor.elevationY,
      roomStage,
      floor.level === 1
        ? 0.04 + (roomIdx / roomCount) * 0.22
        : 0.42 + (roomIdx / roomCount) * 0.16,
    );

    emitVestibuleDoormat(
      batcher,
      room,
      floor,
      floorCtx,
      roomStage,
      floor.level === 1 ? 0.5 : 0.66,
    );

    const resolvedFurniture = resolveRoomFurnitureLayout(room, floorCtx);
    const furnBaseY = room.isExterior ? floor.elevationY : floor.elevationY + 0.008;
    const furnCount = Math.max(1, resolvedFurniture.length);

    resolvedFurniture.forEach((resolvedItem, furnIdx) => {
      const order =
        floor.level === 1
          ? 0.52 + ((roomIdx + furnIdx / furnCount) / roomCount) * 0.44
          : 0.68 + ((roomIdx + furnIdx / furnCount) / roomCount) * 0.28;
      const fabric = batcher.bucket('furniture_fabric');
      const start = fabric.vertexCount;
      emitResolvedFurnitureItem(
        batcher,
        resolvedItem,
        room,
        floorCtx,
        furnBaseY,
        roomStage,
        order,
        roofPlanes,
      );
      if (fabric.vertexCount > start) {
        const kind = resolvedItem.slot.kind;
        const tint = kind === 'bed_double' || kind === 'bed_single'
          ? (resolvedItem.position[0] < 0 ? TEXTILE.sage : TEXTILE.slate)
          : TEXTILE[kind as keyof typeof TEXTILE] ?? TEXTILE.linen;
        fabric.tintSince(start, tint);
      }
    });

    emitWashroomSpaBench(
      batcher,
      room,
      resolvedFurniture,
      floorCtx,
      furnBaseY,
      roomStage,
      0.88,
    );
  });

  // 5. Inter-floor architectural staircases (`straight`, `l_shaped`, `u_shaped`)
  const stairStage =
    floor.level === 1 ? ASSEMBLY_STAGES.FLOOR1_INTERIOR : ASSEMBLY_STAGES.FLOOR2_AND_GABLES;
  floor.stairs.forEach((stair, idx) => {
    emitArchitecturalStaircase(
      batcher,
      stair,
      floor,
      floorCtx,
      stairStage,
      0.28 + idx * 0.15,
      roofPlanes,
    );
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
/*  Warm 2700K Interior Lighting, Atrium Pendants & Ceiling Fixtures          */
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
 * warm emissive ceiling light fixtures in every interior room (including double-height atrium
 * suspended pendant trios visible through 2-story cathedral glazing), and warm emissive
 * porch-entry up-down sconce diffusers beside exterior doors.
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
    const secondLightRooms = floor.rooms.filter(
      (r) => r.kind === 'second_light' && r.polygon.length >= 3,
    );
    if (secondLightRooms.length > 0) {
      hasSecondLight = true;
      // Suspended Nordic architectural pendant trio inside double-height Второй свет atrium
      for (const atrium of secondLightRooms) {
        const c = polygonCentroid(atrium.polygon);
        const pendants: readonly [number, number, number][] = [
          [-0.24, 0.92, -0.1],
          [0.02, 1.16, 0.14],
          [0.25, 0.76, -0.06],
        ];
        for (const [ox, dropY, oz] of pendants) {
          const px = c[0] + ox;
          const pz = c[1] + oz;
          const py = floor.elevationY + dropY;
          ceilingBucket.bucket('white_accent').addCylinder(
            px,
            py - 0.14,
            py,
            pz,
            0.085,
            0.072,
            10,
            ASSEMBLY_STAGES.FLOOR2_AND_GABLES,
            0.9,
            [px, py + 0.35, pz],
          );
        }
      }
    }

    const interiorRooms = floor.rooms.filter(
      (r) => !r.isExterior && r.kind !== 'second_light' && r.polygon.length >= 3,
    );

    const hasMansardGables =
      floor.level === 2 && floor.walls.some((w) => w.extendsToRoof === true);
    const effectiveCeilingSpan = hasMansardGables
      ? Math.max(floor.wallHeight, 2.2)
      : floor.wallHeight;
    const ceilingY = floor.elevationY + effectiveCeilingSpan - 0.05;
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
        0.15,
        0.17,
        12,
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
