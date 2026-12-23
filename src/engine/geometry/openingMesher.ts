import type {
  CasingStyle,
  ColumnSpec,
  EntryStepsSpec,
  FloorSpec,
  HouseBlueprint,
  HouseMaterialRole,
  HouseVisualConfig,
  OpeningSpec,
  RailingSpec,
  Vec2,
  Vec3,
  WallSpec,
} from '@/contracts';
import { ASSEMBLY_STAGES } from './assemblyShaderHook';
import { MeshBatcher, pointInPolygonXZ } from './geometryUtils';
import {
  computeWallFrame,
  getOpeningProfile,
  wallPoint,
  type OpeningProfile,
  type WallFrame,
} from './wallMesher';

export interface ExteriorDoorSconcePose {
  readonly center: Vec3;
  readonly axisT: Vec3;
  readonly axisU: Vec3;
  readonly axisN: Vec3;
  readonly outSign: 1 | -1;
}

/**
 * Computes a clean, collision-free facade mounting pose for a warm architectural
 * porch-entry up-down wall sconce beside an exterior door.
 */
export function computeExteriorDoorSconcePose(
  wall: WallSpec,
  opening: OpeningSpec,
  frame: WallFrame,
  floorElevationY: number,
): ExteriorDoorSconcePose | null {
  if (wall.role !== 'exterior' || opening.kind !== 'door_exterior') {
    return null;
  }
  const s0 = opening.offsetAlongWall;
  const s1 = s0 + opening.width;
  const outSign: 1 | -1 = frame.outSign === 0 ? 1 : frame.outSign;

  const isFreeS = (sCandidate: number): boolean => {
    if (sCandidate < 0.24 || sCandidate > frame.length - 0.24) {
      return false;
    }
    for (const other of wall.openings) {
      const o0 = other.offsetAlongWall - 0.2;
      const o1 = other.offsetAlongWall + other.width + 0.2;
      if (sCandidate > o0 && sCandidate < o1) {
        return false;
      }
    }
    return true;
  };

  // Prefer handle/right side of door, falling back to left side if constrained
  const candidates = [s1 + 0.26, s0 - 0.26];
  let chosenS: number | null = null;
  for (const s of candidates) {
    if (isFreeS(s)) {
      chosenS = s;
      break;
    }
  }
  if (chosenS === null) {
    return null;
  }

  const sconceY = floorElevationY + Math.min(1.92, opening.height - 0.16);
  const sconceW = outSign * (frame.halfThickness + 0.056);
  return {
    center: wallPoint(frame, chosenS, sconceY, sconceW),
    axisT: [frame.tx, 0, frame.tz],
    axisU: [0, 1, 0],
    axisN: [frame.nx, 0, frame.nz],
    outSign,
  };
}

export interface BuildOpeningsContext {
  readonly blueprint: HouseBlueprint;
  readonly config: HouseVisualConfig;
  readonly floor: FloorSpec;
  readonly floorBatcher: MeshBatcher;
  readonly gableUpperBatcher: MeshBatcher;
}

/**
 * Compiles all wall openings (mitered windows, panoramic glazing, authentic French/paneled exterior
 * doors, interior doors, arches), porch/terrace columns, deduplicated balustrades/guardrails,
 * and sloped entry-stair handrails on `floor`.
 */
export function buildFloorOpeningsAndTrim(ctx: BuildOpeningsContext): void {
  const { blueprint, config, floor, floorBatcher, gableUpperBatcher } = ctx;
  const floorPlateY = floor.elevationY + floor.wallHeight;

  let openingCounter = 0;
  const totalOpenings = Math.max(
    1,
    floor.walls.reduce((acc, w) => acc + w.openings.length, 0),
  );

  for (const wall of floor.walls) {
    if (wall.openings.length === 0) {
      continue;
    }
    const frame = computeWallFrame(wall, floor, config);
    if (!frame) {
      continue;
    }

    const sortedWallOpenings = [...wall.openings].sort(
      (a, b) => a.offsetAlongWall - b.offsetAlongWall,
    );

    for (let opIdx = 0; opIdx < sortedWallOpenings.length; opIdx++) {
      const opening = sortedWallOpenings[opIdx]!;
      const prevOp = opIdx > 0 ? sortedWallOpenings[opIdx - 1]! : null;
      const nextOp =
        opIdx + 1 < sortedWallOpenings.length ? sortedWallOpenings[opIdx + 1]! : null;
      const maxLeftCasingSpan = prevOp
        ? Math.max(0.008, (opening.offsetAlongWall - (prevOp.offsetAlongWall + prevOp.width)) * 0.5 - 0.002)
        : Infinity;
      const maxRightCasingSpan = nextOp
        ? Math.max(0.008, (nextOp.offsetAlongWall - (opening.offsetAlongWall + opening.width)) * 0.5 - 0.002)
        : Infinity;

      const profile = getOpeningProfile(opening, floor.elevationY);
      const order = 0.05 + (openingCounter / totalOpenings) * 0.8;
      openingCounter++;

      // If an opening lies entirely above the floor plate (e.g. a gable triangle dormer window),
      // place it in `gableUpperBatcher` so it lifts cleanly with the roof in Dollhouse mode!
      const targetBatcher =
        wall.extendsToRoof && profile.yBot >= floorPlateY - 0.05
          ? gableUpperBatcher
          : floorBatcher;

      switch (opening.kind) {
        case 'window':
        case 'panoramic':
          emitWindowAssembly(
            targetBatcher,
            frame,
            profile,
            blueprint,
            config,
            order,
            maxLeftCasingSpan,
            maxRightCasingSpan,
          );
          break;
        case 'door_exterior':
          emitExteriorDoorAssembly(
            targetBatcher,
            wall,
            frame,
            profile,
            floor.level,
            floor.elevationY,
            blueprint,
            config,
            order,
            maxLeftCasingSpan,
            maxRightCasingSpan,
          );
          break;
        case 'door_interior':
          emitInteriorDoorAssembly(targetBatcher, frame, profile, order);
          break;
        case 'arch':
          emitArchAssembly(targetBatcher, frame, profile, order);
          break;
      }
    }
  }

  // Porch / terrace / loggia structural columns
  const columnStage =
    floor.level === 1
      ? ASSEMBLY_STAGES.FLOOR1_EXTERIOR_WALLS
      : ASSEMBLY_STAGES.FLOOR2_AND_GABLES;
  const colCount = Math.max(1, floor.columns.length);
  floor.columns.forEach((col, i) => {
    emitColumn(floorBatcher, col, floor.elevationY, config, columnStage, 0.72 + (i / colCount) * 0.24);
  });

  // Exterior porch/terrace guardrails & interior second-light gallery railings (deduplicated posts!)
  const placedNewelPosts: Vec2[] = [];
  const railCount = Math.max(1, floor.railings.length);
  floor.railings.forEach((railing, i) => {
    emitRailing(
      floorBatcher,
      railing,
      floor,
      config,
      placedNewelPosts,
      ASSEMBLY_STAGES.OPENINGS_AND_RAILINGS,
      0.65 + (i / railCount) * 0.25,
    );
  });

  // Sloped architectural stair handrails on covered porch/terrace entry steps (Stage 5, ZERO extra draw calls!)
  if (floor.level === 1 && blueprint.foundation.entrySteps.length > 0) {
    emitEntryStairRailings(
      floorBatcher,
      blueprint,
      floor,
      config,
      placedNewelPosts,
      ASSEMBLY_STAGES.OPENINGS_AND_RAILINGS,
      0.92,
    );
  }
}

/* -------------------------------------------------------------------------- */
/*  Exact Mitered 2D Polygon Ring & Material Role Helpers                     */
/* -------------------------------------------------------------------------- */

function signedArea2D(pts: readonly (readonly [number, number])[]): number {
  let area2 = 0;
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[i]!;
    const b = pts[(i + 1) % n]!;
    area2 += a[0] * b[1] - b[0] * a[1];
  }
  return area2 * 0.5;
}

/**
 * Computes exact mitered inward offset (`inset > 0`) or outward offset (`inset < 0`) of a
 * convex CCW 2D contour in wall `(s, y)` coordinates, supporting per-edge offset distances.
 */
function offsetContour2D(
  contour: readonly (readonly [number, number])[],
  edgeOffsets: readonly number[],
): [number, number][] {
  const n = contour.length;
  const normals: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const a = contour[i]!;
    const b = contour[(i + 1) % n]!;
    const ds = b[0] - a[0];
    const dy = b[1] - a[1];
    const len = Math.hypot(ds, dy) || 1;
    // Inward unit normal of CCW polygon in (s, y)
    normals.push([-dy / len, ds / len]);
  }

  const out: [number, number][] = [];
  for (let i = 0; i < n; i++) {
    const prevIdx = (i - 1 + n) % n;
    const curr = contour[i]!;
    const nPrev = normals[prevIdx]!;
    const nCurr = normals[i]!;
    const dPrev = edgeOffsets[prevIdx]!;
    const dCurr = edgeOffsets[i]!;

    const det = nPrev[0] * nCurr[1] - nPrev[1] * nCurr[0];
    let dx: number;
    let dy: number;
    if (Math.abs(det) > 1e-4) {
      dx = (dPrev * nCurr[1] - dCurr * nPrev[1]) / det;
      dy = (nPrev[0] * dCurr - nCurr[0] * dPrev) / det;
      const maxShift = Math.max(Math.abs(dPrev), Math.abs(dCurr)) * 2.5;
      const shiftLen = Math.hypot(dx, dy);
      if (shiftLen > maxShift && shiftLen > 1e-6) {
        dx = (dx / shiftLen) * maxShift;
        dy = (dy / shiftLen) * maxShift;
      }
    } else {
      const avgD = (dPrev + dCurr) * 0.5;
      dx = nCurr[0] * avgD;
      dy = nCurr[1] * avgD;
    }
    out.push([curr[0] + dx, curr[1] + dy]);
  }
  return out;
}

/**
 * Emits a 100% watertight, zero-overlap mitered polygonal frame prism between `outer` and `inner`
 * CCW 2D contours in wall `(s, y)` space across depth `w ∈ [wMin, wMax]`.
 */
