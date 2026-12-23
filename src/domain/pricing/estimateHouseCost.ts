import type {
  BomQuantities,
  ComplectationStageId,
  FacadeColorId,
  FoundationTypeId,
  HouseBlueprint,
  HouseVisualConfig,
  MilestoneStageIndex,
  OpeningSpec,
  PricingLineItem,
  PricingResult,
  RoofColorId,
  RoofMaterialId,
  StagePaymentMilestone,
  TechnologyComparisonDelta,
  TrimColorId,
  Vec2,
  WallSystemId,
} from '../../contracts';
import {
  FACADE_COLORS,
  FOUNDATION_TYPES,
  ROOF_COLORS,
  ROOF_MATERIALS,
  TRIM_COLORS,
  WALL_SYSTEMS,
} from '../materials';

/** Turnkey engineering & interior finishing premium over the warm contour (`+32%`, `~1.32x`). */
export const TURNKEY_PREMIUM_RATE = 0.32;

/** Family/countryside mortgage assumptions: 6% p.a., 20% down payment, 25-year term. */
export const MORTGAGE_ANNUAL_RATE = 0.06;
export const MORTGAGE_DOWN_PAYMENT_RATIO = 0.2;
export const MORTGAGE_TERM_YEARS = 25;

/** Synchronized 3D assembly progress targets for the four construction stages. */
export const MILESTONE_ASSEMBLY_TARGETS: Readonly<Record<MilestoneStageIndex, number>> = {
  1: 1.2,
  2: 4.5,
  3: 7.0,
  4: 7.0,
};

/** Published stage order, durations, and nominal payment shares (`15 / 45 / 25 / 15`). */
const STAGE_DEFINITIONS: readonly {
  readonly stageIndex: MilestoneStageIndex;
  readonly id: ComplectationStageId;
  readonly titleRu: string;
  readonly subtitleRu: string;
  readonly durationDays: number;
  readonly sharePercent: number;
}[] = [
  {
    stageIndex: 1,
    id: 'foundation_only',
    titleRu: 'Фундамент и геодезия',
    subtitleRu: 'Разбивка осей, сваи или плита и геодезический контроль',
    durationDays: 14,
    sharePercent: 15,
  },
  {
    stageIndex: 2,
    id: 'wall_kit',
    titleRu: 'Стеновой комплект завода «Кедр»',
    subtitleRu: 'Производство, доставка и сборка венцового комплекта',
    durationDays: 30,
    sharePercent: 45,
  },
  {
    stageIndex: 3,
    id: 'warm_contour',
    titleRu: 'Кровля и тёплый контур «Искони»',
    subtitleRu: 'Кровля, утепление GUTEX, окна и входные двери',
    durationDays: 25,
    sharePercent: 25,
  },
  {
    stageIndex: 4,
    id: 'turnkey',
    titleRu: 'Инженерия и отделка под ключ',
    subtitleRu: 'Инженерные системы и чистовая отделка интерьеров',
    durationDays: 45,
    sharePercent: 15,
  },
];

