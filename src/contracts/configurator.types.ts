/**
 * Six approved wall construction systems combining «Завод Кедр» and «Технология Искони».
 * `insulated_gutex_200` is the `1.00x` official catalog baseline on iskoni.ru.
 */
export const WALL_SYSTEM_IDS = [
  'profiled_dry_140',
  'glued_pine_200',
  'insulated_gutex_200',
  'glued_pine_240',
  'siberian_cedar_200',
  'clt_thermo_220',
] as const;
export type WallSystemId = (typeof WALL_SYSTEM_IDS)[number];

/** Brand origin badge displayed in wall selector and anatomy cards. */
export type WallBrandBadgeRu = 'Завод Кедр' | 'Технология Искони' | 'Кедр × Искони';

/** Geometric compilation strategy for wall segments. */
export type WallConstructionMode = 'timber_courses' | 'clt_panels';

/** Timber species driving procedural PBR grain, tint, and marketing storytelling. */
export type WoodSpecies = 'pine' | 'spruce' | 'cedar';

/** Single cross-sectional material layer used by Thermal X-Ray and Anatomy Loupe UI. */
export interface WallLayerAnatomy {
  readonly nameRu: string;
  readonly thicknessMm: number;
  readonly colorHex: string;
}

/** Engineering, thermal, visual, and pricing specification of a wall system. */
export interface WallSystemSpec {
  readonly id: WallSystemId;
  readonly labelRu: string;
  readonly shortLabelRu: string;
  readonly brandBadgeRu: WallBrandBadgeRu;
  readonly constructionMode: WallConstructionMode;
  /** Nominal wall thickness in meters (e.g. `0.14`, `0.20`, `0.22`, `0.24`). */
  readonly thicknessM: number;
  /** Single timber course height in meters (e.g. `0.18`–`0.19`; panel height for CLT). */
  readonly courseHeightM: number;
  /** Corner log-notch projection (переруб) in meters (`0` for `clt_panels`). */
  readonly pererubLengthM: number;
  readonly woodSpecies: WoodSpecies;
  /** Multiplier relative to `insulated_gutex_200` (`1.00` exact baseline). */
  readonly priceMultiplier: number;
  /** Reference warm-contour rate in RUB/m² for custom Plot #4 calculation. */
  readonly baseRatePerM2Rub: number;
  /** Thermal resistance value R (m²·K/W), e.g. `4.2` for GUTEX, `4.8` for CLT-TERMO. */
  readonly thermalResistanceR: number;
  /** Expected structural shrinkage percentage (e.g. `0.8` for CLT-TERMO, `1.5` for glued timber). */
  readonly shrinkagePercent: number;
  /** Modeled indoor wall-surface/ambient comfort temperature at `-28°C` outdoor winter frost. */
  readonly indoorTempAtMinus28C: number;
  /** Annual heating energy savings percentage vs baseline uninsulated timber. */
  readonly energySavingPercent: number;
  readonly descriptionRu: string;
  /** Ordered outside-to-inside cross-section layers powering Thermal X-Ray and Anatomy Loupe. */
  readonly layerAnatomy: readonly WallLayerAnatomy[];
}

/** Curated oil/stain timber facade palettes. */
export const FACADE_COLOR_IDS = [
  'golden_honey',
  'cognac_cedar',
  'nordic_pine',
  'scandi_graphite',
  'dark_walnut',
] as const;
export type FacadeColorId = (typeof FACADE_COLOR_IDS)[number];

/** RAL-calibrated roofing finishes. */
export const ROOF_COLOR_IDS = [
  'ral_7024_graphite',
  'ral_8017_chocolate',
  'ral_9005_black',
  'ral_6020_pine',
] as const;
export type RoofColorId = (typeof ROOF_COLOR_IDS)[number];

/** Window casing, fascia, gutter, and porch trim palettes. */
export const TRIM_COLOR_IDS = [
  'white_ral9003',
  'graphite_ral7016',
  'chocolate_ears',
  'match_facade',
] as const;
export type TrimColorId = (typeof TRIM_COLOR_IDS)[number];

/** Roofing cladding systems available in the configurator and builder. */
export const ROOF_MATERIAL_IDS = ['metal_tile', 'standing_seam', 'soft_shingle'] as const;
export type RoofMaterialId = (typeof ROOF_MATERIAL_IDS)[number];

/** Foundation structural systems. */
export const FOUNDATION_TYPE_IDS = ['pile_grillage', 'strip', 'monolith_slab'] as const;
export type FoundationTypeId = (typeof FOUNDATION_TYPE_IDS)[number];

/** Four construction and staged-payment milestones powering the 4-Step Budget Timeline. */
export const COMPLECTATION_STAGE_IDS = [
  'foundation_only',
  'wall_kit',
  'warm_contour',
  'turnkey',
] as const;
export type ComplectationStageId = (typeof COMPLECTATION_STAGE_IDS)[number];

/** Numeric index of the four staged construction milestones. */
export type MilestoneStageIndex = 1 | 2 | 3 | 4;

/** Visual swatch metadata for facade stains, roof finishes, and trim accents. */
export interface ColorSwatchSpec<TId extends string = string> {
  readonly id: TId;
  readonly labelRu: string;
  readonly ralCode?: string;
  readonly hex: string;
  readonly secondaryHex?: string;
  readonly roughness?: number;
  readonly metalness?: number;
}

/** Roof cladding specification for UI selectors and BOM estimation. */
export interface RoofMaterialSpec {
  readonly id: RoofMaterialId;
  readonly labelRu: string;
  readonly shortLabelRu: string;
  readonly priceDeltaPerM2Rub: number;
  readonly descriptionRu: string;
}

/** Foundation type specification for UI selectors, geometry height/piles, and BOM estimation. */
export interface FoundationTypeSpec {
  readonly id: FoundationTypeId;
  readonly labelRu: string;
  readonly shortLabelRu: string;
  readonly priceDeltaPerM2Rub: number;
  readonly descriptionRu: string;
}

/** Complete visual and structural material configuration for any house. */
export interface HouseVisualConfig {
  readonly wallSystem: WallSystemId;
  readonly facadeColor: FacadeColorId;
  readonly roofColor: RoofColorId;
  readonly trimColor: TrimColorId;
  readonly roofMaterial: RoofMaterialId;
  readonly foundationType: FoundationTypeId;
}