function emitMiteredContourRing(
  batcher: MeshBatcher,
  role: HouseMaterialRole,
  frame: WallFrame,
  outer: readonly (readonly [number, number])[],
  inner: readonly (readonly [number, number])[],
  wMin: number,
  wMax: number,
  stage: number,
  buildOrder: number,
  anchor: Vec3,
  skipEdgeIndices?: ReadonlySet<number>,
  emitBackFace = true,
): void {
  const n = outer.length;
  if (n < 3 || inner.length !== n || wMax <= wMin + 1e-5) {
    return;
  }

  const bucket = batcher.bucket(role);
  const nPos: Vec3 = [frame.nx, 0, frame.nz];
  const nNeg: Vec3 = [-frame.nx, 0, -frame.nz];
  const depth = wMax - wMin;

  for (let i = 0; i < n; i++) {
    if (skipEdgeIndices?.has(i)) {
      continue;
    }
    const iNext = (i + 1) % n;
    const o0 = outer[i]!;
    const o1 = outer[iNext]!;
    const in0 = inner[i]!;
    const in1 = inner[iNext]!;

    const edgeLen = Math.hypot(o1[0] - o0[0], o1[1] - o0[1]);
    if (edgeLen < 1e-4) continue;

    // +N face (wMax)
    bucket.addQuad(
      wallPoint(frame, o0[0], o0[1], wMax),
      wallPoint(frame, o1[0], o1[1], wMax),
      wallPoint(frame, in1[0], in1[1], wMax),
      wallPoint(frame, in0[0], in0[1], wMax),
      [o0[0], o0[1]],
      [o1[0], o1[1]],
      [in1[0], in1[1]],
      [in0[0], in0[1]],
      stage,
      buildOrder,
      anchor,
      nPos,
    );

    // -N face (wMin)
    if (emitBackFace) {
      bucket.addQuad(
        wallPoint(frame, o1[0], o1[1], wMin),
        wallPoint(frame, o0[0], o0[1], wMin),
        wallPoint(frame, in0[0], in0[1], wMin),
        wallPoint(frame, in1[0], in1[1], wMin),
        [o1[0], o1[1]],
        [o0[0], o0[1]],
        [in0[0], in0[1]],
        [in1[0], in1[1]],
        stage,
        buildOrder,
        anchor,
        nNeg,
      );
    }

    // Inner reveal face (facing inward into opening)
    const inLen = Math.hypot(in1[0] - in0[0], in1[1] - in0[1]);
    if (inLen > 1e-4) {
      bucket.addQuad(
        wallPoint(frame, in0[0], in0[1], wMin),
        wallPoint(frame, in0[0], in0[1], wMax),
        wallPoint(frame, in1[0], in1[1], wMax),
        wallPoint(frame, in1[0], in1[1], wMin),
        [0, 0],
        [depth, 0],
        [depth, inLen],
        [0, inLen],
        stage,
        buildOrder,
        anchor,
      );
    }

    // Outer perimeter rim face (facing outward)
    bucket.addQuad(
      wallPoint(frame, o0[0], o0[1], wMin),
      wallPoint(frame, o1[0], o1[1], wMin),
      wallPoint(frame, o1[0], o1[1], wMax),
      wallPoint(frame, o0[0], o0[1], wMax),
      [0, 0],
      [edgeLen, 0],
      [edgeLen, depth],
      [0, depth],
      stage,
      buildOrder,
      anchor,
    );

    // Cap open miter ends when neighboring edge is skipped (e.g. bottom edge of casing)
    const prevIdx = (i - 1 + n) % n;
    if (skipEdgeIndices?.has(prevIdx)) {
      bucket.addQuad(
        wallPoint(frame, o0[0], o0[1], wMin),
        wallPoint(frame, o0[0], o0[1], wMax),
        wallPoint(frame, in0[0], in0[1], wMax),
        wallPoint(frame, in0[0], in0[1], wMin),
        [0, 0],
        [depth, 0],
        [depth, 0.1],
        [0, 0.1],
        stage,
        buildOrder,
        anchor,
      );
    }
    if (skipEdgeIndices?.has(iNext)) {
      bucket.addQuad(
        wallPoint(frame, o1[0], o1[1], wMax),
        wallPoint(frame, o1[0], o1[1], wMin),
        wallPoint(frame, in1[0], in1[1], wMin),
        wallPoint(frame, in1[0], in1[1], wMax),
        [0, 0],
        [depth, 0],
        [depth, 0.1],
        [0, 0.1],
        stage,
        buildOrder,
        anchor,
      );
    }
  }
}

function resolveCasingRole(
  casingStyle: CasingStyle,
  config: HouseVisualConfig,
): HouseMaterialRole {
  if (casingStyle === 'eared_dark' && config.trimColor === 'chocolate_ears') {
    return 'dark_eared_casing';
  }
  if (config.trimColor === 'white_ral9003') {
    return 'white_accent';
  }
  return 'trim';
}

function resolveColorRole(
  colorRole: 'trim' | 'facade' | 'dark' | undefined,
  config: HouseVisualConfig,
): HouseMaterialRole {
  if (colorRole === 'facade') {
    return 'facade_timber';
  }
  if (colorRole === 'dark') {
    return config.trimColor === 'chocolate_ears' ? 'dark_eared_casing' : 'trim';
  }
  if (config.trimColor === 'white_ral9003' || config.trimColor === 'chocolate_ears') {
    return 'white_accent';
  }
  return 'trim';
}

/* -------------------------------------------------------------------------- */
/*  Window & Panoramic Glazing Assembly                                       */
/* -------------------------------------------------------------------------- */

