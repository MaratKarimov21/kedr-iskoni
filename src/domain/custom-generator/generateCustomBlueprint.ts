import type {
  CasingStyle,
  ColumnSpec,
  CornerCapMode,
  CustomBuilderParams,
  EntryStepsSpec,
  FloorSpec,
  FoundationTypeId,
  FurnitureSlotSpec,
  HouseArchitecturalStyle,
  HouseBlueprint,
  HouseVisualConfig,
  OpeningSpec,
  PlotFitAnalysis,
  PlotSotkasPreset,
  PovPortalSpec,
  RailingSpec,
  RoofPlaneSpec,
  RoomSpec,
  StairSpec,
  TerraceFootprintSpec,
  Vec2,
  WallSpec,
} from '../../contracts';
import {
  dist2D,
  formatDimensionsRu,
  getCatalogBlueprint,
  polygonAreaXZ,
  rectPolygon,
  roundM,
} from '../blueprints';

/** Realistic Russian land plot dimensions `[widthM, depthM]` per sotka preset (1 sotka = 100 m²). */
export const PLOT_DIMENSIONS_BY_SOTKAS: Readonly<Record<PlotSotkasPreset, Vec2>> = {
  6: [20, 30],
  10: [25, 40],
  12: [30, 40],
  15: [30, 50],
};

const SNIP_SETBACK_STREET_M = 5 as const;
const SNIP_SETBACK_SIDE_M = 3 as const;
const BASE_CUSTOM_RATE_RUB_M2 = 72_500;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function getFoundationHeight(type: FoundationTypeId): number {
  switch (type) {
    case 'monolith_slab':
      return 0.38;
    case 'strip':
      return 0.55;
    case 'pile_grillage':
    default:
      return 0.62;
  }
}

function deriveArchitecturalStyle(
  params: CustomBuilderParams,
  chimneyPosition?: Vec2,
): HouseArchitecturalStyle {
  const cornerCapMode: CornerCapMode =
    params.wallSystem === 'clt_thermo_220'
      ? 'seamless_clt'
      : params.trimColor === 'white_ral9003'
        ? 'white_plank'
        : 'exposed_timber';

  const defaultCasingStyle: CasingStyle =
    params.trimColor === 'chocolate_ears'
      ? 'eared_dark'
      : params.trimColor === 'graphite_ral7016'
        ? 'minimal_modern'
        : 'standard';

  return {
    cornerCapMode,
    defaultCasingStyle,
    hasGableBrackets: params.roofStyle === 'gable' && params.floors === 2,
    hasChimney: Boolean(chimneyPosition),
    chimneyPosition,
    hasWhiteSoffits: params.trimColor === 'white_ral9003',
  };
}

function makeSafeCenteredOpening(
  wallLength: number,
  centerOffset: number,
  desiredWidth: number,
  margin: number,
): { offsetAlongWall: number; width: number } | null {
  const maxWidth = wallLength - 2 * margin;
  if (maxWidth < 0.55) {
    return null;
  }
  const width = roundM(Math.min(desiredWidth, maxWidth));
  const minOffset = margin;
  const maxOffset = wallLength - margin - width;
  const offsetAlongWall = roundM(clamp(centerOffset - width / 2, minOffset, maxOffset));
  return { offsetAlongWall, width };
}

function appendNonOverlappingOpening(
  openings: OpeningSpec[],
  wallLength: number,
  candidate: OpeningSpec,
  minGap = 0.25,
): void {
  if (candidate.width <= 0.45) {
    return;
  }
  if (candidate.offsetAlongWall < 0.15 || candidate.offsetAlongWall + candidate.width > wallLength - 0.15) {
    return;
  }
  const startA = candidate.offsetAlongWall;
  const endA = startA + candidate.width;
  for (const existing of openings) {
    const startB = existing.offsetAlongWall;
    const endB = startB + existing.width;
    if (startA < endB + minGap && endA > startB - minGap) {
      return;
    }
  }
  openings.push(candidate);
}

function makeRoomBox(
  id: string,
  nameRu: string,
  kind: RoomSpec['kind'],
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  floorMaterial: RoomSpec['floorMaterial'],
  furniture: readonly FurnitureSlotSpec[],
  isExterior?: boolean,
): RoomSpec {
  const polygon = rectPolygon(minX, maxX, minZ, maxZ);
  const area = Math.max(1.2, Math.round(polygonAreaXZ(polygon) * 10) / 10);
  return {
    id,
    nameRu,
    kind,
    polygon,
    declaredAreaM2: kind === 'second_light' ? 0 : area,
    isExterior,
    labelPosition: [roundM((minX + maxX) * 0.5), roundM((minZ + maxZ) * 0.5)],
    floorMaterial,
    furniture,
  };
}

function makeBedroomFurniture(
  prefix: string,
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  headboardSide: 'left' | 'right' | 'rear',
): readonly FurnitureSlotSpec[] {
  const w = maxX - minX;
  const d = maxZ - minZ;
  const cx = roundM((minX + maxX) * 0.5);
  const cz = roundM((minZ + maxZ) * 0.5);
  const isDouble = Math.min(w, d) >= 2.35;
  const bedKind = isDouble ? 'bed_double' : 'bed_single';
  const bedW = isDouble ? Math.min(1.75, Math.max(1.3, Math.min(w, d) - 0.6)) : 1.05;
  const bedL = Math.min(2.0, Math.max(1.5, Math.max(w, d) - 0.65));

  const items: FurnitureSlotSpec[] = [];
  if (headboardSide === 'left') {
    items.push({
      id: `${prefix}-bed`,
      kind: bedKind,
      position: [roundM(minX + bedL * 0.5 + 0.12), cz],
      rotationY: Math.PI / 2,
      size: [roundM(bedW), roundM(bedL)],
    });
  } else if (headboardSide === 'right') {
    items.push({
      id: `${prefix}-bed`,
      kind: bedKind,
      position: [roundM(maxX - bedL * 0.5 - 0.12), cz],
      rotationY: -Math.PI / 2,
      size: [roundM(bedW), roundM(bedL)],
    });
  } else {
    items.push({
      id: `${prefix}-bed`,
      kind: bedKind,
      position: [cx, roundM(minZ + bedL * 0.5 + 0.12)],
      rotationY: 0,
      size: [roundM(bedW), roundM(bedL)],
    });
  }

  if (w >= 2.3 && d >= 2.3) {
    items.push({
      id: `${prefix}-wardrobe`,
      kind: 'wardrobe',
      position: [
        headboardSide === 'left' ? roundM(maxX - 0.35) : roundM(minX + 0.35),
        roundM(minZ + Math.min(1.0, d * 0.32)),
      ],
      rotationY: headboardSide === 'left' ? -Math.PI / 2 : Math.PI / 2,
      size: [roundM(Math.min(1.45, d * 0.45)), 0.52],
    });
  }

  return items;
}

function buildRoofPlanes(
  params: CustomBuilderParams,
  halfW: number,
  halfD: number,
  topPlateY: number,
  porchMinX: number,
  porchMaxX: number,
  porchDepth: number,
  plinthH: number,
): readonly RoofPlaneSpec[] {
  const eaveOverhang = 0.6;
  const gableOverhang = 0.55;
  const rW = roundM(halfW + gableOverhang);
  const rD = roundM(halfD + eaveOverhang);
  const planes: RoofPlaneSpec[] = [];
  let mainFrontEaveY: number | null = null;

  if (params.roofStyle === 'gable') {
    const pitchDeg = 28;
    const tanP = Math.tan((pitchDeg * Math.PI) / 180);
    const ridgeY = roundM(topPlateY + halfD * tanP);
    mainFrontEaveY = roundM(ridgeY - rD * tanP);
    planes.push(
      {
        id: 'custom-roof-gable-front',
        label: 'Основной скат (фасад)',
        footprintPolygon: rectPolygon(-rW, rW, 0, rD),
        ridgeOrAnchorPoint: [0, ridgeY, 0],
        slopeDirection: [0, 1],
        pitchDeg,
        thickness: 0.24,
        rafterSpacing: 0.6,
        overhangSoffit: true,
        gableBrackets: params.floors === 2,
        belongsToFloorLayer: 2,
        hasGutter: true,
      },
      {
        id: 'custom-roof-gable-rear',
        label: 'Основной скат (двор)',
        footprintPolygon: rectPolygon(-rW, rW, -rD, 0),
        ridgeOrAnchorPoint: [0, ridgeY, 0],
        slopeDirection: [0, -1],
        pitchDeg,
        thickness: 0.24,
        rafterSpacing: 0.6,
        overhangSoffit: true,
        gableBrackets: params.floors === 2,
        belongsToFloorLayer: 2,
        hasGutter: true,
      },
    );
  } else if (params.roofStyle === 'hip') {
    const pitchDeg = 26;
    const hipW = roundM(halfW + eaveOverhang);
    const hipD = roundM(halfD + eaveOverhang);
    const tanP = Math.tan((pitchDeg * Math.PI) / 180);
    const ridgeY = roundM(topPlateY + halfD * tanP);
    mainFrontEaveY = roundM(ridgeY - hipD * tanP);

    if (hipW > hipD + 0.05) {
      const ridgeHalf = roundM(hipW - hipD);
      planes.push(
        {
          id: 'custom-roof-hip-front',
          label: 'Вальмовый скат (фасад)',
          footprintPolygon: [
            [-hipW, hipD],
            [hipW, hipD],
            [ridgeHalf, 0],
            [-ridgeHalf, 0],
          ],
          ridgeOrAnchorPoint: [0, ridgeY, 0],
          slopeDirection: [0, 1],
          pitchDeg,
          thickness: 0.24,
          rafterSpacing: 0.6,
          overhangSoffit: true,
          belongsToFloorLayer: 2,
          hasGutter: true,
        },
        {
          id: 'custom-roof-hip-rear',
          label: 'Вальмовый скат (двор)',
          footprintPolygon: [
            [-ridgeHalf, 0],
            [ridgeHalf, 0],
            [hipW, -hipD],
            [-hipW, -hipD],
          ],
          ridgeOrAnchorPoint: [0, ridgeY, 0],
          slopeDirection: [0, -1],
          pitchDeg,
          thickness: 0.24,
          rafterSpacing: 0.6,
          overhangSoffit: true,
          belongsToFloorLayer: 2,
          hasGutter: true,
        },
        {
          id: 'custom-roof-hip-right',
          label: 'Вальмовый скат (правый)',
          footprintPolygon: [
            [ridgeHalf, 0],
            [hipW, hipD],
            [hipW, -hipD],
          ],
          ridgeOrAnchorPoint: [ridgeHalf, ridgeY, 0],
          slopeDirection: [1, 0],
          pitchDeg,
          thickness: 0.24,
          rafterSpacing: 0.6,
          overhangSoffit: true,
          belongsToFloorLayer: 2,
          hasGutter: true,
        },
        {
          id: 'custom-roof-hip-left',
          label: 'Вальмовый скат (левый)',
          footprintPolygon: [
            [-hipW, hipD],
            [-ridgeHalf, 0],
            [-hipW, -hipD],
          ],
          ridgeOrAnchorPoint: [-ridgeHalf, ridgeY, 0],
          slopeDirection: [-1, 0],
          pitchDeg,
          thickness: 0.24,
          rafterSpacing: 0.6,
          overhangSoffit: true,
          belongsToFloorLayer: 2,
          hasGutter: true,
        },
      );
    } else {
      // Exact watertight pyramid hip where side pitch matches corner eave elevation precisely
      const sidePitchDeg = roundM((Math.atan((hipD / Math.max(0.5, hipW)) * tanP) * 180) / Math.PI);
      planes.push(
        {
          id: 'custom-roof-hip-front',
          footprintPolygon: [
            [-hipW, hipD],
            [hipW, hipD],
            [0, 0],
          ],
          ridgeOrAnchorPoint: [0, ridgeY, 0],
          slopeDirection: [0, 1],
          pitchDeg,
          thickness: 0.24,
          overhangSoffit: true,
          belongsToFloorLayer: 2,
          hasGutter: true,
        },
        {
          id: 'custom-roof-hip-rear',
          footprintPolygon: [
            [0, 0],
            [hipW, -hipD],
            [-hipW, -hipD],
          ],
          ridgeOrAnchorPoint: [0, ridgeY, 0],
          slopeDirection: [0, -1],
          pitchDeg,
          thickness: 0.24,
          overhangSoffit: true,
          belongsToFloorLayer: 2,
          hasGutter: true,
        },
        {
          id: 'custom-roof-hip-right',
          footprintPolygon: [
            [0, 0],
            [hipW, hipD],
            [hipW, -hipD],
          ],
          ridgeOrAnchorPoint: [0, ridgeY, 0],
          slopeDirection: [1, 0],
          pitchDeg: sidePitchDeg,
          thickness: 0.24,
          overhangSoffit: true,
          belongsToFloorLayer: 2,
          hasGutter: true,
        },
        {
          id: 'custom-roof-hip-left',
          footprintPolygon: [
            [-hipW, hipD],
            [0, 0],
            [-hipW, -hipD],
          ],
          ridgeOrAnchorPoint: [0, ridgeY, 0],
          slopeDirection: [-1, 0],
          pitchDeg: sidePitchDeg,
          thickness: 0.24,
          overhangSoffit: true,
          belongsToFloorLayer: 2,
          hasGutter: true,
        },
      );
    }
  } else {
    // Modern Nordic mono-pitch ('shed') roof sloping from high front (+Z) down to low rear (-Z)
    const pitchDeg = 12;
    const highY = roundM(topPlateY + (2 * halfD + eaveOverhang) * Math.tan((pitchDeg * Math.PI) / 180));
    planes.push({
      id: 'custom-roof-shed-main',
      label: 'Односкатная современная кровля',
      footprintPolygon: rectPolygon(-rW, rW, -rD, rD),
      ridgeOrAnchorPoint: [0, highY, rD],
      slopeDirection: [0, -1],
      pitchDeg,
      thickness: 0.26,
      rafterSpacing: 0.6,
      overhangSoffit: true,
      belongsToFloorLayer: 2,
      hasGutter: true,
    });
  }

  // Front entrance porch canopy:
  // On 1-story gable/hip houses, seamlessly continue outward from the main front eave line (`z = rD`)
  // as a clean bell-cast awning so it NEVER intersects or overlaps the main roof overhang!
  const attachToMainEave =
    params.floors === 1 &&
    (params.roofStyle === 'gable' || params.roofStyle === 'hip') &&
    mainFrontEaveY !== null;
  const porchStartZ = attachToMainEave ? rD : roundM(halfD - 0.05);
  const porchCanopyAnchorY =
    attachToMainEave && mainFrontEaveY !== null
      ? mainFrontEaveY
      : roundM(plinthH + 2.75 + 0.15);
  planes.push({
    id: 'custom-roof-porch-canopy',
    label: 'Навес над входным крыльцом',
    footprintPolygon: rectPolygon(
      porchMinX - 0.35,
      porchMaxX + 0.35,
      porchStartZ,
      halfD + porchDepth + 0.35,
    ),
    ridgeOrAnchorPoint: [
      roundM((porchMinX + porchMaxX) * 0.5),
      porchCanopyAnchorY,
      attachToMainEave ? rD : halfD,
    ],
    slopeDirection: [0, 1],
    pitchDeg: attachToMainEave ? 8 : 18,
    thickness: attachToMainEave ? 0.24 : 0.16,
    rafterSpacing: 0.6,
    overhangSoffit: true,
    belongsToFloorLayer: 1,
    hasGutter: true,
  });

  return planes;
}

