import * as THREE from 'three';
import type {
  CatalogHouseId,
  CustomBuilderParams,
  FloorLevel,
  HouseBlueprint,
  PlotDescriptor,
  PovPortalSpec,
  SceneMode,
  Vec3,
} from '../../contracts';
import { getCatalogBlueprint } from '../../domain/blueprints';
import { generateCustomBlueprint } from '../../domain/custom-generator';
import { STREET_PLOTS } from '../environment';

/** Standard architectural exterior & village overview vertical field of view (degrees). */
export const EXTERIOR_FOV_DEG = 40;

/** Near-orthographic Dollhouse floorplan vertical field of view (degrees) for zero wall distortion. */
export const FLOORPLAN_FOV_DEG = 19;

/** Natural human vision vertical field of view (degrees) for 1.65m eye-level POV portals. */
export const POV_FOV_DEG = 52;

/** Cached `tan(20°)` reference used in Dolly-Zoom distance compensation `d = baseDist * (tan(20°) / tan(fov/2))`. */
export const TAN_HALF_EXTERIOR_FOV = Math.tan(THREE.MathUtils.degToRad(EXTERIOR_FOV_DEG * 0.5));

/** Top-down floorplan polar tilt (`~17.2°` from vertical zenith) preserving 1:1 plan orientation & wall depth. */
export const FLOORPLAN_POLAR_ANGLE_RAD = 0.3;

/** Maximum pointer parallax offset in meters (`±0.6m` horizontal) in `STREET_OVERVIEW`. */
export const STREET_PARALLAX_MAX_X_M = 0.6;
export const STREET_PARALLAX_MAX_Y_M = 0.36;

export interface CameraPresetSpec {
  readonly position: Vec3;
  readonly target: Vec3;
  readonly fov: number;
  readonly smoothTime: number;
  readonly minPolarAngle: number;
  readonly maxPolarAngle: number;
  readonly minAzimuthAngle: number;
  readonly maxAzimuthAngle: number;
  readonly minDistance: number;
  readonly maxDistance: number;
  /** Enables synchronized Vertigo/Dolly-Zoom distance compensation as `camera.fov` morphs. */
  readonly enableDollyZoom: boolean;
  /** Equivalent framing distance at `40°` FOV (`d = dollyBaseDist * (tan(20°) / tan(fov/2))`). */
  readonly dollyBaseDist: number;
  /** Enables subtle mouse pointer focal parallax when user is not dragging. */
  readonly enableStreetParallax: boolean;
  readonly dollySpeed: number;
  readonly truckSpeed: number;
  readonly azimuthRotateSpeed: number;
  readonly polarRotateSpeed: number;
}

export interface CameraViewportSize {
  readonly width: number;
  readonly height: number;
}

export interface CameraPresetInput {
  readonly mode: SceneMode;
  readonly selectedHouseId: CatalogHouseId | null;
  readonly activeFloorView: FloorLevel;
  readonly activePovPortalId: string | null;
  readonly customParams: CustomBuilderParams;
  readonly viewport?: CameraViewportSize;
}

/** Detects portrait / narrow mobile screens where framing needs wider distance & upper-62% elevation. */
export function isPortraitMobileViewport(viewport?: CameraViewportSize): boolean {
  if (!viewport || viewport.width <= 0 || viewport.height <= 0) {
    return false;
  }
  return viewport.width < 768 || viewport.width / viewport.height < 0.88;
}

/** Signed HUD inset in CSS pixels. Landscape phones dock the project
 * selector on the left and the house inspector on the right. */
export function panelInset(mode: SceneMode, { width, height }: CameraViewportSize): number {
  if (mode === 'HOUSE_POV') return 0;
  if (width >= 1024) return mode === 'STREET_OVERVIEW' ? 0 : 376;
  if (width >= 520 && height <= 500) return mode === 'STREET_OVERVIEW' ? -366 : 354;
  return 0;
}

// Keep the full plan, including projecting entrance steps, between the
// top controls and price strip. In landscape the side sheet uses no height.
function planMargins({width, height}: CameraViewportSize): [number, number] {
  if (width >= 1024) return [76, 128];
  if (width >= 520 && height <= 500) return [56, 12];
  return [width < 640 ? 118 : 88, 212];
}

export function verticalInset(mode: SceneMode, size: CameraViewportSize): number {
  if (mode.includes('FLOORPLAN')) {
    const [top, bottom] = planMargins(size);
    return (bottom - top) / 2;
  }
  return panelInset(mode, size) && size.width < 1024 ? -22 : 0;
}

