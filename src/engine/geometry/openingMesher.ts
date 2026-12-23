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

    for (const opening of wall.openings) {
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
          emitWindowAssembly(targetBatcher, frame, profile, blueprint, config, order);
          break;
        case 'door_exterior':
          emitExteriorDoorAssembly(targetBatcher, frame, profile, blueprint, config, order);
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
  const n = contour.length;
  for (let i = 0; i < n; i++) {
    const a = contour[i]!;
    const b = contour[(i + 1) % n]!;
    const ds = b[0] - a[0];
    const dy = b[1] - a[1];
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
      frameD,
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
    const glassHalfT = 0.008;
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
  const barDepth = isPanoramic ? frameD * 0.85 : 0.032;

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
        barDepth,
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
          barDepth,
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
          frameD * 0.9,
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
    const extSillDepth = 0.065;
    const extSillW = outSign * (frame.halfThickness + extSillDepth * 0.45);
    batcher.bucket(sillRole).addOrientedBox(
      wallPoint(frame, sMid, yBot + 0.012, extSillW),
      axisT,
      axisU,
      axisN,
      width + 0.1,
      0.026,
      extSillDepth,
      stage,
      buildOrder + 0.06,
      anchor,
    );

    const intSillDepth = 0.05;
    const intSillW = -outSign * (frame.halfThickness + intSillDepth * 0.35);
    batcher.bucket('window_frame').addOrientedBox(
      wallPoint(frame, sMid, yBot + 0.015, intSillW),
      axisT,
      axisU,
      axisN,
      width + 0.08,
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
): void {
  const { s0, s1, yBot, leftTopY, rightTopY, apexTopY, isGableTriangle } = profile;
  const width = s1 - s0;
  const sMid = (s0 + s1) * 0.5;
  const axisT: Vec3 = [frame.tx, 0, frame.tz];
  const axisU: Vec3 = [0, 1, 0];
  const axisN: Vec3 = [frame.nx, 0, frame.nz];

  const isEared = casingStyle === 'eared_dark';
  const casingW = isEared ? 0.14 : casingStyle === 'minimal_modern' ? 0.055 : 0.085;
  const extDepth = isEared ? 0.046 : 0.022;
  const intDepth = 0.016;

  const sides: readonly { readonly sign: 1 | -1; readonly depth: number; readonly role: HouseMaterialRole; readonly ears: boolean }[] = [
    { sign: outSign, depth: extDepth, role: casingRole, ears: isEared },
    { sign: (-outSign) as 1 | -1, depth: intDepth, role: casingRole === 'dark_eared_casing' ? 'interior_wall' : casingRole, ears: false },
  ];

  for (const side of sides) {
    const wPos = side.sign * (frame.halfThickness + side.depth * 0.45);
    const bucket = batcher.bucket(side.role);

    // Left vertical jamb trim
    const leftH = leftTopY - yBot;
    if (leftH > 0.05) {
      bucket.addOrientedBox(
        wallPoint(frame, s0 - casingW * 0.42, yBot + leftH * 0.5, wPos),
        axisT,
        axisU,
        axisN,
        casingW,
        leftH + (includeBottomApron ? casingW * 0.8 : 0),
        side.depth,
        stage,
        buildOrder,
        anchor,
      );
    }

    // Right vertical jamb trim
    const rightH = rightTopY - yBot;
    if (rightH > 0.05) {
      bucket.addOrientedBox(
        wallPoint(frame, s1 + casingW * 0.42, yBot + rightH * 0.5, wPos),
        axisT,
        axisU,
        axisN,
        casingW,
        rightH + (includeBottomApron ? casingW * 0.8 : 0),
        side.depth,
        stage,
        buildOrder,
        anchor,
      );
    }

    // Top head trim following exact top profile
    const earExt = side.ears ? 0.145 : 0;
    if (!isGableTriangle) {
      const ds = s1 - s0;
      const dy = rightTopY - leftTopY;
      const isFlat = Math.abs(dy) < 1e-3;
      if (isFlat) {
        const headW = width + casingW * 1.9 + earExt * 2;
        bucket.addOrientedBox(
          wallPoint(frame, sMid, leftTopY + casingW * 0.45, wPos),
          axisT,
          axisU,
          axisN,
          headW,
          casingW * (side.ears ? 1.15 : 1.0),
          side.depth,
          stage,
          buildOrder,
          anchor,
        );
        // Signature Begonia stepped crown cornice cap on top of eared header!
        if (side.ears) {
          bucket.addOrientedBox(
            wallPoint(frame, sMid, leftTopY + casingW * 1.15, wPos + side.sign * 0.008),
            axisT,
            axisU,
            axisN,
            headW + 0.04,
            0.032,
            side.depth + 0.016,
            stage,
            buildOrder,
            anchor,
          );
        }
      } else {
        // Sloped trapezoid top trim (e.g. Junko 2F gables)
        const len = Math.hypot(ds, dy) || 1;
        const ext = casingW * 0.95 + earExt;
        const ux = ds / len;
        const uy = dy / len;
        addWallSegmentBar(
          batcher,
          side.role,
          frame,
          s0 - ux * ext,
          leftTopY - uy * ext,
          s1 + ux * ext,
          rightTopY + uy * ext,
          wPos,
          casingW,
          side.depth,
          [-dy, ds],
          stage,
          buildOrder,
          anchor,
        );
      }
    } else {
      // Chevron gable triangle top trims (Acacia 2F bay)
      const ext = casingW * 0.85;
      const dsL = sMid - s0;
      const dyL = apexTopY - leftTopY;
      const lenL = Math.hypot(dsL, dyL) || 1;
      addWallSegmentBar(
        batcher,
        side.role,
        frame,
        s0 - (dsL / lenL) * ext,
        leftTopY - (dyL / lenL) * ext,
        sMid,
        apexTopY,
        wPos,
        casingW,
        side.depth,
        [-dyL, dsL],
        stage,
        buildOrder,
        anchor,
      );

      const dsR = s1 - sMid;
      const dyR = rightTopY - apexTopY;
      const lenR = Math.hypot(dsR, dyR) || 1;
      addWallSegmentBar(
        batcher,
        side.role,
        frame,
        sMid,
        apexTopY,
        s1 + (dsR / lenR) * ext,
        rightTopY + (dyR / lenR) * ext,
        wPos,
        casingW,
        side.depth,
        [-dyR, dsR],
        stage,
        buildOrder,
        anchor,
      );
    }

    // Bottom apron trim (with projecting lower ears for Begonia!)
    if (includeBottomApron) {
      const botEarExt = side.ears ? 0.088 : 0;
      const apronW = width + casingW * 1.85 + botEarExt * 2;
      bucket.addOrientedBox(
        wallPoint(frame, sMid, yBot - casingW * 0.45, wPos),
        axisT,
        axisU,
        axisN,
        apronW,
        casingW * 0.9,
        side.depth,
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
  frame: WallFrame,
  profile: OpeningProfile,
  blueprint: HouseBlueprint,
  config: HouseVisualConfig,
  buildOrder: number,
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

  // Door jambs & header
  frameBucket.addOrientedBox(
    wallPoint(frame, s0 + jambW * 0.5, yBot + height * 0.5, 0),
    axisT,
    axisU,
    axisN,
    jambW,
    height,
    jambD,
    stage,
    buildOrder,
    anchor,
  );
  frameBucket.addOrientedBox(
    wallPoint(frame, s1 - jambW * 0.5, yBot + height * 0.5, 0),
    axisT,
    axisU,
    axisN,
    jambW,
    height,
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
  // Metal threshold
  batcher.bucket('furniture_metal').addOrientedBox(
    wallPoint(frame, sMid, yBot + 0.02, 0),
    axisT,
    axisU,
    axisN,
    width,
    0.04,
    frame.thickness * 0.9,
    stage,
    buildOrder,
    anchor,
  );

  // Door leaf (solid lower panel + glazed upper lite when hasGlazing !== false)
  const leafW = Math.max(0.4, width - jambW * 2 - 0.01);
  const leafH = Math.max(1.2, height - jambW - 0.04);
  const leafThick = 0.056;
  const hasGlass = opening.hasGlazing !== false;

  if (!hasGlass) {
    frameBucket.addOrientedBox(
      wallPoint(frame, sMid, yBot + 0.04 + leafH * 0.5, 0),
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
    const glassBotY = yBot + 0.04 + lowerSolidH;
    const glassTopY = yBot + 0.04 + leafH - topRailH;
    const glassH = Math.max(0.2, glassTopY - glassBotY);
    const glassW = Math.max(0.2, leafW - stileW * 2);

    // Lower solid door panel
    frameBucket.addOrientedBox(
      wallPoint(frame, sMid, yBot + 0.04 + lowerSolidH * 0.5, 0),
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
      leafThick,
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
      leafThick,
      stage,
      buildOrder + 0.04,
      anchor,
    );

    // Glazed door window pane + cross muntin
    batcher.bucket('glass').addOrientedBox(
      wallPoint(frame, sMid, glassBotY + glassH * 0.5, 0),
      axisT,
      axisU,
      axisN,
      glassW,
      glassH,
      0.014,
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
      0.026,
      stage,
      buildOrder + 0.05,
      anchor,
    );
    if (width >= 1.2) {
      // Double terrace/french door center astragal stile
      frameBucket.addOrientedBox(
        wallPoint(frame, sMid, yBot + 0.04 + leafH * 0.5, 0),
        axisT,
        axisU,
        axisN,
        0.075,
        leafH,
        leafThick + 0.008,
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
  );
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

  // Interior door frame lining
  woodBucket.addOrientedBox(
    wallPoint(frame, s0 + jambW * 0.5, yBot + height * 0.5, 0),
    axisT,
    axisU,
    axisN,
    jambW,
    height,
    jambD,
    stage,
    buildOrder,
    anchor,
  );
  woodBucket.addOrientedBox(
    wallPoint(frame, s1 - jambW * 0.5, yBot + height * 0.5, 0),
    axisT,
    axisU,
    axisN,
    jambW,
    height,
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

  bucket.addOrientedBox(
    wallPoint(frame, s0 + trimW * 0.5, yBot + height * 0.5, 0),
    axisT,
    axisU,
    axisN,
    trimW,
    height,
    trimD,
    stage,
    buildOrder,
    anchor,
  );
  bucket.addOrientedBox(
    wallPoint(frame, s1 - trimW * 0.5, yBot + height * 0.5, 0),
    axisT,
    axisU,
    axisN,
    trimW,
    height,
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

  // End newel posts
  const postS = 0.075;
  bucket.addOrientedBox(
    [railing.start[0], baseY + h * 0.5, railing.start[1]],
    axisT,
    axisU,
    axisN,
    postS,
    h,
    postS,
    stage,
    buildOrder,
    anchor,
  );
  bucket.addOrientedBox(
    [railing.end[0], baseY + h * 0.5, railing.end[1]],
    axisT,
    axisU,
    axisN,
    postS,
    h,
    postS,
    stage,
    buildOrder,
    anchor,
  );

  // Top handrail
  bucket.addOrientedBox(
    [midX, baseY + h - 0.025, midZ],
    axisT,
    axisU,
    axisN,
    len + 0.02,
    0.05,
    0.085,
    stage,
    buildOrder + 0.03,
    anchor,
  );

  if (style === 'balusters') {
    // Bottom shoe rail
    const bottomRailY = baseY + 0.095;
    bucket.addOrientedBox(
      [midX, bottomRailY, midZ],
      axisT,
      axisU,
      axisN,
      len,
      0.04,
      0.055,
      stage,
      buildOrder + 0.02,
      anchor,
    );

    // Vertical balusters spaced every ~0.145m
    const innerLen = Math.max(0, len - postS * 1.4);
    const balCount = Math.max(1, Math.floor(innerLen / 0.145));
    const balH = Math.max(0.1, h - 0.14);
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
    const yStart = baseY + 0.15;
    const yEnd = baseY + h - 0.14;
    for (let i = 0; i < slatCount; i++) {
      const ySlat = yStart + ((yEnd - yStart) * i) / (slatCount - 1);
      bucket.addOrientedBox(
        [midX, ySlat, midZ],
        axisT,
        axisU,
        axisN,
        len,
        0.075,
        0.028,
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
