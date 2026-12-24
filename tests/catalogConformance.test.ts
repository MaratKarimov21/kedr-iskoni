import { describe, expect, it } from 'vitest';
import type {
  FloorSpec,
  FurnitureSlotSpec,
  HouseBlueprint,
  OpeningSpec,
  StairSpec,
  Vec2,
  WallSpec,
} from '../src/contracts';
import {
  ACACIA_BLUEPRINT,
  BEGONIA_BLUEPRINT,
  CATALOG_BLUEPRINT_LIST,
  JUNKO_BLUEPRINT,
  evaluateRoofPlaneY,
  polygonAreaXZ,
  validateBlueprint,
} from '../src/domain/blueprints';

function bboxXZ(points: readonly Vec2[]): {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  width: number;
  depth: number;
} {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of points) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return {
    minX,
    maxX,
    minZ,
    maxZ,
    width: maxX - minX,
    depth: maxZ - minZ,
  };
}

function getWall(floor: FloorSpec, id: string): WallSpec {
  const wall = floor.walls.find((w) => w.id === id);
  expect(wall, `Missing wall "${id}" on floor ${floor.level}`).toBeDefined();
  return wall!;
}

function getOpening(wall: WallSpec, id: string): OpeningSpec {
  const op = wall.openings.find((o) => o.id === id);
  expect(op, `Missing opening "${id}" on wall "${wall.id}"`).toBeDefined();
  return op!;
}

/** Projects an opening onto world XZ endpoints `[startXZ, endXZ]`. */
function openingWorldSpan(wall: WallSpec, opening: OpeningSpec): {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  centerX: number;
  centerZ: number;
} {
  const dx = wall.end[0] - wall.start[0];
  const dz = wall.end[1] - wall.start[1];
  const len = Math.hypot(dx, dz);
  const ux = dx / len;
  const uz = dz / len;
  const x0 = wall.start[0] + ux * opening.offsetAlongWall;
  const z0 = wall.start[1] + uz * opening.offsetAlongWall;
  const x1 = wall.start[0] + ux * (opening.offsetAlongWall + opening.width);
  const z1 = wall.start[1] + uz * (opening.offsetAlongWall + opening.width);
  return {
    minX: Math.min(x0, x1),
    maxX: Math.max(x0, x1),
    minZ: Math.min(z0, z1),
    maxZ: Math.max(z0, z1),
    centerX: (x0 + x1) * 0.5,
    centerZ: (z0 + z1) * 0.5,
  };
}

/**
 * Computes world-space XZ footprint of a U-shaped staircase per `StairSpec.origin` contract
 * ("entry of first flight", matching `interiorStairMesher.ts`):
 * `fwd = [sinR, cosR]`, `right = [-cosR, sinR]`, `lat = right * turnSign`,
 * Flight 1 spans `u ∈ [-flightW/2, +flightW/2]`, Flight 2 spans `u ∈ [totalW - 1.5*flightW, totalW - 0.5*flightW]`.
 */
function computeUStairWorldBounds(stair: StairSpec): {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  flight1SpanX: readonly [number, number];
  flight2SpanX: readonly [number, number];
} {
  const cosR = Math.cos(stair.rotationY);
  const sinR = Math.sin(stair.rotationY);
  const fwd: Vec2 = [sinR, cosR];
  const turnSign = stair.turnDirection === 'left' ? -1 : 1;
  const lat: Vec2 = [-cosR * turnSign, sinR * turnSign];
  const uMin = -stair.flightWidth * 0.5;
  const uMax = stair.totalWidth - stair.flightWidth * 0.5;
  const toWorld = (u: number, v: number): Vec2 => [
    stair.origin[0] + lat[0] * u + fwd[0] * v,
    stair.origin[1] + lat[1] * u + fwd[1] * v,
  ];
  const corners = [
    toWorld(uMin, 0),
    toWorld(uMax, 0),
    toWorld(uMax, stair.totalDepth),
    toWorld(uMin, stair.totalDepth),
  ];
  const bb = bboxXZ(corners);

  const f1a = toWorld(uMin, 0)[0];
  const f1b = toWorld(stair.flightWidth * 0.5, 0)[0];
  const f2a = toWorld(uMax - stair.flightWidth, 0)[0];
  const f2b = toWorld(uMax, 0)[0];

  return {
    minX: bb.minX,
    maxX: bb.maxX,
    minZ: bb.minZ,
    maxZ: bb.maxZ,
    flight1SpanX: [Math.min(f1a, f1b), Math.max(f1a, f1b)],
    flight2SpanX: [Math.min(f2a, f2b), Math.max(f2a, f2b)],
  };
}