/** Fit the short axis on phones. A wide vertical field of view lets us orbit
 * close to the selected plot instead of flying behind the neighbouring house. */
function frameViewport(preset: CameraPresetSpec, input: CameraPresetInput): CameraPresetSpec {
  const { mode, viewport, selectedHouseId } = input;
  if (!viewport?.width || !viewport.height || mode === 'HOUSE_POV') return preset;
  const aspect = viewport.width / viewport.height;
  const portrait = aspect < 0.94;
  const isPlan = mode.includes('FLOORPLAN');
  const street = mode === 'STREET_OVERVIEW';
  if (portrait && street) {
    // Look down the street so the plots stack along the long axis.
    const target: Vec3 = [6, -3.6, -17.5];
    const position: Vec3 = [54, 25, 10];
    const fov = THREE.MathUtils.radToDeg(2 * Math.atan(0.36 / aspect));
    return { ...preset, position, target, fov, enableStreetParallax: false };
  }

  const dx = preset.position[0] - preset.target[0];
  const dy = preset.position[1] - preset.target[1];
  const dz = preset.position[2] - preset.target[2];
  const start = Math.hypot(dx, dy, dz);
  const target: Vec3 = [
    preset.target[0] - (street ? 2.8 : 0),
    preset.target[1] - (portrait && !isPlan ? 1.65 : 0),
    preset.target[2],
  ];
  const width = selectedHouseId === 'begonia' ? 16.4 : selectedHouseId === 'acacia' ? 16.9 : 19.8;
  const span = street ? 62 : isPlan ? (selectedHouseId === 'junko' ? 15.4 : 14.2) : width;
  const inset = Math.abs(panelInset(mode, viewport));
  const available = (viewport.width - inset) / viewport.width;
  const required = span / (2 * TAN_HALF_EXTERIOR_FOV * aspect * available);
  let base = Math.max(preset.dollyBaseDist, required);
  if (isPlan) {
    const [top, bottom] = planMargins(viewport);
    const visibleY = Math.max(0.35, 1 - (top + bottom) / viewport.height);
    const depth = selectedHouseId === 'junko' ? 17.6 : selectedHouseId === 'begonia' ? 14.5 :
      selectedHouseId === 'acacia' ? 11.6 : preset.dollyBaseDist * TAN_HALF_EXTERIOR_FOV * 2;
    base = Math.max(base, depth / (2 * TAN_HALF_EXTERIOR_FOV * visibleY));
  }
  const distance = !isPlan
    ? Math.max(start, Math.min(base, street ? 73 : 27))
    : computeDollyZoomDistance(base, preset.fov);
  const fov = THREE.MathUtils.radToDeg(2 * Math.atan(base * TAN_HALF_EXTERIOR_FOV / distance));
  const scale = distance / start;
  return {
    ...preset, fov, target,
    position: [target[0] + dx * scale, target[1] + dy * scale, target[2] + dz * scale],
    dollyBaseDist: base,
    maxDistance: Math.max(preset.maxDistance, distance * 1.5),
  };
}

const EXTERIOR_HOUSE_PRESETS: Readonly<
  Record<
    CatalogHouseId,
    {
      readonly position: Vec3;
      readonly target: Vec3;
      readonly exteriorBaseDist: number;
      readonly floorplanBaseDist: number;
      readonly floorplanCenterOffsetXZ: readonly [number, number];
    }
  >
> = {
  begonia: {
    // Plot #1 at [-21, 0, -15.5]: 3/4 front-street approach showing white porch columns, dark eared trim & carport
    position: [-14.2, 5.8, -0.8],
    target: [-21.0, 2.05, -15.5],
    exteriorBaseDist: 16.6,
    floorplanBaseDist: 16.2,
    floorplanCenterOffsetXZ: [0, 0],
  },
  acacia: {
    // Plot #2 at [0, 0, -15.5]: 3/4 front-right approach framing glowing 2-story glazed gable bay & L-terrace
    position: [8.4, 6.6, -0.4],
    target: [0.4, 2.7, -15.5],
    exteriorBaseDist: 17.6,
    floorplanBaseDist: 17.2,
    floorplanCenterOffsetXZ: [1.1, -0.55],
  },
  junko: {
    // Plot #3 at [22, 0, -16.0]: 3/4 front-right approach framing sloped trapezoidal gable windows & side terrace
    position: [31.2, 7.2, 0.4],
    target: [22.4, 2.9, -16.0],
    exteriorBaseDist: 19.3,
    floorplanBaseDist: 19.5,
    floorplanCenterOffsetXZ: [1.32, -0.15],
  },
};

