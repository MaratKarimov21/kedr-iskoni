import { create } from 'zustand';
import { subscribeWithSelector } from 'zustand/middleware';
import {
  buildShareableUrl,
  decodeShareableConfig,
} from '../contracts';
import type {
  AtmosphereState,
  CatalogHouseId,
  CustomBuilderParams,
  FacadeColorId,
  FloorLevel,
  FoundationTypeId,
  HouseVisualConfig,
  HoveredHouseTarget,
  HoveredRoomInfo,
  MilestoneStageIndex,
  QualityTier,
  RoofColorId,
  RoofMaterialId,
  SceneMode,
  Season,
  ShareableConfigPayload,
  TimeOfDay,
  TrimColorId,
  WallSystemId,
} from '../contracts';

/** Maximum GPU assembly shader progress value (`0.0` foundation -> `7.0` finished roof). */
export const MAX_ASSEMBLY_PROGRESS = 7.0;

/** Default solar hours paired with discrete `TimeOfDay` presets. */
export const TIME_OF_DAY_DEFAULT_SUN_HOUR: Readonly<Record<TimeOfDay, number>> = {
  day: 13.5,
  evening: 17.5,
  night: 22.5,
};

/** Synchronized 3D assembly progress targets for the 4 construction/payment milestones. */
export const MILESTONE_ASSEMBLY_TARGETS: Readonly<Record<MilestoneStageIndex, number>> = {
  1: 1.2,
  2: 4.5,
  3: 7.0,
  4: 7.0,
};

/** Number of stories per catalog house (used to clamp floorplan switches safely). */
export const CATALOG_HOUSE_FLOORS: Readonly<Record<CatalogHouseId, FloorLevel>> = {
  begonia: 1,
  acacia: 2,
  junko: 2,
};

/**
 * Authentic default configurations calibrated to iskoni.ru references
 * (`insulated_gutex_200` = `1.00x` exact official baseline price).
 */
export const DEFAULT_HOUSE_CONFIGS: Readonly<Record<CatalogHouseId, HouseVisualConfig>> = {
  begonia: {
    wallSystem: 'insulated_gutex_200',
    facadeColor: 'golden_honey',
    roofColor: 'ral_7024_graphite',
    trimColor: 'chocolate_ears',
    roofMaterial: 'metal_tile',
    foundationType: 'pile_grillage',
  },
  acacia: {
    wallSystem: 'insulated_gutex_200',
    facadeColor: 'cognac_cedar',
    roofColor: 'ral_7024_graphite',
    trimColor: 'graphite_ral7016',
    roofMaterial: 'metal_tile',
    foundationType: 'pile_grillage',
  },
  junko: {
    wallSystem: 'insulated_gutex_200',
    facadeColor: 'golden_honey',
    roofColor: 'ral_7024_graphite',
    trimColor: 'white_ral9003',
    roofMaterial: 'metal_tile',
    foundationType: 'pile_grillage',
  },
};

/** Default parametric configuration for Plot #4 («Ваш будущий дом»). */
export const DEFAULT_CUSTOM_BUILDER_PARAMS: Readonly<CustomBuilderParams> = {
  foundationType: 'pile_grillage',
  floors: 2,
  targetAreaM2: 120,
  roomsCount: 4,
  includeSauna: false,
  includeSecondLight: true,
  includeTerrace: true,
  wallSystem: 'insulated_gutex_200',
  roofStyle: 'gable',
  roofMaterial: 'metal_tile',
  facadeColor: 'cognac_cedar',
  roofColor: 'ral_7024_graphite',
  trimColor: 'graphite_ral7016',
  plotSotkas: 10,
  snappedCatalogId: null,
};

/** Structural presets applied when snapping Plot #4 to a catalog project via Smart-Match. */
const CATALOG_SNAP_PRESETS: Readonly<
  Record<
    CatalogHouseId,
    Pick<
      CustomBuilderParams,
      | 'floors'
      | 'targetAreaM2'
      | 'roomsCount'
      | 'includeSauna'
      | 'includeSecondLight'
      | 'includeTerrace'
      | 'roofStyle'
    >
  >