function buildOneStoryBlueprint(params: CustomBuilderParams): HouseBlueprint {
  const targetArea = clamp(Math.round(params.targetAreaM2), 60, 240);
  const plinthH = getFoundationHeight(params.foundationType);
  const wallHeight = 2.75;
  const slabThickness = 0.24;

  const terraceDepth = params.includeTerrace
    ? roundM(clamp(2.1 + (targetArea - 60) / 220, 2.1, 2.75))
    : 0;
  const porchDepth = 1.45;

  const heatedTarget = clamp(targetArea - (params.includeTerrace ? 8 : 3), 52, 228);
  const grossArea = heatedTarget * 1.1;
  const aspect = params.roomsCount >= 4 ? 1.36 : 1.3;

  let width = roundM(clamp(Math.sqrt(grossArea * aspect), 9.2, 16.4));
  let depth = roundM(clamp(grossArea / width, 7.2, 13.0));
  if (params.includeSauna && depth < 7.8) {
    depth = 7.8;
    width = roundM(clamp(grossArea / depth, 9.2, 16.4));
  }
  if (params.roomsCount === 5 && width < 10.6) {
    width = 10.6;
  }

  const halfW = roundM(width * 0.5);
  const halfD = roundM(depth * 0.5);
  const wIn = roundM(halfW - 0.1);
  const dIn = roundM(halfD - 0.1);
  const iW = roundM(halfW - 0.2);
  const iD = roundM(halfD - 0.2);

  // Structural X axes: Left Sleeping Wing | Center Core | Right Living/Bedroom Wing
  const leftWingW = roundM(clamp(width * 0.31, 2.85, 4.6));
  const centerCoreW = roundM(clamp(width * 0.24, 2.3, 3.3));
  const xLeft = roundM(-wIn + leftWingW);
  const xRight = roundM(xLeft + centerCoreW);

  const porchMinX = roundM(xLeft - 0.15);
  const porchMaxX = roundM(xRight + 0.15);
  const porchCenterX = roundM((porchMinX + porchMaxX) * 0.5);

  const style = deriveArchitecturalStyle(
    params,
    params.includeSauna ? [porchCenterX, roundM(-iD + 0.7)] : [roundM((xRight + iW) * 0.5), roundM(-iD + 0.8)],
  );
  const casing = style.defaultCasingStyle;
  const trimRole: 'trim' | 'dark' = params.trimColor === 'graphite_ral7016' ? 'dark' : 'trim';

  // Left wing bedroom count & divisions
  const leftBedCount = params.roomsCount >= 4 ? 3 : 2;
  const rightFrontBedCount = params.roomsCount - leftBedCount; // 0, 1, or 2
  const leftSplits: number[] = [];
  for (let i = 1; i < leftBedCount; i += 1) {
    leftSplits.push(roundM(-dIn + ((2 * dIn) * i) / leftBedCount));
  }

  // Center core Z divisions (front Tambur, middle Hall, rear Bathroom + optional Sauna)
  const zTamburTop = roundM(dIn - clamp(depth * 0.21, 1.55, 2.1));
  const saunaDepth = params.includeSauna ? roundM(clamp(depth * 0.22, 1.65, 2.2)) : 0;
  const bathDepth = roundM(clamp(depth * 0.22, 1.65, 2.2));
  const zSaunaFront = roundM(-dIn + saunaDepth);
  const zBathFront = roundM(-dIn + saunaDepth + bathDepth);

  // Right wing Z division (if front-right bedrooms exist)
  const zRightBedRear =
    rightFrontBedCount > 0 ? roundM(dIn - clamp(depth * 0.35, 2.35, 3.4)) : dIn;
  const xRightBedSplit = roundM((xRight + wIn) * 0.5);

  // Exterior wall openings
  const frontLen = roundM(2 * wIn);
  const frontOpenings: OpeningSpec[] = [];
  // Front-left bedroom window
  const frontLeftWin = makeSafeCenteredOpening(frontLen, xLeft * 0.5 + wIn * 0.5, 1.45, 0.45);
  if (frontLeftWin) {
    appendNonOverlappingOpening(frontOpenings, frontLen, {
      id: 'custom-f1-win-front-left',
      kind: 'window',
      ...frontLeftWin,
      height: 1.4,
      sillHeight: 0.85,
      mullions: { cols: 2, rows: 1 },
      casingStyle: casing,
      hasGlazing: true,
    });
  }
  // Front entrance door into Tambur
  const frontDoor = makeSafeCenteredOpening(frontLen, porchCenterX + wIn, 1.0, 0.35);
  if (frontDoor) {
    appendNonOverlappingOpening(frontOpenings, frontLen, {
      id: 'custom-f1-door-front',
      kind: 'door_exterior',
      ...frontDoor,
      height: 2.12,
      sillHeight: 0,
      mullions: { cols: 1, rows: 2 },
      casingStyle: casing,
      hasGlazing: true,
      swingDirection: 'inward',
    });
  }
  // Front-right windows (panoramic living or 1-2 bedroom windows)
  if (rightFrontBedCount === 0) {
    const rightFrontWin = makeSafeCenteredOpening(
      frontLen,
      roundM((xRight + wIn) * 0.5 + wIn),
      clamp(wIn - xRight - 1.2, 1.4, 2.6),
      0.5,
    );
    if (rightFrontWin) {
      appendNonOverlappingOpening(frontOpenings, frontLen, {
        id: 'custom-f1-win-living-front',
        kind: 'panoramic',
        ...rightFrontWin,
        height: 2.0,
        sillHeight: 0.35,
        mullions: { cols: 3, rows: 1 },
        casingStyle: casing,
        hasGlazing: true,
      });
    }
  } else if (rightFrontBedCount === 1) {
    const rightFrontWin = makeSafeCenteredOpening(frontLen, roundM((xRight + wIn) * 0.5 + wIn), 1.45, 0.45);
    if (rightFrontWin) {
      appendNonOverlappingOpening(frontOpenings, frontLen, {
        id: 'custom-f1-win-bed-fr',
        kind: 'window',
        ...rightFrontWin,
        height: 1.4,
        sillHeight: 0.85,
        mullions: { cols: 2, rows: 1 },
        casingStyle: casing,
        hasGlazing: true,
      });
    }
  } else {
    const winA = makeSafeCenteredOpening(frontLen, roundM((xRight + xRightBedSplit) * 0.5 + wIn), 1.15, 0.35);
    const winB = makeSafeCenteredOpening(frontLen, roundM((xRightBedSplit + wIn) * 0.5 + wIn), 1.15, 0.35);
    if (winA) {
      appendNonOverlappingOpening(frontOpenings, frontLen, {
        id: 'custom-f1-win-bed-fr1',
        kind: 'window',
        ...winA,
        height: 1.4,
        sillHeight: 0.85,
        mullions: { cols: 2, rows: 1 },
        casingStyle: casing,
        hasGlazing: true,
      });
    }
    if (winB) {
      appendNonOverlappingOpening(frontOpenings, frontLen, {
        id: 'custom-f1-win-bed-fr2',
        kind: 'window',
        ...winB,
        height: 1.4,
        sillHeight: 0.85,
        mullions: { cols: 2, rows: 1 },
        casingStyle: casing,
        hasGlazing: true,
      });
    }
  }

  // Rear exterior wall (+X -> -X)
  const rearOpenings: OpeningSpec[] = [];
  const livingRearCenterFromRight = roundM(wIn - (xRight + wIn) * 0.5);
  const livingRearSpan = wIn - xRight;
  if (params.includeTerrace) {
    const patioDoor = makeSafeCenteredOpening(
      frontLen,
      livingRearCenterFromRight,
      clamp(livingRearSpan * 0.48, 1.35, 2.0),
      0.5,
    );
    if (patioDoor) {
      appendNonOverlappingOpening(rearOpenings, frontLen, {
        id: 'custom-f1-door-terrace',
        kind: 'door_exterior',
        ...patioDoor,
        height: 2.15,
        sillHeight: 0,
        mullions: { cols: 2, rows: 1 },
        casingStyle: casing,
        hasGlazing: true,
        swingDirection: 'outward',
      });
    }
  } else {
    const rearLivingWin = makeSafeCenteredOpening(
      frontLen,
      livingRearCenterFromRight,
      clamp(livingRearSpan * 0.5, 1.5, 2.2),
      0.5,
    );
    if (rearLivingWin) {
      appendNonOverlappingOpening(rearOpenings, frontLen, {
        id: 'custom-f1-win-living-rear',
        kind: 'window',
        ...rearLivingWin,
        height: 1.45,
        sillHeight: 0.85,
        mullions: { cols: 2, rows: 1 },
        casingStyle: casing,
        hasGlazing: true,
      });
    }
  }
  const rearBathWin = makeSafeCenteredOpening(frontLen, roundM(wIn - porchCenterX), 0.75, 0.45);
  if (rearBathWin) {
    appendNonOverlappingOpening(rearOpenings, frontLen, {
      id: 'custom-f1-win-rear-core',
      kind: 'window',
      ...rearBathWin,
      height: 0.65,
      sillHeight: 1.5,
      mullions: { cols: 1, rows: 1 },
      casingStyle: casing,
      hasGlazing: true,
    });
  }
  const rearLeftWin = makeSafeCenteredOpening(frontLen, roundM(wIn - (-wIn + xLeft) * 0.5), 1.4, 0.45);
  if (rearLeftWin) {
    appendNonOverlappingOpening(rearOpenings, frontLen, {
      id: 'custom-f1-win-rear-left',
      kind: 'window',
      ...rearLeftWin,
      height: 1.4,
      sillHeight: 0.85,
      mullions: { cols: 2, rows: 1 },
      casingStyle: casing,
      hasGlazing: true,
    });
  }

  // Right exterior wall (+Z -> -Z)
  const sideLen = roundM(2 * dIn);
  const rightOpenings: OpeningSpec[] = [];
  const livingSideWin = makeSafeCenteredOpening(
    sideLen,
    roundM(dIn - (-dIn + zRightBedRear) * 0.5),
    1.55,
    0.55,
  );
  if (livingSideWin) {
    appendNonOverlappingOpening(rightOpenings, sideLen, {
      id: 'custom-f1-win-right-living',
      kind: 'window',
      ...livingSideWin,
      height: 1.45,
      sillHeight: 0.85,
      mullions: { cols: 2, rows: 1 },
      casingStyle: casing,
      hasGlazing: true,
    });
  }

  // Left exterior wall (-Z -> +Z): one window per left bedroom
  const leftOpenings: OpeningSpec[] = [];
  const leftBounds = [-dIn, ...leftSplits, dIn];
  for (let i = 0; i < leftBedCount; i += 1) {
    const segCenterZ = (leftBounds[i] + leftBounds[i + 1]) * 0.5;
    const segLen = leftBounds[i + 1] - leftBounds[i];
    const win = makeSafeCenteredOpening(sideLen, roundM(segCenterZ + dIn), Math.min(1.4, segLen - 0.8), 0.45);
    if (win) {
      appendNonOverlappingOpening(leftOpenings, sideLen, {
        id: `custom-f1-win-left-bed-${i + 1}`,
        kind: 'window',
        ...win,
        height: 1.4,
        sillHeight: 0.85,
        mullions: { cols: 2, rows: 1 },
        casingStyle: casing,
        hasGlazing: true,
      });
    }
  }

  const gableEndsExtend = params.roofStyle === 'gable' || params.roofStyle === 'shed';
  const shedFrontExtends = params.roofStyle === 'shed';

  // Assemble walls
  const walls: WallSpec[] = [
    {
      id: 'custom-f1-wall-front',
      start: [-wIn, dIn],
      end: [wIn, dIn],
      role: 'exterior',
      pererubStart: true,
      pererubEnd: true,
      extendsToRoof: shedFrontExtends,
      openings: frontOpenings,
    },
    {
      id: 'custom-f1-wall-right',
      start: [wIn, dIn],
      end: [wIn, -dIn],
      role: 'exterior',
      pererubStart: true,
      pererubEnd: true,
      extendsToRoof: gableEndsExtend,
      openings: rightOpenings,
    },
    {
      id: 'custom-f1-wall-rear',
      start: [wIn, -dIn],
      end: [-wIn, -dIn],
      role: 'exterior',
      pererubStart: true,
      pererubEnd: true,
      openings: rearOpenings,
    },
    {
      id: 'custom-f1-wall-left',
      start: [-wIn, -dIn],
      end: [-wIn, dIn],
      role: 'exterior',
      pererubStart: true,
      pererubEnd: true,
      extendsToRoof: gableEndsExtend,
      openings: leftOpenings,
    },
  ];

  // Interior left-inner wall (separating Left Bedrooms from Center Core, with doors to each bedroom)
  const leftInnerOpenings: OpeningSpec[] = [];
  for (let i = 0; i < leftBedCount; i += 1) {
    const segCenter = (leftBounds[i] + leftBounds[i + 1]) * 0.5;
    // Clamp door toward the middle hallway region where possible
    const hallMin = zBathFront + 0.12;
    const hallMax = zTamburTop - 0.12;
    const targetZ = clamp(segCenter, Math.max(leftBounds[i] + 0.55, hallMin), Math.min(leftBounds[i + 1] - 0.55, hallMax));
    const doorPos = makeSafeCenteredOpening(sideLen, roundM(targetZ + dIn), 0.85, 0.35);
    if (doorPos) {
      appendNonOverlappingOpening(leftInnerOpenings, sideLen, {
        id: `custom-f1-door-left-bed-${i + 1}`,
        kind: 'door_interior',
        ...doorPos,
        height: 2.05,
        sillHeight: 0,
        hasGlazing: false,
        swingDirection: 'inward',
      });
    }
  }
  walls.push({
    id: 'custom-f1-wall-left-inner',
    start: [xLeft, -dIn],
    end: [xLeft, dIn],
    role: 'load_bearing',
    pererubStart: true,
    pererubEnd: true,
    openings: leftInnerOpenings,
  });

  // Left bedroom cross dividers
  leftSplits.forEach((zSplit, idx) => {
    walls.push({
      id: `custom-f1-wall-left-div-${idx + 1}`,
      start: [-wIn, zSplit],
      end: [xLeft, zSplit],
      role: 'partition',
      thicknessOverride: 0.14,
      openings: [],
    });
  });

  // Right-inner wall (separating Center Core from Right Living/Kitchen & optional front-right bedroom)
  const rightInnerOpenings: OpeningSpec[] = [];
  const livingArchTargetZ = roundM((zBathFront + Math.min(zTamburTop, zRightBedRear)) * 0.5);
  const livingArch = makeSafeCenteredOpening(sideLen, roundM(livingArchTargetZ + dIn), 1.3, 0.45);
  if (livingArch) {
    appendNonOverlappingOpening(rightInnerOpenings, sideLen, {
      id: 'custom-f1-arch-hall-living',
      kind: 'arch',
      ...livingArch,
      height: 2.35,
      sillHeight: 0,
      hasGlazing: false,
    });
  }
  if (rightFrontBedCount >= 1) {
    const frDoor = makeSafeCenteredOpening(
      sideLen,
      roundM((zRightBedRear + dIn) * 0.5 + dIn),
      0.85,
      0.35,
    );
    if (frDoor) {
      appendNonOverlappingOpening(rightInnerOpenings, sideLen, {
        id: 'custom-f1-door-right-bed-1',
        kind: 'door_interior',
        ...frDoor,
        height: 2.05,
        sillHeight: 0,
        hasGlazing: false,
        swingDirection: 'inward',
      });
    }
  }
  walls.push({
    id: 'custom-f1-wall-right-inner',
    start: [xRight, -dIn],
    end: [xRight, dIn],
    role: 'load_bearing',
    pererubStart: true,
    pererubEnd: true,
    openings: rightInnerOpenings,
  });

  // Center core horizontal dividers (Tambur, Bath, optional Sauna)
  const coreSpan = roundM(xRight - xLeft);
  const tamburDoor = makeSafeCenteredOpening(coreSpan, coreSpan * 0.5, 0.9, 0.25);
  walls.push({
    id: 'custom-f1-wall-tambur',
    start: [xLeft, zTamburTop],
    end: [xRight, zTamburTop],
    role: 'partition',
    thicknessOverride: 0.14,
    openings: tamburDoor
      ? [
          {
            id: 'custom-f1-door-tambur',
            kind: 'door_interior',
            ...tamburDoor,
            height: 2.05,
            sillHeight: 0,
            hasGlazing: false,
            swingDirection: 'inward',
          },
        ]
      : [],
  });

  const bathDoor = makeSafeCenteredOpening(coreSpan, coreSpan * 0.5, 0.8, 0.25);
  walls.push({
    id: 'custom-f1-wall-bath-front',
    start: [xLeft, zBathFront],
    end: [xRight, zBathFront],
    role: 'partition',
    thicknessOverride: 0.14,
    openings: bathDoor
      ? [
          {
            id: 'custom-f1-door-bath',
            kind: 'door_interior',
            ...bathDoor,
            height: 2.05,
            sillHeight: 0,
            hasGlazing: false,
            swingDirection: 'outward',
          },
        ]
      : [],
  });

  if (params.includeSauna) {
    const saunaDoor = makeSafeCenteredOpening(coreSpan, coreSpan * 0.5, 0.75, 0.25);
    walls.push({
      id: 'custom-f1-wall-sauna-front',
      start: [xLeft, zSaunaFront],
      end: [xRight, zSaunaFront],
      role: 'partition',
      thicknessOverride: 0.14,
      openings: saunaDoor
        ? [
            {
              id: 'custom-f1-door-sauna',
              kind: 'door_interior',
              ...saunaDoor,
              height: 1.95,
              sillHeight: 0,
              hasGlazing: true,
              swingDirection: 'outward',
            },
          ]
        : [],
    });
  }

  // Optional front-right bedroom partitions
  if (rightFrontBedCount >= 1) {
    const rightSpan = roundM(wIn - xRight);
    const frOpenings: OpeningSpec[] = [];
    if (rightFrontBedCount === 2) {
      const door2 = makeSafeCenteredOpening(rightSpan, rightSpan * 0.75, 0.85, 0.25);
      if (door2) {
        appendNonOverlappingOpening(frOpenings, rightSpan, {
          id: 'custom-f1-door-right-bed-2',
          kind: 'door_interior',
          ...door2,
          height: 2.05,
          sillHeight: 0,
          hasGlazing: false,
          swingDirection: 'inward',
        });
      }
    }
    walls.push({
      id: 'custom-f1-wall-right-bed-rear',
      start: [xRight, zRightBedRear],
      end: [wIn, zRightBedRear],
      role: 'partition',
      thicknessOverride: 0.14,
      openings: frOpenings,
    });
    if (rightFrontBedCount === 2) {
      walls.push({
        id: 'custom-f1-wall-right-bed-mid',
        start: [xRightBedSplit, zRightBedRear],
        end: [xRightBedSplit, dIn],
        role: 'partition',
        thicknessOverride: 0.14,
        openings: [],
      });
    }
  }

  // Rooms
  const rooms: RoomSpec[] = [];
  let bedIndex = 1;
  for (let i = 0; i < leftBedCount; i += 1) {
    const rMinZ = roundM(leftBounds[i] + (i === 0 ? 0.1 : 0.07));
    const rMaxZ = roundM(leftBounds[i + 1] - (i === leftBedCount - 1 ? 0.1 : 0.07));
    rooms.push(
      makeRoomBox(
        `custom-f1-bedroom-${bedIndex}`,
        `Спальня ${bedIndex}`,
        'bedroom',
        -iW,
        xLeft - 0.1,
        rMinZ,
        rMaxZ,
        'oak_parquet',
        makeBedroomFurniture(`custom-f1-b${bedIndex}`, -iW, xLeft - 0.1, rMinZ, rMaxZ, 'left'),
      ),
    );
    bedIndex += 1;
  }

  // Tambur & Hall
  rooms.push(
    makeRoomBox(
      'custom-f1-vestibule',
      'Тамбур',
      'vestibule',
      xLeft + 0.1,
      xRight - 0.1,
      zTamburTop + 0.07,
      iD,
      'ceramic_tile',
      [
        {
          id: 'custom-tambur-wardrobe',
          kind: 'wardrobe',
          position: [roundM(xRight - 0.35), roundM((zTamburTop + iD) * 0.5)],
          rotationY: -Math.PI / 2,
          size: [roundM(Math.min(1.25, iD - zTamburTop - 0.35)), 0.42],
        },
      ],
    ),
    makeRoomBox(
      'custom-f1-hall',
      'Холл',
      'hallway',
      xLeft + 0.1,
      xRight - 0.1,
      zBathFront + 0.07,
      zTamburTop - 0.07,
      'oak_parquet',
      [],
    ),
  );

  // Bathroom & optional Sauna
  const bathMinZ = params.includeSauna ? roundM(zSaunaFront + 0.07) : -iD;
  const bathMaxZ = roundM(zBathFront - 0.07);
  rooms.push(
    makeRoomBox(
      'custom-f1-bathroom',
      'С/У',
      'bathroom',
      xLeft + 0.1,
      xRight - 0.1,
      bathMinZ,
      bathMaxZ,
      'ceramic_tile',
      [
        {
          id: 'custom-bath-shower',
          kind: params.includeSauna ? 'shower' : 'bath',
          position: [roundM(xLeft + 0.65), roundM(bathMinZ + 0.5)],
          rotationY: 0,
          size: params.includeSauna ? [0.9, 0.9] : [1.4, 0.72],
        },
        {
          id: 'custom-bath-vanity',
          kind: 'vanity',
          position: [roundM(xRight - 0.42), roundM((bathMinZ + bathMaxZ) * 0.5)],
          rotationY: -Math.PI / 2,
          size: [0.68, 0.44],
        },
        {
          id: 'custom-bath-toilet',
          kind: 'toilet',
          position: [roundM(xLeft + 0.48), roundM(bathMaxZ - 0.38)],
          rotationY: Math.PI / 2,
          size: [0.42, 0.62],
        },
      ],
    ),
  );

  if (params.includeSauna) {
    const saunaMinZ = -iD;
    const saunaMaxZ = roundM(zSaunaFront - 0.07);
    rooms.push(
      makeRoomBox(
        'custom-f1-sauna',
        'Парная',
        'sauna',
        xLeft + 0.1,
        xRight - 0.1,
        saunaMinZ,
        saunaMaxZ,
        'cedar_slats',
        [
          {
            id: 'custom-sauna-bench',
            kind: 'sauna_bench',
            position: [porchCenterX, roundM(saunaMinZ + 0.48)],
            rotationY: 0,
            size: [roundM(Math.max(1.4, xRight - xLeft - 0.55)), 0.78],
          },
          {
            id: 'custom-sauna-stove',
            kind: 'sauna_stove',
            position: [roundM(xLeft + 0.52), roundM(saunaMaxZ - 0.45)],
            rotationY: 0,
            size: [0.62, 0.62],
          },
        ],
      ),
    );
  }

  // Right wing Living-Kitchen + optional front-right bedrooms
  const livingMaxZ = rightFrontBedCount > 0 ? roundM(zRightBedRear - 0.07) : iD;
  const livingMidX = roundM((xRight + 0.1 + iW) * 0.5);
  const livingMidZ = roundM((-iD + livingMaxZ) * 0.5);
  rooms.push(
    makeRoomBox(
      'custom-f1-living-kitchen',
      'Гостиная-кухня',
      'kitchen_living',
      xRight + 0.1,
      iW,
      -iD,
      livingMaxZ,
      'oak_parquet',
      [
        {
          id: 'custom-f1-sofa',
          kind: 'sofa',
          position: [roundM(xRight + 0.85), roundM(livingMidZ + 0.45)],
          rotationY: Math.PI / 2,
          size: [Math.min(2.2, livingMaxZ + iD - 1.4), 0.9],
        },
        {
          id: 'custom-f1-coffee',
          kind: 'coffee_table',
          position: [livingMidX, roundM(livingMidZ + 0.45)],
          rotationY: 0,
          size: [1.2, 0.75],
        },
        {
          id: 'custom-f1-kitchen-L',
          kind: 'kitchen_L',
          position: [roundM(iW - 0.85), roundM(-iD + 1.15)],
          rotationY: 0,
          size: [roundM(Math.min(2.4, iW - xRight - 0.9)), roundM(Math.min(2.4, livingMaxZ + iD - 1.2))],
        },
        {
          id: 'custom-f1-dining',
          kind: 'dining_table',
          position: [roundM(xRight + 1.15), roundM(-iD + 1.05)],
          rotationY: 0,
          size: [1.5, 0.9],
        },
      ],
    ),
  );

  if (rightFrontBedCount === 1) {
    rooms.push(
      makeRoomBox(
        `custom-f1-bedroom-${bedIndex}`,
        `Спальня ${bedIndex}`,
        'bedroom',
        xRight + 0.1,
        iW,
        zRightBedRear + 0.07,
        iD,
        'oak_parquet',
        makeBedroomFurniture(`custom-f1-b${bedIndex}`, xRight + 0.1, iW, zRightBedRear + 0.07, iD, 'right'),
      ),
    );
  } else if (rightFrontBedCount === 2) {
    rooms.push(
      makeRoomBox(
        `custom-f1-bedroom-${bedIndex}`,
        `Спальня ${bedIndex}`,
        'bedroom',
        xRight + 0.1,
        xRightBedSplit - 0.07,
        zRightBedRear + 0.07,
        iD,
        'oak_parquet',
        makeBedroomFurniture(
          `custom-f1-b${bedIndex}`,
          xRight + 0.1,
          xRightBedSplit - 0.07,
          zRightBedRear + 0.07,
          iD,
          'rear',
        ),
      ),
      makeRoomBox(
        `custom-f1-bedroom-${bedIndex + 1}`,
        `Спальня ${bedIndex + 1}`,
        'bedroom',
        xRightBedSplit + 0.07,
        iW,
        zRightBedRear + 0.07,
        iD,
        'oak_parquet',
        makeBedroomFurniture(
          `custom-f1-b${bedIndex + 1}`,
          xRightBedSplit + 0.07,
          iW,
          zRightBedRear + 0.07,
          iD,
          'right',
        ),
      ),
    );
  }

  // Porch & optional rear Terrace
  const terraceFootprints: TerraceFootprintSpec[] = [
    {
      id: 'custom-porch-deck',
      polygon: rectPolygon(porchMinX, porchMaxX, halfD, halfD + porchDepth),
      deckElevationY: plinthH,
      roofed: true,
    },
  ];
  const entrySteps: EntryStepsSpec[] = [
    {
      id: 'custom-steps-front',
      origin: [porchCenterX, roundM(halfD + porchDepth)],
      width: roundM(Math.min(1.8, porchMaxX - porchMinX - 0.4)),
      depth: 0.95,
      rotationY: 0,
      stepsCount: params.foundationType === 'monolith_slab' ? 2 : 3,
    },
  ];
  const porchColHeight = params.roofStyle === 'shed' ? 2.38 : 2.24;
  const columns: ColumnSpec[] = [
    {
      id: 'custom-col-porch-left',
      position: [roundM(porchMinX + 0.12), roundM(halfD + porchDepth - 0.12)],
      height: porchColHeight,
      sectionSize: 0.16,
      colorRole: trimRole,
    },
    {
      id: 'custom-col-porch-right',
      position: [roundM(porchMaxX - 0.12), roundM(halfD + porchDepth - 0.12)],
      height: porchColHeight,
      sectionSize: 0.16,
      colorRole: trimRole,
    },
  ];
  const railings: RailingSpec[] = [
    {
      id: 'custom-rail-porch-left',
      start: [roundM(porchMinX + 0.12), halfD],
      end: [roundM(porchMinX + 0.12), roundM(halfD + porchDepth - 0.12)],
      height: 0.95,
      style: 'balusters',
      colorRole: trimRole,
    },
    {
      id: 'custom-rail-porch-right',
      start: [roundM(porchMaxX - 0.12), halfD],
      end: [roundM(porchMaxX - 0.12), roundM(halfD + porchDepth - 0.12)],
      height: 0.95,
      style: 'balusters',
      colorRole: trimRole,
    },
  ];

  rooms.push(
    makeRoomBox(
      'custom-f1-porch',
      'Крыльцо',
      'porch',
      porchMinX,
      porchMaxX,
      halfD,
      halfD + porchDepth,
      'larch_deck',
      [],
      true,
    ),
  );

  let terraceAreaM2 = roundM((porchMaxX - porchMinX) * porchDepth);
  if (params.includeTerrace) {
    const tMinX = roundM(xLeft);
    const tMaxX = halfW;
    const tMinZ = roundM(-halfD - terraceDepth);
    const tMaxZ = -halfD;
    terraceFootprints.push({
      id: 'custom-terrace-deck',
      polygon: rectPolygon(tMinX, tMaxX, tMinZ, tMaxZ),
      deckElevationY: plinthH,
      roofed: false,
    });
    entrySteps.push({
      id: 'custom-steps-terrace',
      origin: [roundM((tMinX + tMaxX) * 0.5), tMinZ],
      width: 1.85,
      depth: 0.95,
      rotationY: Math.PI,
      stepsCount: params.foundationType === 'monolith_slab' ? 2 : 3,
    });
    railings.push(
      {
        id: 'custom-rail-terrace-left',
        start: [roundM(tMinX + 0.1), tMaxZ],
        end: [roundM(tMinX + 0.1), roundM(tMinZ + 0.1)],
        height: 0.95,
        style: 'horizontal_slats',
        colorRole: trimRole,
      },
      {
        id: 'custom-rail-terrace-right',
        start: [roundM(tMaxX - 0.1), tMaxZ],
        end: [roundM(tMaxX - 0.1), roundM(tMinZ + 0.1)],
        height: 0.95,
        style: 'horizontal_slats',
        colorRole: trimRole,
      },
    );
    rooms.push(
      makeRoomBox(
        'custom-f1-terrace',
        'Терраса',
        'terrace',
        tMinX,
        tMaxX,
        tMinZ,
        tMaxZ,
        'larch_deck',
        [
          {
            id: 'custom-terrace-lounge',
            kind: 'terrace_lounge',
            position: [roundM(tMaxX - 1.55), roundM((tMinZ + tMaxZ) * 0.5)],
            rotationY: 0,
            size: [2.2, Math.min(1.5, terraceDepth - 0.55)],
          },
        ],
        true,
      ),
    );
    terraceAreaM2 = roundM(terraceAreaM2 + (tMaxX - tMinX) * terraceDepth);
  }

  const roof = buildRoofPlanes(
    params,
    halfW,
    halfD,
    roundM(plinthH + wallHeight),
    porchMinX,
    porchMaxX,
    porchDepth,
    plinthH,
  );

  const povPortals: PovPortalSpec[] = [
    {
      id: 'custom-pov-living',
      labelRu: 'Гостиная-кухня',
      subtitleRu: 'Вид из просторной дневной зоны вашего проекта',
      floor: 1,
      cameraPos: [roundM(xRight + 0.95), roundM(plinthH + 1.65), roundM(livingMaxZ - 0.95)],
      lookAt: [roundM(iW - 0.8), roundM(plinthH + 1.45), roundM(-iD - 2.0)],
    },
    {
      id: 'custom-pov-porch',
      labelRu: 'Входное крыльцо',
      subtitleRu: 'Ваш участок с видом на Кедровый квартал',
      floor: 1,
      cameraPos: [porchCenterX, roundM(plinthH + 1.65), roundM(halfD + 0.75)],
      lookAt: [porchCenterX, roundM(plinthH + 1.4), roundM(halfD + 8.0)],
    },
  ];

  const visualConfig: HouseVisualConfig = {
    wallSystem: params.wallSystem,
    facadeColor: params.facadeColor,
    roofColor: params.roofColor,
    trimColor: params.trimColor,
    roofMaterial: params.roofMaterial,
    foundationType: params.foundationType,
  };

  return {
    id: 'custom',
    nameRu: `Ваш проект · ${targetArea} м²`,
    taglineRu: `Индивидуальный одноэтажный дом (${params.roomsCount} сп.) на участке ${params.plotSotkas} соток`,
    archetypeRu: 'Параметрический проект участка №4',
    isCatalogProject: false,
    baseWarmContourRub: Math.round((targetArea * BASE_CUSTOM_RATE_RUB_M2) / 50_000) * 50_000,
    plotLotSizeSotkas: params.plotSotkas,
    specs: {
      totalAreaM2: targetArea,
      warmAreaM2: Math.round(heatedTarget * 10) / 10,
      terraceAndPorchAreaM2: Math.round(terraceAreaM2 * 10) / 10,
      footprintWidthM: width,
      footprintDepthM: depth,
      overallWidthM: width,
      overallDepthM: roundM(depth + porchDepth + terraceDepth),
      floors: 1,
      bedrooms: params.roomsCount,
      bathrooms: 1,
      hasSecondLight: false,
      hasSauna: params.includeSauna,
      dimensionsLabelRu: formatDimensionsRu(width, depth),
    },
    defaultConfig: visualConfig,
    architecturalStyle: style,
    foundation: {
      defaultType: params.foundationType,
      heightAboveGround: plinthH,
      mainFootprint: rectPolygon(-halfW, halfW, -halfD, halfD),
      terraceFootprints,
      entrySteps,
    },
    floors: [
      {
        level: 1,
        elevationY: plinthH,
        wallHeight,
        slabThickness,
        slabPolygon: rectPolygon(-halfW, halfW, -halfD, halfD),
        walls,
        rooms,
        columns,
        railings,
        stairs: [],
      },
    ],
    roof,
    povPortals,
  };
}

