import type {
  ComplectationStageId,
  MilestoneStageIndex,
  WallSystemId,
} from './configurator.types';

/** Single milestone of the 4-step «От свай до ключей» construction & payment timeline. */
export interface StagePaymentMilestone {
  readonly stageIndex: MilestoneStageIndex;
  readonly id: ComplectationStageId;
  readonly titleRu: string;
  readonly subtitleRu?: string;
  /** Estimated calendar duration of this stage in days. */
  readonly durationDays: number;
  /** Percentage share of total turnkey/stage budget (`15`, `45`, `25`, `15`). */
  readonly sharePercent: number;
  /** Incremental payment amount for this stage in RUB. */
  readonly amountRub: number;
  /** Cumulative total cost through this stage in RUB. */
  readonly cumulativeAmountRub?: number;
  /** Target `uAssemblyProgress` value (`1.2 | 4.5 | 7.0 | 7.0`) for synchronized 3D scrubbing. */
  readonly assemblyProgressTarget: number;
}

/** Split-screen wall technology comparison delta (WOW Feature #9). */
export interface TechnologyComparisonDelta {
  readonly baseWall: WallSystemId;
  readonly comparedWall: WallSystemId;
  /** Signed cost difference (`compared - base`) in RUB. */
  readonly priceDeltaRub: number;
  /** Signed estimated monthly mortgage payment delta in RUB/month. */
  readonly monthlyMortgageDeltaRub: number;
  /** Signed relative thermal efficiency improvement in percent. */
  readonly thermalGainPercent: number;
  /** Human-readable shrinkage comparison note in Russian (e.g. `Усадка <1% vs 2%`). */
  readonly shrinkageDeltaLabelRu: string;
}

/** High-level budget breakdown category. */
export type PricingLineCategory =
  | 'project'
  | 'foundation'
  | 'walls'
  | 'roof'
  | 'windows_doors'
  | 'painting'
  | 'terrace_sauna'
  | 'finishing';

/** Individual line item in the live estimate and PDF Architectural Passport. */
export interface PricingLineItem {
  readonly id: string;
  readonly category: PricingLineCategory;
  readonly labelRu: string;
  readonly quantityLabelRu: string;
  readonly amountRub: number;
  /** Whether this line item is part of the «Тёплый контур» baseline package. */
  readonly includedInWarmContour: boolean;
}

/** Physical Bill of Materials (BOM) quantities derived analytically from a `HouseBlueprint`. */
export interface BomQuantities {
  /** Timber / CLT wall material volume in cubic meters (m³). */
  readonly wallVolumeM3: number;
  /** Net exterior + load-bearing wall elevation area in square meters (m²). */
  readonly wallAreaM2: number;
  /** Actual sloped roof surface area in square meters (m²). */
  readonly roofAreaM2: number;
  /** Total glazed opening surface area (windows + panoramic vitrazh) in square meters (m²). */
  readonly glazingAreaM2: number;
  /** Main foundation footprint area in square meters (m²). */
  readonly foundationAreaM2: number;
  /** Foundation perimeter / grillage length in linear meters (m). */
  readonly foundationPerimeterM: number;
  /** Combined exterior terrace, porch, and loggia deck area in square meters (m²). */
  readonly terraceAreaM2: number;
  /** Roof / wall eco-insulation (GUTEX / ecowool) volume in cubic meters (m³). */
  readonly insulationVolumeM3: number;
}

/** Complete real-time pricing calculation output for any catalog or custom house. */
export interface PricingResult {
  readonly totalWarmContourRub: number;
  readonly totalTurnkeyRub: number;
  readonly activeStageTotalRub: number;
  readonly pricePerM2Rub: number;
  readonly monthlyMortgageEstimateRub: number;
  readonly items: readonly PricingLineItem[];
  readonly milestones: readonly StagePaymentMilestone[];
  readonly bom: BomQuantities;
}
