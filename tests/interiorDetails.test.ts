import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { WALL_SYSTEM_IDS, type HouseBlueprint } from '@/contracts';
import {
  ACACIA_BLUEPRINT,
  BEGONIA_BLUEPRINT,
  CATALOG_BLUEPRINT_LIST,
  JUNKO_BLUEPRINT,
} from '@/domain/blueprints';
import { generateCustomBlueprint } from '@/domain/custom-generator';
import {
  compileHouseGeometry,
  evaluateRoofHeightAt,
  pointInPolygonXZ,
} from '@/engine/geometry';
import { MeshBatcher } from '@/engine/geometry/geometryUtils';
import {
  buildFloorInterior,
  buildFloorInteriorContext,
  computeStaircaseFootprintBounds,
  overlapsAnyDoorway,
  resolveRoomFurnitureLayout,
  type ResolvedFurnitureItem,
} from '@/engine/geometry/interiorMesher';

function collectMeshes(obj: THREE.Object3D): THREE.Mesh[] {
  const out: THREE.Mesh[] = [];
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      out.push(child);
    }
  });
  return out;
}

function countTriangles(obj: THREE.Object3D): number {
  let tris = 0;
  for (const m of collectMeshes(obj)) {
    const idx = m.geometry.getIndex();
    tris += idx ? idx.count / 3 : (m.geometry.getAttribute('position')?.count ?? 0) / 3;
  }
  return tris;
}

function itemWorldAABB(item: ResolvedFurnitureItem): {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
} {
  const [w, d] = item.size;
  const nsLeft = item.nightstands?.leftWidth ?? 0;
  const nsRight = item.nightstands?.rightWidth ?? 0;
  const extraLeft = nsLeft > 0 ? nsLeft + 0.03 : 0;
  const extraRight = nsRight > 0 ? nsRight + 0.03 : 0;

  const cosR = Math.cos(item.rotationY);
  const sinR = Math.sin(item.rotationY);
  const axX = cosR;
  const axZ = -sinR;
  const azX = sinR;
  const azZ = cosR;

  const localCorners: readonly [number, number][] = [
    [-w * 0.5 - extraLeft, -d * 0.5],
    [w * 0.5 + extraRight, -d * 0.5],
    [w * 0.5 + extraRight, d * 0.5],
    [-w * 0.5 - extraLeft, d * 0.5],
  ];

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [lx, lz] of localCorners) {
    const wx = item.position[0] + axX * lx + azX * lz;
    const wz = item.position[1] + axZ * lx + azZ * lz;
    if (wx < minX) minX = wx;
    if (wx > maxX) maxX = wx;
    if (wz < minZ) minZ = wz;
    if (wz > maxZ) maxZ = wz;
  }
  return { minX, maxX, minZ, maxZ };
}

