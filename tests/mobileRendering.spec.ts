import { describe, expect, it } from 'vitest';
import { buildShareableUrl, type CustomBuilderParams, type SceneMode } from '@/contracts';
import {
  EXTERIOR_FOV_DEG,
  FLOORPLAN_FOV_DEG,
  FLOORPLAN_POLAR_ANGLE_RAD,
  buildCameraTransitionKey,
  computeDollyZoomDistance,
  isPortraitMobileViewport,
  resolveCameraPreset,
  type CameraPresetInput,
} from '@/scene/camera/cameraPresets';
import { drawingPixelRatio } from '@/scene/renderProfile';
import { treeOpacity } from '@/scene/environment/treeVisibility';
import { useSceneStore } from '@/store';

const CUSTOM_PARAMS: CustomBuilderParams = {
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

function cameraInput(overrides?: Partial<CameraPresetInput>): CameraPresetInput {
  return {
    mode: 'HOUSE_EXTERIOR',
    selectedHouseId: 'begonia',
    activeFloorView: 1,
    activePovPortalId: null,
    customParams: CUSTOM_PARAMS,
    ...overrides,
  };
}

describe('drawingPixelRatio', () => {
  const sizes: Array<[number, number]> = [
    [360, 640],
    [390, 844],
    [1024, 768],
    [1200, 900],
    [1440, 900],
    [2560, 1440],
    [8000, 8000],
  ];

  it('always returns a finite ratio bounded by 1 and the device density', () => {
    for (const [w, h] of sizes) {
      for (const density of [0.5, 1, 1.5, 2, 3, 4]) {
        for (const mobile of [false, true]) {
          const ratio = drawingPixelRatio(w, h, density, mobile);
          expect(Number.isFinite(ratio)).toBe(true);
          expect(ratio).toBeGreaterThanOrEqual(1);
          if (density >= 1) {
            expect(ratio).toBeLessThanOrEqual(density);
          }
        }
      }
    }
  });

  it('keeps the drawing buffer stable: deterministic and monotonic in viewport and density', () => {
    expect(drawingPixelRatio(390, 844, 3, true)).toBe(drawingPixelRatio(390, 844, 3, true));
    for (const mobile of [false, true]) {
      expect(drawingPixelRatio(800, 600, 1, mobile)).toBeLessThanOrEqual(
        drawingPixelRatio(800, 600, 2, mobile),
      );
      expect(drawingPixelRatio(400, 300, 3, mobile)).toBeGreaterThanOrEqual(
        drawingPixelRatio(1600, 1200, 3, mobile),
      );
    }
  });

  it('spends a tighter pixel budget on mobile than on desktop for mid-size canvases', () => {
    const mobile = drawingPixelRatio(1200, 900, 8, true);
    const desktop = drawingPixelRatio(1200, 900, 8, false);
    expect(mobile).toBeLessThanOrEqual(desktop);
    expect(mobile).toBeGreaterThanOrEqual(1);
  });

  it('falls back to at least 1:1 on huge canvases and degenerate zero-size inputs', () => {
    expect(drawingPixelRatio(8000, 8000, 4, true)).toBe(1);
    expect(drawingPixelRatio(8000, 8000, 4, false)).toBe(1);
    for (const mobile of [false, true]) {
      const zero = drawingPixelRatio(0, 0, 2, mobile);
      expect(Number.isFinite(zero)).toBe(true);
      expect(zero).toBeGreaterThanOrEqual(1);
    }
  });
});

describe('treeOpacity', () => {
  const eye = { x: 0, y: 1.6, z: 0 };
  const pivot = { x: 0, y: 2.4, z: -30 };

  it('fades a tree centred on the view corridor to fully transparent', () => {
    expect(treeOpacity(0, -12, 2, 12, eye, pivot, 2)).toBeLessThan(0.05);
  });

  it('sweeps smoothly and monotonically from blocking to fully visible laterally', () => {
    const samples = [0, 1, 2, 2.5, 3, 3.5, 4, 4.5, 5, 6, 8].map((x) =>
      treeOpacity(x, -12, 2, 12, eye, pivot, 2),
    );
    for (let i = 0; i < samples.length; i += 1) {
      const value = samples[i]!;
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(1);
      if (i > 0) {
        expect(value).toBeGreaterThanOrEqual(samples[i - 1]! - 1e-9);
      }
    }
    expect(samples[0]!).toBeLessThan(0.05);
    expect(samples[samples.length - 1]!).toBe(1);
    // At least one intermediate sample must show partial transparency, not a hard cut.
    expect(samples.some((v) => v > 0.02 && v < 0.98)).toBe(true);
  });

  it('leaves trees behind the target, behind the eye, or below the sightline visible', () => {
    // Beyond the orbit pivot: behind the framed house.
    expect(treeOpacity(0, -40, 2, 12, eye, pivot, 2)).toBe(1);
    expect(treeOpacity(pivot.x, pivot.z, 2, 12, eye, pivot, 2)).toBe(1);
    // Behind the camera.
    expect(treeOpacity(0, 10, 2, 12, eye, pivot, 2)).toBe(1);
    // Low shrub well under an elevated sightline does not hide the view.
    const highEye = { x: 0, y: 20, z: 0 };
    const lowPivot = { x: 0, y: 2.4, z: -30 };
    expect(treeOpacity(0, -15, 2, 1, highEye, lowPivot, 2)).toBe(1);
  });

  it('starts returning sight when the tree is almost at the pivot', () => {
    const nearPivot = treeOpacity(0, -29, 2, 12, eye, pivot, 2);
    expect(nearPivot).toBeGreaterThan(0);
    expect(nearPivot).toBeLessThan(1);
  });

  it('never produces NaN out of bounds opacity for degenerate or extreme inputs', () => {
    const eyes = [
      eye,
      { x: 0, y: 0, z: 0 },
      { x: -12.5, y: 1.2, z: 18 },
      { x: 1e6, y: 0, z: -1e6 },
    ];
    const pivots = [
      pivot,
      { ...eye },
      { x: eye.x + 0.4, y: eye.y, z: eye.z - 0.1 },
      { x: 0, y: 0, z: 0 },
      { x: -100, y: 80, z: -200 },
    ];
    const radii = [0, 0.001, 1, 5, 40];
    const focusRadii = [0, 1, 7.8];
    for (const e of eyes) {
      for (const p of pivots) {
        for (const radius of radii) {
          for (const focusRadius of focusRadii) {
            for (const [x, z, height] of [
              [0, 0, 0],
              [e.x, e.z, 10],
              [p.x, p.z, 10],
              [e.x + 0.5, e.z - 0.5, 3],
              [-12, -18, 15],
              [1e5, -1e5, 1e4],
            ] as const) {
              const value = treeOpacity(x, z, radius, height, e, p, focusRadius);
              expect(Number.isFinite(value)).toBe(true);
              expect(value).toBeGreaterThanOrEqual(0);
              expect(value).toBeLessThanOrEqual(1);
            }
          }
        }
      }
    }
  });
});

describe('cameraPresets', () => {
  it('detects mobile portrait viewports and ignores invalid sizes', () => {
    expect(isPortraitMobileViewport()).toBe(false);
    expect(isPortraitMobileViewport({ width: 0, height: 800 })).toBe(false);
    expect(isPortraitMobileViewport({ width: 390, height: 0 })).toBe(false);
    expect(isPortraitMobileViewport({ width: 390, height: 844 })).toBe(true);
    expect(isPortraitMobileViewport({ width: 700, height: 1200 })).toBe(true);
    expect(isPortraitMobileViewport({ width: 800, height: 600 })).toBe(false);
    expect(isPortraitMobileViewport({ width: 1440, height: 900 })).toBe(false);
  });

  it('dolly-zoom compensation keeps equivalent framing distance constant', () => {
    const base = 20;
    expect(computeDollyZoomDistance(base, EXTERIOR_FOV_DEG)).toBeCloseTo(base, 5);
    const wide = computeDollyZoomDistance(base, 30);
    const narrow = computeDollyZoomDistance(base, FLOORPLAN_FOV_DEG);
    expect(narrow).toBeGreaterThan(wide);
    expect(wide).toBeGreaterThan(base);
    const t = (fov: number) => Math.tan((fov * Math.PI) / 360);
    expect(narrow * t(FLOORPLAN_FOV_DEG)).toBeCloseTo(base * t(EXTERIOR_FOV_DEG), 5);
    expect(wide * t(30)).toBeCloseTo(base * t(EXTERIOR_FOV_DEG), 5);
  });

  it('clamps extreme dolly-zoom FOV values to finite positive distances', () => {
    const low = computeDollyZoomDistance(18, 1);
    const lowEdge = computeDollyZoomDistance(18, 10);
    const high = computeDollyZoomDistance(18, 130);
    const highEdge = computeDollyZoomDistance(18, 90);
    for (const d of [low, lowEdge, high, highEdge]) {
      expect(Number.isFinite(d)).toBe(true);
      expect(d).toBeGreaterThan(0);
    }
    expect(low).toBeCloseTo(lowEdge, 8);
    expect(high).toBeCloseTo(highEdge, 8);
  });

  it('keeps floorplans rigid and top-down with a preserved polar angle on desktop and mobile', () => {
    for (const mode of ['HOUSE_FLOORPLAN_F1', 'HOUSE_FLOORPLAN_F2'] as const) {
      for (const viewport of [
        undefined,
        { width: 1440, height: 900 },
        { width: 390, height: 844 },
      ]) {
        const preset = resolveCameraPreset(cameraInput({ mode, viewport }));
        const dx = preset.position[0] - preset.target[0];
        const dy = preset.position[1] - preset.target[1];
        const dz = preset.position[2] - preset.target[2];
        expect(dx).toBeCloseTo(0, 6);
        expect(dy).toBeGreaterThan(0);
        expect(dz).toBeGreaterThan(0);
        expect(Math.atan2(dz, dy)).toBeCloseTo(FLOORPLAN_POLAR_ANGLE_RAD, 6);
        expect(Number.isFinite(preset.fov)).toBe(true);
        expect(preset.fov).toBeGreaterThan(0);
        expect(preset.enableDollyZoom).toBe(true);
      }
    }
  });

  it('frames the same horizontal span on narrow portrait phones across aspect ratios', () => {
    const visibleWidth = (viewport: { width: number; height: number }) => {
      const aspect = viewport.width / viewport.height;
      const preset = resolveCameraPreset(cameraInput({ mode: 'HOUSE_EXTERIOR', viewport }));
      const distance = Math.hypot(
        preset.position[0] - preset.target[0],
        preset.position[1] - preset.target[1],
        preset.position[2] - preset.target[2],
      );
      expect(Number.isFinite(distance)).toBe(true);
      expect(distance).toBeGreaterThanOrEqual(preset.minDistance);
      expect(distance).toBeLessThanOrEqual(preset.maxDistance);
      return 2 * distance * Math.tan((preset.fov * Math.PI) / 360) * aspect;
    };
    const narrow = visibleWidth({ width: 360, height: 780 });
    const tall = visibleWidth({ width: 390, height: 844 });
    expect(narrow).toBeGreaterThan(0);
    expect(Math.abs(narrow - tall) / Math.max(narrow, tall)).toBeLessThan(0.05);
  });

  it('escalates framing distance for small landscape viewports but keeps presets finite', () => {
    for (const mode of [
      'STREET_OVERVIEW',
      'HOUSE_EXTERIOR',
      'HOUSE_FLOORPLAN_F1',
      'CUSTOM_PLOT_BUILDER',
      'CUSTOM_PLOT_FLOORPLAN_F1',
    ] as SceneMode[]) {
      for (const viewport of [
        { width: 390, height: 844 },
        { width: 800, height: 500 },
        { width: 1920, height: 1080 },
      ]) {
        const preset = resolveCameraPreset(cameraInput({ mode, viewport }));
        const distance = Math.hypot(
          preset.position[0] - preset.target[0],
          preset.position[1] - preset.target[1],
          preset.position[2] - preset.target[2],
        );
        expect(preset.position.every(Number.isFinite)).toBe(true);
        expect(preset.target.every(Number.isFinite)).toBe(true);
        expect(Number.isFinite(preset.fov)).toBe(true);
        expect(preset.fov).toBeGreaterThan(0);
        expect(preset.fov).toBeLessThan(180);
        expect(distance).toBeGreaterThan(0);
        expect(distance).toBeLessThanOrEqual(preset.maxDistance + 1e-6);
        expect(preset.maxDistance).toBeGreaterThanOrEqual(preset.minDistance);
      }
    }
  });

  it('disables street pointer parallax and widens FOV for portrait street overview', () => {
    const portrait = resolveCameraPreset(
      cameraInput({ mode: 'STREET_OVERVIEW', viewport: { width: 390, height: 844 } }),
    );
    expect(portrait.enableStreetParallax).toBe(false);
    expect(portrait.fov).toBeGreaterThan(EXTERIOR_FOV_DEG);
    const landscape = resolveCameraPreset(
      cameraInput({ mode: 'STREET_OVERVIEW', viewport: { width: 1440, height: 900 } }),
    );
    expect(Number.isFinite(landscape.fov)).toBe(true);
    expect(landscape.fov).toBeGreaterThan(0);
  });

  it('raises the look-at for the second floor and keeps mobile POV framing unchanged', () => {
    const f1 = resolveCameraPreset(cameraInput({ mode: 'HOUSE_FLOORPLAN_F1' }));
    const f2 = resolveCameraPreset(cameraInput({ mode: 'HOUSE_FLOORPLAN_F2' }));
    expect(f2.target[1]).toBeGreaterThan(f1.target[1]);
    expect(f1.fov).toBeCloseTo(FLOORPLAN_FOV_DEG, 6);
    expect(f2.fov).toBeCloseTo(FLOORPLAN_FOV_DEG, 6);

    const povDesktop = resolveCameraPreset(
      cameraInput({ mode: 'HOUSE_POV', viewport: { width: 1440, height: 900 } }),
    );
    const povMobile = resolveCameraPreset(
      cameraInput({ mode: 'HOUSE_POV', viewport: { width: 390, height: 844 } }),
    );
    expect(povMobile).toEqual(povDesktop);
  });

  it('builds stable camera transition keys and reacts to custom structural changes only where needed', () => {
    const base = cameraInput({ mode: 'CUSTOM_PLOT_FLOORPLAN_F1' });
    const key = buildCameraTransitionKey(base);
    expect(buildCameraTransitionKey({ ...base })).toBe(key);
    expect(
      buildCameraTransitionKey({
        ...base,
        customParams: { ...CUSTOM_PARAMS, targetAreaM2: 180 },
      }),
    ).not.toBe(key);
    expect(
      buildCameraTransitionKey({
        ...base,
        customParams: { ...CUSTOM_PARAMS, snappedCatalogId: 'acacia' },
      }),
    ).not.toBe(key);

    const exterior = cameraInput({ mode: 'HOUSE_EXTERIOR' });
    expect(
      buildCameraTransitionKey({
        ...exterior,
        customParams: { ...CUSTOM_PARAMS, targetAreaM2: 240 },
      }),
    ).toBe(buildCameraTransitionKey(exterior));
    expect(buildCameraTransitionKey({ ...exterior, mode: 'STREET_OVERVIEW' })).not.toBe(
      buildCameraTransitionKey(exterior),
    );
    expect(buildCameraTransitionKey({ ...exterior, selectedHouseId: 'acacia' })).not.toBe(
      buildCameraTransitionKey(exterior),
    );
  });
});

describe('Plot #4 disablement & South forest sightline translucency', () => {
  it('safely redirects enterCustomBuilder and legacy CUSTOM_PLOT_* share URLs to STREET_OVERVIEW', () => {
    const store = useSceneStore.getState();
    store.selectShowcaseHouse('acacia');
    expect(useSceneStore.getState().mode).toBe('HOUSE_EXTERIOR');

    store.enterCustomBuilder();
    expect(useSceneStore.getState().mode).toBe('STREET_OVERVIEW');
    expect(useSceneStore.getState().selectedHouseId).toBeNull();

    for (const legacyMode of [
      'CUSTOM_PLOT_BUILDER',
      'CUSTOM_PLOT_FLOORPLAN_F1',
      'CUSTOM_PLOT_FLOORPLAN_F2',
    ] as const) {
      const legacyUrl = buildShareableUrl({
        v: 1,
        mode: legacyMode,
        selectedHouseId: null,
        activeFloorView: 2,
        season: 'autumn',
        timeOfDay: 'evening',
        sunHour: 17.5,
        compassAzimuthDeg: 25,
        activeMilestoneStage: 3,
        customParams: CUSTOM_PARAMS,
      });

      expect(useSceneStore.getState().hydrateFromUrlHash(legacyUrl)).toBe(true);
      expect(useSceneStore.getState().mode).toBe('STREET_OVERVIEW');
      expect(useSceneStore.getState().selectedHouseId).toBeNull();
      expect(useSceneStore.getState().season).toBe('autumn');
    }
  });

  it('fades south-edge taiga trees crossing the STREET_OVERVIEW sightline toward showcase houses', () => {
    const overviewEye = { x: -11.5, y: 12.6, z: 31.5 };
    const acaciaPivot = { x: 0, y: 2.5, z: -15.5 };
    // Point directly along the eye->Acacia corridor on the south forest margin (t ≈ 0.45, Z ≈ 10.3)
    const blockingX = overviewEye.x + (acaciaPivot.x - overviewEye.x) * 0.45;
    const blockingZ = overviewEye.z + (acaciaPivot.z - overviewEye.z) * 0.45;

    const corridorAlpha = treeOpacity(blockingX, blockingZ, 3.6, 13, overviewEye, acaciaPivot, 7.8);
    expect(corridorAlpha).toBeLessThan(0.25);

    // Flanking south-edge cedar outside the house sightline stays opaque
    const flankAlpha = treeOpacity(24.0, 16.8, 3.6, 13, overviewEye, acaciaPivot, 7.8);
    expect(flankAlpha).toBe(1);
  });
});