/** Computes world XZ coordinates of a furniture item's back counter (`local -Z`) and L-wing (`local -X`). */
function computeFurnitureOrientedAxes(slot: FurnitureSlotSpec): {
  corners: readonly Vec2[];
  backDirWorld: Vec2;
  leftWingDirWorld: Vec2;
} {
  const [w, d] = slot.size ?? [1, 1];
  const cosR = Math.cos(slot.rotationY);
  const sinR = Math.sin(slot.rotationY);
  const ax: Vec2 = [cosR, -sinR];
  const az: Vec2 = [sinR, cosR];
  const toWorld = (lx: number, lz: number): Vec2 => [
    slot.position[0] + ax[0] * lx + az[0] * lz,
    slot.position[1] + ax[1] * lx + az[1] * lz,
  ];
  return {
    corners: [
      toWorld(-w * 0.5, -d * 0.5),
      toWorld(w * 0.5, -d * 0.5),
      toWorld(w * 0.5, d * 0.5),
      toWorld(-w * 0.5, d * 0.5),
    ],
    backDirWorld: [-az[0], -az[1]],
    leftWingDirWorld: [-ax[0], -ax[1]],
  };
}

describe('Catalog Conformance — Cross-Project Reference Invariants', () => {
  it('matches main heated footprint dimensions to ±0.02 m per AGENTS.md across all 3 catalog houses', () => {
    for (const bp of CATALOG_BLUEPRINT_LIST) {
      const validation = validateBlueprint(bp);
      expect(validation.valid, `${bp.id} validation failed`).toBe(true);
      expect(validation.errors).toEqual([]);
      expect(validation.warnings).toEqual([]);

      const mainBox = bboxXZ(bp.foundation.mainFootprint);
      expect(Math.abs(mainBox.width - bp.specs.footprintWidthM)).toBeLessThanOrEqual(0.02);
      expect(Math.abs(mainBox.depth - bp.specs.footprintDepthM)).toBeLessThanOrEqual(0.02);

      const allFootprintPts: Vec2[] = [
        ...bp.foundation.mainFootprint,
        ...bp.foundation.terraceFootprints.flatMap((t) => t.polygon),
      ];
      const overallBox = bboxXZ(allFootprintPts);
      expect(Math.abs(overallBox.width - bp.specs.overallWidthM)).toBeLessThanOrEqual(0.02);
      expect(Math.abs(overallBox.depth - bp.specs.overallDepthM)).toBeLessThanOrEqual(0.02);
    }
  });

  it('keeps every catalog room geometric area tightly aligned with declared/display plan area (<= 16%)', () => {
    for (const bp of CATALOG_BLUEPRINT_LIST) {
      for (const floor of bp.floors) {
        for (const room of floor.rooms) {
          if (room.kind === 'second_light') continue;
          const geomArea = polygonAreaXZ(room.polygon);
          const targetArea = room.displayAreaM2 ?? room.declaredAreaM2;
          const relDiff = Math.abs(geomArea - targetArea) / targetArea;
          expect(
            relDiff,
            `${bp.id} F${floor.level} "${room.id}" geom=${geomArea.toFixed(2)}m² vs target=${targetArea}m²`,
          ).toBeLessThanOrEqual(0.16);
        }
      }
    }
  });

  it('places every 2-story U-staircase strictly inside stairwell walls & F2 voidCutout without guard blocking Flight 2', () => {
    const cases: readonly {
      bp: HouseBlueprint;
      stairId: string;
      wallLeftX: number;
      wallRightX: number;
      wallRearZ: number;
      guardId: string;
    }[] = [
      {
        bp: ACACIA_BLUEPRINT,
        stairId: 'acacia-stair-u',
        wallLeftX: -1.75,
        wallRightX: 0,
        wallRearZ: -3.3,
        guardId: 'acacia-f2-stairwell-guard',
      },
      {
        bp: JUNKO_BLUEPRINT,
        stairId: 'junko-stair-u',
        wallLeftX: -1.62,
        wallRightX: 0.65,
        wallRearZ: -2.87,
        guardId: 'junko-f2-stairwell-guard',
      },
    ];

    for (const c of cases) {
      const f1 = c.bp.floors[0]!;
      const f2 = c.bp.floors[1]!;
      const stair = f1.stairs.find((s) => s.id === c.stairId)!;
      expect(stair).toBeDefined();

      const bounds = computeUStairWorldBounds(stair);
      // Strictly inside clear wall faces (exterior/load-bearing half-thickness 0.10m, partition 0.07m)
      expect(bounds.minX, `${c.bp.id} stair left wall clearance`).toBeGreaterThanOrEqual(
        c.wallLeftX + 0.1,
      );
      expect(bounds.maxX, `${c.bp.id} stair right wall clearance`).toBeLessThanOrEqual(
        c.wallRightX - 0.07,
      );
      expect(bounds.minZ, `${c.bp.id} stair rear wall clearance`).toBeGreaterThanOrEqual(
        c.wallRearZ + 0.1,
      );

      // Strictly inside one of Floor 2's voidCutouts
      const stairVoid = (f2.voidCutouts ?? []).find((cutout) => {
        const vb = bboxXZ(cutout);
        return (
          bounds.minX >= vb.minX - 0.01 &&
          bounds.maxX <= vb.maxX + 0.01 &&
          bounds.minZ >= vb.minZ - 0.01 &&
          bounds.maxZ <= vb.maxZ + 0.01
        );
      });
      expect(stairVoid, `${c.bp.id} stair not enclosed by F2 voidCutouts`).toBeDefined();

      // F2 stairwell guard rail must guard lower Flight 1 (-X), NOT block upper Flight 2 arrival (+X)
      const guard = f2.railings.find((r) => r.id === c.guardId)!;
      expect(guard).toBeDefined();
      const guardMinX = Math.min(guard.start[0], guard.end[0]);
      const guardMaxX = Math.max(guard.start[0], guard.end[0]);
      // Must cover lower Flight 1 zone and must NOT intrude into upper Flight 2 arrival path
      expect(guardMinX).toBeLessThan(bounds.flight1SpanX[1] - 0.3);
      expect(guardMaxX).toBeLessThanOrEqual(bounds.flight2SpanX[0] + 0.05);
    }
  });
});

