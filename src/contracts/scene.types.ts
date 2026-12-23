import type { CatalogHouseId, FloorLevel, HouseId, Vec2, Vec3 } from './blueprint.types';

/** Finite-state machine modes governing camera choreography, cutaway state, and HUD layout. */
export const SCENE_MODES = [
  'STREET_OVERVIEW',
  'HOUSE_EXTERIOR',
  'HOUSE_FLOORPLAN_F2',
  'HOUSE_FLOORPLAN_F1',
  'HOUSE_POV',
  'CUSTOM_PLOT_BUILDER',
  'CUSTOM_PLOT_FLOORPLAN_F2',
  'CUSTOM_PLOT_FLOORPLAN_F1',
] as const;
export type SceneMode = (typeof SCENE_MODES)[number];

/** Four seasons supported by the unified seasonal shader (`uSnowAmount`, foliage, wetness). */
export const SEASONS = ['winter', 'spring', 'summer', 'autumn'] as const;
export type Season = (typeof SEASONS)[number];

/** Discrete lighting moods synced with `sunHour`. */
export const TIMES_OF_DAY = ['day', 'evening', 'night'] as const;
export type TimeOfDay = (typeof TIMES_OF_DAY)[number];

/** Adaptive WebGL quality tiers controlled by the performance governor. */
export const QUALITY_TIERS = ['low', 'medium', 'high'] as const;
export type QualityTier = (typeof QUALITY_TIERS)[number];

/** Environmental lighting, solar insolation compass, and weather state. */
export interface AtmosphereState {
  readonly season: Season;
  readonly timeOfDay: TimeOfDay;
  /** Solar clock hour in `[0, 24]` (e.g. `13.5` day, `17.5` winter blue hour, `22.5` night). */
  readonly sunHour: number;
  /** Compass North orientation rotation in degrees `[0, 360)` for WOW Feature #3. */
  readonly compassAzimuthDeg: number;
  /** Whether the interactive 3D/HUD solar insolation compass ring is active. */
  readonly sunCompassOpen: boolean;
  /** Toggles GPU snowfall (winter) or falling autumn leaves. */
  readonly precipitationEnabled: boolean;
}

/** Spatial placement and storytelling descriptor for each of the 4 street plots. */
export interface PlotDescriptor {
  readonly plotNumber: 1 | 2 | 3 | 4;
  readonly houseId: HouseId;
  /** World-space origin of the house plot in meters. */
  readonly position: Vec3;
  /** World-space yaw rotation in radians. */
  readonly rotationY: number;
  /** Lot dimensions `[widthM, depthM]` in meters. */
  readonly lotSize: Vec2;
  /** Narrative title shown in the street navigator (e.g. «Уютный скандинавский ретрит»). */
  readonly storyTitleRu: string;
}

/** Interactive hover payload emitted when pointer moves over a room polygon in floorplan mode. */
export interface HoveredRoomInfo {
  readonly houseId: string;
  readonly roomId: string;
  readonly nameRu: string;
  readonly areaM2: number;
  readonly floor: FloorLevel;
}

/** Convenient narrowed plot house identifier alias for showcase interactions. */
export type HoveredHouseTarget = CatalogHouseId | 'custom' | null;
