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
  pointInPolygonXZ,
  polygonCentroid,
} from './geometryUtils';

/**
 * Compiles Stage 0 foundation plinth/socle, screw piles or monolith slab skirt,
 * sloped perimeter plinth drip flashing (отлив цоколя), terrace substructures,
 * Stage 1 larch terrace decking, and Stage 0 entry steps.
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
    emitMainFoundation(
      batcher,
      mainPoly,
      h,
      config.foundationType,
      foundation.terraceFootprints,
    );
  }

  const terrCount = Math.max(1, foundation.terraceFootprints.length);
  foundation.terraceFootprints.forEach((terrace, idx) => {
    emitTerraceFoundationAndDeck(
      batcher,
      terrace,
      mainPoly,
      0.32 + (idx / terrCount) * 0.32,
      0.45 + (idx / terrCount) * 0.45,
    );
  });

  const stepCount = Math.max(1, foundation.entrySteps.length);
  foundation.entrySteps.forEach((step, idx) => {
    emitEntrySteps(batcher, step, h, 0.68 + (idx / stepCount) * 0.28);
  });
}

/**
 * Emits a crisp architectural sloped metal plinth drip flashing (`отлив цоколя`) strictly
 * around exposed exterior edges of `mainPoly`, skipping edges directly covered by attached
 * porches/terraces and avoiding any giant flat sheet beneath interior oak floors.
 */
function emitPerimeterDripFlashing(
  batcher: MeshBatcher,
  mainPoly: readonly Vec2[],
  terraces: readonly TerraceFootprintSpec[],
  innerOffset: number,
  outerOffset: number,
  yInner: number,
  yOuter: number,
  lipDropH: number,
  stage: number,
  buildOrder: number,
  anchor: Vec3,
): void {
  const innerRing = offsetPolygonXZ(mainPoly, innerOffset);
  const outerRing = offsetPolygonXZ(mainPoly, outerOffset);
  const n = mainPoly.length;
  if (innerRing.length !== n || outerRing.length !== n || n < 3) {
    return;
  }

  const metalBucket = batcher.bucket('gutter_metal');
  const yLipBot = yOuter - lipDropH;

  for (let i = 0; i < n; i++) {
    const iNext = (i + 1) % n;
    const p0 = mainPoly[i]!;
    const p1 = mainPoly[iNext]!;
    const ex = p1[0] - p0[0];
    const ez = p1[1] - p0[1];
    const edgeLen = Math.hypot(ex, ez);
    if (edgeLen < 1e-4) continue;

    // Outward normal of CCW ring in (x, -z) is (-ez/len, ex/len)
    const outX = -ez / edgeLen;
    const outZ = ex / edgeLen;

    const in0 = innerRing[i]!;
    const in1 = innerRing[iNext]!;
    const out0 = outerRing[i]!;
    const out1 = outerRing[iNext]!;

    // Split edge into sub-segments that are NOT buried beneath an attached terrace/porch deck
    const steps = Math.max(1, Math.min(24, Math.ceil(edgeLen / 0.5)));
    let runStart: number | null = null;

    const flushSegment = (t0: number, t1: number): void => {
      const lerp2 = (a: Vec2, b: Vec2, t: number): Vec2 => [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t,
      ];
      const aIn = lerp2(in0, in1, t0);
      const bIn = lerp2(in0, in1, t1);
      const aOut = lerp2(out0, out1, t0);
      const bOut = lerp2(out0, out1, t1);
      const subLen = (t1 - t0) * edgeLen;
      if (subLen < 0.04) return;

      // Top sloped water-table surface (CCW looking from +Y -> outward-upward normal)
      metalBucket.addQuad(
        [aOut[0], yOuter, aOut[1]],
        [bOut[0], yOuter, bOut[1]],
        [bIn[0], yInner, bIn[1]],
        [aIn[0], yInner, aIn[1]],
        [0, 0],
        [subLen, 0],
        [subLen, outerOffset - innerOffset],
        [0, outerOffset - innerOffset],
        stage,
        buildOrder,
        anchor,
      );

      // Vertical front drip nose lip
      metalBucket.addQuad(
        [aOut[0], yLipBot, aOut[1]],
        [bOut[0], yLipBot, bOut[1]],
        [bOut[0], yOuter, bOut[1]],
        [aOut[0], yOuter, aOut[1]],
        [0, 0],
        [subLen, 0],
        [subLen, lipDropH],
        [0, lipDropH],
        stage,
        buildOrder,
        anchor,
        [outX, 0, outZ],
      );

      // Underside drip soffit return back to socle
      metalBucket.addQuad(
        [aIn[0], yLipBot, aIn[1]],
        [bIn[0], yLipBot, bIn[1]],
        [bOut[0], yLipBot, bOut[1]],
        [aOut[0], yLipBot, aOut[1]],
        [0, 0],
        [subLen, 0],
        [subLen, outerOffset - innerOffset],
        [0, outerOffset - innerOffset],
        stage,
        buildOrder,
        anchor,
        [0, -1, 0],
      );
    };

    for (let s = 0; s <= steps; s++) {
      let exposed = false;
      if (s < steps) {
        const tMid = (s + 0.5) / steps;
        const probeX = p0[0] + ex * tMid + outX * 0.1;
        const probeZ = p0[1] + ez * tMid + outZ * 0.1;
        exposed = !terraces.some((tf) => pointInPolygonXZ(probeX, probeZ, tf.polygon, 0.01));
      }
      if (exposed && runStart === null) {
        runStart = s / steps;
      } else if (!exposed && runStart !== null) {
        flushSegment(runStart, s / steps);
        runStart = null;
      }
    }
  }
}