function emitWindowAssembly(
  batcher: MeshBatcher,
  frame: WallFrame,
  profile: OpeningProfile,
  blueprint: HouseBlueprint,
  config: HouseVisualConfig,
  buildOrder: number,
  maxLeftCasingSpan = Infinity,
  maxRightCasingSpan = Infinity,
): void {
  const { opening, s0, s1, yBot, maxTopY } = profile;
  const stage = ASSEMBLY_STAGES.OPENINGS_AND_RAILINGS;
  const contour = profile.contour2D();
  const width = s1 - s0;
  const sMid = (s0 + s1) * 0.5;
  const anchor = wallPoint(frame, sMid, yBot, 0);

  const isPanoramic = opening.kind === 'panoramic';
  const effectiveCasingStyle: CasingStyle =
    opening.casingStyle ?? blueprint.architecturalStyle.defaultCasingStyle;
  const frameW = isPanoramic ? 0.062 : effectiveCasingStyle === 'eared_dark' ? 0.042 : 0.056;
  const frameD = Math.min(frame.thickness * 0.72, 0.116);
  const outSign: 1 | -1 = frame.outSign === 0 ? 1 : frame.outSign;

  // 1. Exact mitered outer perimeter frame (0.000m² corner overlap on rect/trapezoid/gable_triangle!)
  const n = contour.length;
  const innerFrame = offsetContour2D(contour, Array(n).fill(frameW));
  const hasValidInnerFrame = signedArea2D(innerFrame) > 0.01;
  if (hasValidInnerFrame) {
    emitMiteredContourRing(
      batcher,
      'window_frame',
      frame,
      contour,
      innerFrame,
      -frameD * 0.5,
      frameD * 0.5,
      stage,
      buildOrder,
      anchor,
    );
  }

  // 1b. Recessed inner sash step / glazing bead for crisp multi-plane triple-glazed window depth
  const sashW = isPanoramic ? 0.022 : 0.02;
  const sashD = Math.max(0.048, frameD * 0.56);
  const innerSash = hasValidInnerFrame
    ? offsetContour2D(innerFrame, Array(n).fill(sashW))
    : innerFrame;
  const hasValidSash = hasValidInnerFrame && signedArea2D(innerSash) > 0.008;
  if (hasValidSash) {
    emitMiteredContourRing(
      batcher,
      'window_frame',
      frame,
      innerFrame,
      innerSash,
      -sashD * 0.5,
      sashD * 0.5,
      stage,
      buildOrder + 0.02,
      anchor,
    );
  }

  const glassContour = hasValidSash ? innerSash : hasValidInnerFrame ? innerFrame : contour;

  // 2. Single-sheet translucent double-sided glazing at w = 0 (half mobile overdraw, >=18mm clear of muntins!)
  if (opening.hasGlazing !== false && glassContour.length >= 3) {
    const glassBucket = batcher.bucket('glass');
    const nFace: Vec3 = [frame.nx * outSign, 0, frame.nz * outSign];

    for (let i = 1; i + 1 < glassContour.length; i++) {
      const p0 = glassContour[0]!;
      const p1 = glassContour[i]!;
      const p2 = glassContour[i + 1]!;
      if (outSign === 1) {
        glassBucket.addTriangle(
          wallPoint(frame, p0[0], p0[1], 0),
          wallPoint(frame, p1[0], p1[1], 0),
          wallPoint(frame, p2[0], p2[1], 0),
          [p0[0] - s0, p0[1] - yBot],
          [p1[0] - s0, p1[1] - yBot],
          [p2[0] - s0, p2[1] - yBot],
          stage,
          buildOrder + 0.04,
          anchor,
          nFace,
        );
      } else {
        glassBucket.addTriangle(
          wallPoint(frame, p0[0], p0[1], 0),
          wallPoint(frame, p2[0], p2[1], 0),
          wallPoint(frame, p1[0], p1[1], 0),
          [p0[0] - s0, p0[1] - yBot],
          [p2[0] - s0, p2[1] - yBot],
          [p1[0] - s0, p1[1] - yBot],
          stage,
          buildOrder + 0.04,
          anchor,
          nFace,
        );
      }
    }
  }

  // 3. Split non-overlapping mullions, muntins & transoms (0.000m² bar-to-bar intersection overlap!)
  const mullionSpec = opening.mullions;
  const cols =
    mullionSpec !== undefined
      ? mullionSpec.cols
      : width >= 2.1
        ? 3
        : width >= 1.15
          ? 2
          : 1;
  const rows = mullionSpec !== undefined ? mullionSpec.rows : 1;
  const barThickness = isPanoramic ? 0.046 : mullionSpec && (cols >= 3 || rows >= 3) ? 0.024 : 0.036;
  const frameInset = frameW + (hasValidSash ? sashW : 0);
  // Generous >= 18..34mm half-depth separation from glass sheet at w = 0 for mobile 16-bit depth safety!
  const transomDepth = Math.max(0.052, Math.min(sashD - 0.004, frameD * 0.52));
  const barDepthV = isPanoramic ? Math.max(0.056, sashD - 0.004) : 0.044;
  const barDepthH = isPanoramic ? 0.048 : 0.038;

  const axisT: Vec3 = [frame.tx, 0, frame.tz];
  const axisU: Vec3 = [0, 1, 0];
  const axisN: Vec3 = [frame.nx, 0, frame.nz];
  const frameBucket = batcher.bucket('window_frame');

  // Collect exact vertical divider center positions so horizontal bars split cleanly between them
  // Terminate strictly inside `innerSash` (`+frameInset + 0.002`) -> ZERO bar-to-sash coplanar overlap!
  const vDividers: number[] = [];
  for (let c = 1; c < cols; c++) {
    const sBar = s0 + (width * c) / cols;
    const topAtBar = profile.topYAt(sBar) - frameInset - 0.002;
    const botAtBar = yBot + frameInset + 0.002;
    const barH = topAtBar - botAtBar;
    if (barH > 0.05) {
      vDividers.push(sBar);
      frameBucket.addOrientedBox(
        wallPoint(frame, sBar, botAtBar + barH * 0.5, 0),
        axisT,
        axisU,
        axisN,
        barThickness,
        barH,
        barDepthV,
        stage,
        buildOrder + 0.05,
        anchor,
      );
    }
  }

  // Helper emitting horizontal bar segments split strictly between vertical mullions (ZERO crossing overlap!)
  const emitSplitHorizontalBar = (yBar: number, barH: number, barDepth: number): void => {
    const span = profile.horizontalSpanAtY(yBar);
    if (!span) return;
    const sMinBar = span[0] + frameInset + 0.002;
    const sMaxBar = span[1] - frameInset - 0.002;
    if (sMaxBar <= sMinBar + 0.04) return;

    const halfV = barThickness * 0.5;
    const cuts = vDividers.filter((sv) => sv > sMinBar + halfV + 0.01 && sv < sMaxBar - halfV - 0.01);
    let cursor = sMinBar;
    for (const sv of cuts) {
      const segEnd = sv - halfV;
      if (segEnd - cursor > 0.025) {
        frameBucket.addOrientedBox(
          wallPoint(frame, (cursor + segEnd) * 0.5, yBar, 0),
          axisT,
          axisU,
          axisN,
          segEnd - cursor,
          barH,
          barDepth,
          stage,
          buildOrder + 0.05,
          anchor,
        );
      }
      cursor = sv + halfV;
    }
    if (sMaxBar - cursor > 0.025) {
      frameBucket.addOrientedBox(
        wallPoint(frame, (cursor + sMaxBar) * 0.5, yBar, 0),
        axisT,
        axisU,
        axisN,
        sMaxBar - cursor,
        barH,
        barDepth,
        stage,
        buildOrder + 0.05,
        anchor,
      );
    }
  };

  // Horizontal muntin grid dividers
  const baseRectH = Math.min(profile.leftTopY, profile.rightTopY) - yBot;
  const effectiveRowSpan = baseRectH > 0.25 ? baseRectH : maxTopY - yBot;
  for (let r = 1; r < rows; r++) {
    const yBar = yBot + (effectiveRowSpan * r) / rows;
    if (
      mullionSpec?.transomHeight !== undefined &&
      Math.abs(yBar - (yBot + mullionSpec.transomHeight)) < 0.08
    ) {
      continue;
    }
    emitSplitHorizontalBar(yBar, barThickness, barDepthH);
  }

  // Optional horizontal transom bar
  if (mullionSpec?.transomHeight !== undefined && mullionSpec.transomHeight > 0.1) {
    emitSplitHorizontalBar(yBot + mullionSpec.transomHeight, 0.05, transomDepth);
  }

  // 4. Sloped exterior watershed drip sill (отлив) & interior wooden windowsill (подоконник)
  const casingStyle: CasingStyle = effectiveCasingStyle;
  const casingRole = resolveCasingRole(casingStyle, config);
  const sillRole: HouseMaterialRole =
    casingRole === 'dark_eared_casing'
      ? 'dark_eared_casing'
      : config.trimColor === 'white_ral9003' || config.trimColor === 'chocolate_ears'
        ? 'white_accent'
        : 'trim';

  const hasSill = opening.sillHeight > 0.05;
  if (hasSill) {
    const extSillDepth = casingStyle === 'eared_dark' ? 0.072 : 0.068;
    const sillExtL = Math.min(0.052, maxLeftCasingSpan);
    const sillExtR = Math.min(0.052, maxRightCasingSpan);
    emitSlopedExteriorDripSill(
      batcher,
      sillRole,
      frame,
      s0 - sillExtL,
      s1 + sillExtR,
      yBot,
      outSign,
      extSillDepth,
      stage,
      buildOrder + 0.06,
      anchor,
    );

    const intSillDepth = 0.058;
    const intSillW = -outSign * (frame.halfThickness + intSillDepth * 0.5 - 0.002);
    const intExtL = Math.min(0.038, maxLeftCasingSpan);
    const intExtR = Math.min(0.038, maxRightCasingSpan);
    const intSillWTotal = width + intExtL + intExtR;
    const intSillSMid = s0 - intExtL + intSillWTotal * 0.5;
    batcher.bucket('window_frame').addOrientedBox(
      wallPoint(frame, intSillSMid, yBot - 0.012, intSillW),
      axisT,
      axisU,
      axisN,
      intSillWTotal,
      0.026,
      intSillDepth,
      stage,
      buildOrder + 0.06,
      anchor,
    );
  }

  // 5. Exterior & interior casings (наличники) with zero corner overlap & authentic Begonia ears!
  emitOpeningCasings(
    batcher,
    frame,
    profile,
    casingStyle,
    casingRole,
    outSign,
    hasSill,
    stage,
    buildOrder + 0.08,
    anchor,
    maxLeftCasingSpan,
    maxRightCasingSpan,
  );
}

/**
 * Emits a realistic sloped architectural window drip sill (`отлив`) sloping gently outward
 * with a crisp vertical front watershed drip nose & clean side return caps.
 */
function emitSlopedExteriorDripSill(
  batcher: MeshBatcher,
  role: HouseMaterialRole,
  frame: WallFrame,
  sL: number,
  sR: number,
  yBot: number,
  outSign: 1 | -1,
  projDepth: number,
  stage: number,
  buildOrder: number,
  anchor: Vec3,
): void {
  const len = sR - sL;
  if (len < 0.05) return;

  const wInner = outSign * (frame.halfThickness - 0.004);
  const wOuter = outSign * (frame.halfThickness + projDepth);
  const yTopIn = yBot + 0.01;
  const yTopOut = yBot - 0.004;
  const yBotOut = yTopOut - 0.018;
  const yBotIn = yBot - 0.022;

  const bucket = batcher.bucket(role);
  const pt = (s: number, y: number, w: number) => wallPoint(frame, s, y, w);
  const nOut: Vec3 = [frame.nx * outSign, 0, frame.nz * outSign];

  if (outSign === 1) {
    // Top sloped watershed face (+Y, +N)
    bucket.addQuad(
      pt(sL, yTopOut, wOuter),
      pt(sR, yTopOut, wOuter),
      pt(sR, yTopIn, wInner),
      pt(sL, yTopIn, wInner),
      [0, 0],
      [len, 0],
      [len, projDepth],
      [0, projDepth],
      stage,
      buildOrder,
      anchor,
    );
    // Front drip nose (+N)
    bucket.addQuad(
      pt(sL, yBotOut, wOuter),
      pt(sR, yBotOut, wOuter),
      pt(sR, yTopOut, wOuter),
      pt(sL, yTopOut, wOuter),
      [0, 0],
      [len, 0],
      [len, 0.018],
      [0, 0.018],
      stage,
      buildOrder,
      anchor,
      nOut,
    );
    // Underside soffit (-Y)
    bucket.addQuad(
      pt(sL, yBotIn, wInner),
      pt(sR, yBotIn, wInner),
      pt(sR, yBotOut, wOuter),
      pt(sL, yBotOut, wOuter),
      [0, 0],
      [len, 0],
      [len, projDepth],
      [0, projDepth],
      stage,
      buildOrder,
      anchor,
      [0, -1, 0],
    );
    // Left (-T) & Right (+T) end caps
    bucket.addQuad(
      pt(sL, yBotIn, wInner),
      pt(sL, yBotOut, wOuter),
      pt(sL, yTopOut, wOuter),
      pt(sL, yTopIn, wInner),
      [0, 0],
      [projDepth, 0],
      [projDepth, 0.02],
      [0, 0.02],
      stage,
      buildOrder,
      anchor,
      [-frame.tx, 0, -frame.tz],
    );
    bucket.addQuad(
      pt(sR, yBotOut, wOuter),
      pt(sR, yBotIn, wInner),
      pt(sR, yTopIn, wInner),
      pt(sR, yTopOut, wOuter),
      [0, 0],
      [projDepth, 0],
      [projDepth, 0.02],
      [0, 0.02],
      stage,
      buildOrder,
      anchor,
      [frame.tx, 0, frame.tz],
    );
  } else {
    // Top sloped watershed face (+Y, -N)
    bucket.addQuad(
      pt(sR, yTopOut, wOuter),
      pt(sL, yTopOut, wOuter),
      pt(sL, yTopIn, wInner),
      pt(sR, yTopIn, wInner),
      [0, 0],
      [len, 0],
      [len, projDepth],
      [0, projDepth],
      stage,
      buildOrder,
      anchor,
    );
    // Front drip nose (-N)
    bucket.addQuad(
      pt(sR, yBotOut, wOuter),
      pt(sL, yBotOut, wOuter),
      pt(sL, yTopOut, wOuter),
      pt(sR, yTopOut, wOuter),
      [0, 0],
      [len, 0],
      [len, 0.018],
      [0, 0.018],
      stage,
      buildOrder,
      anchor,
      nOut,
    );
    // Underside soffit (-Y)
    bucket.addQuad(
      pt(sR, yBotIn, wInner),
      pt(sL, yBotIn, wInner),
      pt(sL, yBotOut, wOuter),
      pt(sR, yBotOut, wOuter),
      [0, 0],
      [len, 0],
      [len, projDepth],
      [0, projDepth],
      stage,
      buildOrder,
      anchor,
      [0, -1, 0],
    );
    // Left (-T) & Right (+T) end caps
    bucket.addQuad(
      pt(sL, yBotOut, wOuter),
      pt(sL, yBotIn, wInner),
      pt(sL, yTopIn, wInner),
      pt(sL, yTopOut, wOuter),
      [0, 0],
      [projDepth, 0],
      [projDepth, 0.02],
      [0, 0.02],
      stage,
      buildOrder,
      anchor,
      [-frame.tx, 0, -frame.tz],
    );
    bucket.addQuad(
      pt(sR, yBotIn, wInner),
      pt(sR, yBotOut, wOuter),
      pt(sR, yTopOut, wOuter),
      pt(sR, yTopIn, wInner),
      [0, 0],
      [projDepth, 0],
      [projDepth, 0.02],
      [0, 0.02],
      stage,
      buildOrder,
      anchor,
      [frame.tx, 0, frame.tz],
    );
  }
}

