import type * as THREE from 'three';
import type { FoundationTypeId, HouseVisualConfig } from './configurator.types';

/** Official catalog showcase project identifiers corresponding to Plots #1–#3. */
export const CATALOG_HOUSE_IDS = ['begonia', 'acacia', 'junko'] as const;
export type CatalogHouseId = (typeof CATALOG_HOUSE_IDS)[number];

/** Identifier of any house blueprint, including the parametric Plot #4 house. */
export type HouseId = CatalogHouseId | 'custom';

/** 2D coordinate in house-local XZ ground plane (meters). */
export type Vec2 = readonly [number, number];

/** 3D coordinate in house-local right-handed Y-up space (meters). */
export type Vec3 = readonly [number, number, number];

/** Supported story indices across the showroom and parametric builder. */
export type FloorLevel = 1 | 2;

/**
 * Top-profile geometry of a window or glazed opening:
 * - `rectangular`: flat horizontal head at `sillHeight + height`.
 * - `trapezoid_left`: sloped head rising toward the left jamb (e.g. Junko 2F gables).
 * - `trapezoid_right`: sloped head rising toward the right jamb.
 * - `gable_triangle`: symmetric triangular or pentagon-gable apex (e.g. Acacia 2F double-height bay).
 */
export const OPENING_TOP_SHAPES = [
  'rectangular',
  'trapezoid_left',
  'trapezoid_right',
  'gable_triangle',
] as const;
export type OpeningTopShape = (typeof OPENING_TOP_SHAPES)[number];

/** Exterior window/door trim molding archetypes derived from iskoni.ru references. */
export const CASING_STYLES = ['standard', 'eared_dark', 'minimal_modern'] as const;
export type CasingStyle = (typeof CASING_STYLES)[number];

/** Treatment of exterior timber wall corners and log-notch overhangs (перерубы). */
export const CORNER_CAP_MODES = ['white_plank', 'exposed_timber', 'seamless_clt'] as const;
export type CornerCapMode = (typeof CORNER_CAP_MODES)[number];

/** Functional categories of wall openings. */
export const OPENING_KINDS = [
  'window',
  'panoramic',
  'door_exterior',
  'door_interior',
  'arch',
] as const;
export type OpeningKind = (typeof OPENING_KINDS)[number];

/** Glazing bar / muntin grid specification inside a window frame. */
export interface OpeningMullionSpec {
  /** Number of horizontal glazing divisions (e.g. 3 for Begonia's 3x3 grid). */
  readonly cols: number;
  /** Number of vertical glazing divisions (e.g. 3 for Begonia's 3x3 grid). */
  readonly rows: number;
  /** Optional horizontal transom bar height from sill in meters. */
  readonly transomHeight?: number;
}

/** Parametric window, panoramic vitrazh, door, or archway cut into a wall segment. */
export interface OpeningSpec {
  readonly id: string;
  readonly kind: OpeningKind;
  /**
   * Distance in meters from `wall.start` to the opening's leading edge along the wall vector.
   * The opening spans `[offsetAlongWall, offsetAlongWall + width]`.
   */
  readonly offsetAlongWall: number;
  /** Clear width of the opening in meters. */
  readonly width: number;
  /**
   * Rectangular height in meters above `sillHeight`.
   * For `trapezoid_*` and `gable_triangle`, represents the base eave/jamb height
   * unless `leftTopHeight` and `rightTopHeight` are explicitly provided.
   */
  readonly height: number;
  /** Sill height above the floor slab top elevation in meters (`0` for doors and arches). */
  readonly sillHeight: number;
  /** Top head profile; defaults to `'rectangular'`. */
  readonly topShape?: OpeningTopShape;
  /** Additional vertical rise above `height` at the highest point/apex in meters. */
  readonly topRiseHeight?: number;
  /** Exact left-jamb height above `sillHeight` in meters (for sloped trapezoid heads). */
  readonly leftTopHeight?: number;
  /** Exact right-jamb height above `sillHeight` in meters (for sloped trapezoid heads). */
  readonly rightTopHeight?: number;
  /** Optional muntin / glazing bar grid (e.g. Begonia 3x3 white muntins). */
  readonly mullions?: OpeningMullionSpec;
  /** Per-opening casing override; falls back to `blueprint.architecturalStyle.defaultCasingStyle`. */
  readonly casingStyle?: CasingStyle;
  /** Whether glass pane geometry is emitted (defaults to `true` for windows/panoramic). */
  readonly hasGlazing?: boolean;
  /** Optional door leaf swing or sliding direction hint for floorplan markers. */
  readonly swingDirection?: 'inward' | 'outward' | 'sliding';
}