/**
 * Computes Dolly-Zoom compensated camera distance `d = baseDist * (tan(20°) / tan(fov/2))`
 * so the house maintains identical screen framing while perspective flattens from `40°` -> `19°`.
 */
export function computeDollyZoomDistance(baseDistAt40Deg: number, fovDeg: number): number {
  const clampedFov = THREE.MathUtils.clamp(fovDeg, 10, 90);
  const tanHalf = Math.tan(THREE.MathUtils.degToRad(clampedFov * 0.5));
  return baseDistAt40Deg * (TAN_HALF_EXTERIOR_FOV / Math.max(0.05, tanHalf));
}

/**
 * Transforms a house-local 3D coordinate into world space using a plot's `position` and `rotationY`
 * (matching Three.js `<group position={plot.position} rotation={[0, plot.rotationY, 0]}>`).
 */
export function transformHouseLocalToWorld(
  localPoint: Vec3,
  plotPosition: Vec3,
  plotRotationY: number,
): Vec3 {
  const cosR = Math.cos(plotRotationY);
  const sinR = Math.sin(plotRotationY);
  return [
    plotPosition[0] + localPoint[0] * cosR + localPoint[2] * sinR,
    plotPosition[1] + localPoint[1],
    plotPosition[2] - localPoint[0] * sinR + localPoint[2] * cosR,
  ];
}

export function findPlotForHouse(houseId: CatalogHouseId | 'custom'): PlotDescriptor {
  const found = STREET_PLOTS.find((p) => p.houseId === houseId);
  return found ?? STREET_PLOTS[1]!;
}

function resolveActivePovPortal(
  blueprint: HouseBlueprint,
  portalId: string | null,
  preferredFloor: FloorLevel,
): PovPortalSpec | null {
  if (blueprint.povPortals.length === 0) {
    return null;
  }
  if (portalId) {
    const exact = blueprint.povPortals.find((p) => p.id === portalId);
    if (exact) {
      return exact;
    }
  }
  return (
    blueprint.povPortals.find((p) => p.floor === preferredFloor) ?? blueprint.povPortals[0] ?? null
  );
}

/**
 * Resolves the target cinematic camera pose, FOV, and `<CameraControls>` constraints
 * for every `SceneMode` in the «Кедр × Искони» state machine.
 */