describe('Interior Architectural Fidelity, Spatial Clearances & Performance', () => {
  it('aligns Begonia, Acacia, and Junko L-kitchens 1:1 with iskoni.ru floorplans and keeps windows 100% clear of tall fridges & upper cabinets', () => {
    // 1. Begonia Kitchen (12.16 m²): Rear North wall (Z ≈ -3.67) + East solid wall (X ≈ +5.20), fridge West of window
    const begFloor = BEGONIA_BLUEPRINT.floors[0]!;
    const begCtx = buildFloorInteriorContext(begFloor);
    const begKitchenRoom = begFloor.rooms.find((r) => r.id === 'begonia-kitchen')!;
    const begKitchen = resolveRoomFurnitureLayout(begKitchenRoom, begCtx).find(
      (i) => i.slot.kind === 'kitchen_L',
    )!.kitchen!;

    expect(begKitchen).toBeDefined();
    expect(begKitchen.secondaryRun).not.toBeNull();
    const begArms = [begKitchen.primaryRun, begKitchen.secondaryRun!];
    const begNorthArm = begArms.find((r) => Math.abs(r.inwardNormal[1] - 1) < 0.1)!;
    const begEastArm = begArms.find((r) => Math.abs(r.inwardNormal[0] + 1) < 0.1)!;
    expect(begNorthArm).toBeDefined();
    expect(begEastArm).toBeDefined();
    expect(begNorthArm.start[1]).toBeLessThan(-3.55);
    expect(Math.min(begNorthArm.start[0], begNorthArm.end[0])).toBeLessThan(2.25);
    expect(begEastArm.start[0]).toBeGreaterThan(5.05);
    expect(Math.max(begEastArm.start[1], begEastArm.end[1])).toBeGreaterThan(-0.8);

    // Fridge never overlaps Begonia rear kitchen window X ∈ [2.80, 4.30]
    expect(begKitchen.fridgePlacement).not.toBeNull();
    const begFridgeRun =
      begKitchen.fridgePlacement!.run === 'primary'
        ? begKitchen.primaryRun
        : begKitchen.secondaryRun!;
    const begFridgePos: [number, number] = [
      begFridgeRun.start[0] + begFridgeRun.dir[0] * begKitchen.fridgePlacement!.centerT,
      begFridgeRun.start[1] + begFridgeRun.dir[1] * begKitchen.fridgePlacement!.centerT,
    ];
    if (begFridgePos[1] < -3.1) {
      expect(begFridgePos[0]).toBeLessThan(2.78);
    }

    // Sink sits centered under the North rear window (X ∈ [3.1, 4.0])
    const begSinkRun =
      begKitchen.sinkPlacement.run === 'primary'
        ? begKitchen.primaryRun
        : begKitchen.secondaryRun!;
    const begSinkX =
      begSinkRun.start[0] + begSinkRun.dir[0] * begKitchen.sinkPlacement.centerT;
    expect(begSinkX).toBeGreaterThan(3.0);
    expect(begSinkX).toBeLessThan(4.1);

    // 2. Acacia Kitchen (8.9 m²): East exterior wall (X ≈ +4.65) + South Tambur partition (Z ≈ -0.20), fridge at NE corner
    const acaFloor = ACACIA_BLUEPRINT.floors[0]!;
    const acaCtx = buildFloorInteriorContext(acaFloor);
    const acaKitchenRoom = acaFloor.rooms.find((r) => r.id === 'acacia-f1-kitchen')!;
    const acaKitchen = resolveRoomFurnitureLayout(acaKitchenRoom, acaCtx).find(
      (i) => i.slot.kind === 'kitchen_L',
    )!.kitchen!;

    expect(acaKitchen).toBeDefined();
    expect(acaKitchen.secondaryRun).not.toBeNull();
    // Corner meets at South-East (~4.65, ~-0.21)
    expect(acaKitchen.primaryRun.start[0]).toBeGreaterThan(4.55);
    expect(acaKitchen.primaryRun.start[1]).toBeGreaterThan(-0.32);
    // Primary runs North along East wall toward Z = -3.05; fridge sits North of window [-1.85, -0.45]
    expect(acaKitchen.fridgePlacement?.run).toBe('primary');
    const acaFridgeZ =
      acaKitchen.primaryRun.start[1] +
      acaKitchen.primaryRun.dir[1] * acaKitchen.fridgePlacement!.centerT;
    expect(acaFridgeZ).toBeLessThan(-2.15);

    // 3. Junko Kitchen-Dining (17.5 m²): Front South wall (Z ≈ +5.44) + West solid hall partition (X ≈ +0.70)
    const junFloor = JUNKO_BLUEPRINT.floors[0]!;
    const junCtx = buildFloorInteriorContext(junFloor);
    const junKitchenRoom = junFloor.rooms.find((r) => r.id === 'junko-f1-kitchen')!;
    const junKitchen = resolveRoomFurnitureLayout(junKitchenRoom, junCtx).find(
      (i) => i.slot.kind === 'kitchen_L',
    )!.kitchen!;

    expect(junKitchen).toBeDefined();
    expect(junKitchen.secondaryRun).not.toBeNull();
    // Corner meets at South-West (~0.70, ~5.44)
    expect(junKitchen.primaryRun.start[0]).toBeLessThan(0.82);
    expect(junKitchen.primaryRun.start[1]).toBeGreaterThan(5.35);
    // Fridge never overlaps front window X ∈ [1.345, 3.345]
    expect(junKitchen.fridgePlacement).not.toBeNull();
    if (junKitchen.fridgePlacement!.run === 'primary') {
      const fx =
        junKitchen.primaryRun.start[0] +
        junKitchen.primaryRun.dir[0] * junKitchen.fridgePlacement!.centerT;
      expect(fx < 1.05 || fx > 3.65).toBe(true);
    } else {
      expect(junKitchen.secondaryRun!.start[0]).toBeLessThan(0.85);
    }
  });

  it('positions U-shaped staircases strictly inside stairwell walls & Floor 2 voidCutouts without piercing adjacent bedrooms or bathrooms', () => {
    // Acacia U-staircase: stairwell lies between bedroom wall X = -1.75 and bath partition X = 0.00
    const acaF1 = ACACIA_BLUEPRINT.floors[0]!;
    const acaCtx = buildFloorInteriorContext(acaF1);
    const acaStairBounds = computeStaircaseFootprintBounds(acaF1.stairs[0]!, acaF1, acaCtx);

    expect(acaStairBounds.minX).toBeGreaterThanOrEqual(-1.65);
    expect(acaStairBounds.maxX).toBeLessThanOrEqual(-0.07);
    expect(acaStairBounds.minZ).toBeGreaterThanOrEqual(-3.2);
    expect(acaStairBounds.maxZ).toBeLessThanOrEqual(-0.34);

    // Junko U-staircase: stairwell lies between left inner wall X = -1.62 and right inner wall X = +0.65
    const junF1 = JUNKO_BLUEPRINT.floors[0]!;
    const junCtx = buildFloorInteriorContext(junF1);
    const junStairBounds = computeStaircaseFootprintBounds(junF1.stairs[0]!, junF1, junCtx);

    expect(junStairBounds.minX).toBeGreaterThanOrEqual(-1.52);
    expect(junStairBounds.maxX).toBeLessThanOrEqual(0.55);
    expect(junStairBounds.minZ).toBeGreaterThanOrEqual(-2.77);
    expect(junStairBounds.maxZ).toBeLessThanOrEqual(0.01);

    // Verify compiled staircase includes brushed-steel balusters (furniture_metal) & oak treads (floor_oak)
    const acaCompiled = compileHouseGeometry(ACACIA_BLUEPRINT, ACACIA_BLUEPRINT.defaultConfig);
    const f1Metal = collectMeshes(acaCompiled.floor1).find(
      (m) => m.userData.materialRole === 'furniture_metal',
    )!;
    const pos = f1Metal.geometry.getAttribute('position');
    let stairSpindleVerts = 0;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      if (x > -1.65 && x < -0.12 && z > -3.2 && z < -0.55 && y > 1.0 && y < 4.2) {
        stairSpindleVerts++;
      }
    }
    expect(stairSpindleVerts).toBeGreaterThan(120);
    acaCompiled.dispose();
  });

  it('orients wall-backed furniture toward open room space, prevents nightstand wall poke-through, and resolves sibling & doorway collisions across all 3 catalog projects', () => {
    // 1. Begonia vestibule wardrobe flips so front (+Z_local) faces West (-X) into vestibule, not into X = -0.06 wall!
    const begF1 = BEGONIA_BLUEPRINT.floors[0]!;
    const begCtx = buildFloorInteriorContext(begF1);
    const begVest = begF1.rooms.find((r) => r.id === 'begonia-vestibule')!;
    const begWardrobe = resolveRoomFurnitureLayout(begVest, begCtx)[0]!;
    const frontDirX = Math.sin(begWardrobe.rotationY);
    expect(frontDirX).toBeLessThan(-0.9);

    // 2. Begonia left & right bedroom nightstands never pierce front exterior wall (Z < 3.60)
    for (const roomId of ['begonia-bedroom-left', 'begonia-bedroom-right']) {
      const room = begF1.rooms.find((r) => r.id === roomId)!;
      const bed = resolveRoomFurnitureLayout(room, begCtx).find(
        (i) => i.slot.kind === 'bed_double',
      )!;
      const aabb = itemWorldAABB(bed);
      expect(aabb.maxZ, `${roomId} bed+nightstands maxZ`).toBeLessThan(3.6);
      expect(aabb.minZ, `${roomId} bed+nightstands minZ`).toBeGreaterThan(0.2);
    }

    // 3. Acacia F1 bedroom wardrobe stays clear of left window Z ∈ [-1.50, 0.00]
    const acaF1 = ACACIA_BLUEPRINT.floors[0]!;
    const acaF1Ctx = buildFloorInteriorContext(acaF1);
    const acaBedRoom = acaF1.rooms.find((r) => r.id === 'acacia-f1-bedroom')!;
    const acaWardrobe = resolveRoomFurnitureLayout(acaBedRoom, acaF1Ctx).find(
      (i) => i.slot.kind === 'wardrobe',
    )!;
    expect(itemWorldAABB(acaWardrobe).minZ).toBeGreaterThanOrEqual(0.02);

    // 4. Acacia F1 bathroom vanity detects window behind it (sill ≈ 1.45m) so mirror won't block window
    const acaBath1 = acaF1.rooms.find((r) => r.id === 'acacia-f1-bath')!;
    const acaVanity1 = resolveRoomFurnitureLayout(acaBath1, acaF1Ctx).find(
      (i) => i.slot.kind === 'vanity',
    )!;
    expect(acaVanity1.backWindowSillHeight).toBeCloseTo(1.45, 2);

    // 5. Acacia F2 bathroom corner shower mounts into (+X, +Z) corner with neo-angle chamfer clearing doorway
    const acaF2 = ACACIA_BLUEPRINT.floors[1]!;
    const acaF2Ctx = buildFloorInteriorContext(acaF2);
    const acaBath2 = acaF2.rooms.find((r) => r.id === 'acacia-f2-bath')!;
    const acaShower2 = resolveRoomFurnitureLayout(acaBath2, acaF2Ctx).find(
      (i) => i.slot.kind === 'shower',
    )!;
    expect(acaShower2.shower?.cornerRotationY).toBeCloseTo(Math.PI, 3);
    expect(acaShower2.shower?.neoAngleChamfer).toBe(true);

    // 6. Junko sauna stove stays clear of steam-room doorway & L-benches do not overlap
    const junF1 = JUNKO_BLUEPRINT.floors[0]!;
    const junF1Ctx = buildFloorInteriorContext(junF1);
    const junSauna = junF1.rooms.find((r) => r.id === 'junko-sauna')!;
    const junSaunaItems = resolveRoomFurnitureLayout(junSauna, junF1Ctx);
    const stove = junSaunaItems.find((i) => i.slot.kind === 'sauna_stove')!;
    expect(
      overlapsAnyDoorway(
        stove.position[0],
        stove.position[1],
        stove.rotationY,
        stove.size[0],
        stove.size[1],
        junF1Ctx,
        0.06,
      ),
    ).toBeNull();

    // 7. Zero sibling AABB overlaps across every room of all 3 catalog blueprints!
    for (const bp of CATALOG_BLUEPRINT_LIST) {
      for (const floor of bp.floors) {
        const ctx = buildFloorInteriorContext(floor);
        for (const room of floor.rooms) {
          const resolved = resolveRoomFurnitureLayout(room, ctx).filter(
            (r) => r.slot.kind !== 'kitchen_L',
          );
          for (let i = 0; i < resolved.length; i++) {
            const boxA = itemWorldAABB(resolved[i]!);
            for (let j = i + 1; j < resolved.length; j++) {
              const boxB = itemWorldAABB(resolved[j]!);
              const overlapX = Math.min(boxA.maxX, boxB.maxX) - Math.max(boxA.minX, boxB.minX);
              const overlapZ = Math.min(boxA.maxZ, boxB.maxZ) - Math.max(boxA.minZ, boxB.minZ);
              expect(
                overlapX > 0.02 && overlapZ > 0.02,
                `${bp.id} ${room.id}: "${resolved[i]!.slot.id}" overlaps "${resolved[j]!.slot.id}" by (${overlapX.toFixed(2)}, ${overlapZ.toFixed(2)})`,
              ).toBe(false);
            }
          }
        }
      }
    }
  });

  it('keeps all interior geometry & ceiling fixtures strictly below sloped roofs across all 6 wall systems and within 60 FPS draw-call & triangle budgets', () => {
    const custom2F = generateCustomBlueprint({
      foundationType: 'pile_grillage',
      floors: 2,
      targetAreaM2: 145,
      roomsCount: 4,
      includeSauna: true,
      includeSecondLight: true,
      includeTerrace: true,
      wallSystem: 'glued_pine_240',
      roofStyle: 'gable',
      roofMaterial: 'metal_tile',
      facadeColor: 'cognac_cedar',
      roofColor: 'ral_7024_graphite',
      trimColor: 'graphite_ral7016',
      plotSotkas: 12,
      snappedCatalogId: null,
    });

    const allHouses: readonly HouseBlueprint[] = [...CATALOG_BLUEPRINT_LIST, custom2F];

    for (const bp of allHouses) {
      // Test both default wall system and thickest 240mm Arctic timber wall system
      for (const wallSystem of new Set([bp.defaultConfig.wallSystem, WALL_SYSTEM_IDS[3]!])) {
        const compiled = compileHouseGeometry(bp, {
          ...bp.defaultConfig,
          wallSystem,
        });

        const f1MeshList = collectMeshes(compiled.floor1);
        const f2MeshList = collectMeshes(compiled.floor2);
        const lightMeshes = collectMeshes(compiled.interiorLights).length;
        const totalTris = countTriangles(compiled.root);

        // Strict 1-mesh-per-material-role batching per floor (zero per-furniture draw-call scatter!) & triangle budget
        const f1Roles = new Set(f1MeshList.map((m) => m.userData.materialRole));
        const f2Roles = new Set(f2MeshList.map((m) => m.userData.materialRole));
        expect(f1MeshList.length, `${bp.id} floor1 1:1 role batching`).toBe(f1Roles.size);
        expect(f2MeshList.length, `${bp.id} floor2 1:1 role batching`).toBe(f2Roles.size);
        expect(f1MeshList.length, `${bp.id} (${wallSystem}) floor1 merged mesh count`).toBeLessThanOrEqual(15);
        expect(f2MeshList.length, `${bp.id} (${wallSystem}) floor2 merged mesh count`).toBeLessThanOrEqual(14);
        expect(lightMeshes, `${bp.id} (${wallSystem}) interiorLights mesh count`).toBeLessThanOrEqual(2);
        expect(totalTris, `${bp.id} (${wallSystem}) triangle count`).toBeLessThan(58_000);

        // Verify all interior furniture & ceiling lamp vertices sit strictly below outer roof surface!
        const interiorRoles = new Set([
          'furniture_wood',
          'furniture_fabric',
          'furniture_ceramic',
          'furniture_metal',
          'floor_sauna',
        ]);

        for (const group of [compiled.floor1, compiled.floor2]) {
          for (const mesh of collectMeshes(group)) {
            if (!interiorRoles.has(mesh.userData.materialRole)) continue;
            // Skip exterior terrace lounge vertices which sit under open sky on unroofed terraces (e.g. Acacia L-terrace)
            const pos = mesh.geometry.getAttribute('position');
            for (let i = 0; i < pos.count; i++) {
              const x = pos.getX(i);
              const y = pos.getY(i);
              const z = pos.getZ(i);
              if (!pointInPolygonXZ(x, z, bp.foundation.mainFootprint, 0.05)) {
                continue;
              }
              const roofY = evaluateRoofHeightAt(x, z, bp.roof);
              if (roofY !== null) {
                expect(
                  y,
                  `${bp.id} ${mesh.name} vertex (${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)}) poked above roof ${roofY.toFixed(2)}`,
                ).toBeLessThanOrEqual(roofY - 0.1);
              }
            }
          }
        }

        // Verify ceiling fixtures never float at chest height on 2nd floor and never poke through roof!
        const fixtures = compiled.interiorLights.getObjectByName(
          'interior_ceiling_fixtures',
        ) as THREE.Mesh | undefined;
        expect(fixtures).toBeDefined();
        if (fixtures) {
          const pos = fixtures.geometry.getAttribute('position');
          const f2 = bp.floors.find((f) => f.level === 2);
          let hasElevatedF2Fixture = !f2;
          for (let i = 0; i < pos.count; i++) {
            const x = pos.getX(i);
            const y = pos.getY(i);
            const z = pos.getZ(i);
            if (f2 && y > f2.elevationY + 2.0) {
              hasElevatedF2Fixture = true;
            }
            const roofY = evaluateRoofHeightAt(x, z, bp.roof);
            if (roofY !== null) {
              expect(
                y,
                `${bp.id} ceiling fixture poked above roof at (${x.toFixed(2)}, ${y.toFixed(2)}, ${z.toFixed(2)})`,
              ).toBeLessThanOrEqual(roofY - 0.08);
            }
          }
          expect(hasElevatedF2Fixture).toBe(true);
        }

        compiled.dispose();
      }
    }
  });

  it('verifies compiled 3D BufferGeometry vertices keep every interior & exterior doorway passage unobstructed across all 3 catalog houses', () => {
    const furnitureRoles = [
      'furniture_wood',
      'furniture_fabric',
      'furniture_ceramic',
      'furniture_metal',
      'floor_sauna',
      'glass',
    ] as const;

    for (const bp of CATALOG_BLUEPRINT_LIST) {
      bp.floors.forEach((floor) => {
        const batcher = new MeshBatcher();
        buildFloorInterior(batcher, floor, bp.roof);
        const ctx = buildFloorInteriorContext(floor);
        const yMinObstacle = floor.elevationY + 0.04;
        const yMaxObstacle = floor.elevationY + 2.05;

        for (const role of furnitureRoles) {
          const geo = batcher.bucket(role).toBufferGeometry();
          if (!geo) continue;

          const pos = geo.getAttribute('position');
          for (let i = 0; i < pos.count; i++) {
            const vx = pos.getX(i);
            const vy = pos.getY(i);
            const vz = pos.getZ(i);
            if (vy < yMinObstacle || vy > yMaxObstacle) continue;

            for (const door of ctx.doorClearances) {
              const dx = vx - door.center[0];
              const dz = vz - door.center[1];
              const projT = Math.abs(dx * door.axisT[0] + dz * door.axisT[1]);
              const projN = Math.abs(dx * door.axisN[0] + dz * door.axisN[1]);
              const coreHalfT = Math.max(0.22, door.halfWidthT - 0.06);
              if (projT < coreHalfT && projN < 0.48) {
                geo.dispose();
                throw new Error(
                  `${bp.id} F${floor.level} (${role}): interior vertex (${vx.toFixed(2)}, ${vy.toFixed(2)}, ${vz.toFixed(2)}) obstructs doorway "${door.openingId}" at projN=${projN.toFixed(2)}m`,
                );
              }
            }
          }
          geo.dispose();
        }
      });
    }
  });

  it('emits signature interior details for cutaway & vitrazh readability: Acacia atrium pendants & hollow fireplace, Begonia kitchen/rug/doormat, and Junko slatted sauna + spa bench', () => {
    // 1. Acacia: hollow glazed fireplace with glowing floor_sauna ember core + suspended atrium pendant trio
    const acacia = compileHouseGeometry(ACACIA_BLUEPRINT, ACACIA_BLUEPRINT.defaultConfig);
    const acaF1Roles = new Set(
      collectMeshes(acacia.floor1).map((m) => m.userData.materialRole as string),
    );
    expect(acaF1Roles.has('floor_sauna'), 'Acacia fireplace ember core role').toBe(true);
    expect(acaF1Roles.has('furniture_fabric'), 'Acacia living cushions & woven rug').toBe(true);
    expect(acaF1Roles.has('furniture_ceramic'), 'Acacia porcelain sanitary & accents').toBe(true);

    const acaFixtures = acacia.interiorLights.getObjectByName(
      'interior_ceiling_fixtures',
    ) as THREE.Mesh;
    expect(acaFixtures).toBeDefined();
    const acaFixPos = acaFixtures.geometry.getAttribute('position');
    let atriumPendantVerts = 0;
    for (let i = 0; i < acaFixPos.count; i++) {
      const x = acaFixPos.getX(i);
      const y = acaFixPos.getY(i);
      const z = acaFixPos.getZ(i);
      // Acacia Второй свет polygon sits in X ∈ [-1.65, 1.65], Z ∈ [1.45, 3.20]
      if (Math.abs(x) < 1.0 && z > 1.7 && z < 2.9 && y > 3.9 && y < 4.7) {
        atriumPendantVerts++;
      }
    }
    expect(atriumPendantVerts, 'Acacia 2-story atrium pendant chandelier').toBeGreaterThan(40);
    acacia.dispose();

    // 2. Junko: 2-tier slatted cedar sauna benches, stove safety guard, and washroom spa relaxation bench
    const junko = compileHouseGeometry(JUNKO_BLUEPRINT, JUNKO_BLUEPRINT.defaultConfig);
    const junCedarMesh = collectMeshes(junko.floor1).find(
      (m) => m.userData.materialRole === 'floor_sauna',
    )!;
    expect(junCedarMesh).toBeDefined();
    const junCedarPos = junCedarMesh.geometry.getAttribute('position');
    let saunaBenchVerts = 0;
    let washroomBenchVerts = 0;
    for (let i = 0; i < junCedarPos.count; i++) {
      const x = junCedarPos.getX(i);
      const y = junCedarPos.getY(i);
      const z = junCedarPos.getZ(i);
      if (y > JUNKO_BLUEPRINT.floors[0]!.elevationY + 0.3) {
        if (x < -1.65 && z < -2.95) saunaBenchVerts++;
        if (x > -1.45 && z < -2.95) washroomBenchVerts++;
      }
    }
    expect(saunaBenchVerts, 'Junko slatted cedar sauna benches & stove guard').toBeGreaterThan(200);
    expect(washroomBenchVerts, 'Junko washroom cedar relaxation bench').toBeGreaterThan(40);
    junko.dispose();

    // 3. Begonia: entry vestibule doormat + sculpted porcelain bathroom + recessed sink & cooktop kitchen
    const begonia = compileHouseGeometry(BEGONIA_BLUEPRINT, BEGONIA_BLUEPRINT.defaultConfig);
    const begWood = collectMeshes(begonia.floor1).find(
      (m) => m.userData.materialRole === 'furniture_wood',
    )!;
    const begWoodPos = begWood.geometry.getAttribute('position');
    let vestibuleMatVerts = 0;
    for (let i = 0; i < begWoodPos.count; i++) {
      const x = begWoodPos.getX(i);
      const y = begWoodPos.getY(i);
      const z = begWoodPos.getZ(i);
      if (
        x > -1.6 &&
        x < -0.1 &&
        z > 2.8 &&
        z < 3.68 &&
        y < BEGONIA_BLUEPRINT.floors[0]!.elevationY + 0.02
      ) {
        vestibuleMatVerts++;
      }
    }
    expect(vestibuleMatVerts, 'Begonia vestibule doormat').toBeGreaterThan(16);
    begonia.dispose();
  });
});
