import type { CatalogHouseId, FloorLevel } from './blueprint.types';
import type {
  FacadeColorId,
  FoundationTypeId,
  RoofColorId,
  RoofMaterialId,
  TrimColorId,
  WallSystemId,
} from './configurator.types';

/** Real-world Russian land plot area presets in sotkas (1 sotka = 100 m²) for WOW Feature #5. */
export const PLOT_SOTKAS_PRESETS = [6, 10, 12, 15] as const;
export type PlotSotkasPreset = (typeof PLOT_SOTKAS_PRESETS)[number];

/** Named room layout templates for the Plot #4 parametric house generator. */
export const CUSTOM_ROOM_PRESETS = [
  'compact_2br',
  'family_3br',
  'spacious_4br',
  'executive_5br',
] as const;
export type CustomRoomPreset = (typeof CUSTOM_ROOM_PRESETS)[number];

/** Roof geometry profiles available in the Plot #4 custom builder. */
export const CUSTOM_ROOF_STYLES = ['gable', 'hip', 'shed'] as const;
export type CustomRoofStyle = (typeof CUSTOM_ROOF_STYLES)[number];

/** Allowed bedroom/room counts in the Plot #4 configurator. */
export const CUSTOM_ROOMS_COUNTS = [2, 3, 4, 5] as const;
export type CustomRoomsCount = (typeof CUSTOM_ROOMS_COUNTS)[number];

/** Full parameter vector driving `generateCustomBlueprint` on Plot #4. */
export interface CustomBuilderParams {
  readonly foundationType: FoundationTypeId;
  readonly floors: FloorLevel;
  readonly targetAreaM2: number;
  readonly roomsCount: CustomRoomsCount;
  readonly includeSauna: boolean;
  readonly includeSecondLight: boolean;
  readonly includeTerrace: boolean;
  readonly wallSystem: WallSystemId;
  readonly roofStyle: CustomRoofStyle;
  readonly roofMaterial: RoofMaterialId;
  readonly facadeColor: FacadeColorId;
  readonly roofColor: RoofColorId;
  readonly trimColor: TrimColorId;
  readonly plotSotkas: PlotSotkasPreset;
  /** When non-null, Plot #4 renders the snapped 1:1 Iskoni catalog project via Smart-Match. */
  readonly snappedCatalogId: CatalogHouseId | null;
}

/** SNiP setback compliance and remaining yard space calculation on Plot #4 (WOW Feature #5). */
export interface PlotFitAnalysis {
  readonly lotWidthM: number;
  readonly lotDepthM: number;
  readonly areaSotkas: number;
  readonly houseWidthM: number;
  readonly houseDepthM: number;
  readonly fitsWithinSnipSetbacks: boolean;
  readonly remainingFreeAreaM2: number;
  /** Mandatory red-line setback from the street road in meters (SP 53.13330). */
  readonly setbackStreetM: 5;
  /** Mandatory setback from neighboring plot boundaries in meters (SP 53.13330). */
  readonly setbackSideM: 3;
}

/** Live Smart-Match result comparing custom Plot #4 parameters against ready Iskoni projects (WOW Feature #6). */
export interface CatalogMatch {
  readonly projectId: CatalogHouseId;
  readonly nameRu: string;
  /** Similarity score from `0` to `100`. */
  readonly similarityPercent: number;
  /** Signed area delta (`catalogArea - targetArea`) in m². */
  readonly areaDeltaM2: number;
  /** Concise Russian explanation of why this project matches (e.g. «2 этажа, второй свет, ~120 м²»). */
  readonly reasonRu: string;
}