function buildTwoStoryBlueprint(params: CustomBuilderParams): HouseBlueprint {
  const targetArea = clamp(Math.round(params.targetAreaM2), 60, 240);
  const effectiveSecondLight = params.includeSecondLight;
  const plinthH = getFoundationHeight(params.foundationType);
  const f1WallH = 2.75;
  const f2WallH = 2.5;
  const slabThickness = 0.25;
  const f2ElevationY = roundM(plinthH + f1WallH);

  const terraceDepth = params.includeTerrace
    ? roundM(clamp(2.2 + (targetArea - 80) / 240, 2.2, 2.85))
    : 0;
  const porchDepth = 1.45;

  const heatedTarget = clamp(targetArea - (params.includeTerrace ? 10 : 4), 56, 228);
  const floor1FootprintTarget = (heatedTarget / (effectiveSecondLight ? 1.76 : 1.92)) * 1.1;

  let width = roundM(clamp(Math.sqrt(floor1FootprintTarget * 1.24), 8.2, 13.8));
  let depth = roundM(clamp(floor1FootprintTarget / width, 6.8, 10.8));
  if (params.includeSauna && depth < 7.6) {
    depth = 7.6;
    width = roundM(clamp(floor1FootprintTarget / depth, 8.2, 13.8));
  }

  const halfW = roundM(width * 0.5);
  const halfD = roundM(depth * 0.5);
  const wIn = roundM(halfW - 0.1);
  const dIn = roundM(halfD - 0.1);
  const iW = roundM(halfW - 0.2);
  const iD = roundM(halfD - 0.2);

  // Structural X axes: Left Wing (~33%) | Center Stair/Hall Core (~25%) | Right Living/Master Wing (~42%)
  const leftWingW = roundM(clamp(width * 0.32, 2.65, 4.4));
  const centerCoreW = roundM(clamp(width * 0.24, 2.15, 3.0));
  const xLeft = roundM(-wIn + leftWingW);
  const xRight = roundM(xLeft + centerCoreW);

  const porchMinX = roundM(xLeft - 0.15);
  const porchMaxX = roundM(xRight + 0.15);
  const porchCenterX = roundM((porchMinX + porchMaxX) * 0.5);

  const style = deriveArchitecturalStyle(
    params,
    params.includeSauna ? [roundM(-iW + 0.7), roundM(-iD + 0.7)] : [roundM(xRight + 0.8), roundM(iD * 0.45)],
  );
  const casing = style.defaultCasingStyle;
  const trimRole: 'trim' | 'dark' = params.trimColor === 'graphite_ral7016' ? 'dark' : 'trim';

  // Bedroom distribution across Floor 1 and Floor 2
  const f2BedCount = effectiveSecondLight
    ? Math.min(3, Math.max(2, params.roomsCount - 1))
    : Math.min(4, params.roomsCount === 2 ? 2 : params.roomsCount - 1);
  const f1BedCount = params.roomsCount - f2BedCount; // 0, 1, or 2 (only 2 when roomsCount === 5 && effectiveSecondLight)

  // Floor 1 Z axes
  const zTamburTop = roundM(dIn - clamp(depth * 0.22, 1.5, 2.0));
  const stairDepth = roundM(clamp(depth * 0.34, 2.3, 2.9));
  const zStairFront = roundM(-dIn + stairDepth);

  // Left Wing F1 Z divisions
  const zLeftMid = roundM(params.includeSauna ? 0.35 : -0.15);
  const zLeftSaunaDiv = roundM((-dIn + zLeftMid) * 0.5);

  // Right Wing F1 Z division (Living front vs Kitchen/Bedroom rear)
  const zRightMid = 0;

  // Floor 1 Exterior Openings
  const frontLen = roundM(2 * wIn);
  const sideLen = roundM(2 * dIn);

  const f1FrontOpenings: OpeningSpec[] = [];
  const f1FrontLeftWin = makeSafeCenteredOpening(frontLen, roundM((-wIn + xLeft) * 0.5 + wIn), 1.45, 0.4);
  if (f1FrontLeftWin) {
    appendNonOverlappingOpening(f1FrontOpenings, frontLen, {
      id: 'custom-2f-f1-win-front-left',
      kind: 'window',
      ...f1FrontLeftWin,
      height: 1.45,
      sillHeight: 0.85,
      mullions: { cols: 2, rows: 1 },
      casingStyle: casing,
      hasGlazing: true,
    });
  }
  const f1FrontDoor = makeSafeCenteredOpening(frontLen, roundM(porchCenterX + wIn), 1.0, 0.35);
  if (f1FrontDoor) {
    appendNonOverlappingOpening(f1FrontOpenings, frontLen, {
      id: 'custom-2f-f1-door-front',
      kind: 'door_exterior',
      ...f1FrontDoor,
      height: 2.15,
      sillHeight: 0,
      mullions: { cols: 1, rows: 2 },
      casingStyle: casing,
      hasGlazing: true,
      swingDirection: 'inward',
    });
  }
  const f1LivingFrontWin = makeSafeCenteredOpening(
    frontLen,
    roundM((xRight + wIn) * 0.5 + wIn),
    clamp(wIn - xRight - 0.9, 1.5, 2.8),
    0.4,
  );
  if (f1LivingFrontWin) {
    appendNonOverlappingOpening(f1FrontOpenings, frontLen, {
      id: 'custom-2f-f1-vitrazh-front',
      kind: effectiveSecondLight ? 'panoramic' : 'window',
      ...f1LivingFrontWin,
      height: effectiveSecondLight ? 2.2 : 1.5,
      sillHeight: effectiveSecondLight ? 0.25 : 0.85,
      mullions: { cols: effectiveSecondLight ? 3 : 2, rows: 1 },
      casingStyle: casing,
      hasGlazing: true,
    });
  }

  // F1 Rear Wall (+X -> -X)
  const f1RearOpenings: OpeningSpec[] = [];
  const rearRightCenter = roundM(wIn - (xRight + wIn) * 0.5);
  if (params.includeTerrace) {
    const patioDoor = makeSafeCenteredOpening(frontLen, rearRightCenter, 1.55, 0.45);
    if (patioDoor) {
      appendNonOverlappingOpening(f1RearOpenings, frontLen, {
        id: 'custom-2f-f1-door-terrace',
        kind: 'door_exterior',
        ...patioDoor,
        height: 2.15,
        sillHeight: 0,
        mullions: { cols: 2, rows: 1 },
        casingStyle: casing,
        hasGlazing: true,
        swingDirection: 'outward',
      });
    }
  } else {
    const rearRightWin = makeSafeCenteredOpening(frontLen, rearRightCenter, 1.5, 0.45);
    if (rearRightWin) {
      appendNonOverlappingOpening(f1RearOpenings, frontLen, {
        id: 'custom-2f-f1-win-rear-right',
        kind: 'window',
        ...rearRightWin,
        height: 1.45,
        sillHeight: 0.85,
        mullions: { cols: 2, rows: 1 },
        casingStyle: casing,
        hasGlazing: true,
      });
    }
  }
  const f1StairWin = makeSafeCenteredOpening(frontLen, roundM(wIn - porchCenterX), 1.0, 0.4);
  if (f1StairWin) {
    appendNonOverlappingOpening(f1RearOpenings, frontLen, {
      id: 'custom-2f-f1-win-stair',
      kind: 'window',
      ...f1StairWin,
      height: 1.5,
      sillHeight: 1.05,
      mullions: { cols: 1, rows: 1 },
      casingStyle: casing,
      hasGlazing: true,
    });
  }
  if (!params.includeSauna) {
    const rearLeftBathWin = makeSafeCenteredOpening(frontLen, roundM(wIn - (-wIn + xLeft) * 0.5), 0.8, 0.45);
    if (rearLeftBathWin) {
      appendNonOverlappingOpening(f1RearOpenings, frontLen, {
        id: 'custom-2f-f1-win-rear-bath',
        kind: 'window',
        ...rearLeftBathWin,
        height: 0.65,
        sillHeight: 1.5,
        mullions: { cols: 1, rows: 1 },
        casingStyle: casing,
        hasGlazing: true,
      });
    }
  }

  // F1 Right Wall (+Z -> -Z)
  const f1RightOpenings: OpeningSpec[] = [];
  const f1RightFrontWin = makeSafeCenteredOpening(sideLen, roundM(dIn * 0.5), 1.5, 0.45);
  if (f1RightFrontWin) {
    appendNonOverlappingOpening(f1RightOpenings, sideLen, {
      id: 'custom-2f-f1-win-right-living',
      kind: effectiveSecondLight ? 'panoramic' : 'window',
      ...f1RightFrontWin,
      height: effectiveSecondLight ? 2.15 : 1.45,
      sillHeight: effectiveSecondLight ? 0.3 : 0.85,
      mullions: { cols: 2, rows: 1 },
      casingStyle: casing,
      hasGlazing: true,
    });
  }
  const f1RightRearWin = makeSafeCenteredOpening(sideLen, roundM(dIn * 1.5), 1.35, 0.45);
  if (f1RightRearWin) {
    appendNonOverlappingOpening(f1RightOpenings, sideLen, {
      id: 'custom-2f-f1-win-right-rear',
      kind: 'window',
      ...f1RightRearWin,
      height: 1.35,
      sillHeight: 0.95,
      mullions: { cols: 2, rows: 1 },
      casingStyle: casing,
      hasGlazing: true,
    });
  }

  // F1 Left Wall (-Z -> +Z)
  const f1LeftOpenings: OpeningSpec[] = [];
  const f1LeftFrontWin = makeSafeCenteredOpening(sideLen, roundM((zLeftMid + dIn) * 0.5 + dIn), 1.35, 0.45);
  if (f1LeftFrontWin) {
    appendNonOverlappingOpening(f1LeftOpenings, sideLen, {
      id: 'custom-2f-f1-win-left-front',
      kind: 'window',
      ...f1LeftFrontWin,
      height: 1.4,
      sillHeight: 0.85,
      mullions: { cols: 2, rows: 1 },
      casingStyle: casing,
      hasGlazing: true,
    });
  }
  const f1LeftBathCenterZ = params.includeSauna ? (zLeftSaunaDiv + zLeftMid) * 0.5 : (-dIn + zLeftMid) * 0.5;
  const f1LeftBathWin = makeSafeCenteredOpening(sideLen, roundM(f1LeftBathCenterZ + dIn), 0.75, 0.45);
  if (f1LeftBathWin) {
    appendNonOverlappingOpening(f1LeftOpenings, sideLen, {
      id: 'custom-2f-f1-win-left-bath',
      kind: 'window',
      ...f1LeftBathWin,
      height: 0.65,
      sillHeight: 1.5,
      mullions: { cols: 1, rows: 1 },
      casingStyle: casing,
      hasGlazing: true,
    });
  }

  // Floor 1 Walls
  const f1LeftInnerOpenings: OpeningSpec[] = [];
  const f1DoorBath = makeSafeCenteredOpening(
    sideLen,
    roundM(f1LeftBathCenterZ + dIn),
    0.8,
    0.35,
  );
  if (f1DoorBath) {
    appendNonOverlappingOpening(f1LeftInnerOpenings, sideLen, {
      id: 'custom-2f-f1-door-bath',
      kind: 'door_interior',
      ...f1DoorBath,
      height: 2.05,
      sillHeight: 0,
      hasGlazing: false,
      swingDirection: 'outward',
    });
  }
  const f1DoorFrontLeft = makeSafeCenteredOpening(
    sideLen,
    roundM((zLeftMid + Math.min(zTamburTop, dIn - 0.5)) * 0.5 + dIn),
    0.85,
    0.35,
  );
  if (f1DoorFrontLeft) {
    appendNonOverlappingOpening(f1LeftInnerOpenings, sideLen, {
      id: 'custom-2f-f1-door-left-front',
      kind: 'door_interior',
      ...f1DoorFrontLeft,
      height: 2.05,
      sillHeight: 0,
      hasGlazing: false,
      swingDirection: 'inward',
    });
  }

  const f1RightInnerOpenings: OpeningSpec[] = [];
  const f1ArchLiving = makeSafeCenteredOpening(
    sideLen,
    roundM((zStairFront + zTamburTop) * 0.5 + dIn),
    1.35,
    0.45,
  );
  if (f1ArchLiving) {
    appendNonOverlappingOpening(f1RightInnerOpenings, sideLen, {
      id: 'custom-2f-f1-arch-living',
      kind: 'arch',
      ...f1ArchLiving,
      height: 2.35,
      sillHeight: 0,
      hasGlazing: false,
    });
  }

  const f1Walls: WallSpec[] = [
    {
      id: 'custom-2f-f1-wall-front',
      start: [-wIn, dIn],
      end: [wIn, dIn],
      role: 'exterior',
      pererubStart: true,
      pererubEnd: true,
      openings: f1FrontOpenings,
    },
    {
      id: 'custom-2f-f1-wall-right',
      start: [wIn, dIn],
      end: [wIn, -dIn],
      role: 'exterior',
      pererubStart: true,
      pererubEnd: true,
      openings: f1RightOpenings,
    },
    {
      id: 'custom-2f-f1-wall-rear',
      start: [wIn, -dIn],
      end: [-wIn, -dIn],
      role: 'exterior',
      pererubStart: true,
      pererubEnd: true,
      openings: f1RearOpenings,
    },
    {
      id: 'custom-2f-f1-wall-left',
      start: [-wIn, -dIn],
      end: [-wIn, dIn],
      role: 'exterior',
      pererubStart: true,
      pererubEnd: true,
      openings: f1LeftOpenings,
    },
    {
      id: 'custom-2f-f1-wall-left-inner',
      start: [xLeft, -dIn],
      end: [xLeft, dIn],
      role: 'load_bearing',
      pererubStart: true,
      pererubEnd: true,
      openings: f1LeftInnerOpenings,
    },
    {
      id: 'custom-2f-f1-wall-right-inner',
      start: [xRight, -dIn],
      end: [xRight, dIn],
      role: 'load_bearing',
      pererubStart: true,
      pererubEnd: true,
      openings: f1RightInnerOpenings,
    },
    {
      id: 'custom-2f-f1-wall-left-mid',
      start: [-wIn, zLeftMid],
      end: [xLeft, zLeftMid],
      role: 'partition',
      thicknessOverride: 0.14,
      openings: [],
    },
  ];

  const coreSpan = roundM(xRight - xLeft);
  const f1TamburDoor = makeSafeCenteredOpening(coreSpan, coreSpan * 0.5, 0.9, 0.25);
  f1Walls.push({
    id: 'custom-2f-f1-wall-tambur',
    start: [xLeft, zTamburTop],
    end: [xRight, zTamburTop],
    role: 'partition',
    thicknessOverride: 0.14,
    openings: f1TamburDoor
      ? [
          {
            id: 'custom-2f-f1-door-tambur',
            kind: 'door_interior',
            ...f1TamburDoor,
            height: 2.05,
            sillHeight: 0,
            hasGlazing: false,
            swingDirection: 'inward',
          },
        ]
      : [],
  });

  if (params.includeSauna) {
    const leftSpan = roundM(xLeft + wIn);
    const saunaDoor = makeSafeCenteredOpening(leftSpan, leftSpan * 0.65, 0.75, 0.25);
    f1Walls.push({
      id: 'custom-2f-f1-wall-sauna',
      start: [-wIn, zLeftSaunaDiv],
      end: [xLeft, zLeftSaunaDiv],
      role: 'partition',
      thicknessOverride: 0.14,
      openings: saunaDoor
        ? [
            {
              id: 'custom-2f-f1-door-sauna',
              kind: 'door_interior',
              ...saunaDoor,
              height: 1.95,
              sillHeight: 0,
              hasGlazing: true,
              swingDirection: 'outward',
            },
          ]
        : [],
    });
  }

  if (f1BedCount === 2) {
    const rightSpan = roundM(wIn - xRight);
    const rearBedDoor = makeSafeCenteredOpening(rightSpan, rightSpan * 0.3, 0.85, 0.25);
    f1Walls.push({
      id: 'custom-2f-f1-wall-right-mid',
      start: [xRight, zRightMid],
      end: [wIn, zRightMid],
      role: 'partition',
      thicknessOverride: 0.14,
      openings: rearBedDoor
        ? [
            {
              id: 'custom-2f-f1-door-bed-2',
              kind: 'door_interior',
              ...rearBedDoor,
              height: 2.05,
              sillHeight: 0,
              hasGlazing: false,
              swingDirection: 'inward',
            },
          ]
        : [],
    });
  }

  // Floor 1 Rooms
  const f1Rooms: RoomSpec[] = [];
  if (params.includeSauna) {
    f1Rooms.push(
      makeRoomBox(
        'custom-2f-f1-sauna',
        'Парная',
        'sauna',
        -iW,
        xLeft - 0.1,
        -iD,
        zLeftSaunaDiv - 0.07,
        'cedar_slats',
        [
          {
            id: 'custom-2f-sauna-bench',
            kind: 'sauna_bench',
            position: [roundM((-iW + xLeft - 0.1) * 0.5), roundM(-iD + 0.45)],
            rotationY: 0,
            size: [roundM(Math.max(1.5, xLeft - 0.1 + iW - 0.5)), 0.78],
          },
          {
            id: 'custom-2f-sauna-stove',
            kind: 'sauna_stove',
            position: [roundM(-iW + 0.52), roundM(zLeftSaunaDiv - 0.52)],
            rotationY: 0,
            size: [0.62, 0.62],
          },
        ],
      ),
      makeRoomBox(
        'custom-2f-f1-bath',
        'С/У и душевая',
        'bathroom',
        -iW,
        xLeft - 0.1,
        zLeftSaunaDiv + 0.07,
        zLeftMid - 0.07,
        'ceramic_tile',
        [
          {
            id: 'custom-2f-f1-shower',
            kind: 'shower',
            position: [roundM(-iW + 0.55), roundM(zLeftSaunaDiv + 0.58)],
            rotationY: 0,
            size: [0.9, 0.9],
          },
          {
            id: 'custom-2f-f1-vanity',
            kind: 'vanity',
            position: [roundM(xLeft - 0.52), roundM(zLeftMid - 0.35)],
            rotationY: Math.PI,
            size: [0.7, 0.45],
          },
          {
            id: 'custom-2f-f1-toilet',
            kind: 'toilet',
            position: [roundM(-iW + 0.48), roundM(zLeftMid - 0.42)],
            rotationY: Math.PI / 2,
            size: [0.42, 0.62],
          },
        ],
      ),
    );
  } else {
    f1Rooms.push(
      makeRoomBox(
        'custom-2f-f1-bath',
        'С/У',
        'bathroom',
        -iW,
        xLeft - 0.1,
        -iD,
        zLeftMid - 0.07,
        'ceramic_tile',
        [
          {
            id: 'custom-2f-f1-bath-tub',
            kind: 'bath',
            position: [roundM((-iW + xLeft - 0.1) * 0.5), roundM(-iD + 0.46)],
            rotationY: 0,
            size: [roundM(Math.min(1.65, xLeft - 0.1 + iW - 0.3)), 0.72],
          },
          {
            id: 'custom-2f-f1-vanity',
            kind: 'vanity',
            position: [roundM(-iW + 0.42), roundM(zLeftMid - 0.55)],
            rotationY: Math.PI / 2,
            size: [0.7, 0.45],
          },
          {
            id: 'custom-2f-f1-toilet',
            kind: 'toilet',
            position: [roundM(xLeft - 0.52), roundM(zLeftMid - 0.55)],
            rotationY: -Math.PI / 2,
            size: [0.42, 0.62],
          },
        ],
      ),
    );
  }

  // Front-left F1 room (Bedroom 1 if f1BedCount >= 1, else Boiler/Utility)
  if (f1BedCount >= 1) {
    f1Rooms.push(
      makeRoomBox(
        'custom-2f-f1-bedroom-1',
        'Спальня 1',
        'bedroom',
        -iW,
        xLeft - 0.1,
        zLeftMid + 0.07,
        iD,
        'oak_parquet',
        makeBedroomFurniture('custom-2f-f1-b1', -iW, xLeft - 0.1, zLeftMid + 0.07, iD, 'left'),
      ),
    );
  } else {
    f1Rooms.push(
      makeRoomBox(
        'custom-2f-f1-boiler',
        'Котельная',
        'boiler',
        -iW,
        xLeft - 0.1,
        zLeftMid + 0.07,
        iD,
        'ceramic_tile',
        [
          {
            id: 'custom-2f-boiler-unit',
            kind: 'boiler_unit',
            position: [roundM(-iW + 0.48), roundM(zLeftMid + 0.55)],
            rotationY: Math.PI / 2,
            size: [0.68, 0.65],
          },
        ],
      ),
    );
  }

  // Center core F1 (Tambur + Hall)
  f1Rooms.push(
    makeRoomBox(
      'custom-2f-f1-vestibule',
      'Тамбур',
      'vestibule',
      xLeft + 0.1,
      xRight - 0.1,
      zTamburTop + 0.07,
      iD,
      'ceramic_tile',
      [
        {
          id: 'custom-2f-tambur-wardrobe',
          kind: 'wardrobe',
          position: [roundM(xRight - 0.35), roundM((zTamburTop + iD) * 0.5)],
          rotationY: -Math.PI / 2,
          size: [roundM(Math.min(1.2, iD - zTamburTop - 0.35)), 0.42],
        },
      ],
    ),
    makeRoomBox(
      'custom-2f-f1-hall',
      'Холл',
      'hallway',
      xLeft + 0.1,
      xRight - 0.1,
      zStairFront,
      zTamburTop - 0.07,
      'oak_parquet',
      [],
    ),
  );

  // Right Wing F1 (Living + Kitchen, or Front Living-Kitchen + Rear Bedroom 2 when f1BedCount === 2)
  const rightMidX = roundM((xRight + 0.1 + iW) * 0.5);
  if (f1BedCount === 2) {
    f1Rooms.push(
      makeRoomBox(
        'custom-2f-f1-bedroom-2',
        'Спальня 2',
        'bedroom',
        xRight + 0.1,
        iW,
        -iD,
        zRightMid - 0.07,
        'oak_parquet',
        makeBedroomFurniture('custom-2f-f1-b2', xRight + 0.1, iW, -iD, zRightMid - 0.07, 'right'),
      ),
      makeRoomBox(
        'custom-2f-f1-living',
        'Гостиная-кухня',
        'kitchen_living',
        xRight + 0.1,
        iW,
        zRightMid + 0.07,
        iD,
        'oak_parquet',
        [
          {
            id: 'custom-2f-living-sofa',
            kind: 'sofa',
            position: [roundM(xRight + 0.78), roundM((zRightMid + iD) * 0.5)],
            rotationY: Math.PI / 2,
            size: [roundM(Math.min(2.1, iD - zRightMid - 0.9)), 0.88],
          },
          {
            id: 'custom-2f-living-coffee',
            kind: 'coffee_table',
            position: [rightMidX, roundM((zRightMid + iD) * 0.5)],
            rotationY: 0,
            size: [1.15, 0.72],
          },
          {
            id: 'custom-2f-kitchen-L',
            kind: 'kitchen_L',
            position: [roundM(iW - 0.7), roundM(zRightMid + 0.95)],
            rotationY: Math.PI / 2,
            size: [1.65, 0.78],
          },
        ],
      ),
    );
  } else {
    f1Rooms.push(
      makeRoomBox(
        'custom-2f-f1-living',
        'Гостиная',
        'living',
        xRight + 0.1,
        iW,
        zRightMid,
        iD,
        'oak_parquet',
        [
          {
            id: 'custom-2f-living-sofa',
            kind: 'sofa',
            position: [roundM(xRight + 0.8), roundM((zRightMid + iD) * 0.5)],
            rotationY: Math.PI / 2,
            size: [roundM(Math.min(2.2, iD - zRightMid - 0.8)), 0.9],
          },
          {
            id: 'custom-2f-living-coffee',
            kind: 'coffee_table',
            position: [rightMidX, roundM((zRightMid + iD) * 0.5)],
            rotationY: 0,
            size: [1.25, 0.78],
          },
          {
            id: 'custom-2f-living-fireplace',
            kind: 'fireplace',
            position: [roundM(iW - 0.42), roundM((zRightMid + iD) * 0.5)],
            rotationY: -Math.PI / 2,
            size: [0.95, 0.52],
          },
        ],
      ),
      makeRoomBox(
        'custom-2f-f1-kitchen',
        'Кухня-столовая',
        'kitchen',
        xRight + 0.1,
        iW,
        -iD,
        zRightMid,
        'oak_parquet',
        [
          {
            id: 'custom-2f-kitchen-L',
            kind: 'kitchen_L',
            position: [roundM(iW - 0.78), roundM(-iD + 1.05)],
            rotationY: 0,
            size: [roundM(Math.min(2.2, iW - xRight - 0.8)), roundM(Math.min(2.1, iD - 0.8))],
          },
          {
            id: 'custom-2f-dining',
            kind: 'dining_table',
            position: [roundM(xRight + 1.05), roundM(-iD * 0.5)],
            rotationY: 0,
            size: [1.45, 0.88],
          },
        ],
      ),
    );
  }

  // Porch & optional rear Terrace (Floor 1)
  const terraceFootprints: TerraceFootprintSpec[] = [
    {
      id: 'custom-2f-porch-deck',
      polygon: rectPolygon(porchMinX, porchMaxX, halfD, halfD + porchDepth),
      deckElevationY: plinthH,
      roofed: true,
    },
  ];
  const entrySteps: EntryStepsSpec[] = [
    {
      id: 'custom-2f-steps-front',
      origin: [porchCenterX, roundM(halfD + porchDepth)],
      width: roundM(Math.min(1.8, porchMaxX - porchMinX - 0.35)),
      depth: 0.95,
      rotationY: 0,
      stepsCount: params.foundationType === 'monolith_slab' ? 2 : 3,
    },
  ];
  const f1Columns: ColumnSpec[] = [
    {
      id: 'custom-2f-col-porch-left',
      position: [roundM(porchMinX + 0.12), roundM(halfD + porchDepth - 0.12)],
      height: 2.38,
      sectionSize: 0.16,
      colorRole: trimRole,
    },
    {
      id: 'custom-2f-col-porch-right',
      position: [roundM(porchMaxX - 0.12), roundM(halfD + porchDepth - 0.12)],
      height: 2.38,
      sectionSize: 0.16,
      colorRole: trimRole,
    },
  ];
  const f1Railings: RailingSpec[] = [
    {
      id: 'custom-2f-rail-porch-left',
      start: [roundM(porchMinX + 0.12), halfD],
      end: [roundM(porchMinX + 0.12), roundM(halfD + porchDepth - 0.12)],
      height: 0.95,
      style: 'balusters',
      colorRole: trimRole,
    },
    {
      id: 'custom-2f-rail-porch-right',
      start: [roundM(porchMaxX - 0.12), halfD],
      end: [roundM(porchMaxX - 0.12), roundM(halfD + porchDepth - 0.12)],
      height: 0.95,
      style: 'balusters',
      colorRole: trimRole,
    },
  ];

  f1Rooms.push(
    makeRoomBox(
      'custom-2f-f1-porch',
      'Крыльцо',
      'porch',
      porchMinX,
      porchMaxX,
      halfD,
      halfD + porchDepth,
      'larch_deck',
      [],
      true,
    ),
  );

  let terraceAreaM2 = roundM((porchMaxX - porchMinX) * porchDepth);
  if (params.includeTerrace) {
    const tMinX = roundM(xLeft);
    const tMaxX = halfW;
    const tMinZ = roundM(-halfD - terraceDepth);
    const tMaxZ = -halfD;
    terraceFootprints.push({
      id: 'custom-2f-terrace-deck',
      polygon: rectPolygon(tMinX, tMaxX, tMinZ, tMaxZ),
      deckElevationY: plinthH,
      roofed: false,
    });
    entrySteps.push({
      id: 'custom-2f-steps-terrace',
      origin: [roundM((tMinX + tMaxX) * 0.5), tMinZ],
      width: 1.85,
      depth: 0.95,
      rotationY: Math.PI,
      stepsCount: params.foundationType === 'monolith_slab' ? 2 : 3,
    });
    f1Railings.push(
      {
        id: 'custom-2f-rail-terrace-left',
        start: [roundM(tMinX + 0.1), tMaxZ],
        end: [roundM(tMinX + 0.1), roundM(tMinZ + 0.1)],
        height: 0.95,
        style: 'horizontal_slats',
        colorRole: trimRole,
      },
      {
        id: 'custom-2f-rail-terrace-right',
        start: [roundM(tMaxX - 0.1), tMaxZ],
        end: [roundM(tMaxX - 0.1), roundM(tMinZ + 0.1)],
        height: 0.95,
        style: 'horizontal_slats',
        colorRole: trimRole,
      },
    );
    f1Rooms.push(
      makeRoomBox(
        'custom-2f-f1-terrace',
        'Терраса',
        'terrace',
        tMinX,
        tMaxX,
        tMinZ,
        tMaxZ,
        'larch_deck',
        [
          {
            id: 'custom-2f-terrace-lounge',
            kind: 'terrace_lounge',
            position: [roundM(tMaxX - 1.5), roundM((tMinZ + tMaxZ) * 0.5)],
            rotationY: 0,
            size: [2.1, Math.min(1.5, terraceDepth - 0.55)],
          },
        ],
        true,
      ),
    );
    terraceAreaM2 = roundM(terraceAreaM2 + (tMaxX - tMinX) * terraceDepth);
  }

  // U-shaped staircase from Floor 1 to Floor 2
  const stairWidth = roundM(clamp(xRight - xLeft - 0.28, 1.55, 2.2));
  const f1Stairs: StairSpec[] = [
    {
      id: 'custom-2f-stair-u',
      kind: 'u_shaped',
      origin: [roundM(xLeft + 0.14 + stairWidth * 0.25), zStairFront],
      totalWidth: stairWidth,
      totalDepth: roundM(zStairFront + iD),
      flightWidth: roundM(stairWidth * 0.48),
      rotationY: Math.PI,
      riseHeight: f1WallH,
      stepsCount: 16,
      turnDirection: 'right',
      landingElevationRatio: 0.5,
    },
  ];

  // ===========================================================================
  // FLOOR 2 (Bedrooms, 2F Bathroom, Hall, optional «Второй свет» Void & Gallery)
  // ===========================================================================
  const f2LeftBedCount = f2BedCount >= 3 ? 2 : 1;
  const f2RightBedCount = effectiveSecondLight ? 1 : f2BedCount - f2LeftBedCount; // 1 or 2

  const f2VoidCutouts: (readonly Vec2[])[] = [
    // Stairwell void
    rectPolygon(xLeft + 0.1, xRight - 0.1, -iD, zStairFront),
  ];
  const f2Railings: RailingSpec[] = [
    {
      id: 'custom-2f-f2-stair-guard',
      start: [xLeft + 0.1, zStairFront],
      end: [porchCenterX, zStairFront],
      height: 1.0,
      style: 'horizontal_slats',
      colorRole: trimRole,
      isInterior: true,
    },
  ];

  if (effectiveSecondLight) {
    f2VoidCutouts.push(rectPolygon(xRight + 0.1, iW, zRightMid + 0.08, iD));
    f2Railings.push({
      id: 'custom-2f-f2-second-light-gallery',
      start: [xRight + 0.05, zRightMid + 0.08],
      end: [xRight + 0.05, iD],
      height: 1.0,
      style: 'glass_minimal',
      colorRole: trimRole,
      isInterior: true,
    });
  }

  // Floor 2 exterior openings
  const f2FrontOpenings: OpeningSpec[] = [];
  const f2FrontLeftWin = makeSafeCenteredOpening(frontLen, roundM((-wIn + xLeft) * 0.5 + wIn), 1.45, 0.4);
  if (f2FrontLeftWin) {
    appendNonOverlappingOpening(f2FrontOpenings, frontLen, {
      id: 'custom-2f-f2-win-front-left',
      kind: 'window',
      ...f2FrontLeftWin,
      height: 1.4,
      sillHeight: 0.8,
      mullions: { cols: 2, rows: 1 },
      casingStyle: casing,
      hasGlazing: true,
    });
  }
  const f2FrontBathWin = makeSafeCenteredOpening(frontLen, roundM(porchCenterX + wIn), 0.9, 0.4);
  if (f2FrontBathWin) {
    appendNonOverlappingOpening(f2FrontOpenings, frontLen, {
      id: 'custom-2f-f2-win-front-bath',
      kind: 'window',
      ...f2FrontBathWin,
      height: 0.95,
      sillHeight: 1.15,
      mullions: { cols: 1, rows: 1 },
      casingStyle: casing,
      hasGlazing: true,
    });
  }
  const f2FrontRightWin = makeSafeCenteredOpening(
    frontLen,
    roundM((xRight + wIn) * 0.5 + wIn),
    clamp(wIn - xRight - 0.9, 1.5, 2.8),
    0.4,
  );
  if (f2FrontRightWin) {
    appendNonOverlappingOpening(f2FrontOpenings, frontLen, {
      id: 'custom-2f-f2-win-front-right',
      kind: effectiveSecondLight ? 'panoramic' : 'window',
      ...f2FrontRightWin,
      height: effectiveSecondLight ? 2.1 : 1.4,
      sillHeight: effectiveSecondLight ? 0.15 : 0.8,
      mullions: { cols: effectiveSecondLight ? 3 : 2, rows: 1 },
      casingStyle: casing,
      hasGlazing: true,
    });
  }

  const f2RearOpenings: OpeningSpec[] = [];
  const f2RearRightWin = makeSafeCenteredOpening(frontLen, rearRightCenter, 1.5, 0.45);
  if (f2RearRightWin) {
    appendNonOverlappingOpening(f2RearOpenings, frontLen, {
      id: 'custom-2f-f2-win-rear-right',
      kind: 'window',
      ...f2RearRightWin,
      height: 1.4,
      sillHeight: 0.8,
      mullions: { cols: 2, rows: 1 },
      casingStyle: casing,
      hasGlazing: true,
    });
  }
  const f2StairWin = makeSafeCenteredOpening(frontLen, roundM(wIn - porchCenterX), 1.0, 0.4);
  if (f2StairWin) {
    appendNonOverlappingOpening(f2RearOpenings, frontLen, {
      id: 'custom-2f-f2-win-stair',
      kind: 'window',
      ...f2StairWin,
      height: 1.35,
      sillHeight: 0.75,
      mullions: { cols: 1, rows: 1 },
      casingStyle: casing,
      hasGlazing: true,
    });
  }
  const f2RearLeftWin = makeSafeCenteredOpening(frontLen, roundM(wIn - (-wIn + xLeft) * 0.5), 1.4, 0.45);
  if (f2RearLeftWin) {
    appendNonOverlappingOpening(f2RearOpenings, frontLen, {
      id: 'custom-2f-f2-win-rear-left',
      kind: 'window',
      ...f2RearLeftWin,
      height: 1.4,
      sillHeight: 0.8,
      mullions: { cols: 2, rows: 1 },
      casingStyle: casing,
      hasGlazing: true,
    });
  }

  const f2RightOpenings: OpeningSpec[] = [];
  const f2RightFrontWin = makeSafeCenteredOpening(sideLen, roundM(dIn * 0.5), 1.5, 0.45);
  if (f2RightFrontWin) {
    appendNonOverlappingOpening(f2RightOpenings, sideLen, {
      id: 'custom-2f-f2-win-right-front',
      kind: effectiveSecondLight ? 'panoramic' : 'window',
      ...f2RightFrontWin,
      height: effectiveSecondLight ? 2.05 : 1.4,
      sillHeight: effectiveSecondLight ? 0.2 : 0.8,
      mullions: { cols: 2, rows: 1 },
      casingStyle: casing,
      hasGlazing: true,
    });
  }
  const f2RightRearWin = makeSafeCenteredOpening(sideLen, roundM(dIn * 1.5), 1.4, 0.45);
  if (f2RightRearWin) {
    appendNonOverlappingOpening(f2RightOpenings, sideLen, {
      id: 'custom-2f-f2-win-right-rear',
      kind: 'window',
      ...f2RightRearWin,
      height: 1.4,
      sillHeight: 0.8,
      mullions: { cols: 2, rows: 1 },
      casingStyle: casing,
      hasGlazing: true,
    });
  }

  const f2LeftOpenings: OpeningSpec[] = [];
  const f2LeftWin = makeSafeCenteredOpening(sideLen, roundM(sideLen * 0.5), 1.5, 0.45);
  if (f2LeftWin) {
    appendNonOverlappingOpening(f2LeftOpenings, sideLen, {
      id: 'custom-2f-f2-win-left',
      kind: 'window',
      ...f2LeftWin,
      height: 1.4,
      sillHeight: 0.8,
      mullions: { cols: 2, rows: 1 },
      casingStyle: casing,
      hasGlazing: true,
    });
  }

  const gableEndsExtend = params.roofStyle === 'gable' || params.roofStyle === 'shed';
  const shedFrontExtends = params.roofStyle === 'shed';

  const f2LeftInnerOpenings: OpeningSpec[] = [];
  if (f2LeftBedCount === 1) {
    const d1 = makeSafeCenteredOpening(sideLen, roundM((zStairFront + zTamburTop) * 0.5 + dIn), 0.85, 0.35);
    if (d1) {
      appendNonOverlappingOpening(f2LeftInnerOpenings, sideLen, {
        id: 'custom-2f-f2-door-left-1',
        kind: 'door_interior',
        ...d1,
        height: 2.05,
        sillHeight: 0,
        hasGlazing: false,
        swingDirection: 'inward',
      });
    }
  } else {
    const dRear = makeSafeCenteredOpening(sideLen, roundM((zStairFront + 0) * 0.5 + dIn), 0.85, 0.35);
    const dFront = makeSafeCenteredOpening(sideLen, roundM((0 + zTamburTop) * 0.5 + dIn), 0.85, 0.35);
    if (dRear) {
      appendNonOverlappingOpening(f2LeftInnerOpenings, sideLen, {
        id: 'custom-2f-f2-door-left-rear',
        kind: 'door_interior',
        ...dRear,
        height: 2.05,
        sillHeight: 0,
        hasGlazing: false,
        swingDirection: 'inward',
      });
    }
    if (dFront) {
      appendNonOverlappingOpening(f2LeftInnerOpenings, sideLen, {
        id: 'custom-2f-f2-door-left-front',
        kind: 'door_interior',
        ...dFront,
        height: 2.05,
        sillHeight: 0,
        hasGlazing: false,
        swingDirection: 'inward',
      });
    }
  }

  const f2Walls: WallSpec[] = [
    {
      id: 'custom-2f-f2-wall-front',
      start: [-wIn, dIn],
      end: [wIn, dIn],
      role: 'exterior',
      pererubStart: true,
      pererubEnd: true,
      extendsToRoof: shedFrontExtends,
      openings: f2FrontOpenings,
    },
    {
      id: 'custom-2f-f2-wall-right',
      start: [wIn, dIn],
      end: [wIn, -dIn],
      role: 'exterior',
      pererubStart: true,
      pererubEnd: true,
      extendsToRoof: gableEndsExtend,
      openings: f2RightOpenings,
    },
    {
      id: 'custom-2f-f2-wall-rear',
      start: [wIn, -dIn],
      end: [-wIn, -dIn],
      role: 'exterior',
      pererubStart: true,
      pererubEnd: true,
      openings: f2RearOpenings,
    },
    {
      id: 'custom-2f-f2-wall-left',
      start: [-wIn, -dIn],
      end: [-wIn, dIn],
      role: 'exterior',
      pererubStart: true,
      pererubEnd: true,
      extendsToRoof: gableEndsExtend,
      openings: f2LeftOpenings,
    },
    {
      id: 'custom-2f-f2-wall-left-inner',
      start: [xLeft, -dIn],
      end: [xLeft, dIn],
      role: 'load_bearing',
      pererubStart: true,
      pererubEnd: true,
      extendsToRoof: gableEndsExtend,
      openings: f2LeftInnerOpenings,
    },
  ];

  // Floor 2 right-inner wall: stops at zRightMid if Второй свет opens onto the hallway gallery!
  const rightInnerEndZ = effectiveSecondLight ? zRightMid : dIn;
  const f2RightInnerLen = dist2D([xRight, -dIn], [xRight, rightInnerEndZ]);
  const f2RightInnerOpenings: OpeningSpec[] = [];
  if (effectiveSecondLight) {
    const rearDoorZ = roundM((zStairFront + zRightMid) * 0.5);
    const dRightRear = makeSafeCenteredOpening(f2RightInnerLen, roundM(rearDoorZ + dIn), 0.82, 0.2);
    if (dRightRear) {
      appendNonOverlappingOpening(f2RightInnerOpenings, f2RightInnerLen, {
        id: 'custom-2f-f2-door-right-rear',
        kind: 'door_interior',
        ...dRightRear,
        height: 2.05,
        sillHeight: 0,
        hasGlazing: false,
        swingDirection: 'inward',
      });
    }
  } else if (f2RightBedCount === 1) {
    const hallCenterZ = roundM((zStairFront + zTamburTop) * 0.5);
    const dRightMaster = makeSafeCenteredOpening(f2RightInnerLen, roundM(hallCenterZ + dIn), 0.85, 0.3);
    if (dRightMaster) {
      appendNonOverlappingOpening(f2RightInnerOpenings, f2RightInnerLen, {
        id: 'custom-2f-f2-door-right-master',
        kind: 'door_interior',
        ...dRightMaster,
        height: 2.05,
        sillHeight: 0,
        hasGlazing: false,
        swingDirection: 'inward',
      });
    }
  } else {
    const dRightRear = makeSafeCenteredOpening(
      f2RightInnerLen,
      roundM((zStairFront + zRightMid) * 0.5 + dIn),
      0.82,
      0.25,
    );
    const dRightFront = makeSafeCenteredOpening(
      f2RightInnerLen,
      roundM((zRightMid + zTamburTop) * 0.5 + dIn),
      0.82,
      0.25,
    );
    if (dRightRear) {
      appendNonOverlappingOpening(f2RightInnerOpenings, f2RightInnerLen, {
        id: 'custom-2f-f2-door-right-rear',
        kind: 'door_interior',
        ...dRightRear,
        height: 2.05,
        sillHeight: 0,
        hasGlazing: false,
        swingDirection: 'inward',
      });
    }
    if (dRightFront) {
      appendNonOverlappingOpening(f2RightInnerOpenings, f2RightInnerLen, {
        id: 'custom-2f-f2-door-right-front',
        kind: 'door_interior',
        ...dRightFront,
        height: 2.05,
        sillHeight: 0,
        hasGlazing: false,
        swingDirection: 'inward',
      });
    }
  }
  f2Walls.push({
    id: 'custom-2f-f2-wall-right-inner',
    start: [xRight, -dIn],
    end: [xRight, rightInnerEndZ],
    role: 'load_bearing',
    pererubStart: true,
    pererubEnd: !effectiveSecondLight,
    extendsToRoof: gableEndsExtend,
    openings: f2RightInnerOpenings,
  });

  if (f2LeftBedCount === 2) {
    f2Walls.push({
      id: 'custom-2f-f2-wall-left-div',
      start: [-wIn, 0],
      end: [xLeft, 0],
      role: 'partition',
      thicknessOverride: 0.14,
      openings: [],
    });
  }

  if (effectiveSecondLight || f2RightBedCount === 2) {
    f2Walls.push({
      id: 'custom-2f-f2-wall-right-div',
      start: [xRight, zRightMid],
      end: [wIn, zRightMid],
      role: 'partition',
      thicknessOverride: 0.14,
      openings: [],
    });
  }

  // Floor 2 front-center Bathroom wall
  const f2BathDoor = makeSafeCenteredOpening(coreSpan, coreSpan * 0.5, 0.8, 0.25);
  f2Walls.push({
    id: 'custom-2f-f2-wall-bath',
    start: [xLeft, zTamburTop],
    end: [xRight, zTamburTop],
    role: 'partition',
    thicknessOverride: 0.14,
    openings: f2BathDoor
      ? [
          {
            id: 'custom-2f-f2-door-bath',
            kind: 'door_interior',
            ...f2BathDoor,
            height: 2.05,
            sillHeight: 0,
            hasGlazing: false,
            swingDirection: 'outward',
          },
        ]
      : [],
  });

  // Floor 2 Rooms
  const f2Rooms: RoomSpec[] = [];
  let f2BedNum = f1BedCount + 1;
  if (f2LeftBedCount === 1) {
    f2Rooms.push(
      makeRoomBox(
        `custom-2f-f2-bedroom-${f2BedNum}`,
        `Спальня ${f2BedNum}`,
        'bedroom',
        -iW,
        xLeft - 0.1,
        -iD,
        iD,
        'oak_parquet',
        makeBedroomFurniture(`custom-2f-f2-b${f2BedNum}`, -iW, xLeft - 0.1, -iD, iD, 'left'),
      ),
    );
    f2BedNum += 1;
  } else {
    f2Rooms.push(
      makeRoomBox(
        `custom-2f-f2-bedroom-${f2BedNum}`,
        `Спальня ${f2BedNum}`,
        'bedroom',
        -iW,
        xLeft - 0.1,
        -iD,
        -0.07,
        'oak_parquet',
        makeBedroomFurniture(`custom-2f-f2-b${f2BedNum}`, -iW, xLeft - 0.1, -iD, -0.07, 'left'),
      ),
      makeRoomBox(
        `custom-2f-f2-bedroom-${f2BedNum + 1}`,
        `Спальня ${f2BedNum + 1}`,
        'bedroom',
        -iW,
        xLeft - 0.1,
        0.07,
        iD,
        'oak_parquet',
        makeBedroomFurniture(`custom-2f-f2-b${f2BedNum + 1}`, -iW, xLeft - 0.1, 0.07, iD, 'left'),
      ),
    );
    f2BedNum += 2;
  }

  f2Rooms.push(
    makeRoomBox(
      'custom-2f-f2-hall',
      'Холл',
      'hallway',
      xLeft + 0.1,
      xRight - 0.1,
      zStairFront,
      zTamburTop - 0.07,
      'oak_parquet',
      [],
    ),
    makeRoomBox(
      'custom-2f-f2-bath',
      'С/У 2 этажа',
      'bathroom',
      xLeft + 0.1,
      xRight - 0.1,
      zTamburTop + 0.07,
      iD,
      'ceramic_tile',
      [
        {
          id: 'custom-2f-f2-shower',
          kind: 'shower',
          position: [roundM(xRight - 0.55), roundM(iD - 0.52)],
          rotationY: 0,
          size: [0.9, 0.9],
        },
        {
          id: 'custom-2f-f2-vanity',
          kind: 'vanity',
          position: [roundM(xLeft + 0.52), roundM(iD - 0.35)],
          rotationY: Math.PI,
          size: [0.68, 0.44],
        },
        {
          id: 'custom-2f-f2-toilet',
          kind: 'toilet',
          position: [roundM(xLeft + 0.45), roundM(zTamburTop + 0.48)],
          rotationY: Math.PI / 2,
          size: [0.42, 0.62],
        },
      ],
    ),
  );

  if (effectiveSecondLight) {
    f2Rooms.push(
      makeRoomBox(
        `custom-2f-f2-bedroom-${f2BedNum}`,
        `Мастер-спальня`,
        'bedroom',
        xRight + 0.1,
        iW,
        -iD,
        zRightMid - 0.07,
        'oak_parquet',
        makeBedroomFurniture(`custom-2f-f2-b${f2BedNum}`, xRight + 0.1, iW, -iD, zRightMid - 0.07, 'right'),
      ),
      makeRoomBox(
        'custom-2f-f2-second-light',
        'Второй свет',
        'second_light',
        xRight + 0.1,
        iW,
        zRightMid + 0.08,
        iD,
        'oak_parquet',
        [],
      ),
    );
  } else if (f2RightBedCount === 1) {
    f2Rooms.push(
      makeRoomBox(
        `custom-2f-f2-bedroom-${f2BedNum}`,
        'Мастер-спальня',
        'bedroom',
        xRight + 0.1,
        iW,
        -iD,
        iD,
        'oak_parquet',
        makeBedroomFurniture(`custom-2f-f2-b${f2BedNum}`, xRight + 0.1, iW, -iD, iD, 'right'),
      ),
    );
  } else {
    f2Rooms.push(
      makeRoomBox(
        `custom-2f-f2-bedroom-${f2BedNum}`,
        `Спальня ${f2BedNum}`,
        'bedroom',
        xRight + 0.1,
        iW,
        -iD,
        zRightMid - 0.07,
        'oak_parquet',
        makeBedroomFurniture(`custom-2f-f2-b${f2BedNum}`, xRight + 0.1, iW, -iD, zRightMid - 0.07, 'right'),
      ),
      makeRoomBox(
        `custom-2f-f2-bedroom-${f2BedNum + 1}`,
        `Спальня ${f2BedNum + 1}`,
        'bedroom',
        xRight + 0.1,
        iW,
        zRightMid + 0.07,
        iD,
        'oak_parquet',
        makeBedroomFurniture(`custom-2f-f2-b${f2BedNum + 1}`, xRight + 0.1, iW, zRightMid + 0.07, iD, 'right'),
      ),
    );
  }

  const roof = buildRoofPlanes(
    params,
    halfW,
    halfD,
    roundM(f2ElevationY + f2WallH),
    porchMinX,
    porchMaxX,
    porchDepth,
    plinthH,
  );

  const povPortals: PovPortalSpec[] = [
    {
      id: 'custom-2f-pov-living',
      labelRu: effectiveSecondLight ? 'Второй свет' : 'Гостиная',
      subtitleRu: effectiveSecondLight
        ? 'Двухсветное пространство с панорамным остеклением'
        : 'Просторная гостиная-столовая вашего двухэтажного дома',
      floor: 1,
      cameraPos: [roundM(xRight + 0.9), roundM(plinthH + 1.65), roundM(0.35)],
      lookAt: [rightMidX, roundM(plinthH + (effectiveSecondLight ? 2.6 : 1.5)), roundM(halfD + 4.5)],
    },
    {
      id: 'custom-2f-pov-porch',
      labelRu: 'Входное крыльцо',
      subtitleRu: 'Вид с вашего участка №4 на улицу квартала',
      floor: 1,
      cameraPos: [porchCenterX, roundM(plinthH + 1.65), roundM(halfD + 0.75)],
      lookAt: [porchCenterX, roundM(plinthH + 1.4), roundM(halfD + 8.0)],
    },
  ];
  if (effectiveSecondLight) {
    povPortals.push({
      id: 'custom-2f-pov-gallery',
      labelRu: 'Галерея 2 этажа',
      subtitleRu: 'Вид с балюстрады холла на гостиную и фасадный витраж',
      floor: 2,
      cameraPos: [roundM(xRight - 0.35), roundM(f2ElevationY + 1.65), roundM((zRightMid + iD) * 0.5)],
      lookAt: [rightMidX, roundM(f2ElevationY + 0.2), roundM(halfD + 3.5)],
    });
  }

  const visualConfig: HouseVisualConfig = {
    wallSystem: params.wallSystem,
    facadeColor: params.facadeColor,
    roofColor: params.roofColor,
    trimColor: params.trimColor,
    roofMaterial: params.roofMaterial,
    foundationType: params.foundationType,
  };

  const floor1: FloorSpec = {
    level: 1,
    elevationY: plinthH,
    wallHeight: f1WallH,
    slabThickness,
    slabPolygon: rectPolygon(-halfW, halfW, -halfD, halfD),
    walls: f1Walls,
    rooms: f1Rooms,
    columns: f1Columns,
    railings: f1Railings,
    stairs: f1Stairs,
  };

  const floor2: FloorSpec = {
    level: 2,
    elevationY: f2ElevationY,
    wallHeight: f2WallH,
    slabThickness,
    slabPolygon: rectPolygon(-halfW, halfW, -halfD, halfD),
    voidCutouts: f2VoidCutouts,
    walls: f2Walls,
    rooms: f2Rooms,
    columns: [],
    railings: f2Railings,
    stairs: [],
  };

  return {
    id: 'custom',
    nameRu: `Ваш проект · ${targetArea} м²`,
    taglineRu: `Индивидуальный двухэтажный дом (${params.roomsCount} сп.${effectiveSecondLight ? ', второй свет' : ''}${params.includeSauna ? ', баня' : ''})`,
    archetypeRu: 'Параметрический проект участка №4',
    isCatalogProject: false,
    baseWarmContourRub: Math.round((targetArea * BASE_CUSTOM_RATE_RUB_M2) / 50_000) * 50_000,
    plotLotSizeSotkas: params.plotSotkas,
    specs: {
      totalAreaM2: targetArea,
      warmAreaM2: Math.round(heatedTarget * 10) / 10,
      terraceAndPorchAreaM2: Math.round(terraceAreaM2 * 10) / 10,
      footprintWidthM: width,
      footprintDepthM: depth,
      overallWidthM: width,
      overallDepthM: roundM(depth + porchDepth + terraceDepth),
      floors: 2,
      bedrooms: params.roomsCount,
      bathrooms: 2,
      hasSecondLight: effectiveSecondLight,
      hasSauna: params.includeSauna,
      dimensionsLabelRu: formatDimensionsRu(width, depth),
    },
    defaultConfig: visualConfig,
    architecturalStyle: style,
    foundation: {
      defaultType: params.foundationType,
      heightAboveGround: plinthH,
      mainFootprint: rectPolygon(-halfW, halfW, -halfD, halfD),
      terraceFootprints,
      entrySteps,
    },
    floors: [floor1, floor2],
    roof,
    povPortals,
  };
}