describe('Begonia 1:1 Reference Conformance (begoniya/plan_01 & facade_01..04)', () => {
  const f1 = BEGONIA_BLUEPRINT.floors[0]!;

  it('omits the non-existent front bathroom window and matches front/rear/side opening topology', () => {
    const frontWall = getWall(f1, 'begonia-f1-wall-front');
    expect(frontWall.openings.map((o) => o.id)).toEqual([
      'begonia-win-bed-left',
      'begonia-door-front',
      'begonia-win-bed-right',
    ]);

    const rightWall = getWall(f1, 'begonia-f1-wall-right');
    expect(rightWall.openings).toHaveLength(0);

    const leftWall = getWall(f1, 'begonia-f1-wall-left');
    expect(leftWall.openings).toHaveLength(1);
    const livingLeftWin = openingWorldSpan(leftWall, leftWall.openings[0]!);
    // Centered in rear living half Z ∈ [-3.795, 0] (midpoint -1.8975)
    expect(livingLeftWin.centerZ).toBeCloseTo(-1.9, 1);

    const rearWall = getWall(f1, 'begonia-f1-wall-rear');
    const rearPatio = openingWorldSpan(rearWall, getOpening(rearWall, 'begonia-door-rear-patio'));
    expect(rearPatio.centerX).toBeCloseTo(0, 2);
    expect(rearPatio.maxX - rearPatio.minX).toBeCloseTo(1.7, 2);
  });

  it('aligns Tambur-Hall passage with Spine arch, sets Tambur wall to Z=1.70m, and gives center wall pererub', () => {
    const spine = getWall(f1, 'begonia-f1-wall-spine');
    const tamburTop = getWall(f1, 'begonia-f1-wall-tambur-top');
    const tamburBath = getWall(f1, 'begonia-f1-wall-tambur-bath');

    expect(tamburTop.start[1]).toBeCloseTo(1.7, 2);
    expect(tamburTop.end[1]).toBeCloseTo(1.7, 2);
    expect(tamburBath.role).toBe('load_bearing');
    expect(tamburBath.pererubEnd).toBe(true);

    const spineArch = openingWorldSpan(spine, getOpening(spine, 'begonia-arch-hall-living'));
    const tamburArch = openingWorldSpan(tamburTop, getOpening(tamburTop, 'begonia-door-tambur-hall'));
    expect(getOpening(tamburTop, 'begonia-door-tambur-hall').kind).toBe('arch');
    expect(Math.abs(spineArch.minX - tamburArch.minX)).toBeLessThan(0.02);
    expect(Math.abs(spineArch.maxX - tamburArch.maxX)).toBeLessThan(0.02);
  });

  it('places Begonia L-kitchen against rear (-Z) and right (+X) walls strictly inside kitchen bounds', () => {
    const kitchen = f1.rooms.find((r) => r.id === 'begonia-kitchen')!;
    const unit = kitchen.furniture.find((item) => item.id === 'begonia-kitchen-unit')!;
    const { corners, backDirWorld } = computeFurnitureOrientedAxes(unit);
    const kb = bboxXZ(kitchen.polygon);
    const ub = bboxXZ(corners);

    // Primary run hugs rear (-Z) exterior wall; right edge approaches +X solid wall for L-return
    expect(backDirWorld[1]).toBeCloseTo(-1, 3);
    expect(ub.minX).toBeGreaterThanOrEqual(kb.minX);
    expect(ub.maxX).toBeLessThanOrEqual(kb.maxX);
    expect(ub.maxX).toBeGreaterThan(5.1);
    expect(ub.minZ).toBeGreaterThanOrEqual(kb.minZ);
    expect(ub.minZ).toBeLessThan(-3.55);
    expect(ub.maxZ).toBeLessThanOrEqual(kb.maxZ);
  });
});

