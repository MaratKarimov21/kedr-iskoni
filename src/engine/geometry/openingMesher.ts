import type {
  CasingStyle,
  ColumnSpec,
  FloorSpec,
  HouseBlueprint,
  HouseMaterialRole,
  HouseVisualConfig,
  OpeningSpec,
  RailingSpec,
  Vec3,
  WallSpec,
} from '@/contracts';
import { ASSEMBLY_STAGES } from './assemblyShaderHook';
import { MeshBatcher } from './geometryUtils';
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
 * Compiles all wall openings (windows, panoramic glazing, exterior/interior doors, arches),
 * porch/terrace columns, and balustrades/guardrails on `floor`.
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
        ? Math.max(0.008, (opening.offsetAlongWall - (prevOp.offsetAlongWall + prevOp.width)) * 0.5 - 0.001)
        : Infinity;
      const maxRightCasingSpan = nextOp
        ? Math.max(0.008, (nextOp.offsetAlongWall - (opening.offsetAlongWall + opening.width)) * 0.5 - 0.001)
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

  // Exterior porch/terrace guardrails & interior second-light gallery railings
  const railCount = Math.max(1, floor.railings.length);
  floor.railings.forEach((railing, i) => {
    emitRailing(
      floorBatcher,
      railing,
      floor.elevationY,
      config,
      ASSEMBLY_STAGES.OPENINGS_AND_RAILINGS,
      0.65 + (i / railCount) * 0.32,
    );
  });
}

/* -------------------------------------------------------------------------- */
/*  Helper: 2D Polygon Rim & Interior Beam in Wall (s, y, w) Space            */
/* -------------------------------------------------------------------------- */

