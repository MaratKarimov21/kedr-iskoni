import { describe, expect, it } from 'vitest';
import {
  CUSTOM_ROOF_STYLES,
  CUSTOM_ROOMS_COUNTS,
  PLOT_SOTKAS_PRESETS,
} from '../src/contracts';
import type { CustomBuilderParams, HouseBlueprint } from '../src/contracts';
import {
  ACACIA_BLUEPRINT,
  BEGONIA_BLUEPRINT,
  CATALOG_BLUEPRINTS,
  CATALOG_BLUEPRINT_LIST,
  JUNKO_BLUEPRINT,
  STREET_PLOTS,
  evaluateRoofPlaneY,
  getCatalogBlueprint,
  polygonSignedAreaXZ,
  validateBlueprint,
} from '../src/domain/blueprints';
import {
  PLOT_DIMENSIONS_BY_SOTKAS,
  analyzePlotFit,
  findCatalogMatches,
  generateCustomBlueprint,
  getBestCatalogMatch,
} from '../src/domain/custom-generator';

function assertAllPolygonsCCW(blueprint: HouseBlueprint): void {
  expect(polygonSignedAreaXZ(blueprint.foundation.mainFootprint)).toBeGreaterThan(0);
  for (const tf of blueprint.foundation.terraceFootprints) {
    expect(polygonSignedAreaXZ(tf.polygon)).toBeGreaterThan(0);
  }
  for (const floor of blueprint.floors) {
    expect(polygonSignedAreaXZ(floor.slabPolygon)).toBeGreaterThan(0);
    for (const cutout of floor.voidCutouts ?? []) {
      expect(polygonSignedAreaXZ(cutout)).toBeGreaterThan(0);
    }
    for (const room of floor.rooms) {
      expect(polygonSignedAreaXZ(room.polygon)).toBeGreaterThan(0);
    }
  }
  for (const plane of blueprint.roof) {
    expect(polygonSignedAreaXZ(plane.footprintPolygon)).toBeGreaterThan(0);
  }
}

function assertFurnitureAndLabelsInsideRoomBounds(blueprint: HouseBlueprint): void {
  for (const floor of blueprint.floors) {
    for (const room of floor.rooms) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const [x, z] of room.polygon) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
      }
      const [lx, lz] = room.labelPosition;
      expect(lx, `${room.id} label X`).toBeGreaterThanOrEqual(minX - 0.05);
      expect(lx, `${room.id} label X`).toBeLessThanOrEqual(maxX + 0.05);
      expect(lz, `${room.id} label Z`).toBeGreaterThanOrEqual(minZ - 0.05);
      expect(lz, `${room.id} label Z`).toBeLessThanOrEqual(maxZ + 0.05);

      for (const item of room.furniture) {
        const [fx, fz] = item.position;
        expect(fx, `${room.id} furniture ${item.kind} X`).toBeGreaterThanOrEqual(minX - 0.05);
        expect(fx, `${room.id} furniture ${item.kind} X`).toBeLessThanOrEqual(maxX + 0.05);
        expect(fz, `${room.id} furniture ${item.kind} Z`).toBeGreaterThanOrEqual(minZ - 0.05);
        expect(fz, `${room.id} furniture ${item.kind} Z`).toBeLessThanOrEqual(maxZ + 0.05);
      }
    }
  }
}