> = {
  begonia: {
    floors: 1,
    targetAreaM2: 76,
    roomsCount: 2,
    includeSauna: false,
    includeSecondLight: false,
    includeTerrace: true,
    roofStyle: 'gable',
  },
  acacia: {
    floors: 2,
    targetAreaM2: 119,
    roomsCount: 3,
    includeSauna: false,
    includeSecondLight: true,
    includeTerrace: true,
    roofStyle: 'gable',
  },
  junko: {
    floors: 2,
    targetAreaM2: 180,
    roomsCount: 4,
    includeSauna: true,
    includeSecondLight: false,
    includeTerrace: true,
    roofStyle: 'gable',
  },
};

/** Reactive application state shared across 3D scene, camera rig, and editorial HUD. */
export interface SceneState extends AtmosphereState {
  // Navigation
  readonly mode: SceneMode;
  readonly selectedHouseId: CatalogHouseId | null;
  readonly activeFloorView: FloorLevel;
  readonly activePovPortalId: string | null;
  readonly previousModeBeforePov: SceneMode | null;
  readonly hoveredHouseId: HoveredHouseTarget;
  readonly hoveredRoom: HoveredRoomInfo | null;

  // Showcase house configurations (Plots #1–#3)
  readonly houseConfigs: Readonly<Record<CatalogHouseId, HouseVisualConfig>>;

  // WOW features & sales tools
  readonly thermalXrayOpen: boolean;
  readonly compareWallSystem: WallSystemId | null;
  readonly activeMilestoneStage: MilestoneStageIndex;
  readonly passportModalOpen: boolean;
  readonly capturedSnapshotDataUrl: string | null;
  readonly soundEnabled: boolean;

  // Plot #4 custom house builder
  readonly customParams: CustomBuilderParams;
  readonly assemblyProgress: number;
  readonly isAssembling: boolean;
  readonly assemblyPlaybackTarget: number;

  // Performance governor
  readonly qualityTier: QualityTier;
  readonly fpsEstimate: number;
}

/** Mutators and domain actions exposed by `useSceneStore`. */
export interface SceneActions {
  // Navigation
  enterStreetOverview: () => void;
  selectShowcaseHouse: (houseId: CatalogHouseId) => void;
  openFloorplan: (houseId?: CatalogHouseId, floor?: FloorLevel) => void;
  setFloorLevel: (floor: FloorLevel) => void;
  enterPovPortal: (portalId: string, floor?: FloorLevel) => void;
  exitPovPortal: () => void;
  enterCustomBuilder: () => void;
  toggleCustomBuilderFloorplan: () => void;
  setHoveredHouseId: (houseId: HoveredHouseTarget) => void;
  setHoveredRoom: (room: HoveredRoomInfo | null) => void;

  // Showcase house configurator
  updateHouseConfig: (houseId: CatalogHouseId, patch: Partial<HouseVisualConfig>) => void;
  setHouseWallSystem: (houseId: CatalogHouseId, wallSystem: WallSystemId) => void;
  setHouseFacadeColor: (houseId: CatalogHouseId, facadeColor: FacadeColorId) => void;
  setHouseRoofColor: (houseId: CatalogHouseId, roofColor: RoofColorId) => void;
  setHouseTrimColor: (houseId: CatalogHouseId, trimColor: TrimColorId) => void;
  setHouseRoofMaterial: (houseId: CatalogHouseId, roofMaterial: RoofMaterialId) => void;
  setHouseFoundationType: (houseId: CatalogHouseId, foundationType: FoundationTypeId) => void;
  resetHouseConfig: (houseId: CatalogHouseId) => void;