/** Structural role of a wall segment. */
export const WALL_ROLES = ['exterior', 'load_bearing', 'partition'] as const;
export type WallRole = (typeof WALL_ROLES)[number];

/** Straight axis-aligned or angled wall segment between two XZ endpoints. */
export interface WallSpec {
  readonly id: string;
  readonly start: Vec2;
  readonly end: Vec2;
  readonly role: WallRole;
  /** Explicit wall thickness in meters; overrides active `WallSystemSpec.thicknessM`. */
  readonly thicknessOverride?: number;
  /** Whether timber courses project past `start` as a corner log-notch overhang (переруб). */
  readonly pererubStart?: boolean;
  /** Whether timber courses project past `end` as a corner log-notch overhang (переруб). */
  readonly pererubEnd?: boolean;
  /** When `true`, wall rises above `floor.wallHeight` and is analytically clipped by roof planes. */
  readonly extendsToRoof?: boolean;
  /** Optional absolute cap height in house-local Y meters for knee walls or clipped gables. */
  readonly maxTopY?: number;
  readonly openings: readonly OpeningSpec[];
}

/** Architectural silhouette furniture primitives placed in Dollhouse floorplan mode. */
export const FURNITURE_KINDS = [
  'sofa',
  'armchair',
  'coffee_table',
  'tv_stand',
  'dining_table',
  'kitchen_L',
  'bed_double',
  'bed_single',
  'wardrobe',
  'desk',
  'bath',
  'shower',
  'toilet',
  'vanity',
  'sauna_bench',
  'sauna_stove',
  'boiler_unit',
  'fireplace',
  'terrace_lounge',
] as const;
export type FurnitureKind = (typeof FURNITURE_KINDS)[number];

/** Positioned interior/terrace architectural furniture silhouette. */
export interface FurnitureSlotSpec {
  readonly id?: string;
  readonly kind: FurnitureKind;
  /** Center position in house-local XZ meters. */
  readonly position: Vec2;
  /** Rotation around vertical Y axis in radians. */
  readonly rotationY: number;
  /** Optional `[widthM, depthM]` footprint override. */
  readonly size?: Vec2;
}

/** Semantic room and outdoor zone categories across catalog and custom houses. */
export const ROOM_KINDS = [
  'living',
  'kitchen_living',
  'kitchen',
  'bedroom',
  'bathroom',
  'hallway',
  'vestibule',
  'boiler',
  'wardrobe',
  'terrace',
  'porch',
  'loggia',
  'sauna',
  'washroom',
  'second_light',
] as const;
export type RoomKind = (typeof ROOM_KINDS)[number];

/** Floor surface material identifiers used inside rooms and on decks. */
export const FLOOR_MATERIAL_IDS = [
  'oak_parquet',
  'ceramic_tile',
  'larch_deck',
  'cedar_slats',
  'stone',
] as const;
export type FloorMaterialId = (typeof FLOOR_MATERIAL_IDS)[number];

/** Room or exterior zone polygon with explication metadata and furniture layout. */
export interface RoomSpec {
  readonly id: string;
  readonly nameRu: string;
  readonly kind: RoomKind;
  /** Closed counter-clockwise XZ footprint polygon in house-local meters. */
  readonly polygon: readonly Vec2[];
  /** Official area in m² per architectural passport / floor plan. */
  readonly declaredAreaM2: number;
  /** Optional corrected area shown in UI (e.g. Begonia living room ~28.22 m² vs plan typo). */
  readonly displayAreaM2?: number;
  /** Marks outdoor zones (terrace, porch, loggia) excluded from heated interior area. */
  readonly isExterior?: boolean;
  /** Anchor XZ position for Troika SDF room label in floorplan mode. */
  readonly labelPosition: Vec2;
  readonly floorMaterial: FloorMaterialId;
  readonly furniture: readonly FurnitureSlotSpec[];
}