/**
 * Generates a complete, architecturally valid `HouseBlueprint` for Plot #4.
 * When `params.snappedCatalogId` is set, returns that real 1:1 Iskoni catalog project
 * overlaid with the user's chosen wall system, foundation, and visual palette.
 */
export function generateCustomBlueprint(params: CustomBuilderParams): HouseBlueprint {
  if (params.snappedCatalogId) {
    const catalog = getCatalogBlueprint(params.snappedCatalogId);
    const overlaidConfig: HouseVisualConfig = {
      wallSystem: params.wallSystem,
      facadeColor: params.facadeColor,
      roofColor: params.roofColor,
      trimColor: params.trimColor,
      roofMaterial: params.roofMaterial,
      foundationType: params.foundationType,
    };

    const nextCornerCapMode: CornerCapMode =
      params.wallSystem === 'clt_thermo_220'
        ? 'seamless_clt'
        : catalog.architecturalStyle.cornerCapMode;

    return {
      ...catalog,
      defaultConfig: overlaidConfig,
      plotLotSizeSotkas: params.plotSotkas,
      architecturalStyle: {
        ...catalog.architecturalStyle,
        cornerCapMode: nextCornerCapMode,
      },
      foundation: {
        ...catalog.foundation,
        defaultType: params.foundationType,
      },
    };
  }

  return params.floors === 1
    ? buildOneStoryBlueprint(params)
    : buildTwoStoryBlueprint(params);
}