function pointInPolygonXZ(x: number, z: number, poly: readonly (readonly [number, number])[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    const intersect = zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function maxRoofHeightAt(blueprint: HouseBlueprint, x: number, z: number): number {
  let maxY = -Infinity;
  for (const plane of blueprint.roof) {
    if (pointInPolygonXZ(x, z, plane.footprintPolygon)) {
      const y = evaluateRoofPlaneY(
        plane.ridgeOrAnchorPoint,
        plane.slopeDirection,
        plane.pitchDeg,
        x,
        z,
      );
      if (y > maxY) maxY = y;
    }
  }
  return maxY;
}

function assertGableOpeningsBelowRoof(blueprint: HouseBlueprint): void {
  for (const floor of blueprint.floors) {
    for (const wall of floor.walls) {
      if (!wall.extendsToRoof || wall.openings.length === 0) continue;
      const dx = wall.end[0] - wall.start[0];
      const dz = wall.end[1] - wall.start[1];
      const len = Math.hypot(dx, dz);
      const ux = dx / len;
      const uz = dz / len;

      for (const op of wall.openings) {
        const xLeft = wall.start[0] + ux * op.offsetAlongWall;
        const zLeft = wall.start[1] + uz * op.offsetAlongWall;
        const xRight = wall.start[0] + ux * (op.offsetAlongWall + op.width);
        const zRight = wall.start[1] + uz * (op.offsetAlongWall + op.width);
        const xMid = (xLeft + xRight) * 0.5;
        const zMid = (zLeft + zRight) * 0.5;

        const leftTopY = floor.elevationY + op.sillHeight + (op.leftTopHeight ?? op.height);
        const rightTopY = floor.elevationY + op.sillHeight + (op.rightTopHeight ?? op.height);
        const midTopY =
          op.topShape === 'gable_triangle'
            ? floor.elevationY + op.sillHeight + op.height + (op.topRiseHeight ?? 0)
            : (leftTopY + rightTopY) * 0.5;

        expect(
          maxRoofHeightAt(blueprint, xLeft, zLeft),
          `${blueprint.id} ${op.id} left jamb roof clearance`,
        ).toBeGreaterThan(leftTopY + 0.05);
        expect(
          maxRoofHeightAt(blueprint, xRight, zRight),
          `${blueprint.id} ${op.id} right jamb roof clearance`,
        ).toBeGreaterThan(rightTopY + 0.05);
        expect(
          maxRoofHeightAt(blueprint, xMid, zMid),
          `${blueprint.id} ${op.id} apex roof clearance`,
        ).toBeGreaterThan(midTopY + 0.05);
      }
    }
  }
}

const BASE_CUSTOM_PARAMS: CustomBuilderParams = {
  foundationType: 'pile_grillage',
  floors: 2,
  targetAreaM2: 120,
  roomsCount: 3,
  includeSauna: false,
  includeSecondLight: true,
  includeTerrace: true,
  wallSystem: 'insulated_gutex_200',
  roofStyle: 'gable',
  roofMaterial: 'metal_tile',
  facadeColor: 'cognac_cedar',
  roofColor: 'ral_7024_graphite',
  trimColor: 'graphite_ral7016',
  plotSotkas: 10,
  snappedCatalogId: null,
};

describe('Catalog Blueprints — 1:1 Iskoni Architectural Fidelity', () => {
  it('registers all 3 catalog houses and 4 street plots with canonical positions', () => {
    expect(CATALOG_BLUEPRINT_LIST).toHaveLength(3);
    expect(getCatalogBlueprint('begonia')).toBe(BEGONIA_BLUEPRINT);
    expect(getCatalogBlueprint('acacia')).toBe(ACACIA_BLUEPRINT);
    expect(getCatalogBlueprint('junko')).toBe(JUNKO_BLUEPRINT);
    expect(Object.keys(CATALOG_BLUEPRINTS)).toEqual(['begonia', 'acacia', 'junko']);

    expect(STREET_PLOTS).toHaveLength(4);
    expect(STREET_PLOTS[0]).toMatchObject({
      plotNumber: 1,
      houseId: 'begonia',
      position: [-21, 0, -15.5],
      rotationY: 0,
      lotSize: [18, 22],
    });
    expect(STREET_PLOTS[1]).toMatchObject({
      plotNumber: 2,
      houseId: 'acacia',
      position: [0, 0, -15.5],
      rotationY: 0,
      lotSize: [20, 24],
    });
    expect(STREET_PLOTS[2]).toMatchObject({
      plotNumber: 3,
      houseId: 'junko',
      position: [22, 0, -16.0],
      rotationY: 0,
      lotSize: [22, 26],
    });
    expect(STREET_PLOTS[3]).toMatchObject({
      plotNumber: 4,
      houseId: 'custom',
      position: [0, 0, 16.0],
      rotationY: Math.PI,
      lotSize: [20, 25],
    });
  });

  it('passes validateBlueprint with zero errors/warnings, CCW polygons, roof clearance & room bounds on all 3 catalog blueprints', () => {
    for (const bp of CATALOG_BLUEPRINT_LIST) {
      const result = validateBlueprint(bp);
      expect(result.errors, `${bp.id} errors: ${JSON.stringify(result.errors)}`).toEqual([]);
      expect(result.warnings, `${bp.id} warnings: ${JSON.stringify(result.warnings)}`).toEqual([]);
      expect(result.valid).toBe(true);
      assertAllPolygonsCCW(bp);
      assertFurnitureAndLabelsInsideRoomBounds(bp);
      assertGableOpeningsBelowRoof(bp);
    }
  });

  it('digitizes Begonia (76 m², 10.86 × 7.79 m, 1F, 5.7M RUB, ХИТ) 1:1', () => {
    const bp = BEGONIA_BLUEPRINT;
    expect(bp.badgeRu).toBe('ХИТ');
    expect(bp.baseWarmContourRub).toBe(5_700_000);
    expect(bp.specs.totalAreaM2).toBe(76);
    expect(bp.specs.footprintWidthM).toBeCloseTo(10.86, 2);
    expect(bp.specs.footprintDepthM).toBeCloseTo(7.79, 2);
    expect(bp.specs.floors).toBe(1);
    expect(bp.floors).toHaveLength(1);
    expect(bp.architecturalStyle).toMatchObject({
      cornerCapMode: 'white_plank',
      defaultCasingStyle: 'eared_dark',
      hasWhiteSoffits: true,
    });

    // Symmetrical front & rear porches (6.19 m² each)
    expect(bp.foundation.terraceFootprints).toHaveLength(2);
    const porches = bp.floors[0].rooms.filter((r) => r.kind === 'porch');
    expect(porches).toHaveLength(2);
    expect(porches[0].declaredAreaM2).toBeCloseTo(6.19, 2);
    expect(porches[1].declaredAreaM2).toBeCloseTo(6.19, 2);

    // Three vertical and two horizontal bars on elevations 01, 02 and 04.
    const windows = bp.floors[0].walls
      .flatMap((w) => w.openings)
      .filter((o) => o.kind === 'window');
    expect(windows).toHaveLength(5);
    for (const window of windows) expect(window.mullions).toEqual({ cols: 4, rows: 3 });

    // Exact rooms including living room declaredAreaM2: 38.22 / displayAreaM2: 28.22
    const f1Rooms = bp.floors[0].rooms;
    const living = f1Rooms.find((r) => r.kind === 'living');
    expect(living?.declaredAreaM2).toBeCloseTo(38.22, 2);
    expect(living?.displayAreaM2).toBeCloseTo(28.22, 2);
    expect(f1Rooms.filter((r) => r.kind === 'bedroom')).toHaveLength(2);
    expect(f1Rooms.find((r) => r.kind === 'kitchen')?.declaredAreaM2).toBeCloseTo(12.16, 2);
    expect(f1Rooms.find((r) => r.kind === 'vestibule')?.declaredAreaM2).toBeCloseTo(3.28, 2);
    expect(f1Rooms.find((r) => r.kind === 'bathroom')?.declaredAreaM2).toBeCloseTo(3.28, 2);
    expect(f1Rooms.find((r) => r.kind === 'hallway')?.declaredAreaM2).toBeCloseTo(5.45, 2);

    // Cross-gable porch roofs + main gable roof = 6 roof planes
    expect(bp.roof).toHaveLength(6);
    expect(bp.povPortals.length).toBeGreaterThanOrEqual(2);
  });

  it('digitizes Acacia (119 m², 9.80 × 6.80 m, 2F, Второй свет, L-terrace) 1:1', () => {
    const bp = ACACIA_BLUEPRINT;
    expect(bp.baseWarmContourRub).toBe(9_425_000);
    expect(bp.specs.totalAreaM2).toBe(119);
    expect(bp.specs.footprintWidthM).toBeCloseTo(9.8, 2);
    expect(bp.specs.footprintDepthM).toBeCloseTo(6.8, 2);
    expect(bp.specs.overallWidthM).toBeCloseTo(12.15, 2);
    expect(bp.specs.overallDepthM).toBeCloseTo(9.15, 2);
    expect(bp.specs.floors).toBe(2);
    expect(bp.specs.hasSecondLight).toBe(true);
    expect(bp.architecturalStyle).toMatchObject({
      cornerCapMode: 'exposed_timber',
      defaultCasingStyle: 'minimal_modern',
      hasGableBrackets: true,
      hasChimney: true,
      hasWhiteSoffits: false,
    });

    // Floor 1 features: Loggia 4.5, Porch 4.5, L-terrace 20.6, U-staircase, fireplace
    const f1 = bp.floors[0];
    expect(f1.rooms.find((r) => r.kind === 'loggia')?.declaredAreaM2).toBeCloseTo(4.5, 1);
    expect(f1.rooms.find((r) => r.kind === 'porch')?.declaredAreaM2).toBeCloseTo(4.5, 1);
    expect(f1.rooms.find((r) => r.kind === 'terrace')?.declaredAreaM2).toBeCloseTo(20.6, 1);
    expect(f1.stairs.some((s) => s.kind === 'u_shaped')).toBe(true);
    expect(
      f1.rooms.some((r) => r.furniture.some((item) => item.kind === 'fireplace')),
    ).toBe(true);

    // Floor 2 features: Second Light + stairwell voidCutouts, interior gallery railing, gable cathedral glazing
    const f2 = bp.floors[1];
    expect(f2.voidCutouts?.length).toBe(2);
    expect(f2.railings.some((r) => r.isInterior === true)).toBe(true);
    expect(f2.rooms.some((r) => r.kind === 'second_light')).toBe(true);

    const f2BayOpenings = f2.walls.flatMap((w) => w.openings);
    expect(f2BayOpenings.some((o) => o.topShape === 'gable_triangle')).toBe(true);
    expect(f2BayOpenings.some((o) => o.topShape === 'trapezoid_left')).toBe(true);
    expect(f2BayOpenings.some((o) => o.topShape === 'trapezoid_right')).toBe(true);

    // 1-story flanking canopies marked belongsToFloorLayer: 1
    expect(bp.roof.filter((p) => p.belongsToFloorLayer === 1)).toHaveLength(2);
  });

  it('digitizes Junko (180 m², 9.67 × 11.38 m, 2F, built-in sauna, trapezoidal gables) 1:1', () => {
    const bp = JUNKO_BLUEPRINT;
    expect(bp.baseWarmContourRub).toBe(11_700_000);
    expect(bp.specs.totalAreaM2).toBe(180);
    expect(bp.specs.footprintWidthM).toBeCloseTo(9.67, 2);
    expect(bp.specs.footprintDepthM).toBeCloseTo(11.38, 2);
    expect(bp.specs.overallWidthM).toBeCloseTo(12.61, 2);
    expect(bp.specs.floors).toBe(2);
    expect(bp.specs.hasSauna).toBe(true);
    expect(bp.architecturalStyle).toMatchObject({
      cornerCapMode: 'white_plank',
      hasGableBrackets: true,
      hasWhiteSoffits: true,
    });

    // Rear 1-story sauna block (Парная 7.5 + Моечная 8.4) + Right covered terrace 13.0
    const f1 = bp.floors[0];
    const sauna = f1.rooms.find((r) => r.kind === 'sauna');
    expect(sauna?.declaredAreaM2).toBeCloseTo(7.5, 1);
    expect(sauna?.furniture.some((f) => f.kind === 'sauna_bench')).toBe(true);
    expect(sauna?.furniture.some((f) => f.kind === 'sauna_stove')).toBe(true);
    expect(f1.rooms.find((r) => r.kind === 'washroom')?.declaredAreaM2).toBeCloseTo(8.4, 1);
    expect(f1.rooms.find((r) => r.kind === 'terrace')?.declaredAreaM2).toBeCloseTo(13.0, 1);
    expect(f1.rooms.find((r) => r.kind === 'boiler')?.declaredAreaM2).toBeCloseTo(6.0, 1);

    // Floor 2 rooms: 3 bedrooms (12.0, 15.8, 21.1), Bath 6.0, Wardrobe 6.0, Hall 7.0
    const f2 = bp.floors[1];
    expect(f2.rooms.filter((r) => r.kind === 'bedroom')).toHaveLength(3);
    expect(f2.rooms.find((r) => r.kind === 'wardrobe')?.declaredAreaM2).toBeCloseTo(6.0, 1);
    expect(f2.rooms.some((r) => Math.abs(r.declaredAreaM2 - 21.1) < 0.05)).toBe(true);

    // Signature trapezoidal 2F gable windows on both front and rear gables
    const f2Trapezoids = f2.walls
      .flatMap((w) => w.openings)
      .filter((o) => o.topShape === 'trapezoid_left' || o.topShape === 'trapezoid_right');
    expect(f2Trapezoids).toHaveLength(4);
    for (const trap of f2Trapezoids) {
      expect(trap.leftTopHeight).toBeDefined();
      expect(trap.rightTopHeight).toBeDefined();
      expect(trap.leftTopHeight).not.toBe(trap.rightTopHeight);
    }

    // 1-story annex roofs (sauna wing + rear porch + front porch + side terrace) belong to floor layer 1
    expect(bp.roof.filter((p) => p.belongsToFloorLayer === 1).length).toBeGreaterThanOrEqual(5);
  });

  it('matches cross-gable roof valley equations to < 1mm and eliminates co-layer roof overlaps across all catalog & custom houses', () => {
    const getPlane = (bp: HouseBlueprint, id: string) => {
      const plane = bp.roof.find((p) => p.id === id);
      expect(plane, `Missing roof plane ${id}`).toBeDefined();
      return plane!;
    };

    const evalY = (bp: HouseBlueprint, id: string, x: number, z: number) => {
      const p = getPlane(bp, id);
      return evaluateRoofPlaneY(p.ridgeOrAnchorPoint, p.slopeDirection, p.pitchDeg, x, z);
    };

    // 1. Acacia valley: (0, 0.0001) -> (±2.30, 2.48) with flush level eave & matching 0.24m thickness
    const acaciaMainFront = getPlane(ACACIA_BLUEPRINT, 'acacia-roof-main-front');
    const acaciaBayLeft = getPlane(ACACIA_BLUEPRINT, 'acacia-roof-bay-left');
    const acaciaBayRight = getPlane(ACACIA_BLUEPRINT, 'acacia-roof-bay-right');
    expect(acaciaMainFront.thickness).toBeCloseTo(0.24, 4);
    expect(acaciaBayLeft.thickness).toBeCloseTo(0.24, 4);
    expect(acaciaBayRight.thickness).toBeCloseTo(0.24, 4);
    expect(pointInPolygonXZ(0, 1.5, acaciaMainFront.footprintPolygon)).toBe(false);
    expect(pointInPolygonXZ(-1.2, 2.0, acaciaMainFront.footprintPolygon)).toBe(false);
    expect(pointInPolygonXZ(1.2, 2.0, acaciaMainFront.footprintPolygon)).toBe(false);
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const xL = -2.3 * t;
      const xR = 2.3 * t;
      const z = 0.0001 + (2.48 - 0.0001) * t;
      expect(
        Math.abs(evalY(ACACIA_BLUEPRINT, 'acacia-roof-main-front', xL, z) - evalY(ACACIA_BLUEPRINT, 'acacia-roof-bay-left', xL, z)),
      ).toBeLessThan(0.001);
      expect(
        Math.abs(evalY(ACACIA_BLUEPRINT, 'acacia-roof-main-front', xR, z) - evalY(ACACIA_BLUEPRINT, 'acacia-roof-bay-right', xR, z)),
      ).toBeLessThan(0.001);
    }

    // 2. Begonia front & rear porch valleys: (0, ±2.2553) -> (±2.2897, ±4.545)
    const begMainFront = getPlane(BEGONIA_BLUEPRINT, 'begonia-roof-main-front');
    const begMainRear = getPlane(BEGONIA_BLUEPRINT, 'begonia-roof-main-rear');
    expect(pointInPolygonXZ(0, 4.0, begMainFront.footprintPolygon)).toBe(false);
    expect(pointInPolygonXZ(0, -4.0, begMainRear.footprintPolygon)).toBe(false);
    for (const t of [0, 0.5, 1]) {
      const xL = -2.2897 * t;
      const xR = 2.2897 * t;
      const zF = 2.2553 + (4.545 - 2.2553) * t;
      expect(
        Math.abs(evalY(BEGONIA_BLUEPRINT, 'begonia-roof-main-front', xL, zF) - evalY(BEGONIA_BLUEPRINT, 'begonia-roof-porch-front-left', xL, zF)),
      ).toBeLessThan(0.001);
      expect(
        Math.abs(evalY(BEGONIA_BLUEPRINT, 'begonia-roof-main-rear', xR, -zF) - evalY(BEGONIA_BLUEPRINT, 'begonia-roof-porch-rear-right', xR, -zF)),
      ).toBeLessThan(0.001);
    }

    // 3. Junko rear sauna wing valley: (0.25, -4.3987) -> (-1.7069 / 2.2069, -6.25)
    const junkoSaunaRoof = getPlane(JUNKO_BLUEPRINT, 'junko-roof-sauna-wing');
    expect(pointInPolygonXZ(0.25, -5.8, junkoSaunaRoof.footprintPolygon)).toBe(false);
    for (const t of [0, 0.5, 1]) {
      const xL = 0.25 + (-1.7069 - 0.25) * t;
      const xR = 0.25 + (2.2069 - 0.25) * t;
      const z = -4.3987 + (-6.25 - -4.3987) * t;
      expect(
        Math.abs(evalY(JUNKO_BLUEPRINT, 'junko-roof-sauna-wing', xL, z) - evalY(JUNKO_BLUEPRINT, 'junko-roof-porch-rear-left', xL, z)),
      ).toBeLessThan(0.001);
      expect(
        Math.abs(evalY(JUNKO_BLUEPRINT, 'junko-roof-sauna-wing', xR, z) - evalY(JUNKO_BLUEPRINT, 'junko-roof-porch-rear-right', xR, z)),
      ).toBeLessThan(0.001);
    }

    // 4. Verify zero co-layer interior XZ overlaps across all 3 catalog houses + 1F/2F custom roofs
    const blueprintsToAudit: HouseBlueprint[] = [
      ...CATALOG_BLUEPRINT_LIST,
      generateCustomBlueprint({ ...BASE_CUSTOM_PARAMS, floors: 1, roofStyle: 'gable' }),
      generateCustomBlueprint({ ...BASE_CUSTOM_PARAMS, floors: 1, roofStyle: 'hip' }),
      generateCustomBlueprint({ ...BASE_CUSTOM_PARAMS, floors: 1, roofStyle: 'shed' }),
      generateCustomBlueprint({ ...BASE_CUSTOM_PARAMS, floors: 2, roofStyle: 'gable' }),
      generateCustomBlueprint({ ...BASE_CUSTOM_PARAMS, floors: 2, roofStyle: 'hip' }),
    ];

    const pointStrictlyInside = (x: number, z: number, poly: readonly (readonly [number, number])[]) => {
      if (!pointInPolygonXZ(x, z, poly)) return false;
      // Exclude points within 5cm of polygon edges (shared ridge/valley seams)
      for (let i = 0; i < poly.length; i++) {
        const a = poly[i]!;
        const b = poly[(i + 1) % poly.length]!;
        const vx = b[0] - a[0];
        const vz = b[1] - a[1];
        const lenSq = vx * vx + vz * vz;
        const proj = lenSq > 1e-8 ? Math.max(0, Math.min(1, ((x - a[0]) * vx + (z - a[1]) * vz) / lenSq)) : 0;
        if (Math.hypot(x - (a[0] + proj * vx), z - (a[1] + proj * vz)) < 0.05) {
          return false;
        }
      }
      return true;
    };

    for (const bp of blueprintsToAudit) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const p of bp.roof) {
        for (const [x, z] of p.footprintPolygon) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (z < minZ) minZ = z;
          if (z > maxZ) maxZ = z;
        }
      }

      for (let x = minX + 0.17; x < maxX; x += 0.35) {
        for (let z = minZ + 0.17; z < maxZ; z += 0.35) {
          const hitPlanes = bp.roof.filter((p) => pointStrictlyInside(x, z, p.footprintPolygon));
          for (let i = 0; i < hitPlanes.length; i++) {
            for (let j = i + 1; j < hitPlanes.length; j++) {
              const a = hitPlanes[i]!;
              const b = hitPlanes[j]!;
              const layerA = a.belongsToFloorLayer ?? 2;
              const layerB = b.belongsToFloorLayer ?? 2;
              const yA = evaluateRoofPlaneY(a.ridgeOrAnchorPoint, a.slopeDirection, a.pitchDeg, x, z);
              const yB = evaluateRoofPlaneY(b.ridgeOrAnchorPoint, b.slopeDirection, b.pitchDeg, x, z);
              // Same-layer roof planes must NEVER overlap in XZ, and cross-layer roofs must stay vertically separated (> 0.25m)
              expect(
                layerA === layerB,
                `${bp.id}: same-layer roof overlap between ${a.id} and ${b.id} at (${x.toFixed(2)}, ${z.toFixed(2)})`,
              ).toBe(false);
              expect(
                Math.abs(yA - yB),
                `${bp.id}: 3D roof collision between ${a.id} and ${b.id} at (${x.toFixed(2)}, ${z.toFixed(2)})`,
              ).toBeGreaterThan(0.25);
            }
          }
        }
      }
    }
  });

  it('catches invalid wall/opening/polygon blueprints in validateBlueprint', () => {
    const broken: HouseBlueprint = {
      ...BEGONIA_BLUEPRINT,
      floors: [
        {
          ...BEGONIA_BLUEPRINT.floors[0],
          walls: [
            {
              id: 'too-short',
              start: [0, 0],
              end: [0.05, 0],
              role: 'partition',
              openings: [
                {
                  id: 'oob-opening',
                  kind: 'window',
                  offsetAlongWall: 0.02,
                  width: 1.2,
                  height: 1.2,
                  sillHeight: 0.9,
                },
              ],
            },
          ],
        },
      ],
    };

    const result = validateBlueprint(broken);
    expect(result.valid).toBe(false);
    expect(result.errors.some((e) => e.code === 'WALL_TOO_SHORT')).toBe(true);
    expect(result.errors.some((e) => e.code === 'TOO_FEW_WALLS')).toBe(true);
  });
});