  // WOW modes
  setThermalXrayOpen: (open: boolean) => void;
  toggleThermalXray: () => void;
  setCompareWallSystem: (wallSystem: WallSystemId | null) => void;
  setActiveMilestoneStage: (stage: MilestoneStageIndex) => void;
  setPassportModalOpen: (open: boolean) => void;
  setCapturedSnapshotDataUrl: (dataUrl: string | null) => void;
  setSoundEnabled: (enabled: boolean) => void;
  toggleSound: () => void;

  // Atmosphere & solar insolation compass
  setSeason: (season: Season) => void;
  setTimeOfDay: (timeOfDay: TimeOfDay) => void;
  setSunHour: (sunHour: number) => void;
  setCompassAzimuth: (azimuthDeg: number) => void;
  toggleSunCompass: (open?: boolean) => void;
  setPrecipitationEnabled: (enabled: boolean) => void;

  // Custom Plot #4 builder
  updateCustomParams: (patch: Partial<CustomBuilderParams>) => void;
  snapToCatalogProject: (catalogId: CatalogHouseId | null) => void;
  replayAssembly: (fromProgress?: number) => void;
  scrubAssemblyToMilestone: (stage: MilestoneStageIndex) => void;
  setAssemblyProgress: (progress: number, isAssembling?: boolean) => void;

  // Performance governor
  setQualityTier: (tier: QualityTier) => void;
  setFpsEstimate: (fps: number) => void;

  // Shareable URL codec integration
  hydrateFromUrlHash: (hashOrUrl?: string) => boolean;
  getShareableUrl: (baseUrl?: string) => string;
}

export type SceneStore = SceneState & SceneActions;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function normalizeAzimuth(degrees: number): number {
  if (!Number.isFinite(degrees)) {
    return 0;
  }
  const mod = degrees % 360;
  return mod < 0 ? mod + 360 : mod;
}

function deriveTimeOfDayFromSunHour(sunHour: number): TimeOfDay {
  if (sunHour >= 7 && sunHour < 16.5) {
    return 'day';
  }
  if ((sunHour >= 16.5 && sunHour < 20) || (sunHour >= 5 && sunHour < 7)) {
    return 'evening';
  }
  return 'night';
}

function isCustomBuilderMode(mode: SceneMode): boolean {
  return (
    mode === 'CUSTOM_PLOT_BUILDER' ||
    mode === 'CUSTOM_PLOT_FLOORPLAN_F1' ||
    mode === 'CUSTOM_PLOT_FLOORPLAN_F2'
  );
}

function createInitialHouseConfigs(): Record<CatalogHouseId, HouseVisualConfig> {
  return {
    begonia: { ...DEFAULT_HOUSE_CONFIGS.begonia },
    acacia: { ...DEFAULT_HOUSE_CONFIGS.acacia },
    junko: { ...DEFAULT_HOUSE_CONFIGS.junko },
  };
}

function hasStructuralCustomChange(patch: Partial<CustomBuilderParams>): boolean {
  return (
    patch.floors !== undefined ||
    patch.targetAreaM2 !== undefined ||
    patch.roomsCount !== undefined ||
    patch.includeSauna !== undefined ||
    patch.includeSecondLight !== undefined ||
    patch.includeTerrace !== undefined ||
    patch.roofStyle !== undefined
  );
}

function createInitialState(): SceneState {
  return {
    // Navigation
    mode: 'STREET_OVERVIEW',
    selectedHouseId: null,
    activeFloorView: 1,
    activePovPortalId: null,
    previousModeBeforePov: null,
    hoveredHouseId: null,
    hoveredRoom: null,

    // Showcase house configurations
    houseConfigs: createInitialHouseConfigs(),

    // WOW modes
    thermalXrayOpen: false,
    compareWallSystem: null,
    activeMilestoneStage: 3,
    passportModalOpen: false,
    capturedSnapshotDataUrl: null,
    soundEnabled: false,

    // Atmosphere (default: Siberian winter Blue Hour ~17:30)
    season: 'winter',
    timeOfDay: 'evening',
    sunHour: TIME_OF_DAY_DEFAULT_SUN_HOUR.evening,
    compassAzimuthDeg: 25,
    sunCompassOpen: false,
    precipitationEnabled: true,

    // Plot #4 custom builder
    customParams: { ...DEFAULT_CUSTOM_BUILDER_PARAMS },
    assemblyProgress: 0,
    isAssembling: false,
    assemblyPlaybackTarget: MAX_ASSEMBLY_PROGRESS,

    // Quality governor
    qualityTier: 'high',
    fpsEstimate: 60,
  };
}