function emitOpeningCasings(
  batcher: MeshBatcher,
  frame: WallFrame,
  profile: OpeningProfile,
  casingStyle: CasingStyle,
  casingRole: HouseMaterialRole,
  outSign: 1 | -1,
  includeBottomApron: boolean,
  stage: number,
  buildOrder: number,
  anchor: Vec3,
  maxLeftCasingSpan = Infinity,
  maxRightCasingSpan = Infinity,
): void {
  const { s0, s1, yBot, leftTopY, rightTopY, isGableTriangle } = profile;
  const width = s1 - s0;
  const axisT: Vec3 = [frame.tx, 0, frame.tz];
  const axisU: Vec3 = [0, 1, 0];
  const axisN: Vec3 = [frame.nx, 0, frame.nz];

  const isEared = casingStyle === 'eared_dark';
  const casingW = isEared ? 0.132 : casingStyle === 'minimal_modern' ? 0.058 : 0.088;
  // Crisp >=28..44mm exterior projection keeps casings well outside mobile 16-bit depth Z-fighting!
  const extDepth = isEared ? 0.044 : casingStyle === 'minimal_modern' ? 0.028 : 0.032;
  const intDepth = 0.022;
  // Architectural 6mm setback from opening cut edge keeps casing sides 100% clear of wall reveal faces (zero 0.0mm coplanar Z-fighting!)
  const revealSetback = 0.006;

  const leftOutExt = Math.min(casingW, Math.max(0.012, maxLeftCasingSpan - revealSetback));
  const rightOutExt = Math.min(casingW, Math.max(0.012, maxRightCasingSpan - revealSetback));
  const leftJambW = Math.max(0.012, leftOutExt);
  const rightJambW = Math.max(0.012, rightOutExt);
  const leftJambCenterS = s0 - revealSetback - leftJambW * 0.5;
  const rightJambCenterS = s1 + revealSetback + rightJambW * 0.5;

  const isFlatTop = !isGableTriangle && Math.abs(rightTopY - leftTopY) < 1e-3;
  const contour = profile.contour2D();

  const sides: readonly {
    readonly sign: 1 | -1;
    readonly depth: number;
    readonly role: HouseMaterialRole;
    readonly ears: boolean;
    readonly isExt: boolean;
  }[] = [
    { sign: outSign, depth: extDepth, role: casingRole, ears: isEared, isExt: true },
    {
      sign: (-outSign) as 1 | -1,
      depth: intDepth,
      role: casingRole === 'dark_eared_casing' ? 'interior_wall' : casingRole,
      ears: false,
      isExt: false,
    },
  ];

  for (const side of sides) {
    // Embed back face 5mm inside wall so casings seat flush into timber bevel grooves without air gaps
    const boxDepth = side.depth + 0.005;
    const wCenter = side.sign * (frame.halfThickness + (side.depth - 0.005) * 0.5);
    const wMin =
      side.sign === 1
        ? frame.halfThickness - 0.005
        : -(frame.halfThickness + side.depth);
    const wMax =
      side.sign === 1
        ? frame.halfThickness + side.depth
        : -(frame.halfThickness - 0.005);

    const bucket = batcher.bucket(side.role);

    if (isFlatTop) {
      // Clean non-overlapping architectural casing assembly: jambs butt strictly below header & above sill/apron!
      const jambBotY = includeBottomApron ? (side.isExt ? yBot + 0.01 : yBot) : yBot;
      const headBotY = leftTopY + revealSetback;
      const jambH = Math.max(0.05, headBotY - jambBotY);

      // Left & right vertical jamb casings
      bucket.addOrientedBox(
        wallPoint(frame, leftJambCenterS, jambBotY + jambH * 0.5, wCenter),
        axisT,
        axisU,
        axisN,
        leftJambW,
        jambH,
        boxDepth,
        stage,
        buildOrder,
        anchor,
      );
      bucket.addOrientedBox(
        wallPoint(frame, rightJambCenterS, jambBotY + jambH * 0.5, wCenter),
        axisT,
        axisU,
        axisN,
        rightJambW,
        jambH,
        boxDepth,
        stage,
        buildOrder,
        anchor,
      );

      // Upper header casing resting cleanly ON TOP of jambs (zero corner overlap!)
      const earExt = side.ears ? 0.138 : 0;
      const headExtL = Math.min(revealSetback + leftJambW + earExt, maxLeftCasingSpan);
      const headExtR = Math.min(revealSetback + rightJambW + earExt, maxRightCasingSpan);
      const headW = width + headExtL + headExtR;
      const headSMid = s0 - headExtL + headW * 0.5;
      const headH = casingW * (side.ears ? 1.05 : 1.0);
      const headProjExtra = side.ears ? 0.008 : 0;
      const headDepth = boxDepth + headProjExtra;
      const wHead = side.sign * (frame.halfThickness + (side.depth + headProjExtra - 0.005) * 0.5);

      bucket.addOrientedBox(
        wallPoint(frame, headSMid, headBotY + headH * 0.5, wHead),
        axisT,
        axisU,
        axisN,
        headW,
        headH,
        headDepth,
        stage,
        buildOrder,
        anchor,
      );

      // Signature Begonia stepped crown cornice cap seated strictly ON TOP of header (0.000m² overlap!)
      if (side.ears) {
        const crownH = 0.032;
        const crownProj = headProjExtra + 0.014;
        const crownDepth = boxDepth + crownProj;
        const wCrown = side.sign * (frame.halfThickness + (side.depth + crownProj - 0.005) * 0.5);
        const crownExtL = Math.min(headExtL + 0.024, maxLeftCasingSpan);
        const crownExtR = Math.min(headExtR + 0.024, maxRightCasingSpan);
        const crownW = width + crownExtL + crownExtR;
        const crownSMid = s0 - crownExtL + crownW * 0.5;
        bucket.addOrientedBox(
          wallPoint(frame, crownSMid, headBotY + headH + crownH * 0.5, wCrown),
          axisT,
          axisU,
          axisN,
          crownW,
          crownH,
          crownDepth,
          stage,
          buildOrder,
          anchor,
        );
      }

      // Bottom apron casing below sill (and iconic Begonia downward jamb ear drops!)
      if (includeBottomApron) {
        const apronTopY = side.isExt ? yBot - 0.022 : yBot - 0.025;
        const apronH = casingW * 0.86;
        const apronBotY = apronTopY - apronH;
        const apronW = width + (revealSetback + leftJambW) + (revealSetback + rightJambW);
        const apronSMid = s0 - revealSetback - leftJambW + apronW * 0.5;
        bucket.addOrientedBox(
          wallPoint(frame, apronSMid, apronBotY + apronH * 0.5, wCenter),
          axisT,
          axisU,
          axisN,
          apronW,
          apronH,
          boxDepth,
          stage,
          buildOrder,
          anchor,
        );

        // Signature Begonia pointed/flared lower jamb ear drops below the bottom apron (begoniya/exterior_01.jpg!)
        if (side.ears) {
          const dropH = 0.072;
          bucket.addOrientedBox(
            wallPoint(frame, leftJambCenterS, apronBotY - dropH * 0.5, wCenter),
            axisT,
            axisU,
            axisN,
            leftJambW,
            dropH,
            boxDepth,
            stage,
            buildOrder,
            anchor,
          );
          bucket.addOrientedBox(
            wallPoint(frame, rightJambCenterS, apronBotY - dropH * 0.5, wCenter),
            axisT,
            axisU,
            axisN,
            rightJambW,
            dropH,
            boxDepth,
            stage,
            buildOrder,
            anchor,
          );
        }
      }
    } else {
      // Exact mitered sloped trapezoid / gable-triangle casing ring (ZERO protruding corners & ZERO overlap!)
      // Contour edges in CCW order: 0 = bottom (s0->s1), 1 = right jamb, 2..n-2 = sloped top(s), n-1 = left jamb
      const nC = contour.length;
      const baseInner: [number, number][] = contour.map((pt, idx) => {
        if (includeBottomApron && (idx === 0 || idx === 1)) {
          return [pt[0], side.isExt ? pt[1] + 0.01 : pt[1]];
        }
        return [pt[0], pt[1]];
      });
      const setbackOffsets = Array.from({ length: nC }, (_, ei) => (ei === 0 ? 0 : -revealSetback));
      const trimInner = offsetContour2D(baseInner, setbackOffsets);
      const outwardOffsets: number[] = [];
      for (let ei = 0; ei < nC; ei++) {
        if (ei === 0) {
          outwardOffsets.push(0); // bottom edge skipped; apron emitted cleanly below drip sill
        } else if (ei === 1) {
          outwardOffsets.push(-rightJambW);
        } else if (ei === nC - 1) {
          outwardOffsets.push(-leftJambW);
        } else {
          outwardOffsets.push(-casingW);
        }
      }
      const trimOuter = offsetContour2D(trimInner, outwardOffsets);
      // Clamp outer X extents strictly to neighboring opening midpoint clearances
      for (let vi = 0; vi < trimOuter.length; vi++) {
        const pt = trimOuter[vi]!;
        if (pt[0] < s0 - maxLeftCasingSpan) pt[0] = s0 - maxLeftCasingSpan;
        if (pt[0] > s1 + maxRightCasingSpan) pt[0] = s1 + maxRightCasingSpan;
      }

      emitMiteredContourRing(
        batcher,
        side.role,
        frame,
        trimOuter,
        trimInner,
        wMin,
        wMax,
        stage,
        buildOrder,
        anchor,
        new Set([0]),
        false,
      );

      if (includeBottomApron) {
        const apronTopY = side.isExt ? yBot - 0.022 : yBot - 0.025;
        const apronH = casingW * 0.86;
        const apronW = width + (revealSetback + leftJambW) + (revealSetback + rightJambW);
        const apronSMid = s0 - revealSetback - leftJambW + apronW * 0.5;
        bucket.addOrientedBox(
          wallPoint(frame, apronSMid, apronTopY - apronH * 0.5, wCenter),
          axisT,
          axisU,
          axisN,
          apronW,
          apronH,
          boxDepth,
          stage,
          buildOrder,
          anchor,
        );
      }
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  Exterior Door, Interior Door & Arch Assemblies                            */
/* -------------------------------------------------------------------------- */

function emitExteriorDoorAssembly(
  batcher: MeshBatcher,
  wall: WallSpec,
  frame: WallFrame,
  profile: OpeningProfile,
  floorLevel: FloorSpec['level'],
  floorElevationY: number,
  blueprint: HouseBlueprint,
  config: HouseVisualConfig,
  buildOrder: number,
  maxLeftCasingSpan = Infinity,
  maxRightCasingSpan = Infinity,
): void {
  const { opening, s0, s1, yBot, maxTopY } = profile;
  const stage = ASSEMBLY_STAGES.OPENINGS_AND_RAILINGS;
  const width = s1 - s0;
  const height = maxTopY - yBot;
  const sMid = (s0 + s1) * 0.5;
  const anchor = wallPoint(frame, sMid, yBot, 0);
  const outSign: 1 | -1 = frame.outSign === 0 ? 1 : frame.outSign;

  const axisT: Vec3 = [frame.tx, 0, frame.tz];
  const axisU: Vec3 = [0, 1, 0];
  const axisN: Vec3 = [frame.nx, 0, frame.nz];

  const jambW = 0.058;
  const jambD = Math.min(frame.thickness * 0.86, 0.145);
  const frameBucket = batcher.bucket('window_frame');

  // Door jambs butt strictly beneath header (0.000m² corner overlap!)
  const jambH = Math.max(0.2, height - jambW);
  frameBucket.addOrientedBox(
    wallPoint(frame, s0 + jambW * 0.5, yBot + jambH * 0.5, 0),
    axisT,
    axisU,
    axisN,
    jambW,
    jambH,
    jambD,
    stage,
    buildOrder,
    anchor,
  );
  frameBucket.addOrientedBox(
    wallPoint(frame, s1 - jambW * 0.5, yBot + jambH * 0.5, 0),
    axisT,
    axisU,
    axisN,
    jambW,
    jambH,
    jambD,
    stage,
    buildOrder,
    anchor,
  );
  frameBucket.addOrientedBox(
    wallPoint(frame, sMid, maxTopY - jambW * 0.5, 0),
    axisT,
    axisU,
    axisN,
    width,
    jambW,
    jambD,
    stage,
    buildOrder,
    anchor,
  );

  // Metal architectural threshold sill (strictly between jambs, zero overlap!)
  const threshH = 0.038;
  const metalBucket = batcher.bucket('furniture_metal');
  metalBucket.addOrientedBox(
    wallPoint(frame, sMid, yBot + threshH * 0.5, outSign * 0.012),
    axisT,
    axisU,
    axisN,
    Math.max(0.2, width - jambW * 2 - 0.002),
    threshH,
    frame.thickness * 0.96,
    stage,
    buildOrder,
    anchor,
  );

  // Door leaf geometry honoring `opening.mullions` & double French vs modern 3-lite vs cottage archetypes!
  const leafW = Math.max(0.4, width - jambW * 2 - 0.008);
  const leafBotY = yBot + threshH + 0.004;
  const leafH = Math.max(1.2, maxTopY - jambW - leafBotY - 0.004);
  const leafThick = 0.056;
  const hasGlass = opening.hasGlazing !== false;
  const isDoubleDoor = width >= 1.25;
  const mullionCols = opening.mullions?.cols ?? (isDoubleDoor ? 2 : 1);
  const mullionRows = opening.mullions?.rows ?? 1;

  // Helper emitting a single-sheet glass pane at w = 0 inside `[sA, sB] × [yA, yB]`
  const emitDoorGlassPane = (sA: number, sB: number, yA: number, yB: number): void => {
    if (sB - sA < 0.04 || yB - yA < 0.04) return;
    const glassBucket = batcher.bucket('glass');
    const nFace: Vec3 = [frame.nx * outSign, 0, frame.nz * outSign];
    const p0 = wallPoint(frame, sA, yA, 0);
    const p1 = wallPoint(frame, sB, yA, 0);
    const p2 = wallPoint(frame, sB, yB, 0);
    const p3 = wallPoint(frame, sA, yB, 0);
    if (outSign === 1) {
      glassBucket.addQuad(
        p0,
        p1,
        p2,
        p3,
        [0, 0],
        [sB - sA, 0],
        [sB - sA, yB - yA],
        [0, yB - yA],
        stage,
        buildOrder + 0.05,
        anchor,
        nFace,
      );
    } else {
      glassBucket.addQuad(
        p1,
        p0,
        p3,
        p2,
        [0, 0],
        [sB - sA, 0],
        [sB - sA, yB - yA],
        [0, yB - yA],
        stage,
        buildOrder + 0.05,
        anchor,
        nFace,
      );
    }
  };

  if (!hasGlass) {
    frameBucket.addOrientedBox(
      wallPoint(frame, sMid, leafBotY + leafH * 0.5, 0),
      axisT,
      axisU,
      axisN,
      leafW,
      leafH,
      leafThick,
      stage,
      buildOrder + 0.04,
      anchor,
    );
  } else if (isDoubleDoor) {
    // Full-height architectural double French / terrace glass doors (Acacia front/loggia/terrace & Begonia rear patio!)
    const kickRailH = 0.16;
    const topRailH = 0.125;
    const outerStileW = 0.095;
    const centerAstragalW = 0.076;
    const glassBotY = leafBotY + kickRailH;
    const glassTopY = leafBotY + leafH - topRailH;
    const glassH = Math.max(0.4, glassTopY - glassBotY);
    const leafLeftS = sMid - leafW * 0.5;
    const leafRightS = sMid + leafW * 0.5;

    // Continuous bottom kick rail & top rail
    frameBucket.addOrientedBox(
      wallPoint(frame, sMid, leafBotY + kickRailH * 0.5, 0),
      axisT,
      axisU,
      axisN,
      leafW,
      kickRailH,
      leafThick,
      stage,
      buildOrder + 0.04,
      anchor,
    );
    frameBucket.addOrientedBox(
      wallPoint(frame, sMid, glassTopY + topRailH * 0.5, 0),
      axisT,
      axisU,
      axisN,
      leafW,
      topRailH,
      leafThick,
      stage,
      buildOrder + 0.04,
      anchor,
    );
    // Left, right & center astragal stiles strictly between bottom and top rails (0.000m² overlap!)
    frameBucket.addOrientedBox(
      wallPoint(frame, leafLeftS + outerStileW * 0.5, glassBotY + glassH * 0.5, 0),
      axisT,
      axisU,
      axisN,
      outerStileW,
      glassH,
      leafThick,
      stage,
      buildOrder + 0.04,
      anchor,
    );
    frameBucket.addOrientedBox(
      wallPoint(frame, leafRightS - outerStileW * 0.5, glassBotY + glassH * 0.5, 0),
      axisT,
      axisU,
      axisN,
      outerStileW,
      glassH,
      leafThick,
      stage,
      buildOrder + 0.04,
      anchor,
    );
    frameBucket.addOrientedBox(
      wallPoint(frame, sMid, glassBotY + glassH * 0.5, 0),
      axisT,
      axisU,
      axisN,
      centerAstragalW,
      glassH,
      leafThick + 0.01,
      stage,
      buildOrder + 0.04,
      anchor,
    );

    // Emit twin glazed leaves with exact split mullions per leaf
    const perLeafCols = Math.max(1, Math.round(mullionCols / 2));
    const perLeafRows = Math.max(1, mullionRows);
    const leafGlazingSpans: readonly [number, number][] = [
      [leafLeftS + outerStileW, sMid - centerAstragalW * 0.5],
      [sMid + centerAstragalW * 0.5, leafRightS - outerStileW],
    ];

    for (const [gL, gR] of leafGlazingSpans) {
      emitDoorGlassPane(gL, gR, glassBotY, glassTopY);
      const spanW = gR - gL;
      const muntinW = 0.024;
      const muntinDepth = 0.036;
      const vBars: number[] = [];
      for (let c = 1; c < perLeafCols; c++) {
        const sBar = gL + (spanW * c) / perLeafCols;
        vBars.push(sBar);
        frameBucket.addOrientedBox(
          wallPoint(frame, sBar, glassBotY + glassH * 0.5, 0),
          axisT,
          axisU,
          axisN,
          muntinW,
          glassH,
          muntinDepth,
          stage,
          buildOrder + 0.05,
          anchor,
        );
      }

      // Horizontal glazing bars (or sleek architectural upper transom bar when rows === 1 on tall French doors)
      const hBarYs: number[] = [];
      if (perLeafRows > 1) {
        for (let r = 1; r < perLeafRows; r++) {
          hBarYs.push(glassBotY + (glassH * r) / perLeafRows);
        }
      } else if (glassH >= 1.55) {
        hBarYs.push(glassBotY + glassH * 0.78);
      }
      for (const yBar of hBarYs) {
        let cur = gL;
        for (const sv of vBars) {
          const segEnd = sv - muntinW * 0.5;
          if (segEnd - cur > 0.02) {
            frameBucket.addOrientedBox(
              wallPoint(frame, (cur + segEnd) * 0.5, yBar, 0),
              axisT,
              axisU,
              axisN,
              segEnd - cur,
              perLeafRows === 1 ? 0.034 : muntinW,
              muntinDepth - 0.002,
              stage,
              buildOrder + 0.05,
              anchor,
            );
          }
          cur = sv + muntinW * 0.5;
        }
        if (gR - cur > 0.02) {
          frameBucket.addOrientedBox(
            wallPoint(frame, (cur + gR) * 0.5, yBar, 0),
            axisT,
            axisU,
            axisN,
            gR - cur,
            perLeafRows === 1 ? 0.034 : muntinW,
            muntinDepth - 0.002,
            stage,
            buildOrder + 0.05,
            anchor,
          );
        }
      }
    }
  } else if (mullionCols === 1 && mullionRows >= 3) {
    // Modern stacked multi-lite architectural entrance door (Junko front & rear 3-lite doors in yunko/facade_01.jpg!)
    const kickRailH = 0.22;
    const topRailH = 0.14;
    const stileW = 0.125;
    const dividerRailH = 0.088;
    const leafLeftS = sMid - leafW * 0.5;
    const leafRightS = sMid + leafW * 0.5;
    const innerTopY = leafBotY + leafH - topRailH;
    const innerBotY = leafBotY + kickRailH;
    const innerH = Math.max(0.4, innerTopY - innerBotY);
    const glassL = leafLeftS + stileW;
    const glassR = leafRightS - stileW;
    const glassW = Math.max(0.18, glassR - glassL);

    // Bottom rail, top rail & full-inner-height side stiles (0.000m² overlap!)
    frameBucket.addOrientedBox(
      wallPoint(frame, sMid, leafBotY + kickRailH * 0.5, 0),
      axisT,
      axisU,
      axisN,
      leafW,
      kickRailH,
      leafThick,
      stage,
      buildOrder + 0.04,
      anchor,
    );
    frameBucket.addOrientedBox(
      wallPoint(frame, sMid, innerTopY + topRailH * 0.5, 0),
      axisT,
      axisU,
      axisN,
      leafW,
      topRailH,
      leafThick,
      stage,
      buildOrder + 0.04,
      anchor,
    );
    frameBucket.addOrientedBox(
      wallPoint(frame, leafLeftS + stileW * 0.5, innerBotY + innerH * 0.5, 0),
      axisT,
      axisU,
      axisN,
      stileW,
      innerH,
      leafThick,
      stage,
      buildOrder + 0.04,
      anchor,
    );
    frameBucket.addOrientedBox(
      wallPoint(frame, leafRightS - stileW * 0.5, innerBotY + innerH * 0.5, 0),
      axisT,
      axisU,
      axisN,
      stileW,
      innerH,
      leafThick,
      stage,
      buildOrder + 0.04,
      anchor,
    );

    const numLites = Math.min(4, mullionRows);
    const liteH = (innerH - dividerRailH * (numLites - 1)) / numLites;
    for (let li = 0; li < numLites; li++) {
      const yA = innerBotY + li * (liteH + dividerRailH);
      const yB = yA + liteH;
      emitDoorGlassPane(glassL, glassR, yA, yB);
      if (li + 1 < numLites) {
        frameBucket.addOrientedBox(
          wallPoint(frame, sMid, yB + dividerRailH * 0.5, 0),
          axisT,
          axisU,
          axisN,
          glassW,
          dividerRailH,
          leafThick - 0.004,
          stage,
          buildOrder + 0.05,
          anchor,
        );
      }
    }
  } else {
    // Classic Nordic/cottage paneled entrance door with lower solid panel & upper muntin grid (Begonia front door!)
    const lowerSolidH = leafH * 0.34;
    const stileW = 0.11;
    const topRailH = 0.115;
    const leafLeftS = sMid - leafW * 0.5;
    const leafRightS = sMid + leafW * 0.5;
    const glassBotY = leafBotY + lowerSolidH;
    const glassTopY = leafBotY + leafH - topRailH;
    const glassH = Math.max(0.25, glassTopY - glassBotY);
    const glassL = leafLeftS + stileW;
    const glassR = leafRightS - stileW;

    // Lower solid insulated panel
    frameBucket.addOrientedBox(
      wallPoint(frame, sMid, leafBotY + lowerSolidH * 0.5, 0),
      axisT,
      axisU,
      axisN,
      leafW,
      lowerSolidH,
      leafThick,
      stage,
      buildOrder + 0.04,
      anchor,
    );
    // Top rail
    frameBucket.addOrientedBox(
      wallPoint(frame, sMid, glassTopY + topRailH * 0.5, 0),
      axisT,
      axisU,
      axisN,
      leafW,
      topRailH,
      leafThick,
      stage,
      buildOrder + 0.04,
      anchor,
    );
    // Left & right stiles strictly between lower panel & top rail
    frameBucket.addOrientedBox(
      wallPoint(frame, leafLeftS + stileW * 0.5, glassBotY + glassH * 0.5, 0),
      axisT,
      axisU,
      axisN,
      stileW,
      glassH,
      leafThick,
      stage,
      buildOrder + 0.04,
      anchor,
    );
    frameBucket.addOrientedBox(
      wallPoint(frame, leafRightS - stileW * 0.5, glassBotY + glassH * 0.5, 0),
      axisT,
      axisU,
      axisN,
      stileW,
      glassH,
      leafThick,
      stage,
      buildOrder + 0.04,
      anchor,
    );

    emitDoorGlassPane(glassL, glassR, glassBotY, glassTopY);

    const muntinW = 0.022;
    const muntinDepth = 0.036;
    const vBars: number[] = [];
    for (let c = 1; c < mullionCols; c++) {
      const sBar = glassL + ((glassR - glassL) * c) / mullionCols;
      vBars.push(sBar);
      frameBucket.addOrientedBox(
        wallPoint(frame, sBar, glassBotY + glassH * 0.5, 0),
        axisT,
        axisU,
        axisN,
        muntinW,
        glassH,
        muntinDepth,
        stage,
        buildOrder + 0.05,
        anchor,
      );
    }
    const effRows = Math.max(2, mullionRows);
    for (let r = 1; r < effRows; r++) {
      const yBar = glassBotY + (glassH * r) / effRows;
      let cur = glassL;
      for (const sv of vBars) {
        const segEnd = sv - muntinW * 0.5;
        if (segEnd - cur > 0.02) {
          frameBucket.addOrientedBox(
            wallPoint(frame, (cur + segEnd) * 0.5, yBar, 0),
            axisT,
            axisU,
            axisN,
            segEnd - cur,
            muntinW,
            muntinDepth - 0.002,
            stage,
            buildOrder + 0.05,
            anchor,
          );
        }
        cur = sv + muntinW * 0.5;
      }
      if (glassR - cur > 0.02) {
        frameBucket.addOrientedBox(
          wallPoint(frame, (cur + glassR) * 0.5, yBar, 0),
          axisT,
          axisU,
          axisN,
          glassR - cur,
          muntinW,
          muntinDepth - 0.002,
          stage,
          buildOrder + 0.05,
          anchor,
        );
      }
    }
  }

  // Architectural door handles + vertical lock escutcheon backplates on exterior & interior faces
  const handleS = isDoubleDoor ? sMid + 0.065 : s1 - jambW - 0.085;
  const handleY = yBot + 1.02;
  const escutcheonW = leafThick * 0.5 + 0.008;
  const leverW = leafThick * 0.5 + 0.036;
  for (const hSign of [1, -1] as const) {
    // Vertical lock escutcheon plate
    metalBucket.addOrientedBox(
      wallPoint(frame, handleS, handleY - 0.02, hSign * escutcheonW),
      axisT,
      axisU,
      axisN,
      0.036,
      0.16,
      0.012,
      stage,
      buildOrder + 0.06,
      anchor,
    );
    // Horizontal lever bar
    metalBucket.addOrientedBox(
      wallPoint(frame, handleS - 0.04, handleY + 0.01, hSign * leverW),
      axisT,
      axisU,
      axisN,
      0.115,
      0.02,
      0.036,
      stage,
      buildOrder + 0.06,
      anchor,
    );
  }

  // Exterior & interior door casings
  const casingStyle: CasingStyle =
    opening.casingStyle ?? blueprint.architecturalStyle.defaultCasingStyle;
  const casingRole = resolveCasingRole(casingStyle, config);
  emitOpeningCasings(
    batcher,
    frame,
    profile,
    casingStyle,
    casingRole,
    outSign,
    false,
    stage,
    buildOrder + 0.08,
    anchor,
    maxLeftCasingSpan,
    maxRightCasingSpan,
  );

  // Architectural up-down porch entry sconce housing beside Floor 1 exterior doors (zero GPU PointLight cost!)
  if (floorLevel === 1) {
    const sconce = computeExteriorDoorSconcePose(wall, opening, frame, floorElevationY);
    if (sconce) {
      const sconceAnchor: Vec3 = [sconce.center[0], sconce.center[1] - 0.12, sconce.center[2]];
      // Wall mounting backplate seated strictly behind sconce body (no coplanar overlap!)
      batcher.bucket('white_accent').addOrientedBox(
        [
          sconce.center[0] - sconce.axisN[0] * sconce.outSign * 0.048,
          sconce.center[1],
          sconce.center[2] - sconce.axisN[2] * sconce.outSign * 0.048,
        ],
        sconce.axisT,
        sconce.axisU,
        sconce.axisN,
        0.104,
        0.24,
        0.016,
        stage,
        buildOrder + 0.09,
        sconceAnchor,
      );
      // Matte dark architectural up-down sconce body
      metalBucket.addOrientedBox(
        sconce.center,
        sconce.axisT,
        sconce.axisU,
        sconce.axisN,
        0.086,
        0.2,
        0.076,
        stage,
        buildOrder + 0.09,
        sconceAnchor,
      );
    }
  }
}

function emitInteriorDoorAssembly(
  batcher: MeshBatcher,
  frame: WallFrame,
  profile: OpeningProfile,
  buildOrder: number,
): void {
  const { s0, s1, yBot, maxTopY } = profile;
  const stage = ASSEMBLY_STAGES.OPENINGS_AND_RAILINGS;
  const width = s1 - s0;
  const height = maxTopY - yBot;
  const sMid = (s0 + s1) * 0.5;
  const anchor = wallPoint(frame, sMid, yBot, 0);

  const axisT: Vec3 = [frame.tx, 0, frame.tz];
  const axisU: Vec3 = [0, 1, 0];
  const axisN: Vec3 = [frame.nx, 0, frame.nz];

  const jambW = 0.045;
  const jambD = frame.thickness + 0.018;
  const woodBucket = batcher.bucket('furniture_wood');

  // Interior door frame lining (vertical jambs butt strictly under header with 0.000m² overlap!)
  const jambH = Math.max(0.2, height - jambW);
  woodBucket.addOrientedBox(
    wallPoint(frame, s0 + jambW * 0.5, yBot + jambH * 0.5, 0),
    axisT,
    axisU,
    axisN,
    jambW,
    jambH,
    jambD,
    stage,
    buildOrder,
    anchor,
  );
  woodBucket.addOrientedBox(
    wallPoint(frame, s1 - jambW * 0.5, yBot + jambH * 0.5, 0),
    axisT,
    axisU,
    axisN,
    jambW,
    jambH,
    jambD,
    stage,
    buildOrder,
    anchor,
  );
  woodBucket.addOrientedBox(
    wallPoint(frame, sMid, maxTopY - jambW * 0.5, 0),
    axisT,
    axisU,
    axisN,
    width,
    jambW,
    jambD,
    stage,
    buildOrder,
    anchor,
  );

  // Architectural floorplan-friendly interior door leaf ajar at 25°
  const leafW = Math.max(0.45, width - jambW * 2 - 0.01);
  const leafH = Math.max(1.5, height - jambW - 0.01);
  const leafThick = 0.04;
  const swingAngle = (25 * Math.PI) / 180;
  const cosA = Math.cos(swingAngle);
  const sinA = Math.sin(swingAngle);

  const hingeS = s0 + jambW;
  const leafDirT: Vec3 = [
    frame.tx * cosA + frame.nx * sinA,
    0,
    frame.tz * cosA + frame.nz * sinA,
  ];
  const leafDirN: Vec3 = [
    -frame.tx * sinA + frame.nx * cosA,
    0,
    -frame.tz * sinA + frame.nz * cosA,
  ];
  const hingePos = wallPoint(frame, hingeS, yBot + leafH * 0.5, 0);
  const leafCenter: Vec3 = [
    hingePos[0] + leafDirT[0] * (leafW * 0.5),
    hingePos[1],
    hingePos[2] + leafDirT[2] * (leafW * 0.5),
  ];

  woodBucket.addOrientedBox(
    leafCenter,
    leafDirT,
    axisU,
    leafDirN,
    leafW,
    leafH,
    leafThick,
    stage,
    buildOrder + 0.04,
    anchor,
  );

  // Subtle metallic handle
  const handleCenter: Vec3 = [
    hingePos[0] + leafDirT[0] * (leafW - 0.08),
    yBot + 0.98,
    hingePos[2] + leafDirT[2] * (leafW - 0.08),
  ];
  batcher.bucket('furniture_metal').addOrientedBox(
    handleCenter,
    leafDirT,
    axisU,
    leafDirN,
    0.1,
    0.022,
    leafThick + 0.06,
    stage,
    buildOrder + 0.05,
    anchor,
  );
}

function emitArchAssembly(
  batcher: MeshBatcher,
  frame: WallFrame,
  profile: OpeningProfile,
  buildOrder: number,
): void {
  const { s0, s1, yBot, maxTopY } = profile;
  const stage = ASSEMBLY_STAGES.OPENINGS_AND_RAILINGS;
  const width = s1 - s0;
  const height = maxTopY - yBot;
  const sMid = (s0 + s1) * 0.5;
  const anchor = wallPoint(frame, sMid, yBot, 0);

  const axisT: Vec3 = [frame.tx, 0, frame.tz];
  const axisU: Vec3 = [0, 1, 0];
  const axisN: Vec3 = [frame.nx, 0, frame.nz];

  const trimW = 0.05;
  const trimD = frame.thickness + 0.024;
  const bucket = batcher.bucket('interior_wall');
  const jambH = Math.max(0.2, height - trimW);

  bucket.addOrientedBox(
    wallPoint(frame, s0 + trimW * 0.5, yBot + jambH * 0.5, 0),
    axisT,
    axisU,
    axisN,
    trimW,
    jambH,
    trimD,
    stage,
    buildOrder,
    anchor,
  );
  bucket.addOrientedBox(
    wallPoint(frame, s1 - trimW * 0.5, yBot + jambH * 0.5, 0),
    axisT,
    axisU,
    axisN,
    trimW,
    jambH,
    trimD,
    stage,
    buildOrder,
    anchor,
  );
  bucket.addOrientedBox(
    wallPoint(frame, sMid, maxTopY - trimW * 0.5, 0),
    axisT,
    axisU,
    axisN,
    width,
    trimW,
    trimD,
    stage,
    buildOrder,
    anchor,
  );
}

/* -------------------------------------------------------------------------- */
/*  Columns, Deduplicated Guardrails & Sloped Entry Stair Handrails           */
/* -------------------------------------------------------------------------- */

function emitColumn(
  batcher: MeshBatcher,
  col: ColumnSpec,
  floorElevationY: number,
  config: HouseVisualConfig,
  stage: number,
  buildOrder: number,
): void {
  const baseY = floorElevationY + (col.baseY ?? 0);
  const h = col.height;
  if (h <= 0.15) {
    return;
  }

  const role = resolveColorRole(col.colorRole, config);
  const bucket = batcher.bucket(role);
  const cx = col.position[0];
  const cz = col.position[1];
  const s = col.sectionSize;
  const anchor: Vec3 = [cx, baseY, cz];

  const baseShoeH = 0.072;
  const capitalH = 0.062;
  const shaftBotY = baseY + baseShoeH;
  const shaftTopY = baseY + h - capitalH;
  const shaftH = Math.max(0.05, shaftTopY - shaftBotY);

  // Base plinth shoe, main timber shaft, and top capital collar stacked strictly end-to-end (0.000m² overlap!)
  bucket.addBox([cx, baseY + baseShoeH * 0.5, cz], s + 0.036, baseShoeH, s + 0.036, stage, buildOrder, 0, anchor);
  bucket.addBox([cx, shaftBotY + shaftH * 0.5, cz], s, shaftH, s, stage, buildOrder, 0, anchor);
  bucket.addBox(
    [cx, shaftTopY + capitalH * 0.5, cz],
    s + 0.044,
    capitalH,
    s + 0.044,
    stage,
    buildOrder,
    0,
    anchor,
  );

  // Decorative diagonal knee braces near top of post
  if (col.hasDecorativeBracket) {
    const braceDrop = Math.min(0.42, h * 0.22);
    const braceReach = braceDrop * 0.85;
    const topY = shaftTopY - 0.01;
    const braceT = Math.min(0.088, s * 0.52);

    const dirs: readonly [number, number][] = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    for (const [dx, dz] of dirs) {
      bucket.addBeam(
        [cx + dx * (s * 0.52), topY - braceDrop, cz + dz * (s * 0.52)],
        [cx + dx * (s * 0.52 + braceReach), topY, cz + dz * (s * 0.52 + braceReach)],
        braceT,
        braceT,
        stage,
        buildOrder + 0.04,
        anchor,
      );
    }
  }
}

function findColumnAtPoint(pt: Vec2, columns: readonly ColumnSpec[]): ColumnSpec | null {
  for (const col of columns) {
    if (Math.hypot(col.position[0] - pt[0], col.position[1] - pt[1]) <= col.sectionSize * 0.85 + 0.06) {
      return col;
    }
  }
  return null;
}

function pointTouchesExteriorWall(pt: Vec2, walls: readonly WallSpec[], halfWallApprox: number): boolean {
  for (const wall of walls) {
    if (wall.role !== 'exterior') continue;
    const vx = wall.end[0] - wall.start[0];
    const vz = wall.end[1] - wall.start[1];
    const lenSq = vx * vx + vz * vz;
    if (lenSq < 1e-6) continue;
    const t = Math.max(0, Math.min(1, ((pt[0] - wall.start[0]) * vx + (pt[1] - wall.start[1]) * vz) / lenSq));
    const d = Math.hypot(pt[0] - (wall.start[0] + t * vx), pt[1] - (wall.start[1] + t * vz));
    if (d <= halfWallApprox + 0.08) {
      return true;
    }
  }
  return false;
}

function emitRailing(
  batcher: MeshBatcher,
  railing: RailingSpec,
  floor: FloorSpec,
  config: HouseVisualConfig,
  placedNewelPosts: Vec2[],
  stage: number,
  buildOrder: number,
): void {
  const dx = railing.end[0] - railing.start[0];
  const dz = railing.end[1] - railing.start[1];
  const len = Math.hypot(dx, dz);
  if (len < 0.08 || railing.height <= 0.1) {
    return;
  }

  const tx = dx / len;
  const tz = dz / len;
  const nx = -tz;
  const nz = tx;
  const axisT: Vec3 = [tx, 0, tz];
  const axisU: Vec3 = [0, 1, 0];
  const axisN: Vec3 = [nx, 0, nz];

  const baseY = floor.elevationY;
  const h = railing.height;
  const midX = (railing.start[0] + railing.end[0]) * 0.5;
  const midZ = (railing.start[1] + railing.end[1]) * 0.5;
  const anchor: Vec3 = [midX, baseY, midZ];

  const role: HouseMaterialRole =
    railing.isInterior && railing.colorRole !== 'dark'
      ? 'furniture_wood'
      : resolveColorRole(railing.colorRole, config);
  const bucket = batcher.bucket(role);
  const style = railing.style ?? 'balusters';

  const postS = 0.074;
  const postCapH = 0.022;
  const handrailH = 0.048;
  const handrailW = 0.084;
  const postH = Math.max(0.12, h - postCapH);

  // Deduplicate corner & column posts: never stack a newel post inside a porch column or shared corner!
  const handleEndpoint = (pt: Vec2): number => {
    const col = findColumnAtPoint(pt, floor.columns);
    if (col) {
      return col.sectionSize * 0.5;
    }
    if (!railing.isInterior && pointTouchesExteriorWall(pt, floor.walls, 0.1)) {
      return 0.005;
    }
    const alreadyPlaced = placedNewelPosts.some(
      (prev) => Math.hypot(prev[0] - pt[0], prev[1] - pt[1]) < 0.12,
    );
    if (!alreadyPlaced) {
      placedNewelPosts.push([pt[0], pt[1]]);
      // Crisp vertical newel post + pyramidal/stepped post cap (zero overlap!)
      bucket.addBox([pt[0], baseY + postH * 0.5, pt[1]], postS, postH, postS, stage, buildOrder, 0, anchor);
      bucket.addBox(
        [pt[0], baseY + postH + postCapH * 0.5, pt[1]],
        postS + 0.02,
        postCapH,
        postS + 0.02,
        stage,
        buildOrder,
        0,
        anchor,
      );
    }
    return postS * 0.5;
  };

  const trimStart = handleEndpoint(railing.start);
  const trimEnd = handleEndpoint(railing.end);
  const clearLen = len - trimStart - trimEnd;
  if (clearLen < 0.04) {
    return;
  }

  const clearMidDist = trimStart + clearLen * 0.5;
  const clearMidX = railing.start[0] + tx * clearMidDist;
  const clearMidZ = railing.start[1] + tz * clearMidDist;

  // Top handrail butts cleanly between end columns/newel posts (0.000m² corner Z-fighting!)
  const handrailTopY = baseY + h - 0.018;
  const handrailBotY = handrailTopY - handrailH;
  bucket.addOrientedBox(
    [clearMidX, handrailBotY + handrailH * 0.5, clearMidZ],
    axisT,
    axisU,
    axisN,
    clearLen,
    handrailH,
    handrailW,
    stage,
    buildOrder + 0.03,
    anchor,
  );

  if (style === 'balusters') {
    const bottomRailH = 0.038;
    const bottomRailBotY = baseY + 0.08;
    const bottomRailTopY = bottomRailBotY + bottomRailH;
    bucket.addOrientedBox(
      [clearMidX, bottomRailBotY + bottomRailH * 0.5, clearMidZ],
      axisT,
      axisU,
      axisN,
      clearLen,
      bottomRailH,
      0.052,
      stage,
      buildOrder + 0.02,
      anchor,
    );

    // Vertical balusters fitted strictly between bottomRailTopY and handrailBotY (0.000m² overlap!)
    const balCount = Math.max(1, Math.floor(clearLen / 0.145));
    const balH = Math.max(0.08, handrailBotY - bottomRailTopY);
    const balCenterY = bottomRailTopY + balH * 0.5;

    for (let i = 1; i <= balCount; i++) {
      const dist = trimStart + (clearLen * i) / (balCount + 1);
      bucket.addOrientedBox(
        [railing.start[0] + tx * dist, balCenterY, railing.start[1] + tz * dist],
        axisT,
        axisU,
        axisN,
        0.032,
        balH,
        0.032,
        stage,
        buildOrder + 0.02,
        anchor,
      );
    }
  } else if (style === 'horizontal_slats') {
    const slatCount = 4;
    const yStart = baseY + 0.15;
    const yEnd = handrailBotY - 0.08;
    for (let i = 0; i < slatCount; i++) {
      const ySlat = yStart + ((yEnd - yStart) * i) / (slatCount - 1);
      bucket.addOrientedBox(
        [clearMidX, ySlat, clearMidZ],
        axisT,
        axisU,
        axisN,
        clearLen,
        0.072,
        0.028,
        stage,
        buildOrder + 0.02,
        anchor,
      );
    }
  } else {
    const panelBotY = baseY + 0.08;
    const panelH = Math.max(0.2, handrailBotY - panelBotY);
    batcher.bucket('glass').addOrientedBox(
      [clearMidX, panelBotY + panelH * 0.5, clearMidZ],
      axisT,
      axisU,
      axisN,
      clearLen,
      panelH,
      0.012,
      stage,
      buildOrder + 0.04,
      anchor,
    );
  }
}

/**
 * Emits sloped architectural porch stair handrails & balusters flanking entry steps
 * attached to covered (`roofed: true`) porches and terraces (matching iskoni.ru references
 * for Begonia, Acacia front porch, and Junko front/rear/terrace entries with ZERO new draw calls!).
 */
function emitEntryStairRailings(
  batcher: MeshBatcher,
  blueprint: HouseBlueprint,
  floor: FloorSpec,
  config: HouseVisualConfig,
  placedNewelPosts: Vec2[],
  stage: number,
  buildOrder: number,
): void {
  const defaultTopY = blueprint.foundation.heightAboveGround;

  for (const step of blueprint.foundation.entrySteps) {
    const topY = Math.max(0.12, (step.topElevationY ?? defaultTopY) - 0.002);
    if (step.stepsCount < 3 || topY < 0.35 || step.depth < 0.5) {
      continue;
    }

    // Only attach sloped stair handrails to covered (`roofed: true`) porch/terrace entries
    const isCoveredPorchStep = blueprint.foundation.terraceFootprints.some(
      (tf) =>
        tf.roofed === true &&
        pointInPolygonXZ(step.origin[0], step.origin[1], tf.polygon, 0.28),
    );
    if (!isCoveredPorchStep) {
      continue;
    }

    // Inherit matching colorRole & height from the nearest exterior railing on this floor
    let nearestRail: RailingSpec | null = null;
    let nearestDist = Infinity;
    for (const r of floor.railings) {
      if (r.isInterior) continue;
      const mx = (r.start[0] + r.end[0]) * 0.5;
      const mz = (r.start[1] + r.end[1]) * 0.5;
      const d = Math.hypot(mx - step.origin[0], mz - step.origin[1]);
      if (d < nearestDist) {
        nearestDist = d;
        nearestRail = r;
      }
    }

    const railH = nearestRail?.height ?? 0.92;
    const role = resolveColorRole(
      nearestRail?.colorRole ?? (config.trimColor === 'graphite_ral7016' ? 'dark' : 'trim'),
      config,
    );
    const bucket = batcher.bucket(role);

    emitSingleStairHandrailPair(
      bucket,
      step,
      topY,
      railH,
      floor.columns,
      placedNewelPosts,
      stage,
      buildOrder,
    );
  }
}

function emitSingleStairHandrailPair(
  bucket: ReturnType<MeshBatcher['bucket']>,
  step: EntryStepsSpec,
  topY: number,
  railH: number,
  columns: readonly ColumnSpec[],
  placedNewelPosts: Vec2[],
  stage: number,
  buildOrder: number,
): void {
  const count = Math.max(3, Math.round(step.stepsCount));
  const riserH = topY / count;
  const treadD = step.depth / count;
  const cosR = Math.cos(step.rotationY);
  const sinR = Math.sin(step.rotationY);
  const axisX: Vec3 = [cosR, 0, -sinR];
  const axisZ: Vec3 = [sinR, 0, cosR];

  const pt3 = (lx: number, ly: number, lz: number): Vec3 => [
    step.origin[0] + axisX[0] * lx + axisZ[0] * lz,
    ly,
    step.origin[1] + axisX[2] * lx + axisZ[2] * lz,
  ];
  const anchor: Vec3 = [step.origin[0], 0, step.origin[1]];

  const postS = 0.072;
  const postCapH = 0.022;
  const cheekCenterX = step.width * 0.5 + 0.044;
  const zTop = 0.04;
  const zBot = Math.max(zTop + 0.35, step.depth - treadD * 0.45);
  const yTopBase = topY + 0.024;
  const yBotBase = Math.max(0.06, topY - (count - 1) * riserH + 0.024);

  for (const side of [-1, 1] as const) {
    const lx = side * cheekCenterX;
    const topPos = pt3(lx, yTopBase, zTop);
    const botPos = pt3(lx, yBotBase, zBot);

    // Always place sturdy square bottom newel post + cap at base of stair cheek
    const botPostH = railH - postCapH;
    bucket.addBox(
      [botPos[0], yBotBase + botPostH * 0.5, botPos[2]],
      postS,
      botPostH,
      postS,
      stage,
      buildOrder,
      step.rotationY,
      anchor,
    );
    bucket.addBox(
      [botPos[0], yBotBase + botPostH + postCapH * 0.5, botPos[2]],
      postS + 0.02,
      postCapH,
      postS + 0.02,
      stage,
      buildOrder,
      step.rotationY,
      anchor,
    );

    // Place top newel post only if no porch column or railing newel post already sits nearby
    const hasExistingTopSupport =
      columns.some((c) => Math.hypot(c.position[0] - topPos[0], c.position[1] - topPos[2]) < 0.26) ||
      placedNewelPosts.some((p) => Math.hypot(p[0] - topPos[0], p[1] - topPos[2]) < 0.22);

    if (!hasExistingTopSupport) {
      placedNewelPosts.push([topPos[0], topPos[2]]);
      const topPostH = railH - postCapH;
      bucket.addBox(
        [topPos[0], yTopBase + topPostH * 0.5, topPos[2]],
        postS,
        topPostH,
        postS,
        stage,
        buildOrder,
        step.rotationY,
        anchor,
      );
      bucket.addBox(
        [topPos[0], yTopBase + topPostH + postCapH * 0.5, topPos[2]],
        postS + 0.02,
        postCapH,
        postS + 0.02,
        stage,
        buildOrder,
        step.rotationY,
        anchor,
      );
    }

    // Sloped handrail & bottom stringer rail strictly between top & bottom post faces (0.000m² overlap!)
    const zRunStart = zTop + postS * 0.52;
    const zRunEnd = zBot - postS * 0.52;
    if (zRunEnd <= zRunStart + 0.08) continue;

    const fracStart = (zRunStart - zTop) / (zBot - zTop);
    const fracEnd = (zRunEnd - zTop) / (zBot - zTop);
    const yBaseAt = (f: number) => yTopBase + (yBotBase - yTopBase) * f;

    const topRailOff = railH - 0.044;
    const botRailOff = 0.14;

    bucket.addBeam(
      pt3(lx, yBaseAt(fracStart) + topRailOff, zRunStart),
      pt3(lx, yBaseAt(fracEnd) + topRailOff, zRunEnd),
      0.064,
      0.044,
      stage,
      buildOrder + 0.02,
      anchor,
    );
    bucket.addBeam(
      pt3(lx, yBaseAt(fracStart) + botRailOff, zRunStart),
      pt3(lx, yBaseAt(fracEnd) + botRailOff, zRunEnd),
      0.042,
      0.032,
      stage,
      buildOrder + 0.02,
      anchor,
    );

    // Vertical stair balusters fitted cleanly between sloped bottom rail and sloped handrail
    const runLen = zRunEnd - zRunStart;
    const balCount = Math.max(2, Math.min(5, Math.round(runLen / 0.18)));
    const balH = Math.max(0.18, topRailOff - botRailOff - 0.04);
    for (let bi = 1; bi <= balCount; bi++) {
      const f = fracStart + ((fracEnd - fracStart) * bi) / (balCount + 1);
      const zB = zTop + (zBot - zTop) * f;
      const yMid = yBaseAt(f) + (botRailOff + topRailOff) * 0.5;
      bucket.addBox(
        pt3(lx, yMid, zB),
        0.028,
        balH,
        0.028,
        stage,
        buildOrder + 0.03,
        step.rotationY,
        anchor,
      );
    }
  }
}