/** Inter-floor staircase specification (straight, L-shaped, or U-shaped two-flight). */
export interface StairSpec {
  readonly id: string;
  readonly kind: 'straight' | 'l_shaped' | 'u_shaped';
  /** Footprint anchor point in house-local XZ meters (entry of first flight). */
  readonly origin: Vec2;
  /** Overall stairwell width in meters. */
  readonly totalWidth: number;
  /** Overall stairwell run depth in meters. */
  readonly totalDepth: number;
  /** Single flight tread width in meters. */
  readonly flightWidth: number;
  /** Orientation around vertical Y axis in radians. */
  readonly rotationY: number;
  /** Total vertical rise from lower floor to upper floor in meters. */
  readonly riseHeight: number;
  /** Total number of risers across all flights. */
  readonly stepsCount: number;
  /** Turn direction at landing for `l_shaped` and `u_shaped` stairs. */
  readonly turnDirection?: 'left' | 'right';
  /** Normalized landing height ratio in `(0, 1)`; defaults to `0.5`. */
  readonly landingElevationRatio?: number;
}

/** Structural timber support post on porches, terraces, or loggias. */
export interface ColumnSpec {
  readonly id: string;
  /** Center position in house-local XZ meters. */
  readonly position: Vec2;
  /** Base elevation relative to floor `elevationY` in meters (defaults to `0`). */
  readonly baseY?: number;
  /** Column vertical length in meters. */
  readonly height: number;
  /** Square cross-section width in meters (typically `0.15`–`0.20`). */
  readonly sectionSize: number;
  /** Visual material role (`trim` = white on Begonia/Junko, `dark` = anthracite on Acacia). */
  readonly colorRole?: 'trim' | 'facade' | 'dark';
  /** Optional decorative diagonal knee braces near column top. */
  readonly hasDecorativeBracket?: boolean;
}

/** Guardrail or balustrade segment for porches, terraces, and second-light galleries. */
export interface RailingSpec {
  readonly id: string;
  readonly start: Vec2;
  readonly end: Vec2;
  /** Guardrail top height above floor/deck in meters (typically `0.9`–`1.0`). */
  readonly height: number;
  readonly style?: 'balusters' | 'horizontal_slats' | 'glass_minimal';
  readonly colorRole?: 'trim' | 'facade' | 'dark';
  /** Marks interior second-light gallery railings (e.g. Acacia 2nd floor). */
  readonly isInterior?: boolean;
}

/** Complete architectural description of a single story. */
export interface FloorSpec {
  readonly level: FloorLevel;
  /** Top-of-finished-floor elevation in house-local Y meters. */
  readonly elevationY: number;
  /** Nominal perimeter wall height from `elevationY` to plate line in meters. */
  readonly wallHeight: number;
  /** Structural floor/ceiling slab thickness in meters. */
  readonly slabThickness: number;
  /** Outer floor slab polygon in house-local XZ meters. */
  readonly slabPolygon: readonly Vec2[];
  /** Optional interior slab voids (e.g. Acacia's Второй свет and stairwell openings). */
  readonly voidCutouts?: readonly (readonly Vec2[])[];
  readonly walls: readonly WallSpec[];
  readonly rooms: readonly RoomSpec[];
  readonly columns: readonly ColumnSpec[];
  readonly railings: readonly RailingSpec[];
  readonly stairs: readonly StairSpec[];
}

/**
 * Single sloped roof plane defined in house-local coordinates.
 * Surface height at any XZ point `(x, z)` is:
 * `y(x, z) = ridgeOrAnchorPoint[1] - dot([x - ridgeOrAnchorPoint[0], z - ridgeOrAnchorPoint[2]], normalize(slopeDirection)) * tan(pitchDeg)`
 */