function resolveDesktopCameraPreset(input: CameraPresetInput): CameraPresetSpec {
  const { mode, selectedHouseId, activeFloorView, activePovPortalId, customParams } = input;

  switch (mode) {
    case 'STREET_OVERVIEW': {
      // Hero architectural composition from SW across the cobblestone lane framing all 3 lit North plots
      // (Бегония left, Акация center with 2-story glazed bay, Юнко right) + Plot #4 geodesy sign foreground
      return {
        position: [-11.5, 12.6, 31.5],
        target: [0.8, 2.5, -13.5],
        fov: EXTERIOR_FOV_DEG,
        smoothTime: 0.72,
        minPolarAngle: 0.22,
        maxPolarAngle: Math.PI * 0.465,
        minAzimuthAngle: -Infinity,
        maxAzimuthAngle: Infinity,
        minDistance: 15,
        maxDistance: 72,
        enableDollyZoom: false,
        dollyBaseDist: 47.4,
        enableStreetParallax: true,
        dollySpeed: 0.85,
        truckSpeed: 1.2,
        azimuthRotateSpeed: 0.75,
        polarRotateSpeed: 0.65,
      };
    }

    case 'HOUSE_EXTERIOR': {
      const houseId: CatalogHouseId = selectedHouseId ?? 'acacia';
      const preset = EXTERIOR_HOUSE_PRESETS[houseId];
      return {
        position: preset.position,
        target: preset.target,
        fov: EXTERIOR_FOV_DEG,
        smoothTime: 0.64,
        minPolarAngle: 0.18,
        maxPolarAngle: Math.PI * 0.47,
        minAzimuthAngle: -Infinity,
        maxAzimuthAngle: Infinity,
        minDistance: 8,
        maxDistance: 34,
        enableDollyZoom: true,
        dollyBaseDist: preset.exteriorBaseDist,
        enableStreetParallax: false,
        dollySpeed: 0.9,
        truckSpeed: 1.1,
        azimuthRotateSpeed: 0.85,
        polarRotateSpeed: 0.75,
      };
    }

    case 'HOUSE_FLOORPLAN_F1':
    case 'HOUSE_FLOORPLAN_F2': {
      const houseId: CatalogHouseId = selectedHouseId ?? 'acacia';
      const plot = findPlotForHouse(houseId);
      const preset = EXTERIOR_HOUSE_PRESETS[houseId];
      const floorLevel: FloorLevel = mode === 'HOUSE_FLOORPLAN_F2' ? 2 : 1;
      const targetY = floorLevel === 2 ? 3.35 : 1.05;

      const target: Vec3 = [
        plot.position[0] + preset.floorplanCenterOffsetXZ[0],
        targetY,
        plot.position[2] + preset.floorplanCenterOffsetXZ[1],
      ];

      const distAt19 = computeDollyZoomDistance(preset.floorplanBaseDist, FLOORPLAN_FOV_DEG);
      // Offset toward +Z South so +X is screen-right, -Z is screen-top, +Z front entrance is screen-bottom (1:1 plan_01/02.jpg!)
      const position: Vec3 = [
        target[0],
        target[1] + distAt19 * Math.cos(FLOORPLAN_POLAR_ANGLE_RAD),
        target[2] + distAt19 * Math.sin(FLOORPLAN_POLAR_ANGLE_RAD),
      ];

      return {
        position,
        target,
        fov: FLOORPLAN_FOV_DEG,
        smoothTime: 0.62,
        minPolarAngle: 0.04,
        maxPolarAngle: Math.PI * 0.46,
        minAzimuthAngle: -Infinity,
        maxAzimuthAngle: Infinity,
        minDistance: 16,
        maxDistance: 86,
        enableDollyZoom: true,
        dollyBaseDist: preset.floorplanBaseDist,
        enableStreetParallax: false,
        dollySpeed: 0.95,
        truckSpeed: 1.2,
        azimuthRotateSpeed: 0.85,
        polarRotateSpeed: 0.75,
      };
    }

    case 'HOUSE_POV': {
      const isCustom = selectedHouseId === null;
      const blueprint = isCustom
        ? generateCustomBlueprint(customParams)
        : getCatalogBlueprint(selectedHouseId);
      const plot = findPlotForHouse(isCustom ? 'custom' : selectedHouseId);
      const portal = resolveActivePovPortal(blueprint, activePovPortalId, activeFloorView);

      if (!portal) {
        return resolveDesktopCameraPreset({
          ...input,
          mode: isCustom ? 'CUSTOM_PLOT_BUILDER' : 'HOUSE_EXTERIOR',
        });
      }

      const worldCam = transformHouseLocalToWorld(portal.cameraPos, plot.position, plot.rotationY);
      const worldLook = transformHouseLocalToWorld(portal.lookAt, plot.position, plot.rotationY);

      const dir = new THREE.Vector3(
        worldLook[0] - worldCam[0],
        worldLook[1] - worldCam[1],
        worldLook[2] - worldCam[2],
      );
      if (dir.lengthSq() < 1e-6) {
        dir.set(0, 0, 1);
      } else {
        dir.normalize();
      }

      // Place orbit pivot 0.16m ahead of eye position so dragging rotates gaze cleanly in place without clipping walls
      const headPivotDistance = 0.16;
      const headPivotTarget: Vec3 = [
        worldCam[0] + dir.x * headPivotDistance,
        worldCam[1] + dir.y * headPivotDistance,
        worldCam[2] + dir.z * headPivotDistance,
      ];

      return {
        position: worldCam,
        target: headPivotTarget,
        fov: POV_FOV_DEG,
        smoothTime: 0.58,
        minPolarAngle: Math.PI * 0.28,
        maxPolarAngle: Math.PI * 0.7,
        minAzimuthAngle: -Infinity,
        maxAzimuthAngle: Infinity,
        minDistance: 0.08,
        maxDistance: 0.35,
        enableDollyZoom: false,
        dollyBaseDist: headPivotDistance,
        enableStreetParallax: false,
        dollySpeed: 0,
        truckSpeed: 0,
        azimuthRotateSpeed: -0.45,
        polarRotateSpeed: -0.4,
      };
    }

    case 'CUSTOM_PLOT_BUILDER': {
      // Smooth 180° panoramic pivot across the street road to Plot #4 ([0, 0, +16], rotationY = Math.PI)
      return {
        position: [-9.0, 9.5, 1.5],
        target: [0, 2.6, 16.5],
        fov: EXTERIOR_FOV_DEG,
        smoothTime: 0.68,
        minPolarAngle: 0.18,
        maxPolarAngle: Math.PI * 0.47,
        minAzimuthAngle: -Infinity,
        maxAzimuthAngle: Infinity,
        minDistance: 8,
        maxDistance: 36,
        enableDollyZoom: true,
        dollyBaseDist: 18.8,
        enableStreetParallax: false,
        dollySpeed: 0.9,
        truckSpeed: 1.1,
        azimuthRotateSpeed: 0.85,
        polarRotateSpeed: 0.75,
      };
    }

    case 'CUSTOM_PLOT_FLOORPLAN_F1':
    case 'CUSTOM_PLOT_FLOORPLAN_F2': {
      const plot = findPlotForHouse('custom');
      const customBlueprint = generateCustomBlueprint(customParams);
      const floorLevel: FloorLevel = mode === 'CUSTOM_PLOT_FLOORPLAN_F2' ? 2 : 1;
      const targetY = floorLevel === 2 ? 3.35 : 1.05;
      const target: Vec3 = [plot.position[0], targetY, plot.position[2]];

      const maxSpan = Math.max(
        customBlueprint.specs.overallWidthM,
        customBlueprint.specs.overallDepthM,
      );
      const baseDist = THREE.MathUtils.clamp(maxSpan * 1.48, 16.0, 22.0);
      const distAt19 = computeDollyZoomDistance(baseDist, FLOORPLAN_FOV_DEG);

      // Plot #4 has rotationY = Math.PI (facing -Z street), so approaching from -Z street side keeps
      // house-local +X on screen-right, -Z on screen-top, and +Z entrance on screen-bottom with zero 180° spin!
      const position: Vec3 = [
        target[0],
        target[1] + distAt19 * Math.cos(FLOORPLAN_POLAR_ANGLE_RAD),
        target[2] - distAt19 * Math.sin(FLOORPLAN_POLAR_ANGLE_RAD),
      ];

      return {
        position,
        target,
        fov: FLOORPLAN_FOV_DEG,
        smoothTime: 0.62,
        minPolarAngle: 0.04,
        maxPolarAngle: Math.PI * 0.46,
        minAzimuthAngle: -Infinity,
        maxAzimuthAngle: Infinity,
        minDistance: 16,
        maxDistance: 86,
        enableDollyZoom: true,
        dollyBaseDist: baseDist,
        enableStreetParallax: false,
        dollySpeed: 0.95,
        truckSpeed: 1.2,
        azimuthRotateSpeed: 0.85,
        polarRotateSpeed: 0.75,
      };
    }
  }
}