function emitMainFoundation(
  batcher: MeshBatcher,
  mainPoly: readonly Vec2[],
  heightAboveGround: number,
  foundationType: HouseVisualConfig['foundationType'],
  terraces: readonly TerraceFootprintSpec[],
): void {
  const stage = ASSEMBLY_STAGES.FOUNDATION;
  const centroid = polygonCentroid(mainPoly);
  const anchor: Vec3 = [centroid[0], 0, centroid[1]];
  const stoneBucket = batcher.bucket('plinth_stone');
  // Keep solid plinth interior cap >= 64mm below Floor 1 finished floor (`heightAboveGround`)
  // so neither interior floors nor adjacent terrace rim joists ever Z-fight on mobile 16-bit depth!
  const plinthCoreTopY = Math.max(0.08, heightAboveGround - 0.064);
  const dripInnerY = Math.max(plinthCoreTopY + 0.02, heightAboveGround - 0.004);
  const dripOuterY = Math.max(plinthCoreTopY + 0.01, heightAboveGround - 0.022);

  if (foundationType === 'pile_grillage') {
    // Perimeter screw piles tucked cleanly inside the stone-clad socle skirt (never stabbing
    // sideways through the stone plinth on exterior views, while visible during Stage 0 assembly!)
    const pileRing = offsetPolygonXZ(mainPoly, -0.105);
    if (pileRing.length >= 3) {
      emitPerimeterPiles(
        batcher,
        pileRing,
        -0.18,
        Math.min(0.24, plinthCoreTopY - 0.02),
        2.15,
        0.062,
        stage,
        0.08,
      );
    }

    // Proud architectural stone-clad socle skirt (+22mm outside wall line -> ~102mm outside recessed Floor 1 slab!)
    const skirtPoly = offsetPolygonXZ(mainPoly, 0.022);
    stoneBucket.addExtrudedPolygon(
      skirtPoly,
      [],
      -0.12,
      plinthCoreTopY,
      stage,
      0.32,
      stoneBucket,
      stoneBucket,
      anchor,
    );

    // Crisp sloped metal plinth drip flashing around exposed exterior perimeter
    emitPerimeterDripFlashing(
      batcher,
      mainPoly,
      terraces,
      -0.015,
      0.048,
      dripInnerY,
      dripOuterY,
      0.042,
      stage,
      0.48,
      anchor,
    );
    return;
  }

  if (foundationType === 'monolith_slab') {
    // Wide architectural monolithic concrete slab with stepped reveal & 42mm interior floor clearance
    const lowerSlab = offsetPolygonXZ(mainPoly, 0.12);
    const upperSlab = offsetPolygonXZ(mainPoly, 0.048);
    const innerHole = offsetPolygonXZ(mainPoly, -0.04);
    const splitY = Math.max(0.08, heightAboveGround - 0.072);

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
      plinthCoreTopY,
      stage,
      0.38,
      stoneBucket,
      stoneBucket,
      anchor,
    );
    if (innerHole.length >= 3) {
      stoneBucket.addExtrudedPolygon(
        upperSlab,
        [innerHole],
        plinthCoreTopY,
        dripInnerY,
        stage,
        0.46,
        stoneBucket,
        stoneBucket,
        anchor,
      );
    }
    return;
  }

  // 'strip' foundation: heavy proud stone-clad strip socle (+24mm) + sloped metal drip flashing
  const stripPoly = offsetPolygonXZ(mainPoly, 0.024);
  stoneBucket.addExtrudedPolygon(
    stripPoly,
    [],
    -0.18,
    plinthCoreTopY,
    stage,
    0.25,
    stoneBucket,
    stoneBucket,
    anchor,
  );
  emitPerimeterDripFlashing(
    batcher,
    mainPoly,
    terraces,
    -0.015,
    0.054,
    dripInnerY,
    dripOuterY,
    0.042,
    stage,
    0.46,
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
      radius * 2.4,
      0.028,
      radius * 2.4,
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
  mainPoly: readonly Vec2[],
  substructureOrder: number,
  deckOrder: number,
): void {
  const poly = ensurePolygonCCW(terrace.polygon);
  if (poly.length < 3) {
    return;
  }

  const deckTopY = Math.max(0.12, terrace.deckElevationY - 0.002);
  const boardThickness = 0.036;
  const deckBotY = deckTopY - boardThickness;
  const rimBotY = Math.max(0.04, deckBotY - 0.056);
  const centroid = polygonCentroid(poly);
  const baseAnchor: Vec3 = [centroid[0], -0.12, centroid[1]];

  // Stage 0: Continuous recessed dark stone plinth socle (`каменный цоколь`) embedded down to Y = -0.12m.
  // Inset -0.026m keeps terrace socle >= 48mm clear of proud main plinth (+0.022m) at co-aligned corners!
  const soclePoly = offsetPolygonXZ(poly, -0.026);
  const effectiveSoclePoly = soclePoly.length >= 3 ? soclePoly : poly;
  const stoneBucket = batcher.bucket('plinth_stone');
  stoneBucket.addExtrudedPolygon(
    effectiveSoclePoly,
    [],
    -0.138,
    rimBotY,
    ASSEMBLY_STAGES.FOUNDATION,
    substructureOrder,
    stoneBucket,
    stoneBucket,
    baseAnchor,
  );

  // Dark recessed rim joist & shadow backing directly beneath slatted larch boards (reuses gutter_metal bucket!)
  // Drop top by -2mm below deckBotY so deck board undersides never Z-fight with rim top!
  const rimPoly = offsetPolygonXZ(poly, -0.01);
  const effectiveRimPoly = rimPoly.length >= 3 ? rimPoly : poly;
  const rimTopY = Math.max(rimBotY + 0.02, deckBotY - 0.002);
  if (mainPoly.length >= 3) {
    batcher.bucket('gutter_metal').addExtrudedPolygon(
      effectiveRimPoly,
      [],
      rimBotY,
      rimTopY,
      ASSEMBLY_STAGES.FOUNDATION,
      substructureOrder + 0.12,
      undefined,
      undefined,
      baseAnchor,
    );
  } else {
    batcher.bucket('gutter_metal').addExtrudedPolygon(
      effectiveRimPoly,
      [],
      rimBotY,
      rimTopY,
      ASSEMBLY_STAGES.FOUNDATION,
      substructureOrder + 0.12,
      undefined,
      undefined,
      baseAnchor,
    );
  }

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
    const riserTopY = Math.max(yEmbedBottom + 0.06, stepTopY - treadThick - 0.002);
    const riserTotalH = riserTopY - yEmbedBottom;
    const zCenter = (i + 0.5) * treadD;

    // Solid stone/concrete step riser block recessed cleanly behind side cheek walls & front tread nosing
    stoneBucket.addOrientedBox(
      pt(0, yEmbedBottom + riserTotalH * 0.5, zCenter),
      axisX,
      axisY,
      axisZ,
      width - 0.02,
      riserTotalH,
      Math.max(0.04, treadD - 0.004),
      stage,
      buildOrder,
      anchor,
    );

    // Overhanging larch tread board with crisp 2.4cm front nosing & clean side clearance inside cheeks
    deckBucket.addOrientedBox(
      pt(0, stepTopY - treadThick * 0.5, zCenter + 0.012),
      axisX,
      axisY,
      axisZ,
      width - 0.004,
      treadThick,
      treadD + 0.022,
      stage,
      buildOrder + 0.02,
      anchor,
    );
  }

  // Solid architectural stone side cheek stringer walls running down to Y = -0.12m,
  // strictly outside the tread width with clean non-overlapping stepped coping caps
  const cheekW = 0.088;
  for (const side of [-1, 1] as const) {
    const lx = side * (width * 0.5 + cheekW * 0.5);
    for (let i = 0; i < count; i++) {
      const stepTopY = topY - i * riserH + 0.026;
      const wallH = Math.max(0.1, stepTopY - yEmbedBottom);
      const zCenter = (i + 0.5) * treadD;
      const zSegD = Math.max(0.04, treadD - 0.002);
      stoneBucket.addOrientedBox(
        pt(lx, yEmbedBottom + wallH * 0.5, zCenter),
        axisX,
        axisY,
        axisZ,
        cheekW,
        wallH,
        zSegD,
        stage,
        buildOrder + 0.01,
        anchor,
      );
    }
  }
}