export interface RoofPlaneSpec {
  readonly id: string;
  readonly label?: string;
  /** Plan-view XZ footprint polygon including eaves and gable overhangs. */
  readonly footprintPolygon: readonly Vec2[];
  /** Reference 3D anchor point on the roof plane (typically along the ridge or wall plate). */
  readonly ridgeOrAnchorPoint: Vec3;
  /** 2D XZ vector pointing downhill from ridge toward the eave. */
  readonly slopeDirection: Vec2;
  /** Roof slope inclination in degrees. */
  readonly pitchDeg: number;
  /** Roof structural sandwich thickness in meters (defaults to `0.24`). */
  readonly thickness?: number;
  /** Rafter center-to-center spacing in meters (defaults to `0.6`). */
  readonly rafterSpacing?: number;
  /** Whether eave undersides receive finished soffit paneling. */
  readonly overhangSoffit?: boolean;
  /** Whether gable overhangs feature projecting purlins with diagonal brackets (Junko/Acacia). */
  readonly gableBrackets?: boolean;
  /**
   * Floor layer this roof belongs to during Dollhouse cutaway animation:
   * - `1`: 1-story annex roofs (e.g. Junko's rear sauna block and side terrace canopy).
   * - `2`: main upper roof assembly (default).
   */
  readonly belongsToFloorLayer?: FloorLevel;
  /** Whether eave edge includes gutter and rainwater downspout geometry. */
  readonly hasGutter?: boolean;
}

/** Exterior terrace, porch, or loggia foundation deck polygon. */
export interface TerraceFootprintSpec {
  readonly id: string;
  readonly polygon: readonly Vec2[];
  /** Top deck elevation in house-local Y meters. */
  readonly deckElevationY: number;
  /** Indicates whether the deck is sheltered by a roof canopy. */
  readonly roofed?: boolean;
}

/** Exterior stair flight leading from ground (`Y = 0`) up to a porch or terrace. */
export interface EntryStepsSpec {
  readonly id: string;
  /** Center of the step assembly at its top attachment edge in house-local XZ meters. */
  readonly origin: Vec2;
  readonly width: number;
  readonly depth: number;
  /** Outward facing rotation around vertical Y axis in radians. */
  readonly rotationY: number;
  readonly stepsCount: number;
  /** Optional top landing elevation override in meters (defaults to `foundation.heightAboveGround`). */
  readonly topElevationY?: number;
}

/** Foundation, plinth/socle, terrace decks, and entry steps specification. */
export interface FoundationSpec {
  readonly defaultType: FoundationTypeId;
  /** Plinth/socle height from ground level (`Y = 0`) to floor 1 top elevation in meters. */
  readonly heightAboveGround: number;
  /** Main heated building footprint polygon in house-local XZ meters. */
  readonly mainFootprint: readonly Vec2[];
  readonly terraceFootprints: readonly TerraceFootprintSpec[];
  readonly entrySteps: readonly EntryStepsSpec[];
}

/** First-person eye-level (~1.65 m) camera portal for WOW Feature #1. */
export interface PovPortalSpec {
  readonly id: string;
  readonly labelRu: string;
  readonly subtitleRu: string;
  readonly floor: FloorLevel;
  /** Eye-level camera coordinates in house-local meters. */
  readonly cameraPos: Vec3;
  /** Initial gaze target in house-local meters. */
  readonly lookAt: Vec3;
}

/** Summary architectural metrics for cards, smart-matching, and PDF passport export. */
export interface HouseSpecsSummary {
  readonly totalAreaM2: number;
  readonly warmAreaM2?: number;
  readonly terraceAndPorchAreaM2?: number;
  /** Main heated volume width (X axis) in meters. */
  readonly footprintWidthM: number;
  /** Main heated volume depth (Z axis) in meters. */
  readonly footprintDepthM: number;
  /** Overall bounding width including terraces/porches in meters. */
  readonly overallWidthM: number;
  /** Overall bounding depth including terraces/porches in meters. */
  readonly overallDepthM: number;
  readonly floors: FloorLevel;
  readonly bedrooms: number;
  readonly bathrooms: number;
  readonly hasSecondLight?: boolean;
  readonly hasSauna?: boolean;
  /** Formatted Russian dimension string (e.g. `10,86 × 7,79 м`). */
  readonly dimensionsLabelRu: string;
}