/** Formats a number of rubles as `9 425 000 ₽`. */
export function formatRub(amount: number): string {
  if (!Number.isFinite(amount)) {
    return '0 ₽';
  }
  const rounded = Math.round(amount);
  const sign = rounded < 0 ? '−' : '';
  const digits = String(Math.abs(rounded)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
  return `${sign}${digits} ₽`;
}

/** Formats a Russian decimal number with comma and up to `digits` fractional digits. */
function formatDecimalRu(value: number, digits = 1): string {
  if (!Number.isFinite(value)) {
    return '0';
  }
  const fixed = value.toFixed(digits);
  const trimmed = fixed.replace(/\.0+$/, '').replace(/(\.\d*?)0+$/, '$1');
  return trimmed.replace('.', ',');
}

function roundTo(value: number, digits: number): number {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

/** Signed shoelace area of a closed XZ polygon in m². */
export function polygonAreaM2(points: readonly Vec2[]): number {
  if (points.length < 3) {
    return 0;
  }
  let twiceArea = 0;
  for (let i = 0; i < points.length; i += 1) {
    const [x1, z1] = points[i]!;
    const [x2, z2] = points[(i + 1) % points.length]!;
    twiceArea += x1 * z2 - x2 * z1;
  }
  return Math.abs(twiceArea) / 2;
}

/** Perimeter of a closed XZ polygon in linear meters. */
export function polygonPerimeterM(points: readonly Vec2[]): number {
  if (points.length < 2) {
    return 0;
  }
  let perimeter = 0;
  for (let i = 0; i < points.length; i += 1) {
    const [x1, z1] = points[i]!;
    const [x2, z2] = points[(i + 1) % points.length]!;
    perimeter += Math.hypot(x2 - x1, z2 - z1);
  }
  return perimeter;
}

/** Analytic area of a rectangular, trapezoidal, or gable-triangle opening in m². */
export function openingAreaM2(opening: OpeningSpec): number {
  const width = Math.max(0, opening.width);
  const height = Math.max(0, opening.height);
  if (opening.leftTopHeight !== undefined || opening.rightTopHeight !== undefined) {
    const left = Math.max(0, opening.leftTopHeight ?? height);
    const right = Math.max(0, opening.rightTopHeight ?? height);
    return width * ((left + right) / 2);
  }
  const rise = Math.max(0, opening.topRiseHeight ?? 0);
  return width * height + width * rise * 0.5;
}

function isGlazedOpening(opening: OpeningSpec): boolean {
  if (opening.hasGlazing === false) {
    return false;
  }
  if (opening.hasGlazing === true) {
    return true;
  }
  return opening.kind === 'window' || opening.kind === 'panoramic';
}

/** Wall insulation thickness in meters derived from the system's ordered layer anatomy. */
function wallInsulationThicknessM(wallSystemId: WallSystemId): number {
  const spec = WALL_SYSTEMS[wallSystemId];
  const insulationLayer = spec.layerAnatomy.find((layer) =>
    /gutEX|эковат|утепл|insulation|multitherm/i.test(layer.nameRu),
  );
  return insulationLayer ? insulationLayer.thicknessMm / 1000 : 0;
}

/**
 * Computes physical Bill of Materials quantities analytically from a blueprint:
 * net wall elevation area/volume, sloped roof area, glazing, foundation, terraces, insulation.
 */
export function computeHouseBom(
  blueprint: HouseBlueprint,
  config: HouseVisualConfig,
): BomQuantities {
  const wallSpec = WALL_SYSTEMS[config.wallSystem];
  const defaultThickness = wallSpec.thicknessM;

  let wallAreaM2 = 0;
  let wallVolumeM3 = 0;
  let glazingAreaM2 = 0;

  for (const floor of blueprint.floors) {
    for (const wall of floor.walls) {
      const openingArea = wall.openings.reduce((sum, opening) => sum + openingAreaM2(opening), 0);
      for (const opening of wall.openings) {
        if (isGlazedOpening(opening)) {
          glazingAreaM2 += openingAreaM2(opening);
        }
      }

      if (wall.role === 'partition') {
        continue;
      }

      const wallLengthM = Math.hypot(wall.end[0] - wall.start[0], wall.end[1] - wall.start[1]);
      const wallHeightM =
        wall.maxTopY !== undefined
          ? Math.max(0, wall.maxTopY - floor.elevationY)
          : Math.max(0, floor.wallHeight);
      const grossArea = wallLengthM * wallHeightM;
      const netArea = Math.max(0, grossArea - openingArea);
      const thickness = wall.thicknessOverride ?? defaultThickness;

      wallAreaM2 += netArea;
      wallVolumeM3 += netArea * thickness;
    }
  }

  const roofAreaM2 = blueprint.roof.reduce((sum, plane) => {
    const planArea = polygonAreaM2(plane.footprintPolygon);
    const pitchRad = (Math.max(0, Math.min(85, plane.pitchDeg)) * Math.PI) / 180;
    const cosPitch = Math.max(0.08, Math.cos(pitchRad));
    return sum + planArea / cosPitch;
  }, 0);

  const foundationAreaM2 = polygonAreaM2(blueprint.foundation.mainFootprint);
  const foundationPerimeterM = polygonPerimeterM(blueprint.foundation.mainFootprint);

  let terraceAreaM2 = blueprint.foundation.terraceFootprints.reduce(
    (sum, footprint) => sum + polygonAreaM2(footprint.polygon),
    0,
  );
  if (terraceAreaM2 === 0) {
    for (const floor of blueprint.floors) {
      for (const room of floor.rooms) {
        if (
          room.isExterior ||
          room.kind === 'terrace' ||
          room.kind === 'porch' ||
          room.kind === 'loggia'
        ) {
          terraceAreaM2 += polygonAreaM2(room.polygon);
        }
      }
    }
  }

  const wallInsulationM = wallInsulationThicknessM(config.wallSystem);
  const roofInsulationM = blueprint.roof.length > 0 ? 0.2 : 0;
  const insulationVolumeM3 = wallAreaM2 * wallInsulationM + roofAreaM2 * roofInsulationM;

  return {
    wallVolumeM3: roundTo(wallVolumeM3, 3),
    wallAreaM2: roundTo(wallAreaM2, 3),
    roofAreaM2: roundTo(roofAreaM2, 3),
    glazingAreaM2: roundTo(glazingAreaM2, 3),
    foundationAreaM2: roundTo(foundationAreaM2, 3),
    foundationPerimeterM: roundTo(foundationPerimeterM, 3),
    terraceAreaM2: roundTo(terraceAreaM2, 3),
    insulationVolumeM3: roundTo(insulationVolumeM3, 3),
  };
}

/** Annuity monthly payment for a given principal, rate, and term in years. */
export function calculateMonthlyMortgage(
  purchasePriceRub: number,
  annualRate = MORTGAGE_ANNUAL_RATE,
  downPaymentRatio = MORTGAGE_DOWN_PAYMENT_RATIO,
  termYears = MORTGAGE_TERM_YEARS,
): number {
  const principal = Math.max(0, purchasePriceRub) * (1 - downPaymentRatio);
  if (principal === 0) {
    return 0;
  }
  const monthlyRate = annualRate / 12;
  const months = Math.round(termYears * 12);
  if (monthlyRate === 0) {
    return Math.round(principal / months / 100) * 100;
  }
  const factor = (1 + monthlyRate) ** months;
  const payment = (principal * monthlyRate * factor) / (factor - 1);
  return Math.round(payment / 100) * 100;
}

function buildMilestones(
  totalWarmContourRub: number,
  totalTurnkeyRub: number,
): readonly StagePaymentMilestone[] {
  // Stages 1–3 together fund the warm contour in their nominal 15 : 45 : 25 ratio;
  // stage 4 funds the turnkey engineering & interior finishing premium.
  const warmStages = STAGE_DEFINITIONS.slice(0, 3);
  const warmWeightTotal = warmStages.reduce((sum, stage) => sum + stage.sharePercent, 0);

  let allocatedWarm = 0;
  let cumulative = 0;

  return STAGE_DEFINITIONS.map((definition, index) => {
    let amountRub: number;
    if (index < 3) {
      if (index === 2) {
        amountRub = totalWarmContourRub - allocatedWarm;
      } else {
        amountRub = Math.round(
          (totalWarmContourRub * definition.sharePercent) / warmWeightTotal,
        );
      }
      allocatedWarm += amountRub;
    } else {
      amountRub = totalTurnkeyRub - totalWarmContourRub;
    }

    cumulative += amountRub;
    return {
      stageIndex: definition.stageIndex,
      id: definition.id,
      titleRu: definition.titleRu,
      subtitleRu: definition.subtitleRu,
      durationDays: definition.durationDays,
      sharePercent: definition.sharePercent,
      amountRub,
      cumulativeAmountRub: cumulative,
      assemblyProgressTarget: MILESTONE_ASSEMBLY_TARGETS[definition.stageIndex],
    } satisfies StagePaymentMilestone;
  });
}

function buildLineItems(
  blueprint: HouseBlueprint,
  config: HouseVisualConfig,
  bom: BomQuantities,
  totalWarmContourRub: number,
  totalTurnkeyRub: number,
): readonly PricingLineItem[] {
  const wallSpec = WALL_SYSTEMS[config.wallSystem];
  const foundationSpec = FOUNDATION_TYPES[config.foundationType];
  const roofMaterialSpec = ROOF_MATERIALS[config.roofMaterial];
  const roofColorSpec = ROOF_COLORS[config.roofColor as RoofColorId];
  const facadeColorSpec = FACADE_COLORS[config.facadeColor as FacadeColorId];
  const trimColorSpec = TRIM_COLORS[config.trimColor as TrimColorId];

  const allocations: readonly {
    id: string;
    category: PricingLineItem['category'];
    labelRu: string;
    quantityLabelRu: string;
    share: number;
  }[] = [
    {
      id: 'project_geodesy',
      category: 'project',
      labelRu: 'Проектная документация и геодезия',
      quantityLabelRu: `${blueprint.nameRu} · рабочий проект и разбивка осей`,
      share: 0.04,
    },
    {
      id: 'foundation_structure',
      category: 'foundation',
      labelRu: `Фундамент: ${foundationSpec.labelRu}`,
      quantityLabelRu: `${formatDecimalRu(bom.foundationAreaM2)} м² · периметр ${formatDecimalRu(bom.foundationPerimeterM)} м`,
      share: 0.14,
    },
    {
      id: 'wall_system_kit',
      category: 'walls',
      labelRu: `Стеновой комплект: ${wallSpec.labelRu}`,
      quantityLabelRu: `${formatDecimalRu(bom.wallAreaM2)} м² · ${formatDecimalRu(bom.wallVolumeM3, 2)} м³`,
      share: 0.48,
    },
    {
      id: 'roof_structure',
      category: 'roof',
      labelRu: `Кровля: ${roofMaterialSpec.labelRu}, ${roofColorSpec.labelRu}`,
      quantityLabelRu: `${formatDecimalRu(bom.roofAreaM2)} м² · утепление ${formatDecimalRu(bom.insulationVolumeM3, 2)} м³`,
      share: 0.14,
    },
    {
      id: 'windows_doors',
      category: 'windows_doors',
      labelRu: 'Окна, витражи и входная группа',
      quantityLabelRu: `${formatDecimalRu(bom.glazingAreaM2)} м² остекления`,
      share: 0.12,
    },
    {
      id: 'facade_finish',
      category: 'painting',
      labelRu: `Фасадная покраска: ${facadeColorSpec.labelRu}, отделка: ${trimColorSpec.labelRu}`,
      quantityLabelRu: `${formatDecimalRu(bom.wallAreaM2)} м² фасада`,
      share: 0.05,
    },
    {
      id: 'terraces_porches',
      category: 'terrace_sauna',
      labelRu: 'Террасы, крыльца и банный блок',
      quantityLabelRu: `${formatDecimalRu(bom.terraceAreaM2)} м² открытых площадок`,
      share: 0.03,
    },
  ];

  const items: PricingLineItem[] = [];
  let allocated = 0;

  allocations.forEach((allocation, index) => {
    let amountRub: number;
    if (index === allocations.length - 1) {
      amountRub = totalWarmContourRub - allocated;
    } else {
      amountRub = Math.round(totalWarmContourRub * allocation.share);
      allocated += amountRub;
    }
    items.push({
      id: allocation.id,
      category: allocation.category,
      labelRu: allocation.labelRu,
      quantityLabelRu: allocation.quantityLabelRu,
      amountRub,
      includedInWarmContour: true,
    });
  });

  items.push({
    id: 'turnkey_engineering_finishing',
    category: 'finishing',
    labelRu: 'Инженерия и чистовая отделка «Под ключ»',
    quantityLabelRu: 'Электрика, сантехника, котельная, вентиляция и чистовая отделка',
    amountRub: totalTurnkeyRub - totalWarmContourRub,
    includedInWarmContour: false,
  });

  return items;
}

/**
 * Real-time calibrated estimate for any catalog or custom house.
 * `insulated_gutex_200` with baseline metal tile + pile grillage yields exactly
 * `blueprint.baseWarmContourRub` for catalog projects.
 */
export function estimateHouseCost(
  blueprint: HouseBlueprint,
  config: HouseVisualConfig,
  activeMilestoneStage: MilestoneStageIndex = 3,
): PricingResult {
  const wallSpec = WALL_SYSTEMS[config.wallSystem];
  const roofMaterialSpec = ROOF_MATERIALS[config.roofMaterial];
  const foundationSpec = FOUNDATION_TYPES[config.foundationType];
  const bom = computeHouseBom(blueprint, config);

  const roofDeltaRub = bom.roofAreaM2 * roofMaterialSpec.priceDeltaPerM2Rub;
  const foundationDeltaRub = bom.foundationAreaM2 * foundationSpec.priceDeltaPerM2Rub;

  const totalWarmContourRub = Math.round(
    blueprint.baseWarmContourRub * wallSpec.priceMultiplier +
      roofDeltaRub +
      foundationDeltaRub,
  );
  const turnkeyPremiumRub = Math.round(totalWarmContourRub * TURNKEY_PREMIUM_RATE);
  const totalTurnkeyRub = totalWarmContourRub + turnkeyPremiumRub;

  const areaForM2 = blueprint.specs.warmAreaM2 ?? blueprint.specs.totalAreaM2;
  const pricePerM2Rub = areaForM2 > 0 ? Math.round(totalWarmContourRub / areaForM2) : 0;

  const items = buildLineItems(
    blueprint,
    config,
    bom,
    totalWarmContourRub,
    totalTurnkeyRub,
  );
  const milestones = buildMilestones(totalWarmContourRub, totalTurnkeyRub);
  const activeMilestone =
    milestones.find((milestone) => milestone.stageIndex === activeMilestoneStage) ??
    milestones[milestones.length - 1]!;

  return {
    totalWarmContourRub,
    totalTurnkeyRub,
    activeStageTotalRub: activeMilestone.cumulativeAmountRub ?? activeMilestone.amountRub,
    pricePerM2Rub,
    monthlyMortgageEstimateRub: calculateMonthlyMortgage(totalTurnkeyRub),
    items,
    milestones,
    bom,
  };
}

function formatShrinkageRu(percent: number): string {
  if (percent > 0 && percent < 1) {
    return '<1%';
  }
  return `${formatDecimalRu(percent, 1)}%`;
}

/** Compares the currently selected wall system against an alternative technology. */
export function compareWallTechnologies(
  blueprint: HouseBlueprint,
  currentConfig: HouseVisualConfig,
  comparedWall: WallSystemId,
): TechnologyComparisonDelta {
  const baseSpec = WALL_SYSTEMS[currentConfig.wallSystem];
  const comparedSpec = WALL_SYSTEMS[comparedWall];
  const baseResult = estimateHouseCost(blueprint, currentConfig);
  const comparedResult = estimateHouseCost(blueprint, {
    ...currentConfig,
    wallSystem: comparedWall,
  });

  const thermalGainPercent =
    baseSpec.thermalResistanceR > 0
      ? roundTo(
          ((comparedSpec.thermalResistanceR - baseSpec.thermalResistanceR) /
            baseSpec.thermalResistanceR) *
            100,
          1,
        )
      : 0;

  return {
    baseWall: currentConfig.wallSystem,
    comparedWall,
    priceDeltaRub: comparedResult.totalWarmContourRub - baseResult.totalWarmContourRub,
    monthlyMortgageDeltaRub:
      comparedResult.monthlyMortgageEstimateRub - baseResult.monthlyMortgageEstimateRub,
    thermalGainPercent,
    shrinkageDeltaLabelRu: `Усадка ${formatShrinkageRu(comparedSpec.shrinkagePercent)} vs ${formatShrinkageRu(baseSpec.shrinkagePercent)}`,
  };
}

export type { FoundationTypeId, RoofMaterialId };