/**
 * Resolves the target cinematic camera pose, FOV, and `<CameraControls>` constraints
 * for every `SceneMode` in the «Кедр × Искони» state machine, with automatic portrait
 * mobile framing adaptation when `input.viewport` is narrow/portrait.
 */
export function resolveCameraPreset(input: CameraPresetInput): CameraPresetSpec {
  const basePreset = resolveDesktopCameraPreset(input);
  return frameViewport(basePreset, input);
}

/**
 * Builds a deterministic camera transition signature key so material/color swatch changes
 * never hijack the user's free 360° orbit angle, while mode, house, floor, portal, and
 * structural floorplan size changes trigger silky cinematic transitions.
 */
export function buildCameraTransitionKey(input: CameraPresetInput): string {
  const { mode, selectedHouseId, activeFloorView, activePovPortalId, customParams } = input;
  const needsCustomFootprintKey =
    mode === 'CUSTOM_PLOT_FLOORPLAN_F1' ||
    mode === 'CUSTOM_PLOT_FLOORPLAN_F2' ||
    (mode === 'HOUSE_POV' && selectedHouseId === null);

  const structuralKey = needsCustomFootprintKey
    ? [
        customParams.floors,
        customParams.targetAreaM2,
        customParams.includeTerrace ? 1 : 0,
        customParams.includeSauna ? 1 : 0,
        customParams.snappedCatalogId ?? 'custom',
      ].join(':')
    : '';

  return [
    mode,
    selectedHouseId ?? 'none',
    activeFloorView,
    activePovPortalId ?? 'none',
    structuralKey,
  ].join('|');
}
