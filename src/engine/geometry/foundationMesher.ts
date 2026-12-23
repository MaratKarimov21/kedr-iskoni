import type {
  EntryStepsSpec,
  HouseBlueprint,
  HouseVisualConfig,
  TerraceFootprintSpec,
  Vec2,
  Vec3,
} from '@/contracts';
import { ASSEMBLY_STAGES } from './assemblyShaderHook';
import {
  cleanPolygonRing,
  ensurePolygonCCW,
  MeshBatcher,
  offsetPolygonXZ,
  polygonCentroid,
} from './geometryUtils';

/**
 * Compiles Stage 0 foundation plinth/socle, screw piles or monolith slab skirt,
 * terrace substructures, Stage 1 larch terrace decking, and Stage 0 entry steps.
 */
export function buildFoundationAssembly(
  batcher: MeshBatcher,
  blueprint: HouseBlueprint,
  config: HouseVisualConfig,
): void {
  const { foundation } = blueprint;
  const h = Math.max(0.15, foundation.heightAboveGround);
  const mainPoly = ensurePolygonCCW(foundation.mainFootprint);

  if (mainPoly.length >= 3) {
    emitMainFoundation(batcher, mainPoly, h, config.foundationType);
  }

  const terrCount = Math.max(1, foundation.terraceFootprints.length);
  foundation.terraceFootprints.forEach((terrace, idx) => {
    emitTerraceFoundationAndDeck(
      batcher,
      terrace,
      0.32 + (idx / terrCount) * 0.32,
      0.45 + (idx / terrCount) * 0.45,
    );
  });

  const stepCount = Math.max(1, foundation.entrySteps.length);
  foundation.entrySteps.forEach((step, idx) => {
    emitEntrySteps(batcher, step, h, 0.68 + (idx / stepCount) * 0.28);
  });
}

function emitMainFoundation(
  batcher: MeshBatcher,
  mainPoly: readonly Vec2[],
  heightAboveGround: number,
  foundationType: HouseVisualConfig['foundationType'],
): void {
  const stage = ASSEMBLY_STAGES.FOUNDATION;
  const centroid = polygonCentroid(mainPoly);
  const anchor: Vec3 = [centroid[0], 0, centroid[1]];
  const stoneBucket = batcher.bucket('plinth_stone');

  if (foundationType === 'pile_grillage') {
    // Visible perimeter screw piles + steel mounting heads + recessed decorative socle skirt
    emitPerimeterPiles(batcher, mainPoly, -0.18, Math.min(0.16, heightAboveGround * 0.4), 2.15, 0.08, stage, 0.08);

    const skirtPoly = offsetPolygonXZ(mainPoly, -0.025);
    const skirtBottom = Math.min(0.08, heightAboveGround * 0.2);
    const skirtTop = Math.max(skirtBottom + 0.08, heightAboveGround - 0.05);
    stoneBucket.addExtrudedPolygon(
      skirtPoly,
      [],
      skirtBottom,
      skirtTop,
      stage,
      0.32,
      stoneBucket,
      stoneBucket,
      anchor,
    );

    // Crisp plinth drip cap & grillage beam top
    const capPoly = offsetPolygonXZ(mainPoly, 0.02);
    batcher.bucket('gutter_metal').addExtrudedPolygon(
      capPoly,
      [],
      skirtTop,
      heightAboveGround,
      stage,
      0.48,
      undefined,
      undefined,
      anchor,
    );
    return;
  }

  if (foundationType === 'monolith_slab') {
    // Wide architectural monolithic concrete slab with crisp stepped upper reveal
    const lowerSlab = offsetPolygonXZ(mainPoly, 0.12);
    const upperSlab = offsetPolygonXZ(mainPoly, 0.045);
    const splitY = Math.max(0.08, heightAboveGround - 0.06);

    stoneBucket.addExtrudedPolygon(
      lowerSlab,
      [],
      -0.14,
      splitY,
      stage,
      0.18,
      stoneBucket,
      stoneBucket,
      anchor,
    );
    stoneBucket.addExtrudedPolygon(
      upperSlab,
      [],
      splitY,
      heightAboveGround,
      stage,
      0.42,
      stoneBucket,
      stoneBucket,
      anchor,
    );
    return;
  }

  // 'strip' foundation: heavy stone-clad reinforced strip socle + metal flashing drip lip
  const stripPoly = offsetPolygonXZ(mainPoly, 0.015);
  stoneBucket.addExtrudedPolygon(
    stripPoly,
    [],
    -0.18,
    heightAboveGround - 0.035,
    stage,
    0.25,
    stoneBucket,
    stoneBucket,
    anchor,
  );
  const flashingPoly = offsetPolygonXZ(mainPoly, 0.045);
  batcher.bucket('gutter_metal').addExtrudedPolygon(
    flashingPoly,
    [],
    heightAboveGround - 0.035,
    heightAboveGround,
    stage,
    0.46,
    undefined,
    undefined,
    anchor,
  );
}

function emitPerimeterPiles(
  batcher: MeshBatcher,
  polygon: readonly Vec2[],
  yBottom: number,
  yTop: number,
  spacing: number,
  radius: number,
  stage: number,
  buildOrder: number,
): void {
  const ring = cleanPolygonRing(polygon);
  const n = ring.length;
  if (n < 3 || yTop <= yBottom + 0.02) {
    return;
  }

  const metalBucket = batcher.bucket('furniture_metal');
  const placed: Vec2[] = [];

  const placePile = (x: number, z: number, orderOffset: number): void => {
    for (const prev of placed) {
      if (Math.hypot(x - prev[0], z - prev[1]) < 0.45) {
        return;
      }
    }
    placed.push([x, z]);
    const anc: Vec3 = [x, yBottom, z];
    metalBucket.addCylinder(x, yBottom, yTop, z, radius, radius, 8, stage, buildOrder + orderOffset, anc);
    // Square steel pile head plate
    metalBucket.addBox(
      [x, yTop + 0.014, z],
      radius * 2.5,
      0.028,
      radius * 2.5,
      stage,
      buildOrder + orderOffset,
      0,
      anc,
    );
  };

  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const count = Math.max(1, Math.round(len / spacing));
    for (let k = 0; k < count; k++) {
      const t = k / count;
      placePile(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, (i / n) * 0.14);
    }
  }
}