function addWallSegmentBar(
  batcher: MeshBatcher,
  role: HouseMaterialRole,
  frame: WallFrame,
  s0: number,
  y0: number,
  s1: number,
  y1: number,
  wCenter: number,
  barWidthInPlane: number,
  barDepthW: number,
  inwardDir2D: readonly [number, number],
  stage: number,
  buildOrder: number,
  anchor: Vec3,
): void {
  const ds = s1 - s0;
  const dy = y1 - y0;
  const len = Math.hypot(ds, dy);
  if (len < 1e-4) {
    return;
  }

  // Midpoint shifted by half barWidthInPlane along inwardDir2D
  const inLen = Math.hypot(inwardDir2D[0], inwardDir2D[1]) || 1;
  const ix = inwardDir2D[0] / inLen;
  const iy = inwardDir2D[1] / inLen;

  const sMid = (s0 + s1) * 0.5 + ix * (barWidthInPlane * 0.5);
  const yMid = (y0 + y1) * 0.5 + iy * (barWidthInPlane * 0.5);

  const dirS = ds / len;
  const dirY = dy / len;

  // Orthonormal basis in 3D: axisX along edge, axisZ along wall normal N, axisY = axisZ × axisX
  const ax: Vec3 = [frame.tx * dirS, dirY, frame.tz * dirS];
  const az: Vec3 = [frame.nx, 0, frame.nz];
  const ay: Vec3 = [
    az[1] * ax[2] - az[2] * ax[1],
    az[2] * ax[0] - az[0] * ax[2],
    az[0] * ax[1] - az[1] * ax[0],
  ];

  const center = wallPoint(frame, sMid, yMid, wCenter);
  batcher
    .bucket(role)
    .addOrientedBox(center, ax, ay, az, len + barWidthInPlane * 0.25, barWidthInPlane, barDepthW, stage, buildOrder, anchor);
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
  const frameW = isPanoramic ? 0.068 : effectiveCasingStyle === 'eared_dark' ? 0.042 : 0.058;
  const frameD = Math.min(frame.thickness * 0.68, 0.11);
  const outSign = frame.outSign === 0 ? 1 : frame.outSign;

  // 1. Perimeter frame following exact opening contour (handles rectangle, trapezoid, gable_triangle!)
  // Distinct depths on horizontal/sloped vs vertical jambs (>= 4mm per face) eliminate corner Z-fighting!
  const n = contour.length;
  for (let i = 0; i < n; i++) {
    const a = contour[i]!;
    const b = contour[(i + 1) % n]!;
    const ds = b[0] - a[0];
    const dy = b[1] - a[1];
    const isHorizontalOrSloped = Math.abs(ds) >= Math.abs(dy);
    const edgeDepth = isHorizontalOrSloped ? frameD : Math.max(0.04, frameD - 0.008);
    // For CCW contour in (s, y), inward normal is (-dy, ds)
    addWallSegmentBar(
      batcher,
      'window_frame',
      frame,
      a[0],
      a[1],
      b[0],
      b[1],
      0,
      frameW,
      edgeDepth,
      [-dy, ds],
      stage,
      buildOrder,
      anchor,
    );
  }

  // 2. Reflective double-glazed glass pane (triangulated fan from polygon centroid -> handles convex pentagons/trapezoids/triangles!)
  if (opening.hasGlazing !== false) {
    let cs = 0;
    let cy = 0;
    for (const pt of contour) {
      cs += pt[0];
      cy += pt[1];
    }
    cs /= n;
    cy /= n;

    // Slight shrink toward centroid so glass sits cleanly inside the frame
    const insetContour: [number, number][] = contour.map((pt) => {
      const vx = cs - pt[0];
      const vy = cy - pt[1];
      const d = Math.hypot(vx, vy) || 1;
      const pull = Math.min(frameW * 0.72, d * 0.45);
      return [pt[0] + (vx / d) * pull, pt[1] + (vy / d) * pull];
    });

    const glassBucket = batcher.bucket('glass');
    // Distinct non-coplanar w depth: glass at ±0.006m (>= 4mm clear of mullions!)
    const glassHalfT = 0.006;
    const nPos: Vec3 = [frame.nx, 0, frame.nz];
    const nNeg: Vec3 = [-frame.nx, 0, -frame.nz];

    for (let i = 1; i + 1 < insetContour.length; i++) {
      const p0 = insetContour[0]!;
      const p1 = insetContour[i]!;
      const p2 = insetContour[i + 1]!;

      // +N face
      glassBucket.addTriangle(
        wallPoint(frame, p0[0], p0[1], glassHalfT),
        wallPoint(frame, p1[0], p1[1], glassHalfT),
        wallPoint(frame, p2[0], p2[1], glassHalfT),
        [p0[0] - s0, p0[1] - yBot],
        [p1[0] - s0, p1[1] - yBot],
        [p2[0] - s0, p2[1] - yBot],
        stage,
        buildOrder + 0.04,
        anchor,
        nPos,
      );
      // -N face
      glassBucket.addTriangle(
        wallPoint(frame, p0[0], p0[1], -glassHalfT),
        wallPoint(frame, p2[0], p2[1], -glassHalfT),
        wallPoint(frame, p1[0], p1[1], -glassHalfT),
        [p0[0] - s0, p0[1] - yBot],
        [p2[0] - s0, p2[1] - yBot],
        [p1[0] - s0, p1[1] - yBot],
        stage,
        buildOrder + 0.04,
        anchor,
        nNeg,
      );
    }
  }

  // 3. Muntin / Mullion bars (respecting sloped trapezoid & gable_triangle head profiles!)
  // Strictly layered w depths: glass (±0.006) < H-muntins (±0.010..±0.030) < V-muntins (±0.014..±0.034) < transom < frame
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
  const transomDepth = Math.max(0.036, frameD - 0.014);
  const barDepthV = isPanoramic ? Math.min(transomDepth - 0.012, 0.068) : 0.03;
  const barDepthH = Math.max(0.02, barDepthV - 0.008);

  const axisT: Vec3 = [frame.tx, 0, frame.tz];
  const axisU: Vec3 = [0, 1, 0];
  const axisN: Vec3 = [frame.nx, 0, frame.nz];
  const frameBucket = batcher.bucket('window_frame');

  // Vertical dividers
  for (let c = 1; c < cols; c++) {
    const sBar = s0 + (width * c) / cols;
    const topAtBar = profile.topYAt(sBar) - frameW * 0.8;
    const botAtBar = yBot + frameW * 0.8;
    const barH = topAtBar - botAtBar;
    if (barH > 0.05) {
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

  // Horizontal dividers
  const baseRectH = Math.min(profile.leftTopY, profile.rightTopY) - yBot;
  const effectiveRowSpan = baseRectH > 0.25 ? baseRectH : maxTopY - yBot;
  for (let r = 1; r < rows; r++) {
    const yBar = yBot + (effectiveRowSpan * r) / rows;
    const span = profile.horizontalSpanAtY(yBar);
    if (span) {
      const spanLen = span[1] - span[0] - frameW * 1.4;
      if (spanLen > 0.05) {
        frameBucket.addOrientedBox(
          wallPoint(frame, (span[0] + span[1]) * 0.5, yBar, 0),
          axisT,
          axisU,
          axisN,
          spanLen,
          barThickness,
          barDepthH,
          stage,
          buildOrder + 0.05,
          anchor,
        );
      }
    }
  }

  // Optional horizontal transom bar
  if (mullionSpec?.transomHeight !== undefined && mullionSpec.transomHeight > 0.1) {
    const yTransom = yBot + mullionSpec.transomHeight;
    const span = profile.horizontalSpanAtY(yTransom);
    if (span) {
      const spanLen = span[1] - span[0] - frameW * 1.2;
      if (spanLen > 0.05) {
        frameBucket.addOrientedBox(
          wallPoint(frame, (span[0] + span[1]) * 0.5, yTransom, 0),
          axisT,
          axisU,
          axisN,
          spanLen,
          0.052,
          transomDepth,
          stage,
          buildOrder + 0.05,
          anchor,
        );
      }
    }
  }

  // 4. Exterior sloped drip sill (отлив) & interior wooden windowsill (подоконник)
  const casingStyle: CasingStyle =
    opening.casingStyle ?? blueprint.architecturalStyle.defaultCasingStyle;
  const casingRole = resolveCasingRole(casingStyle, config);
  const sillRole: HouseMaterialRole =
    casingRole === 'dark_eared_casing'
      ? 'dark_eared_casing'
      : config.trimColor === 'white_ral9003' || config.trimColor === 'chocolate_ears'
        ? 'white_accent'
        : 'trim';

  if (opening.sillHeight > 0.05) {
    const extDepthNominal = casingStyle === 'eared_dark' ? 0.046 : 0.024;
    const extSillDepth = Math.max(0.076, extDepthNominal + 0.028);
    const extSillW = outSign * (frame.halfThickness + extSillDepth * 0.5 - 0.004);
    const sillExtL = Math.min(0.06, maxLeftCasingSpan);
    const sillExtR = Math.min(0.06, maxRightCasingSpan);
    const extSillWTotal = width + sillExtL + sillExtR;
    const extSillSMid = s0 - sillExtL + extSillWTotal * 0.5;
    batcher.bucket(sillRole).addOrientedBox(
      wallPoint(frame, extSillSMid, yBot + 0.013, extSillW),
      axisT,
      axisU,
      axisN,
      extSillWTotal,
      0.026,
      extSillDepth,
      stage,
      buildOrder + 0.06,
      anchor,
    );

    const intSillDepth = 0.056;
    const intSillW = -outSign * (frame.halfThickness + intSillDepth * 0.5 - 0.004);
    const intExtL = Math.min(0.04, maxLeftCasingSpan);
    const intExtR = Math.min(0.04, maxRightCasingSpan);
    const intSillWTotal = width + intExtL + intExtR;
    const intSillSMid = s0 - intExtL + intSillWTotal * 0.5;
    batcher.bucket('window_frame').addOrientedBox(
      wallPoint(frame, intSillSMid, yBot + 0.014, intSillW),
      axisT,
      axisU,
      axisN,
      intSillWTotal,
      0.028,
      intSillDepth,
      stage,
      buildOrder + 0.06,
      anchor,
    );
  }

  // 5. Exterior & interior casings (наличники), including Begonia's iconic `eared_dark` ears!
  emitOpeningCasings(
    batcher,
    frame,
    profile,
    casingStyle,
    casingRole,
    outSign,
    opening.sillHeight > 0.05,
    stage,
    buildOrder + 0.08,
    anchor,
    maxLeftCasingSpan,
    maxRightCasingSpan,
  );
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
  const { s0, s1, yBot, leftTopY, rightTopY, apexTopY, isGableTriangle } = profile;
  const width = s1 - s0;
  const sMid = (s0 + s1) * 0.5;
  const axisT: Vec3 = [frame.tx, 0, frame.tz];
  const axisU: Vec3 = [0, 1, 0];
  const axisN: Vec3 = [frame.nx, 0, frame.nz];

  const isEared = casingStyle === 'eared_dark';
  const casingW = isEared ? 0.14 : casingStyle === 'minimal_modern' ? 0.055 : 0.085;
  const extDepth = isEared ? 0.044 : 0.024;
  const intDepth = 0.018;

  // Clamp side casing projection against closely-spaced adjacent openings (e.g. Acacia 3-bay vitrazh)
  // so neighboring window casings meet cleanly at the mullion midpoint with ZERO coplanar Z-fighting!
  const leftOutExt = Math.min(casingW * 0.92, maxLeftCasingSpan);
  const rightOutExt = Math.min(casingW * 0.92, maxRightCasingSpan);
  const leftJambW = Math.max(0.014, Math.min(casingW, leftOutExt + casingW * 0.08));
  const rightJambW = Math.max(0.014, Math.min(casingW, rightOutExt + casingW * 0.08));
  const leftJambCenterS = s0 - leftOutExt + leftJambW * 0.5;
  const rightJambCenterS = s1 + rightOutExt - rightJambW * 0.5;

  const sides: readonly { readonly sign: 1 | -1; readonly depth: number; readonly role: HouseMaterialRole; readonly ears: boolean }[] = [
    { sign: outSign, depth: extDepth, role: casingRole, ears: isEared },
    { sign: (-outSign) as 1 | -1, depth: intDepth, role: casingRole === 'dark_eared_casing' ? 'interior_wall' : casingRole, ears: false },
  ];

  for (const side of sides) {
    // Anchor jamb casing back face 4mm inside wall so it never Z-fights with the wall face
    const jambDepth = side.depth + 0.004;
    const wJamb = side.sign * (frame.halfThickness + (side.depth - 0.004) * 0.5);
    // Head & apron casings project +6mm proud of jamb casings -> zero corner coplanar overlap & crisp shadow relief!
    const headDepth = jambDepth + 0.006;
    const wHead = side.sign * (frame.halfThickness + (side.depth + 0.006 - 0.004) * 0.5);
    const bucket = batcher.bucket(side.role);

    // Left vertical jamb trim (stops cleanly at yBot when sill/apron present)
    const leftH = leftTopY - yBot;
    if (leftH > 0.05) {
      bucket.addOrientedBox(
        wallPoint(frame, leftJambCenterS, yBot + leftH * 0.5, wJamb),
        axisT,
        axisU,
        axisN,
        leftJambW,
        leftH,
        jambDepth,
        stage,
        buildOrder,
        anchor,
      );
    }

    // Right vertical jamb trim
    const rightH = rightTopY - yBot;
    if (rightH > 0.05) {
      bucket.addOrientedBox(
        wallPoint(frame, rightJambCenterS, yBot + rightH * 0.5, wJamb),
        axisT,
        axisU,
        axisN,
        rightJambW,
        rightH,
        jambDepth,
        stage,
        buildOrder,
        anchor,
      );
    }

    // Top head trim following exact top profile (proud of jamb casings by +6mm, clamped between closely-spaced openings)
    const earExt = side.ears ? 0.145 : 0;
    const headExtL = Math.min(casingW * 0.95 + earExt, maxLeftCasingSpan);
    const headExtR = Math.min(casingW * 0.95 + earExt, maxRightCasingSpan);
    if (!isGableTriangle) {
      const ds = s1 - s0;
      const dy = rightTopY - leftTopY;
      const isFlat = Math.abs(dy) < 1e-3;
      if (isFlat) {
        const headW = width + headExtL + headExtR;
        const headSMid = s0 - headExtL + headW * 0.5;
        bucket.addOrientedBox(
          wallPoint(frame, headSMid, leftTopY + casingW * 0.45, wHead),
          axisT,
          axisU,
          axisN,
          headW,
          casingW * (side.ears ? 1.15 : 1.0),
          headDepth,
          stage,
          buildOrder,
          anchor,
        );
        // Signature Begonia stepped crown cornice cap on top of eared header!
        if (side.ears) {
          bucket.addOrientedBox(
            wallPoint(frame, headSMid, leftTopY + casingW * 1.15, wHead + side.sign * 0.008),
            axisT,
            axisU,
            axisN,
            headW + 0.04,
            0.032,
            headDepth + 0.016,
            stage,
            buildOrder,
            anchor,
          );
        }
      } else {
        // Sloped trapezoid top trim (e.g. Junko 2F gables & Acacia 2F bay sides)
        const len = Math.hypot(ds, dy) || 1;
        const ux = ds / len;
        const uy = dy / len;
        const extL = Math.min(casingW * 0.95 + earExt, maxLeftCasingSpan / Math.max(0.2, Math.abs(ux)));
        const extR = Math.min(casingW * 0.95 + earExt, maxRightCasingSpan / Math.max(0.2, Math.abs(ux)));
        addWallSegmentBar(
          batcher,
          side.role,
          frame,
          s0 - ux * extL,
          leftTopY - uy * extL,
          s1 + ux * extR,
          rightTopY + uy * extR,
          wHead,
          casingW,
          headDepth,
          [-dy, ds],
          stage,
          buildOrder,
          anchor,
        );
      }
    } else {
      // Chevron gable triangle top trims (Acacia 2F bay)
      const dsL = sMid - s0;
      const dyL = apexTopY - leftTopY;
      const lenL = Math.hypot(dsL, dyL) || 1;
      const extL = Math.min(casingW * 0.85, maxLeftCasingSpan / Math.max(0.2, Math.abs(dsL / lenL)));
      addWallSegmentBar(
        batcher,
        side.role,
        frame,
        s0 - (dsL / lenL) * extL,
        leftTopY - (dyL / lenL) * extL,
        sMid,
        apexTopY,
        wHead,
        casingW,
        headDepth,
        [-dyL, dsL],
        stage,
        buildOrder,
        anchor,
      );

      const dsR = s1 - sMid;
      const dyR = rightTopY - apexTopY;
      const lenR = Math.hypot(dsR, dyR) || 1;
      const extR = Math.min(casingW * 0.85, maxRightCasingSpan / Math.max(0.2, Math.abs(dsR / lenR)));
      addWallSegmentBar(
        batcher,
        side.role,
        frame,
        sMid,
        apexTopY,
        s1 + (dsR / lenR) * extR,
        rightTopY + (dyR / lenR) * extR,
        wHead,
        casingW,
        headDepth,
        [-dyR, dsR],
        stage,
        buildOrder,
        anchor,
      );
    }

    // Bottom apron trim (with projecting lower ears for Begonia, proud of jambs by +6mm!)
    if (includeBottomApron) {
      const botEarExt = side.ears ? 0.088 : 0;
      const apronExtL = Math.min(casingW * 0.925 + botEarExt, maxLeftCasingSpan);
      const apronExtR = Math.min(casingW * 0.925 + botEarExt, maxRightCasingSpan);
      const apronW = width + apronExtL + apronExtR;
      const apronSMid = s0 - apronExtL + apronW * 0.5;
      bucket.addOrientedBox(
        wallPoint(frame, apronSMid, yBot - casingW * 0.45, wHead),
        axisT,
        axisU,
        axisN,
        apronW,
        casingW * 0.9,
        headDepth,
        stage,
        buildOrder,
        anchor,
      );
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
  const outSign = frame.outSign === 0 ? 1 : frame.outSign;

  const axisT: Vec3 = [frame.tx, 0, frame.tz];
  const axisU: Vec3 = [0, 1, 0];
  const axisN: Vec3 = [frame.nx, 0, frame.nz];

  const jambW = 0.06;
  const jambD = Math.min(frame.thickness * 0.85, 0.14);
  const frameBucket = batcher.bucket('window_frame');

  // Door jambs butt cleanly beneath header (zero corner overlap)
  const jambH = Math.max(0.2, height - jambW);
  frameBucket.addOrientedBox(
    wallPoint(frame, s0 + jambW * 0.5, yBot + jambH * 0.5, 0),
    axisT,
    axisU,
    axisN,
    jambW,
    jambH,
    jambD - 0.008,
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
    jambD - 0.008,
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
  // Metal threshold
  batcher.bucket('furniture_metal').addOrientedBox(
    wallPoint(frame, sMid, yBot + 0.02, 0),
    axisT,
    axisU,
    axisN,
    width - jambW * 2 - 0.004,
    0.04,
    frame.thickness * 0.9,
    stage,
    buildOrder,
    anchor,
  );

  // Door leaf (solid lower panel + glazed upper lite when hasGlazing !== false)
  const leafW = Math.max(0.4, width - jambW * 2 - 0.01);
  const leafH = Math.max(1.2, height - jambW - 0.044);
  const leafThick = 0.056;
  const hasGlass = opening.hasGlazing !== false;

  if (!hasGlass) {
    frameBucket.addOrientedBox(
      wallPoint(frame, sMid, yBot + 0.042 + leafH * 0.5, 0),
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
  } else {
    const lowerSolidH = leafH * 0.44;
    const stileW = 0.11;
    const topRailH = 0.12;
    const glassBotY = yBot + 0.042 + lowerSolidH;
    const glassTopY = yBot + 0.042 + leafH - topRailH;
    const glassH = Math.max(0.2, glassTopY - glassBotY);
    const glassW = Math.max(0.2, leafW - stileW * 2);

    // Lower solid door panel
    frameBucket.addOrientedBox(
      wallPoint(frame, sMid, yBot + 0.042 + lowerSolidH * 0.5, 0),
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
    // Left & right stiles beside glass
    frameBucket.addOrientedBox(
      wallPoint(frame, sMid - leafW * 0.5 + stileW * 0.5, glassBotY + glassH * 0.5, 0),
      axisT,
      axisU,
      axisN,
      stileW,
      glassH,
      leafThick - 0.004,
      stage,
      buildOrder + 0.04,
      anchor,
    );
    frameBucket.addOrientedBox(
      wallPoint(frame, sMid + leafW * 0.5 - stileW * 0.5, glassBotY + glassH * 0.5, 0),
      axisT,
      axisU,
      axisN,
      stileW,
      glassH,
      leafThick - 0.004,
      stage,
      buildOrder + 0.04,
      anchor,
    );

    // Glazed door window pane (±0.006m) + cross muntin (±0.012m) + astragal (±0.034m) — all >= 6mm distinct!
    batcher.bucket('glass').addOrientedBox(
      wallPoint(frame, sMid, glassBotY + glassH * 0.5, 0),
      axisT,
      axisU,
      axisN,
      glassW,
      glassH,
      0.012,
      stage,
      buildOrder + 0.05,
      anchor,
    );
    frameBucket.addOrientedBox(
      wallPoint(frame, sMid, glassBotY + glassH * 0.5, 0),
      axisT,
      axisU,
      axisN,
      glassW,
      0.022,
      0.024,
      stage,
      buildOrder + 0.05,
      anchor,
    );
    if (width >= 1.2) {
      // Double terrace/french door center astragal stile
      frameBucket.addOrientedBox(
        wallPoint(frame, sMid, yBot + 0.042 + leafH * 0.5, 0),
        axisT,
        axisU,
        axisN,
        0.075,
        leafH,
        leafThick + 0.012,
        stage,
        buildOrder + 0.05,
        anchor,
      );
    }
  }

  // Door handles on both sides
  const handleS = s1 - jambW - 0.1;
  const handleY = yBot + 1.02;
  const metalBucket = batcher.bucket('furniture_metal');
  metalBucket.addOrientedBox(
    wallPoint(frame, handleS, handleY, leafThick * 0.5 + 0.032),
    axisT,
    axisU,
    axisN,
    0.12,
    0.024,
    0.045,
    stage,
    buildOrder + 0.06,
    anchor,
  );
  metalBucket.addOrientedBox(
    wallPoint(frame, handleS, handleY, -(leafThick * 0.5 + 0.032)),
    axisT,
    axisU,
    axisN,
    0.12,
    0.024,
    0.045,
    stage,
    buildOrder + 0.06,
    anchor,
  );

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
      // Wall mounting backplate
      batcher.bucket('white_accent').addOrientedBox(
        [
          sconce.center[0] - sconce.axisN[0] * sconce.outSign * 0.044,
          sconce.center[1],
          sconce.center[2] - sconce.axisN[2] * sconce.outSign * 0.044,
        ],
        sconce.axisT,
        sconce.axisU,
        sconce.axisN,
        0.1,
        0.24,
        0.018,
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
        0.082,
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

  // Interior door frame lining (vertical jambs butt cleanly under header with zero overlap)
  const jambH = Math.max(0.2, height - jambW);
  woodBucket.addOrientedBox(
    wallPoint(frame, s0 + jambW * 0.5, yBot + jambH * 0.5, 0),
    axisT,
    axisU,
    axisN,
    jambW,
    jambH,
    jambD - 0.008,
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
    jambD - 0.008,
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
  const hingeW = 0;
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
  const hingePos = wallPoint(frame, hingeS, yBot + leafH * 0.5, hingeW);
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
    trimD - 0.008,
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
    trimD - 0.008,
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
/*  Columns & Guardrails / Balustrades                                        */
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
  if (h <= 0.05) {
    return;
  }

  const role = resolveColorRole(col.colorRole, config);
  const bucket = batcher.bucket(role);
  const cx = col.position[0];
  const cz = col.position[1];
  const s = col.sectionSize;
  const anchor: Vec3 = [cx, baseY, cz];

  // Main column shaft
  bucket.addBox([cx, baseY + h * 0.5, cz], s, h, s, stage, buildOrder, 0, anchor);
  // Base plinth shoe & top capital collar
  bucket.addBox([cx, baseY + 0.035, cz], s + 0.035, 0.07, s + 0.035, stage, buildOrder, 0, anchor);
  bucket.addBox(
    [cx, baseY + h - 0.03, cz],
    s + 0.045,
    0.06,
    s + 0.045,
    stage,
    buildOrder,
    0,
    anchor,
  );

  // Decorative diagonal knee braces near top of post
  if (col.hasDecorativeBracket) {
    const braceDrop = Math.min(0.42, h * 0.22);
    const braceReach = braceDrop * 0.85;
    const topY = baseY + h - 0.04;
    const braceT = Math.min(0.09, s * 0.55);

    const dirs: readonly [number, number][] = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
    ];
    for (const [dx, dz] of dirs) {
      bucket.addBeam(
        [cx + dx * (s * 0.45), topY - braceDrop, cz + dz * (s * 0.45)],
        [cx + dx * (s * 0.45 + braceReach), topY, cz + dz * (s * 0.45 + braceReach)],
        braceT,
        braceT,
        stage,
        buildOrder + 0.04,
        anchor,
      );
    }
  }
}

function emitRailing(
  batcher: MeshBatcher,
  railing: RailingSpec,
  floorElevationY: number,
  config: HouseVisualConfig,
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

  const baseY = floorElevationY;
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

  // Deterministic Z-dominant micro-offset prevents coplanar Z-fighting at 90° porch/terrace railing corners
  const isZDom = Math.abs(tz) > Math.abs(tx);
  const cornerInset = isZDom ? 0.002 : 0;
  const railYShift = isZDom ? -0.0015 : 0;

  // End newel posts butt cleanly beneath top handrail (zero coplanar top face!)
  const handrailH = 0.05;
  const postS = 0.075 - cornerInset;
  const postH = Math.max(0.1, h - handrailH + railYShift);
  bucket.addOrientedBox(
    [railing.start[0], baseY + postH * 0.5, railing.start[1]],
    axisT,
    axisU,
    axisN,
    postS,
    postH,
    postS,
    stage,
    buildOrder,
    anchor,
  );
  bucket.addOrientedBox(
    [railing.end[0], baseY + postH * 0.5, railing.end[1]],
    axisT,
    axisU,
    axisN,
    postS,
    postH,
    postS,
    stage,
    buildOrder,
    anchor,
  );

  // Top handrail
  bucket.addOrientedBox(
    [midX, baseY + h - handrailH * 0.5 + railYShift, midZ],
    axisT,
    axisU,
    axisN,
    len + 0.02,
    handrailH - cornerInset,
    0.085 - cornerInset,
    stage,
    buildOrder + 0.03,
    anchor,
  );

  if (style === 'balusters') {
    // Bottom shoe rail
    const bottomRailY = baseY + 0.095 + railYShift;
    bucket.addOrientedBox(
      [midX, bottomRailY, midZ],
      axisT,
      axisU,
      axisN,
      len,
      0.04 - cornerInset,
      0.055 - cornerInset,
      stage,
      buildOrder + 0.02,
      anchor,
    );

    // Vertical balusters spaced every ~0.145m
    const innerLen = Math.max(0, len - postS * 1.4);
    const balCount = Math.max(1, Math.floor(innerLen / 0.145));
    const balH = Math.max(0.1, h - 0.145);
    const balCenterY = bottomRailY + 0.02 + balH * 0.5;

    for (let i = 1; i <= balCount; i++) {
      const dist = postS * 0.7 + (innerLen * i) / (balCount + 1);
      bucket.addOrientedBox(
        [railing.start[0] + tx * dist, balCenterY, railing.start[1] + tz * dist],
        axisT,
        axisU,
        axisN,
        0.034,
        balH,
        0.034,
        stage,
        buildOrder + 0.02,
        anchor,
      );
    }
  } else if (style === 'horizontal_slats') {
    // Modern horizontal timber slats (Acacia porch & loggia style)
    const slatCount = 4;
    const yStart = baseY + 0.15 + railYShift;
    const yEnd = baseY + h - 0.14 + railYShift;
    for (let i = 0; i < slatCount; i++) {
      const ySlat = yStart + ((yEnd - yStart) * i) / (slatCount - 1);
      bucket.addOrientedBox(
        [midX, ySlat, midZ],
        axisT,
        axisU,
        axisN,
        len,
        0.075 - cornerInset,
        0.028 - cornerInset,
        stage,
        buildOrder + 0.02,
        anchor,
      );
    }
  } else {
    // glass_minimal
    const panelH = Math.max(0.2, h - 0.14);
    batcher.bucket('glass').addOrientedBox(
      [midX, baseY + 0.08 + panelH * 0.5, midZ],
      axisT,
      axisU,
      axisN,
      Math.max(0.05, len - postS),
      panelH,
      0.016,
      stage,
      buildOrder + 0.04,
      anchor,
    );
  }
}