/** Project-specific facade detailing rules preserving 1:1 iskoni.ru recognizability. */
export interface HouseArchitecturalStyle {
  readonly cornerCapMode: CornerCapMode;
  readonly defaultCasingStyle: CasingStyle;
  readonly hasGableBrackets?: boolean;
  readonly hasChimney?: boolean;
  readonly chimneyPosition?: Vec2;
  readonly hasWhiteSoffits?: boolean;
}

/**
 * Single source of truth describing a timber/CLT house at 1:1 architectural precision.
 * Consumed by `compileHouseGeometry`, pricing BOM calculator, blueprint validator, and UI.
 */
export interface HouseBlueprint {
  readonly id: HouseId;
  readonly nameRu: string;
  readonly badgeRu?: string;
  readonly taglineRu: string;
  readonly archetypeRu: string;
  readonly sourceUrl?: string;
  readonly isCatalogProject: boolean;
  /** Official warm-contour baseline price in RUB at `insulated_gutex_200` (`1.00x`). */
  readonly baseWarmContourRub: number;
  readonly specs: HouseSpecsSummary;
  readonly defaultConfig: HouseVisualConfig;
  readonly architecturalStyle: HouseArchitecturalStyle;
  readonly foundation: FoundationSpec;
  readonly floors: readonly FloorSpec[];
  readonly roof: readonly RoofPlaneSpec[];
  readonly povPortals: readonly PovPortalSpec[];
  /** Recommended/showcase plot area in sotkas (1 sotka = 100 m²). */
  readonly plotLotSizeSotkas?: number;
}

/** Semantic material slots consumed by `compileHouseGeometry` and supplied by `HouseMaterialProvider`. */
export const HOUSE_MATERIAL_ROLES = [
  'facade_timber',
  'end_grain_timber',
  'interior_wall',
  'trim',
  'white_accent',
  'dark_eared_casing',
  'window_frame',
  'roof_cladding',
  'soffit_wood',
  'gutter_metal',
  'plinth_stone',
  'glass',
  'floor_oak',
  'floor_tile',
  'floor_deck',
  'floor_sauna',
  'section_cap',
  'furniture_wood',
  'furniture_fabric',
  'furniture_ceramic',
  'furniture_metal',
] as const;
export type HouseMaterialRole = (typeof HOUSE_MATERIAL_ROLES)[number];

/** Optional factory injected into `compileHouseGeometry` for procedural PBR & seasonal snow materials. */
export type HouseMaterialProvider = (
  role: HouseMaterialRole,
  config: HouseVisualConfig,
  blueprint: HouseBlueprint,
) => THREE.Material;

/** Options accepted by `compileHouseGeometry`. */
export interface CompileHouseOptions {
  readonly materialProvider?: HouseMaterialProvider;
  /** Initial `assemblyUniform.value` (`7.0` for assembled showcase houses, `0.0` for Plot #4). */
  readonly initialAssemblyProgress?: number;
}

/**
 * Output of `compileHouseGeometry`: hierarchically segmented Three.js groups supporting
 * Dollhouse cutaway animation, section caps, warm interior lighting, and GPU stage assembly.
 */
export interface CompiledHouseAssembly {
  /** Master parent group containing all semantic sub-groups below. */
  readonly root: THREE.Group;
  readonly foundation: THREE.Group;
  readonly floor1: THREE.Group;
  readonly floor1SectionCaps: THREE.Group;
  readonly floor2: THREE.Group;
  readonly floor2SectionCaps: THREE.Group;
  readonly gableUpperWalls: THREE.Group;
  readonly roof: THREE.Group;
  readonly interiorLights: THREE.Group;
  /** Local-space bounding box covering the entire compiled house. */
  readonly bounds: THREE.Box3;
  /** Shared GPU vertex-shader uniform driving stage-by-stage construction (`0.0` .. `7.0`). */
  readonly assemblyUniform: { value: number };
  /** Releases all GPU geometries and materials owned by this compiled assembly. */
  readonly dispose: () => void;
}