describe('Plot #4 Parametric Generator, Plot Fit Analysis & Smart-Match', () => {
  it('overlays user material/color/foundation choices when snappedCatalogId is set', () => {
    const snapped = generateCustomBlueprint({
      ...BASE_CUSTOM_PARAMS,
      snappedCatalogId: 'acacia',
      wallSystem: 'clt_thermo_220',
      foundationType: 'monolith_slab',
      facadeColor: 'scandi_graphite',
      roofColor: 'ral_9005_black',
      trimColor: 'white_ral9003',
      roofMaterial: 'standing_seam',
      plotSotkas: 12,
    });

    expect(snapped.id).toBe('acacia');
    expect(snapped.isCatalogProject).toBe(true);
    expect(snapped.baseWarmContourRub).toBe(9_425_000);
    expect(snapped.defaultConfig).toEqual({
      wallSystem: 'clt_thermo_220',
      facadeColor: 'scandi_graphite',
      roofColor: 'ral_9005_black',
      trimColor: 'white_ral9003',
      roofMaterial: 'standing_seam',
      foundationType: 'monolith_slab',
    });
    expect(snapped.foundation.defaultType).toBe('monolith_slab');
    expect(snapped.architecturalStyle.cornerCapMode).toBe('seamless_clt');
    expect(snapped.plotLotSizeSotkas).toBe(12);
    expect(validateBlueprint(snapped).valid).toBe(true);
  });

  it('fuzz-tests generateCustomBlueprint across full Cartesian parameter matrix with zero validation errors', () => {
    const areas = [60, 125, 240];
    let testedCount = 0;

    for (const floors of [1, 2] as const) {
      for (const roofStyle of CUSTOM_ROOF_STYLES) {
        for (const roomsCount of CUSTOM_ROOMS_COUNTS) {
          for (const area of areas) {
            for (const includeSauna of [false, true]) {
              for (const includeTerrace of [false, true]) {
                const secondLightOptions = floors === 2 ? [false, true] : [false];
                for (const includeSecondLight of secondLightOptions) {
                  const params: CustomBuilderParams = {
                    ...BASE_CUSTOM_PARAMS,
                    floors,
                    targetAreaM2: area,
                    roomsCount,
                    roofStyle,
                    includeSauna,
                    includeTerrace,
                    includeSecondLight,
                    wallSystem: testedCount % 3 === 0 ? 'clt_thermo_220' : 'siberian_cedar_200',
                    foundationType:
                      testedCount % 3 === 0
                        ? 'monolith_slab'
                        : testedCount % 3 === 1
                          ? 'strip'
                          : 'pile_grillage',
                  };

                  const bp = generateCustomBlueprint(params);
                  const validation = validateBlueprint(bp);
                  expect(
                    validation.errors,
                    `Failed for ${JSON.stringify({ floors, area, roomsCount, roofStyle, includeSauna, includeTerrace, includeSecondLight })}: ${JSON.stringify(validation.errors)}`,
                  ).toEqual([]);
                  expect(validation.valid).toBe(true);
                  assertAllPolygonsCCW(bp);
                  assertFurnitureAndLabelsInsideRoomBounds(bp);

                  expect(bp.floors).toHaveLength(floors);
                  expect(bp.specs.bedrooms).toBe(roomsCount);

                  const allRooms = bp.floors.flatMap((f) => f.rooms);
                  expect(allRooms.filter((r) => r.kind === 'bedroom')).toHaveLength(roomsCount);
                  expect(allRooms.some((r) => r.kind === 'sauna')).toBe(includeSauna);
                  if (includeSauna) {
                    const saunaRoom = allRooms.find((r) => r.kind === 'sauna');
                    expect(saunaRoom?.furniture.some((item) => item.kind === 'sauna_bench')).toBe(
                      true,
                    );
                  }
                  expect(allRooms.some((r) => r.kind === 'terrace')).toBe(includeTerrace);

                  if (includeSecondLight) {
                    expect(bp.floors[1].voidCutouts?.length).toBeGreaterThanOrEqual(2);
                    expect(bp.floors[1].railings.some((r) => r.isInterior === true)).toBe(true);
                    expect(allRooms.some((r) => r.kind === 'second_light')).toBe(true);
                  }

                  if (roofStyle === 'gable') {
                    expect(bp.roof.length).toBe(3);
                  } else if (roofStyle === 'hip') {
                    expect(bp.roof.length).toBe(5);
                  } else {
                    expect(bp.roof.length).toBe(2);
                  }

                  testedCount += 1;
                }
              }
            }
          }
        }
      }
    }

    expect(testedCount).toBe(432);
  });

  it('computes accurate SNiP setback compliance and yard area across all sotka presets', () => {
    for (const sotkas of PLOT_SOTKAS_PRESETS) {
      const [expectedW, expectedD] = PLOT_DIMENSIONS_BY_SOTKAS[sotkas];
      expect(expectedW * expectedD).toBe(sotkas * 100);

      const analysis = analyzePlotFit({
        ...BASE_CUSTOM_PARAMS,
        plotSotkas: sotkas,
        targetAreaM2: 120,
      });

      expect(analysis.lotWidthM).toBe(expectedW);
      expect(analysis.lotDepthM).toBe(expectedD);
      expect(analysis.areaSotkas).toBe(sotkas);
      expect(analysis.setbackStreetM).toBe(5);
      expect(analysis.setbackSideM).toBe(3);
      expect(analysis.fitsWithinSnipSetbacks).toBe(true);
      expect(analysis.remainingFreeAreaM2).toBeGreaterThan(0);
      expect(analysis.remainingFreeAreaM2).toBeLessThan(expectedW * expectedD);
    }

    // A wide 1-story 240 m² house on a tight 6-sotka (20×30 m, max buildable width 14 m) fails SNiP setbacks
    const tightFit = analyzePlotFit({
      ...BASE_CUSTOM_PARAMS,
      floors: 1,
      targetAreaM2: 240,
      roomsCount: 5,
      includeTerrace: true,
      plotSotkas: 6,
    });
    expect(tightFit.lotWidthM).toBe(20);
    expect(tightFit.houseWidthM).toBeGreaterThan(14);
    expect(tightFit.fitsWithinSnipSetbacks).toBe(false);
  });

  it('ranks Smart-Match catalog projects accurately for Begonia, Acacia, and Junko profiles', () => {
    // Begonia profile
    const begoniaBest = getBestCatalogMatch({
      ...BASE_CUSTOM_PARAMS,
      floors: 1,
      targetAreaM2: 78,
      roomsCount: 2,
      includeSauna: false,
      includeSecondLight: false,
    });
    expect(begoniaBest.projectId).toBe('begonia');
    expect(begoniaBest.similarityPercent).toBeGreaterThanOrEqual(95);
    expect(begoniaBest.reasonRu).toContain('1 этаж');

    // Acacia profile
    const acaciaBest = getBestCatalogMatch({
      ...BASE_CUSTOM_PARAMS,
      floors: 2,
      targetAreaM2: 120,
      roomsCount: 3,
      includeSauna: false,
      includeSecondLight: true,
    });
    expect(acaciaBest.projectId).toBe('acacia');
    expect(acaciaBest.similarityPercent).toBeGreaterThanOrEqual(95);
    expect(acaciaBest.reasonRu).toContain('второй свет');

    // Junko profile
    const junkoMatches = findCatalogMatches({
      ...BASE_CUSTOM_PARAMS,
      floors: 2,
      targetAreaM2: 180,
      roomsCount: 4,
      includeSauna: true,
      includeSecondLight: false,
    });
    expect(junkoMatches).toHaveLength(3);
    expect(junkoMatches[0].projectId).toBe('junko');
    expect(junkoMatches[0].similarityPercent).toBe(100);
    expect(junkoMatches[0].areaDeltaM2).toBe(0);
    expect(junkoMatches[0].reasonRu).toContain('баня');
    // Strictly sorted descending by similarityPercent
    expect(junkoMatches[0].similarityPercent).toBeGreaterThanOrEqual(
      junkoMatches[1].similarityPercent,
    );
    expect(junkoMatches[1].similarityPercent).toBeGreaterThanOrEqual(
      junkoMatches[2].similarityPercent,
    );
  });
});
