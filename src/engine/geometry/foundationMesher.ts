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
  clipLineToPolygonXZ,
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
  // Stop main foundation top 8mm below Floor 1 slab top (`heightAboveGround`) to eliminate coplanar Z-fighting
  const plinthTopY = Math.max(0.12, heightAboveGround - 0.008);

  if (foundationType === 'pile_grillage') {
    // Perimeter screw piles + steel mounting heads + continuous stone-clad socle skirt down to ground (-0.12m)
    const pileRing = offsetPolygonXZ(mainPoly, 0.005);
    emitPerimeterPiles(
      batcher,
      pileRing,
      -0.18,
      Math.min(0.18, plinthTopY * 0.42),
      2.15,
      0.075,
      stage,
      0.08,
    );

    const skirtPoly = offsetPolygonXZ(mainPoly, -0.02);
    const skirtBottom = -0.12;
    const skirtTop = Math.max(0.06, plinthTopY - 0.042);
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
    const capPoly = offsetPolygonXZ(mainPoly, 0.025);
    batcher.bucket('gutter_metal').addExtrudedPolygon(
      capPoly,
      [],
      skirtTop,
      plinthTopY,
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
    const splitY = Math.max(0.08, plinthTopY - 0.055);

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
      plinthTopY,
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
    plinthTopY - 0.035,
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
    plinthTopY - 0.035,
    plinthTopY,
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

  // Keep terrace top cleanly separated (-2mm) from main building floor slab if they meet at a threshold
  const deckTopY = Math.max(0.12, terrace.deckElevationY - 0.002);
  const boardThickness = 0.036;
  const deckBotY = deckTopY - boardThickness;
  const rimBotY = Math.max(0.04, deckBotY - 0.056);
  const centroid = polygonCentroid(poly);
  const baseAnchor: Vec3 = [centroid[0], -0.12, centroid[1]];

  // Stage 0: Continuous recessed dark stone plinth socle (`каменный цоколь`) embedded down to Y = -0.12m
  const soclePoly = offsetPolygonXZ(poly, -0.042);
  const effectiveSoclePoly = soclePoly.length >= 3 ? soclePoly : poly;
  const stoneBucket = batcher.bucket('plinth_stone');
  stoneBucket.addExtrudedPolygon(
    effectiveSoclePoly,
    [],
    -0.12,
    rimBotY,
    ASSEMBLY_STAGES.FOUNDATION,
    substructureOrder,
    stoneBucket,
    stoneBucket,
    baseAnchor,
  );

  // Dark recessed rim joist & shadow backing directly beneath slatted larch boards (reuses gutter_metal bucket!)
  const rimPoly = offsetPolygonXZ(poly, -0.015);
  const effectiveRimPoly = rimPoly.length >= 3 ? rimPoly : poly;
  batcher.bucket('gutter_metal').addExtrudedPolygon(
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

  // Stage 1: Individual slatted larch deck boards (`floor_deck`) with crisp 6mm shadow gaps
  emitSlattedLarchDeckBoards(
    batcher,
    poly,
    deckBotY,
    deckTopY,
    ASSEMBLY_STAGES.FLOOR1_SLAB,
    deckOrder,
    [centroid[0], deckBotY, centroid[1]],
  );
}

/**
 * Emits individual slatted larch deck boards (144mm wide + 6mm shadow gap) clipped cleanly
 * against an arbitrary convex or concave XZ terrace polygon (e.g. Acacia's L-terrace).
 */
function emitSlattedLarchDeckBoards(
  batcher: MeshBatcher,
  poly: readonly Vec2[],
  yBot: number,
  yTop: number,
  stage: number,
  buildOrder: number,
  anchor: Vec3,
): void {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of poly) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  const spanX = maxX - minX;
  const spanZ = maxZ - minZ;
  if (spanX < 0.08 || spanZ < 0.08) {
    return;
  }

  const boardW = 0.144;
  const gapW = 0.006;
  const pitch = boardW + gapW;
  const halfBoard = boardW * 0.5;
  const boardH = Math.max(0.01, yTop - yBot);
  const yCenter = (yBot + yTop) * 0.5;
  const deckBucket = batcher.bucket('floor_deck');

  // Run deck boards parallel to the longer dimension of the porch/terrace
  const runAlongX = spanX >= spanZ;
  const perpMin = runAlongX ? minZ : minX;
  const perpMax = runAlongX ? maxZ : maxX;
  const dir: Vec2 = runAlongX ? [1, 0] : [0, 1];

  let emittedAny = false;
  for (let u = perpMin + halfBoard + 0.004; u < perpMax - 0.01; u += pitch) {
    const u0 = Math.max(perpMin + 0.002, u - halfBoard);
    const u1 = Math.min(perpMax - 0.002, u + halfBoard);
    const actualW = u1 - u0;
    if (actualW < 0.025) {
      continue;
    }
    const uMid = (u0 + u1) * 0.5;

    const originA: Vec2 = runAlongX ? [0, u0 + 0.002] : [u0 + 0.002, 0];
    const originB: Vec2 = runAlongX ? [0, u1 - 0.002] : [u1 - 0.002, 0];
    const intA = clipLineToPolygonXZ(originA, dir, poly);
    const intB = clipLineToPolygonXZ(originB, dir, poly);

    // Intersect clipped intervals of both board edges so boards stay strictly inside concave polygons
    for (const [a0, a1] of intA) {
      for (const [b0, b1] of intB) {
        const s0 = Math.max(a0, b0) + 0.004;
        const s1 = Math.min(a1, b1) - 0.004;
        const len = s1 - s0;
        if (len < 0.08) {
          continue;
        }
        const sMid = (s0 + s1) * 0.5;
        if (runAlongX) {
          deckBucket.addBox([sMid, yCenter, uMid], len, boardH, actualW, stage, buildOrder, 0, anchor);
        } else {
          deckBucket.addBox([uMid, yCenter, sMid], actualW, boardH, len, stage, buildOrder, 0, anchor);
        }
        emittedAny = true;
      }
    }
  }

  if (!emittedAny) {
    deckBucket.addExtrudedPolygon(poly, [], yBot, yTop, stage, buildOrder, undefined, undefined, anchor);
  }
}

function emitEntrySteps(
  batcher: MeshBatcher,
  step: EntryStepsSpec,
  defaultTopY: number,
  buildOrder: number,
): void {
  const stage = ASSEMBLY_STAGES.FOUNDATION;
  const topY = Math.max(0.12, (step.topElevationY ?? defaultTopY) - 0.002);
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
  const anchor: Vec3 = [ox, -0.12, oz];

  const yEmbedBottom = -0.12;
  const riserH = topY / count;
  const treadD = depth / count;
  const treadThick = 0.038;
  const stoneBucket = batcher.bucket('plinth_stone');
  const deckBucket = batcher.bucket('floor_deck');

  for (let i = 0; i < count; i++) {
    // Step 0 is highest (nearest porch at z=0..treadD), step count-1 is lowest (nearest ground)
    const stepTopY = topY - i * riserH;
    const riserTopY = Math.max(yEmbedBottom + 0.06, stepTopY - treadThick);
    const riserTotalH = riserTopY - yEmbedBottom;
    const zCenter = (i + 0.5) * treadD;

    // Solid stone/concrete step riser block embedded cleanly down to Y = -0.12m (with 2mm separation between steps)
    stoneBucket.addOrientedBox(
      pt(0, yEmbedBottom + riserTotalH * 0.5, zCenter),
      axisX,
      axisY,
      axisZ,
      width - 0.04,
      riserTotalH,
      Math.max(0.04, treadD - 0.002),
      stage,
      buildOrder,
      anchor,
    );

    // Overhanging larch tread board with 2.0cm front nosing
    deckBucket.addOrientedBox(
      pt(0, stepTopY - treadThick * 0.5, zCenter + 0.01),
      axisX,
      axisY,
      axisZ,
      width + 0.02,
      treadThick,
      treadD + 0.02,
      stage,
      buildOrder + 0.02,
      anchor,
    );
  }

  // Solid architectural stone side cheek stringer walls running all the way down to Y = -0.12m
  // Exact `treadD` step segments avoid coplanar side-face overlap between consecutive cheek blocks
  const cheekW = 0.085;
  for (const side of [-1, 1] as const) {
    const lx = side * (width * 0.5 + cheekW * 0.48);
    for (let i = 0; i < count; i++) {
      const stepTopY = topY - i * riserH + 0.025;
      const wallH = Math.max(0.1, stepTopY - yEmbedBottom);
      const zCenter = (i + 0.5) * treadD;
      stoneBucket.addOrientedBox(
        pt(lx, yEmbedBottom + wallH * 0.5, zCenter),
        axisX,
        axisY,
        axisZ,
        cheekW,
        wallH,
        treadD,
        stage,
        buildOrder + 0.01,
        anchor,
      );
    }
  }
}