describe('Acacia 1:1 Reference Conformance (akatsiya/plan_01..02 & facade_01..04)', () => {
  const f1 = ACACIA_BLUEPRINT.floors[0]!;
  const f2 = ACACIA_BLUEPRINT.floors[1]!;

  it('matches labeled room area sum = 119.0 m² (80.6 F1 + 38.4 F2) per projects.json', () => {
    const sumF1 = f1.rooms.reduce((acc, r) => acc + r.declaredAreaM2, 0);
    const sumF2 = f2.rooms.reduce((acc, r) => acc + r.declaredAreaM2, 0);
    expect(sumF1).toBeCloseTo(80.6, 1);
    expect(sumF2).toBeCloseTo(38.4, 1);
    expect(sumF1 + sumF2).toBeCloseTo(119.0, 1);
  });

  it('vertically aligns both side gable F1/F2 windows under main ridge Z=-0.75m (facade_01 & facade_03)', () => {
    const f1Left = getWall(f1, 'acacia-f1-wall-left');
    const f2Left = getWall(f2, 'acacia-f2-wall-left');
    const f1Right = getWall(f1, 'acacia-f1-wall-right');
    const f2Right = getWall(f2, 'acacia-f2-wall-right');

    const w1L = openingWorldSpan(f1Left, getOpening(f1Left, 'acacia-win-f1-bed-left'));
    const w2L = openingWorldSpan(f2Left, getOpening(f2Left, 'acacia-win-f2-bed-left'));
    const w1R = openingWorldSpan(f1Right, getOpening(f1Right, 'acacia-win-kitchen-right'));
    const w2R = openingWorldSpan(f2Right, getOpening(f2Right, 'acacia-win-f2-bed-right'));

    for (const w of [w1L, w2L, w1R, w2R]) {
      expect(w.centerZ).toBeCloseTo(-0.75, 2);
      expect(w.maxZ - w.minZ).toBeCloseTo(1.5, 2);
    }
  });

  it('calibrates F1 Tambur/Bath/Kitchen walls, rear openings, L-terrace right wing, and bay vitrazh proportions', () => {
    const tamburWall = getWall(f1, 'acacia-f1-wall-tambur-kitchen');
    expect(tamburWall.start[1]).toBeCloseTo(0.11, 2);

    const bathF1Front = getWall(f1, 'acacia-f1-wall-bath-front');
    expect(bathF1Front.start[1]).toBeCloseTo(-1.5, 2);

    const bathF2Front = getWall(f2, 'acacia-f2-wall-bath-front');
    expect(bathF2Front.start[1]).toBeCloseTo(-0.35, 2);

    // Tambur geometric area within 5% of declared 4.3 m²
    const tambur = f1.rooms.find((r) => r.id === 'acacia-f1-vestibule')!;
    expect(Math.abs(polygonAreaXZ(tambur.polygon) - 4.3) / 4.3).toBeLessThan(0.05);

    // L-terrace right wing terminates at Z = -1.75 m per plan_01.jpg
    const lTerrace = ACACIA_BLUEPRINT.foundation.terraceFootprints.find(
      (t) => t.id === 'acacia-l-terrace-deck',
    )!;
    const rightWingZ = lTerrace.polygon
      .filter(([x]) => x > 5.0)
      .map(([, z]) => z);
    expect(Math.max(...rightWingZ)).toBeCloseTo(-1.75, 2);

    // Bay vitrazh proportions: center pane width (>= 0.90m) is >= 2x narrow outer sidelight (facade_04.jpg)
    const f1Bay = getWall(f1, 'acacia-f1-wall-bay-front');
    const f2Bay = getWall(f2, 'acacia-f2-wall-bay-front');
    for (const bayWall of [f1Bay, f2Bay]) {
      const [leftOp, centerOp, rightOp] = bayWall.openings;
      expect(leftOp!.width).toBeCloseTo(rightOp!.width, 3);
      const centerPaneWidth = centerOp!.width / (centerOp!.mullions?.cols ?? 1);
      expect(centerPaneWidth / leftOp!.width).toBeGreaterThanOrEqual(2.0);
    }

    // F1 Kitchen L-counter faces inward (back counter on +Z Tambur wall, L-wing on +X exterior wall)
    const kitchen = f1.rooms.find((r) => r.id === 'acacia-f1-kitchen')!;
    const unit = kitchen.furniture.find((item) => item.id === 'acacia-kitchen-L')!;
    const { corners, backDirWorld, leftWingDirWorld } = computeFurnitureOrientedAxes(unit);
    expect(backDirWorld[1]).toBeCloseTo(1, 3);
    expect(leftWingDirWorld[0]).toBeCloseTo(1, 3);
    const kb = bboxXZ(kitchen.polygon);
    const ub = bboxXZ(corners);
    expect(ub.minX).toBeGreaterThanOrEqual(kb.minX);
    expect(ub.maxX).toBeLessThanOrEqual(kb.maxX);
    expect(ub.minZ).toBeGreaterThanOrEqual(kb.minZ);
    expect(ub.maxZ).toBeLessThanOrEqual(kb.maxZ);

    // Rear kitchen terrace door sits clear of the +X kitchen counter wing
    const rearWall = getWall(f1, 'acacia-f1-wall-rear');
    const patioDoor = openingWorldSpan(rearWall, getOpening(rearWall, 'acacia-door-terrace-kitchen'));
    expect(patioDoor.maxX).toBeLessThan(4.06);
  });
});