/**
 * Unified Zustand v5 scene store with `subscribeWithSelector` so R3F `useFrame` loops
 * can subscribe imperatively to 3D uniforms without triggering React re-renders.
 */
export const useSceneStore = create<SceneStore>()(
  subscribeWithSelector((set, get) => ({
    ...createInitialState(),

    // -------------------------------------------------------------------------
    // Navigation
    // -------------------------------------------------------------------------
    enterStreetOverview: () =>
      set({
        mode: 'STREET_OVERVIEW',
        selectedHouseId: null,
        activePovPortalId: null,
        previousModeBeforePov: null,
        hoveredRoom: null,
        thermalXrayOpen: false,
        compareWallSystem: null,
        sunCompassOpen: false,
      }),

    selectShowcaseHouse: (houseId) =>
      set({
        mode: 'HOUSE_EXTERIOR',
        selectedHouseId: houseId,
        activeFloorView: CATALOG_HOUSE_FLOORS[houseId],
        activePovPortalId: null,
        previousModeBeforePov: null,
        hoveredRoom: null,
      }),

    openFloorplan: (houseId, floor) =>
      set((state) => {
        if (!houseId && isCustomBuilderMode(state.mode)) {
          const maxFloor = state.customParams.floors;
          const nextFloor: FloorLevel = floor && floor <= maxFloor ? floor : maxFloor;
          return {
            mode: nextFloor === 2 ? 'CUSTOM_PLOT_FLOORPLAN_F2' : 'CUSTOM_PLOT_FLOORPLAN_F1',
            activeFloorView: nextFloor,
            activePovPortalId: null,
            hoveredRoom: null,
          };
        }

        const targetHouseId: CatalogHouseId = houseId ?? state.selectedHouseId ?? 'acacia';
        const maxFloor = CATALOG_HOUSE_FLOORS[targetHouseId];
        const nextFloor: FloorLevel = floor ? (floor <= maxFloor ? floor : maxFloor) : maxFloor;

        return {
          mode: nextFloor === 2 ? 'HOUSE_FLOORPLAN_F2' : 'HOUSE_FLOORPLAN_F1',
          selectedHouseId: targetHouseId,
          activeFloorView: nextFloor,
          activePovPortalId: null,
          previousModeBeforePov: null,
          hoveredRoom: null,
        };
      }),

    setFloorLevel: (floor) =>
      set((state) => {
        if (isCustomBuilderMode(state.mode)) {
          const clampedFloor: FloorLevel = state.customParams.floors === 1 ? 1 : floor;
          const nextMode: SceneMode =
            state.mode === 'CUSTOM_PLOT_FLOORPLAN_F1' || state.mode === 'CUSTOM_PLOT_FLOORPLAN_F2'
              ? clampedFloor === 2
                ? 'CUSTOM_PLOT_FLOORPLAN_F2'
                : 'CUSTOM_PLOT_FLOORPLAN_F1'
              : state.mode;
          return {
            activeFloorView: clampedFloor,
            mode: nextMode,
            hoveredRoom: null,
          };
        }

        const maxFloor: FloorLevel = state.selectedHouseId
          ? CATALOG_HOUSE_FLOORS[state.selectedHouseId]
          : 2;
        const clampedFloor: FloorLevel = floor <= maxFloor ? floor : maxFloor;
        const nextMode: SceneMode =
          state.mode === 'HOUSE_FLOORPLAN_F1' || state.mode === 'HOUSE_FLOORPLAN_F2'
            ? clampedFloor === 2
              ? 'HOUSE_FLOORPLAN_F2'
              : 'HOUSE_FLOORPLAN_F1'
            : state.mode;

        return {
          activeFloorView: clampedFloor,
          mode: nextMode,
          hoveredRoom: null,
        };
      }),

    enterPovPortal: (portalId, floor) =>
      set((state) => ({
        mode: 'HOUSE_POV',
        previousModeBeforePov:
          state.mode === 'HOUSE_POV' ? state.previousModeBeforePov : state.mode,
        activePovPortalId: portalId,
        activeFloorView: floor ?? state.activeFloorView,
        hoveredRoom: null,
      })),

    exitPovPortal: () =>
      set((state) => {
        const fallbackMode: SceneMode = state.selectedHouseId
          ? 'HOUSE_EXTERIOR'
          : 'STREET_OVERVIEW';
        const restoredMode =
          state.previousModeBeforePov && state.previousModeBeforePov !== 'HOUSE_POV'
            ? state.previousModeBeforePov
            : fallbackMode;
        return {
          mode: restoredMode,
          activePovPortalId: null,
          previousModeBeforePov: null,
        };
      }),

    enterCustomBuilder: () =>
      set((state) => {
        const target = MILESTONE_ASSEMBLY_TARGETS[state.activeMilestoneStage];
        const shouldAutoAssemble = state.assemblyProgress < 0.05;
        return {
          mode: 'CUSTOM_PLOT_BUILDER',
          selectedHouseId: null,
          activeFloorView: state.customParams.floors,
          activePovPortalId: null,
          previousModeBeforePov: null,
          hoveredRoom: null,
          assemblyPlaybackTarget: target,
          isAssembling: shouldAutoAssemble ? true : state.isAssembling,
        };
      }),

    toggleCustomBuilderFloorplan: () =>
      set((state) => {
        if (
          state.mode === 'CUSTOM_PLOT_FLOORPLAN_F1' ||
          state.mode === 'CUSTOM_PLOT_FLOORPLAN_F2'
        ) {
          return {
            mode: 'CUSTOM_PLOT_BUILDER',
            hoveredRoom: null,
          };
        }

        const topFloor: FloorLevel = state.customParams.floors;
        return {
          mode: topFloor === 2 ? 'CUSTOM_PLOT_FLOORPLAN_F2' : 'CUSTOM_PLOT_FLOORPLAN_F1',
          selectedHouseId: null,
          activeFloorView: topFloor,
          activePovPortalId: null,
          hoveredRoom: null,
        };
      }),

    setHoveredHouseId: (houseId) => set({ hoveredHouseId: houseId }),
    setHoveredRoom: (room) => set({ hoveredRoom: room }),

    // -------------------------------------------------------------------------
    // Showcase house configurator
    // -------------------------------------------------------------------------
    updateHouseConfig: (houseId, patch) =>
      set((state) => ({
        houseConfigs: {
          ...state.houseConfigs,
          [houseId]: {
            ...state.houseConfigs[houseId],
            ...patch,
          },
        },
      })),

    setHouseWallSystem: (houseId, wallSystem) =>
      get().updateHouseConfig(houseId, { wallSystem }),

    setHouseFacadeColor: (houseId, facadeColor) =>
      get().updateHouseConfig(houseId, { facadeColor }),

    setHouseRoofColor: (houseId, roofColor) =>
      get().updateHouseConfig(houseId, { roofColor }),

    setHouseTrimColor: (houseId, trimColor) =>
      get().updateHouseConfig(houseId, { trimColor }),

    setHouseRoofMaterial: (houseId, roofMaterial) =>
      get().updateHouseConfig(houseId, { roofMaterial }),

    setHouseFoundationType: (houseId, foundationType) =>
      get().updateHouseConfig(houseId, { foundationType }),

    resetHouseConfig: (houseId) =>
      set((state) => ({
        houseConfigs: {
          ...state.houseConfigs,
          [houseId]: { ...DEFAULT_HOUSE_CONFIGS[houseId] },
        },
      })),

    // -------------------------------------------------------------------------
    // WOW modes & tools
    // -------------------------------------------------------------------------
    setThermalXrayOpen: (open) => set({ thermalXrayOpen: open }),
    toggleThermalXray: () => set((state) => ({ thermalXrayOpen: !state.thermalXrayOpen })),
    setCompareWallSystem: (wallSystem) => set({ compareWallSystem: wallSystem }),

    setActiveMilestoneStage: (stage) =>
      set((state) => {
        const target = MILESTONE_ASSEMBLY_TARGETS[stage];
        if (isCustomBuilderMode(state.mode)) {
          return {
            activeMilestoneStage: stage,
            assemblyPlaybackTarget: target,
            isAssembling: true,
          };
        }
        return {
          activeMilestoneStage: stage,
          assemblyPlaybackTarget: target,
        };
      }),

    setPassportModalOpen: (open) => set({ passportModalOpen: open }),
    setCapturedSnapshotDataUrl: (dataUrl) => set({ capturedSnapshotDataUrl: dataUrl }),
    setSoundEnabled: (enabled) => set({ soundEnabled: enabled }),
    toggleSound: () => set((state) => ({ soundEnabled: !state.soundEnabled })),

    // -------------------------------------------------------------------------
    // Atmosphere & solar insolation compass
    // -------------------------------------------------------------------------
    setSeason: (season) => set({ season }),

    setTimeOfDay: (timeOfDay) =>
      set({
        timeOfDay,
        sunHour: TIME_OF_DAY_DEFAULT_SUN_HOUR[timeOfDay],
      }),

    setSunHour: (sunHour) => {
      const clampedHour = clamp(Number.isFinite(sunHour) ? sunHour : 17.5, 0, 24);
      set({
        sunHour: clampedHour,
        timeOfDay: deriveTimeOfDayFromSunHour(clampedHour),
      });
    },

    setCompassAzimuth: (azimuthDeg) =>
      set({
        compassAzimuthDeg: normalizeAzimuth(azimuthDeg),
      }),

    toggleSunCompass: (open) =>
      set((state) => ({
        sunCompassOpen: open !== undefined ? open : !state.sunCompassOpen,
      })),

    setPrecipitationEnabled: (enabled) => set({ precipitationEnabled: enabled }),

    // -------------------------------------------------------------------------
    // Custom Plot #4 builder
    // -------------------------------------------------------------------------
    updateCustomParams: (patch) =>
      set((state) => {
        const merged: CustomBuilderParams = {
          ...state.customParams,
          ...patch,
          snappedCatalogId:
            patch.snappedCatalogId !== undefined
              ? patch.snappedCatalogId
              : hasStructuralCustomChange(patch)
                ? null
                : state.customParams.snappedCatalogId,
        };

        const normalized: CustomBuilderParams =
          merged.floors === 1 && merged.includeSecondLight
            ? { ...merged, includeSecondLight: false }
            : merged;

        const nextMode: SceneMode =
          state.mode === 'CUSTOM_PLOT_FLOORPLAN_F2' && normalized.floors === 1
            ? 'CUSTOM_PLOT_FLOORPLAN_F1'
            : state.mode;

        const nextFloorView: FloorLevel =
          isCustomBuilderMode(state.mode) && normalized.floors === 1 ? 1 : state.activeFloorView;

        return {
          customParams: normalized,
          mode: nextMode,
          activeFloorView: nextFloorView,
        };
      }),

    snapToCatalogProject: (catalogId) =>
      set((state) => {
        if (catalogId === null) {
          return {
            customParams: {
              ...state.customParams,
              snappedCatalogId: null,
            },
          };
        }

        const preset = CATALOG_SNAP_PRESETS[catalogId];
        const nextCustomParams: CustomBuilderParams = {
          ...state.customParams,
          ...preset,
          snappedCatalogId: catalogId,
        };
        const target = MILESTONE_ASSEMBLY_TARGETS[state.activeMilestoneStage];
        const nextMode: SceneMode =
          state.mode === 'CUSTOM_PLOT_FLOORPLAN_F2' && preset.floors === 1
            ? 'CUSTOM_PLOT_FLOORPLAN_F1'
            : state.mode;

        return {
          customParams: nextCustomParams,
          mode: nextMode,
          activeFloorView:
            isCustomBuilderMode(state.mode) ? preset.floors : state.activeFloorView,
          assemblyProgress: Math.min(state.assemblyProgress, 1.2),
          assemblyPlaybackTarget: target,
          isAssembling: true,
        };
      }),

    replayAssembly: (fromProgress = 0) =>
      set((state) => ({
        assemblyProgress: clamp(fromProgress, 0, MAX_ASSEMBLY_PROGRESS),
        assemblyPlaybackTarget: MILESTONE_ASSEMBLY_TARGETS[state.activeMilestoneStage],
        isAssembling: true,
      })),

    scrubAssemblyToMilestone: (stage) =>
      set({
        activeMilestoneStage: stage,
        assemblyPlaybackTarget: MILESTONE_ASSEMBLY_TARGETS[stage],
        isAssembling: true,
      }),

    setAssemblyProgress: (progress, isAssembling) =>
      set((state) => {
        const clamped = clamp(progress, 0, MAX_ASSEMBLY_PROGRESS);
        const stillAssembling =
          isAssembling !== undefined
            ? isAssembling
            : Math.abs(clamped - state.assemblyPlaybackTarget) > 0.001;
        return {
          assemblyProgress: clamped,
          isAssembling: stillAssembling,
        };
      }),

    // -------------------------------------------------------------------------
    // Performance governor
    // -------------------------------------------------------------------------
    setQualityTier: (qualityTier) => set({ qualityTier }),

    setFpsEstimate: (fps) =>
      set({
        fpsEstimate: clamp(Math.round(Number.isFinite(fps) ? fps : 60), 1, 240),
      }),

    // -------------------------------------------------------------------------
    // Shareable URL hash hydration & export
    // -------------------------------------------------------------------------
    hydrateFromUrlHash: (hashOrUrl) => {
      const source =
        hashOrUrl ??
        (typeof globalThis.window !== 'undefined' ? globalThis.window.location.hash : '');
      const decoded = decodeShareableConfig(source);
      if (!decoded) {
        return false;
      }

      set((state) => {
        const nextHouseConfigs: Record<CatalogHouseId, HouseVisualConfig> = {
          begonia: {
            ...state.houseConfigs.begonia,
            ...(decoded.houseConfigs?.begonia ?? {}),
          },
          acacia: {
            ...state.houseConfigs.acacia,
            ...(decoded.houseConfigs?.acacia ?? {}),
          },
          junko: {
            ...state.houseConfigs.junko,
            ...(decoded.houseConfigs?.junko ?? {}),
          },
        };

        const nextSelectedHouseId =
          decoded.selectedHouseId !== undefined ? decoded.selectedHouseId : state.selectedHouseId;

        if (decoded.houseConfig && nextSelectedHouseId) {
          nextHouseConfigs[nextSelectedHouseId] = {
            ...nextHouseConfigs[nextSelectedHouseId],
            ...decoded.houseConfig,
          };
        }

        const mergedCustomParams: CustomBuilderParams = decoded.customParams
          ? {
              ...state.customParams,
              ...decoded.customParams,
            }
          : state.customParams;
        const nextCustomParams: CustomBuilderParams =
          mergedCustomParams.floors === 1 && mergedCustomParams.includeSecondLight
            ? { ...mergedCustomParams, includeSecondLight: false }
            : mergedCustomParams;

        const nextMilestoneStage: MilestoneStageIndex =
          decoded.activeMilestoneStage ?? state.activeMilestoneStage;
        const nextTarget = MILESTONE_ASSEMBLY_TARGETS[nextMilestoneStage];

        let nextTimeOfDay: TimeOfDay = decoded.timeOfDay ?? state.timeOfDay;
        let nextSunHour: number = state.sunHour;
        if (decoded.sunHour !== undefined) {
          nextSunHour = clamp(decoded.sunHour, 0, 24);
          if (decoded.timeOfDay === undefined) {
            nextTimeOfDay = deriveTimeOfDayFromSunHour(nextSunHour);
          }
        } else if (decoded.timeOfDay !== undefined) {
          nextSunHour = TIME_OF_DAY_DEFAULT_SUN_HOUR[decoded.timeOfDay];
        }

        let nextMode: SceneMode = decoded.mode ?? state.mode;
        if (
          (nextMode === 'HOUSE_EXTERIOR' ||
            nextMode === 'HOUSE_FLOORPLAN_F1' ||
            nextMode === 'HOUSE_FLOORPLAN_F2' ||
            nextMode === 'HOUSE_POV') &&
          !nextSelectedHouseId
        ) {
          nextMode = 'STREET_OVERVIEW';
        }

        let nextFloorView: FloorLevel = decoded.activeFloorView ?? state.activeFloorView;
        if (nextSelectedHouseId && CATALOG_HOUSE_FLOORS[nextSelectedHouseId] === 1) {
          nextFloorView = 1;
          if (nextMode === 'HOUSE_FLOORPLAN_F2') {
            nextMode = 'HOUSE_FLOORPLAN_F1';
          }
        }
        if (isCustomBuilderMode(nextMode) && nextCustomParams.floors === 1) {
          nextFloorView = 1;
          if (nextMode === 'CUSTOM_PLOT_FLOORPLAN_F2') {
            nextMode = 'CUSTOM_PLOT_FLOORPLAN_F1';
          }
        }

        const landingInCustom = isCustomBuilderMode(nextMode);

        return {
          mode: nextMode,
          selectedHouseId: landingInCustom ? null : nextSelectedHouseId,
          activeFloorView: nextFloorView,
          activePovPortalId:
            nextMode === 'HOUSE_POV' ? (decoded.activePovPortalId ?? null) : null,
          previousModeBeforePov: null,
          houseConfigs: nextHouseConfigs,
          customParams: nextCustomParams,
          season: decoded.season ?? state.season,
          timeOfDay: nextTimeOfDay,
          sunHour: nextSunHour,
          compassAzimuthDeg:
            decoded.compassAzimuthDeg !== undefined
              ? normalizeAzimuth(decoded.compassAzimuthDeg)
              : state.compassAzimuthDeg,
          activeMilestoneStage: nextMilestoneStage,
          assemblyProgress: landingInCustom ? nextTarget : state.assemblyProgress,
          assemblyPlaybackTarget: nextTarget,
          isAssembling: false,
          passportModalOpen: false,
          thermalXrayOpen: false,
        };
      });

      return true;
    },

    getShareableUrl: (baseUrl) => {
      const state = get();
      const payload: ShareableConfigPayload = {
        v: 1,
        mode: state.mode,
        selectedHouseId: state.selectedHouseId,
        activeFloorView: state.activeFloorView,
        season: state.season,
        timeOfDay: state.timeOfDay,
        sunHour: Number(state.sunHour.toFixed(2)),
        compassAzimuthDeg: Math.round(state.compassAzimuthDeg),
        activeMilestoneStage: state.activeMilestoneStage,
      };

      if (state.mode === 'HOUSE_POV' && state.activePovPortalId) {
        payload.activePovPortalId = state.activePovPortalId;
      }

      if (state.selectedHouseId) {
        payload.houseConfig = state.houseConfigs[state.selectedHouseId];
      } else if (isCustomBuilderMode(state.mode)) {
        payload.customParams = state.customParams;
      } else {
        payload.houseConfigs = {
          begonia: state.houseConfigs.begonia,
          acacia: state.houseConfigs.acacia,
          junko: state.houseConfigs.junko,
        };
      }

      return buildShareableUrl(payload, baseUrl);
    },
  })),
);