function emitTerraceFoundationAndDeck(
  batcher: MeshBatcher,
  terrace: TerraceFootprintSpec,
  substructureOrder: number,
  deckOrder: number,
): void {
  const poly = ensurePolygonCCW(terrace.polygon);
  if (poly.length < 3) {
    return;
  }

  const deckTopY = Math.max(0.12, terrace.deckElevationY);
  const deckThickness = 0.048;
  const deckBotY = deckTopY - deckThickness;
  const centroid = polygonCentroid(poly);
  const baseAnchor: Vec3 = [centroid[0], 0, centroid[1]];

  // Stage 0: visible screw piles under terrace + timber/stone rim joist skirt
  const pilePoly = offsetPolygonXZ(poly, -0.14);
  const effectivePilePoly = pilePoly.length >= 3 ? pilePoly : poly;
  const rimBotY = Math.max(0.06, deckBotY - 0.18);

  emitPerimeterPiles(
    batcher,
    effectivePilePoly,
    -0.15,
    rimBotY + 0.03,
    2.0,
    0.068,
    ASSEMBLY_STAGES.FOUNDATION,
    substructureOrder,
  );

  // Perimeter rim joist beam supporting the larch deck
  const rimPoly = offsetPolygonXZ(poly, -0.025);
  const effectiveRimPoly = rimPoly.length >= 3 ? rimPoly : poly;
  batcher.bucket('soffit_wood').addExtrudedPolygon(
    effectiveRimPoly,
    [],
    rimBotY,
    deckBotY,
    ASSEMBLY_STAGES.FOUNDATION,
    substructureOrder + 0.12,
    undefined,
    undefined,
    baseAnchor,
  );

  // Stage 1: Larch decking surface (`floor_deck`)
  const deckAnchor: Vec3 = [centroid[0], deckBotY, centroid[1]];
  batcher.bucket('floor_deck').addExtrudedPolygon(
    poly,
    [],
    deckBotY,
    deckTopY,
    ASSEMBLY_STAGES.FLOOR1_SLAB,
    deckOrder,
    undefined,
    undefined,
    deckAnchor,
  );
}

function emitEntrySteps(
  batcher: MeshBatcher,
  step: EntryStepsSpec,
  defaultTopY: number,
  buildOrder: number,
): void {
  const stage = ASSEMBLY_STAGES.FOUNDATION;
  const topY = Math.max(0.12, step.topElevationY ?? defaultTopY);
  const count = Math.max(1, Math.round(step.stepsCount));
  const width = Math.max(0.6, step.width);
  const depth = Math.max(0.3, step.depth);

  const cosR = Math.cos(step.rotationY);
  const sinR = Math.sin(step.rotationY);
  // Three.js Y-rotation convention: right = (cos, 0, -sin), up = (0, 1, 0), out = (sin, 0, cos)
  const axisX: Vec3 = [cosR, 0, -sinR];
  const axisY: Vec3 = [0, 1, 0];
  const axisZ: Vec3 = [sinR, 0, cosR];

  const ox = step.origin[0];
  const oz = step.origin[1];
  const pt = (lx: number, ly: number, lz: number): Vec3 => [
    ox + axisX[0] * lx + axisZ[0] * lz,
    ly,
    oz + axisX[2] * lx + axisZ[2] * lz,
  ];
  const anchor: Vec3 = [ox, 0, oz];

  const riserH = topY / count;
  const treadD = depth / count;
  const treadThick = 0.04;
  const stoneBucket = batcher.bucket('plinth_stone');
  const deckBucket = batcher.bucket('floor_deck');

  for (let i = 0; i < count; i++) {
    // Step 0 is highest (nearest porch at z=0..treadD), step count-1 is lowest (nearest ground)
    const stepTopY = topY - i * riserH;
    const baseH = Math.max(0.02, stepTopY - treadThick);
    const zCenter = (i + 0.5) * treadD;

    // Solid stone/concrete step riser block
    stoneBucket.addOrientedBox(
      pt(0, baseH * 0.5, zCenter),
      axisX,
      axisY,
      axisZ,
      width - 0.04,
      baseH,
      treadD,
      stage,
      buildOrder,
      anchor,
    );

    // Overhanging larch tread board with 2.2cm front nosing
    deckBucket.addOrientedBox(
      pt(0, stepTopY - treadThick * 0.5, zCenter + 0.011),
      axisX,
      axisY,
      axisZ,
      width + 0.02,
      treadThick,
      treadD + 0.022,
      stage,
      buildOrder + 0.02,
      anchor,
    );
  }

  // Twin architectural side cheek stringers framing the entry steps
  const cheekW = 0.075;
  for (const side of [-1, 1] as const) {
    const lx = side * (width * 0.5 + cheekW * 0.45);
    stoneBucket.addBeam(
      pt(lx, topY - 0.04, 0.02),
      pt(lx, riserH * 0.45, depth),
      cheekW,
      0.16,
      stage,
      buildOrder + 0.01,
      anchor,
    );
  }
}