/**
 * Evaluates SNiP (SP 53.13330) setback compliance and remaining yard area for a land plot
 * of `6 / 10 / 12 / 15` sotkas on Plot #4 (WOW Feature #5).
 */
export function analyzePlotFit(
  params: CustomBuilderParams,
  blueprint?: HouseBlueprint,
): PlotFitAnalysis {
  const activeBlueprint = blueprint ?? generateCustomBlueprint(params);
  const [lotWidthM, lotDepthM] = PLOT_DIMENSIONS_BY_SOTKAS[params.plotSotkas];

  const houseWidthM = activeBlueprint.specs.overallWidthM;
  const houseDepthM = activeBlueprint.specs.overallDepthM;

  const maxBuildableWidthM = lotWidthM - 2 * SNIP_SETBACK_SIDE_M;
  const maxBuildableDepthM = lotDepthM - SNIP_SETBACK_STREET_M - SNIP_SETBACK_SIDE_M;

  const fitsWithinSnipSetbacks =
    houseWidthM <= maxBuildableWidthM + 1e-4 && houseDepthM <= maxBuildableDepthM + 1e-4;

  const mainGroundArea = polygonAreaXZ(activeBlueprint.foundation.mainFootprint);
  const terraceGroundArea = activeBlueprint.foundation.terraceFootprints.reduce(
    (sum, t) => sum + polygonAreaXZ(t.polygon),
    0,
  );
  const occupiedAreaM2 = mainGroundArea + terraceGroundArea;
  const lotAreaM2 = lotWidthM * lotDepthM;
  const remainingFreeAreaM2 = Math.max(0, Math.round((lotAreaM2 - occupiedAreaM2) * 10) / 10);

  return {
    lotWidthM,
    lotDepthM,
    areaSotkas: params.plotSotkas,
    houseWidthM,
    houseDepthM,
    fitsWithinSnipSetbacks,
    remainingFreeAreaM2,
    setbackStreetM: SNIP_SETBACK_STREET_M,
    setbackSideM: SNIP_SETBACK_SIDE_M,
  };
}