describe('Junko 1:1 Reference Conformance (yunko/plan_01..02 & facade_01..04)', () => {
  const f1 = JUNKO_BLUEPRINT.floors[0]!;
  const f2 = JUNKO_BLUEPRINT.floors[1]!;

  it('matches labeled room area sum = 179.7 m² (111.8 F1 + 67.9 F2) per projects.json', () => {
    const sumF1 = f1.rooms.reduce((acc, r) => acc + r.declaredAreaM2, 0);
    const sumF2 = f2.rooms.reduce((acc, r) => acc + r.declaredAreaM2, 0);
    expect(sumF1).toBeCloseTo(111.8, 1);
    expect(sumF2).toBeCloseTo(67.9, 1);
    expect(sumF1 + sumF2).toBeCloseTo(179.7, 1);
  });

  it('aligns asymmetric main roof ridge, front porch ridge, front door, and F2 center windows on X=-0.48m', () => {
    const mainLeft = JUNKO_BLUEPRINT.roof.find((r) => r.id === 'junko-roof-main-left')!;
    const mainRight = JUNKO_BLUEPRINT.roof.find((r) => r.id === 'junko-roof-main-right')!;
    const porchLeft = JUNKO_BLUEPRINT.roof.find((r) => r.id === 'junko-roof-porch-front-left')!;

    expect(mainLeft.ridgeOrAnchorPoint[0]).toBeCloseTo(-0.48, 2);
    expect(mainRight.ridgeOrAnchorPoint[0]).toBeCloseTo(-0.48, 2);
    expect(porchLeft.ridgeOrAnchorPoint[0]).toBeCloseTo(-0.48, 2);

    // Asymmetric eaves: left eave (-X) is higher than right eave (+X) matching facade_01/04.jpg
    const leftEaveY = evaluateRoofPlaneY(
      mainLeft.ridgeOrAnchorPoint,
      mainLeft.slopeDirection,
      mainLeft.pitchDeg,
      -4.735,
      1.36,
    );
    const rightEaveY = evaluateRoofPlaneY(
      mainRight.ridgeOrAnchorPoint,
      mainRight.slopeDirection,
      mainRight.pitchDeg,
      4.735,
      1.36,
    );
    expect(leftEaveY).toBeGreaterThan(rightEaveY + 0.35);

    // Side knee walls extend to roof to seal asymmetric eave heights watertight
    expect(getWall(f2, 'junko-f2-wall-left').extendsToRoof).toBe(true);
    expect(getWall(f2, 'junko-f2-wall-right').extendsToRoof).toBe(true);

    // Front door, F2 front center window, and F2 rear center window share X ≈ -0.48 m axis
    const f1Front = getWall(f1, 'junko-f1-wall-front');
    const f2Front = getWall(f2, 'junko-f2-wall-front');
    const f2Rear = getWall(f2, 'junko-f2-wall-rear');
    const frontDoor = openingWorldSpan(f1Front, getOpening(f1Front, 'junko-f1-door-front'));
    const f2FrontCtr = openingWorldSpan(f2Front, getOpening(f2Front, 'junko-f2-win-front-center'));
    const f2RearCtr = openingWorldSpan(f2Rear, getOpening(f2Rear, 'junko-f2-win-rear-center'));

    expect(frontDoor.centerX).toBeCloseTo(-0.48, 2);
    expect(f2FrontCtr.centerX).toBeCloseTo(-0.48, 2);
    expect(f2RearCtr.centerX).toBeCloseTo(-0.48, 2);
  });

  it('stacks front F1/F2 windows, stacks left F1/F2 bath windows, and narrows rear 2F trapezoids per plans', () => {
    const f1Front = getWall(f1, 'junko-f1-wall-front');
    const f2Front = getWall(f2, 'junko-f2-wall-front');
    const f2Rear = getWall(f2, 'junko-f2-wall-rear');
    const f1Left = getWall(f1, 'junko-f1-wall-left');
    const f2Left = getWall(f2, 'junko-f2-wall-left');

    // Front left stack (Boiler <-> Wardrobe trapezoid)
    const f1Boiler = openingWorldSpan(f1Front, getOpening(f1Front, 'junko-f1-win-boiler'));
    const f2LeftTrap = openingWorldSpan(f2Front, getOpening(f2Front, 'junko-f2-win-front-left-trap'));
    expect(Math.abs(f1Boiler.minX - f2LeftTrap.minX)).toBeLessThan(0.02);
    expect(Math.abs(f1Boiler.maxX - f2LeftTrap.maxX)).toBeLessThan(0.02);

    // Front right stack (Kitchen <-> Master trapezoid)
    const f1Kitchen = openingWorldSpan(f1Front, getOpening(f1Front, 'junko-f1-win-kitchen-front'));
    const f2RightTrap = openingWorldSpan(
      f2Front,
      getOpening(f2Front, 'junko-f2-win-front-right-trap'),
    );
    expect(Math.abs(f1Kitchen.minX - f2RightTrap.minX)).toBeLessThan(0.02);
    expect(Math.abs(f1Kitchen.maxX - f2RightTrap.maxX)).toBeLessThan(0.02);

    // Rear F2 trapezoid windows (~1.47-1.48m) are narrower than front F2 trapezoids (~1.76-1.77m)
    const rearRightTrap = getOpening(f2Rear, 'junko-f2-win-rear-left-trap');
    const rearLeftTrap = getOpening(f2Rear, 'junko-f2-win-rear-right-trap');
    expect(rearRightTrap.width).toBeCloseTo(1.48, 2);
    expect(rearLeftTrap.width).toBeCloseTo(1.47, 2);
    expect(rearRightTrap.width).toBeLessThan(getOpening(f2Front, 'junko-f2-win-front-right-trap').width - 0.2);

    // Left F1 & F2 bathroom windows share identical Z coordinates per facade_02.jpg
    const b1 = openingWorldSpan(f1Left, getOpening(f1Left, 'junko-f1-win-bath-left'));
    const b2 = openingWorldSpan(f2Left, getOpening(f2Left, 'junko-f2-win-bath'));
    expect(Math.abs(b1.minZ - b2.minZ)).toBeLessThan(0.01);
    expect(Math.abs(b1.maxZ - b2.maxZ)).toBeLessThan(0.01);
  });

  it('matches Junko interior grid, Master alcove archway, L-kitchen orientation, and non-overlapping sauna benches', () => {
    expect(getWall(f1, 'junko-f1-wall-left-inner').start[0]).toBeCloseTo(-1.62, 2);
    expect(getWall(f1, 'junko-f1-wall-hall-right').start[0]).toBeCloseTo(0.65, 2);
    expect(getWall(f1, 'junko-f1-wall-bed-bath').start[1]).toBeCloseTo(1.25, 2);

    const f2RightInner = getWall(f2, 'junko-f2-wall-right-inner');
    expect(f2RightInner.end[1]).toBeCloseTo(5.59, 2);
    expect(f2RightInner.pererubStart).toBe(true);
    expect(f2RightInner.pererubEnd).toBe(true);
    expect(f2RightInner.openings.some((o) => o.kind === 'arch')).toBe(true);

    // Kitchen L-counter hugs left hallway wall (-X) and front wall (+Z) per plan_01.jpg
    const kitchen = f1.rooms.find((r) => r.id === 'junko-f1-kitchen')!;
    const unit = kitchen.furniture.find((item) => item.id === 'junko-kitchen-L')!;
    const { corners, backDirWorld, leftWingDirWorld } = computeFurnitureOrientedAxes(unit);
    expect(backDirWorld[0]).toBeCloseTo(-1, 3);
    expect(leftWingDirWorld[1]).toBeCloseTo(1, 3);
    const kb = bboxXZ(kitchen.polygon);
    const ub = bboxXZ(corners);
    expect(ub.minX).toBeGreaterThanOrEqual(kb.minX);
    expect(ub.maxX).toBeLessThanOrEqual(kb.maxX);
    expect(ub.minZ).toBeGreaterThanOrEqual(kb.minZ);
    expect(ub.maxZ).toBeLessThanOrEqual(kb.maxZ);

    // Sauna west & north benches meet cleanly without overlapping footprints
    const sauna = f1.rooms.find((r) => r.id === 'junko-sauna')!;
    const westBench = sauna.furniture.find((item) => item.id === 'junko-sauna-bench-west')!;
    const northBench = sauna.furniture.find((item) => item.id === 'junko-sauna-bench-north')!;
    const wb = bboxXZ(computeFurnitureOrientedAxes(westBench).corners);
    const nb = bboxXZ(computeFurnitureOrientedAxes(northBench).corners);
    expect(nb.minX).toBeGreaterThanOrEqual(wb.maxX - 0.02);
  });

  it('places Junko rear sauna roof strictly below all three 2F rear windows, seals the rear porch valley, and notches right terrace roof clear of corner pilaster', () => {
    const f2Rear = getWall(f2, 'junko-f2-wall-rear');
    const minWindowSillY = Math.min(...f2Rear.openings.map((o) => f2.elevationY + o.sillHeight));

    const saunaRoof = JUNKO_BLUEPRINT.roof.find((r) => r.id === 'junko-roof-sauna-wing')!;
    const rearPorchL = JUNKO_BLUEPRINT.roof.find((r) => r.id === 'junko-roof-porch-rear-left')!;
    const rearPorchR = JUNKO_BLUEPRINT.roof.find((r) => r.id === 'junko-roof-porch-rear-right')!;
    expect(saunaRoof).toBeDefined();
    expect(rearPorchL).toBeDefined();
    expect(rearPorchR).toBeDefined();

    // Top of sauna roof deck (including seatOffset = -0.06 & thickness) at Z = -2.93 sits >= 0.22m below F2 window sill
    const ySaunaWallTop =
      evaluateRoofPlaneY(
        saunaRoof.ridgeOrAnchorPoint,
        saunaRoof.slopeDirection,
        saunaRoof.pitchDeg,
        0,
        -2.93,
      ) +
      (saunaRoof.thickness ?? 0.24) -
      0.06;
    expect(ySaunaWallTop).toBeLessThanOrEqual(minWindowSillY - 0.22);

    // Exact valley seam (< 0.1 mm) between sauna wing and rear porch cross-gable
    for (const [vx, vz, porch] of [
      [0.25, -3.6544, rearPorchL],
      [0.25, -3.6544, rearPorchR],
      [-1.7101, -6.25, rearPorchL],
      [2.2101, -6.25, rearPorchR],
    ] as const) {
      const ys = evaluateRoofPlaneY(
        saunaRoof.ridgeOrAnchorPoint,
        saunaRoof.slopeDirection,
        saunaRoof.pitchDeg,
        vx,
        vz,
      );
      const yp = evaluateRoofPlaneY(
        porch.ridgeOrAnchorPoint,
        porch.slopeDirection,
        porch.pitchDeg,
        vx,
        vz,
      );
      expect(Math.abs(ys - yp)).toBeLessThan(0.0001);
    }

    // Right terrace canopy notch clears the front-right corner pererub & white pilaster
    const terraceRoof = JUNKO_BLUEPRINT.roof.find((r) => r.id === 'junko-roof-terrace-right')!;
    expect(terraceRoof).toBeDefined();
    const frontEdgeXAtPilaster = Math.min(
      ...terraceRoof.footprintPolygon.filter(([, z]) => z > 5.45).map(([x]) => x),
    );
    expect(frontEdgeXAtPilaster).toBeGreaterThan(5.04);
  });
});
