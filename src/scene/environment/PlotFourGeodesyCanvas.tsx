import { Line } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import { damp } from 'maath/easing';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type {
  CatalogHouseId,
  CustomBuilderParams,
  PlotFitAnalysis,
  PlotSotkasPreset,
} from '../../contracts';
import { playWoodClickSound } from '../../engine/audio';
import {
  GlobalSeasonalUniforms,
  getWoodPbrTextures,
  patchSeasonalMaterial,
} from '../../engine/materials';
import { useSceneStore } from '../../store';

const PLOT_FOUR_ORIGIN_X = 0;
const PLOT_FOUR_ORIGIN_Z = 16.0;
const PLOT_FOUR_STREET_FRONT_Z = 4.6;
const SNIP_STREET_SETBACK_M = 5;
const SNIP_NEIGHBOR_SETBACK_M = 3;

const CATALOG_FOOTPRINTS: Readonly<
  Record<CatalogHouseId, { readonly widthM: number; readonly depthM: number }>
> = {
  begonia: { widthM: 10.86, depthM: 7.79 },
  acacia: { widthM: 9.8, depthM: 8.3 },
  junko: { widthM: 9.67, depthM: 11.38 },
};

/** Exact Russian land plot dimensions (`1 сотка = 100 м²`) for WOW Feature #5. */
export function computePlotSotkasDimensions(sotkas: PlotSotkasPreset): {
  readonly widthM: number;
  readonly depthM: number;
} {
  switch (sotkas) {
    case 6:
      return { widthM: 20, depthM: 30 }; // 600 m²
    case 10:
      return { widthM: 25, depthM: 40 }; // 1000 m²
    case 12:
      return { widthM: 30, depthM: 40 }; // 1200 m²
    case 15:
      return { widthM: 30, depthM: 50 }; // 1500 m²
  }
}

/** Evaluates active Plot #4 house footprint & SP 53.13330 SNiP setback compliance. */
export function evaluatePlotFourFootprint(params: CustomBuilderParams): PlotFitAnalysis {
  const { widthM: lotWidthM, depthM: lotDepthM } = computePlotSotkasDimensions(params.plotSotkas);

  let houseWidthM: number;
  let houseDepthM: number;

  if (params.snappedCatalogId) {
    const cat = CATALOG_FOOTPRINTS[params.snappedCatalogId];
    houseWidthM = cat.widthM + (params.includeTerrace && params.snappedCatalogId !== 'begonia' ? 2.1 : 0);
    houseDepthM = cat.depthM;
  } else {
    const perFloorArea = Math.max(36, params.targetAreaM2 / params.floors);
    const baseW = Math.sqrt(perFloorArea * 1.24);
    const baseD = perFloorArea / baseW;
    houseWidthM = Number((baseW + (params.includeTerrace ? 1.8 : 0)).toFixed(2));
    houseDepthM = Number((baseD + (params.includeSauna ? 1.4 : 0)).toFixed(2));
  }

  const maxAllowedW = lotWidthM - SNIP_NEIGHBOR_SETBACK_M * 2;
  const northEdgeZ = PLOT_FOUR_ORIGIN_Z - houseDepthM * 0.5;
  const southEdgeZ = PLOT_FOUR_ORIGIN_Z + houseDepthM * 0.5;
  const redLineNorthZ = PLOT_FOUR_STREET_FRONT_Z + SNIP_STREET_SETBACK_M;
  const redLineSouthZ = PLOT_FOUR_STREET_FRONT_Z + lotDepthM - SNIP_NEIGHBOR_SETBACK_M;

  const fitsWithinSnipSetbacks =
    houseWidthM <= maxAllowedW + 0.05 &&
    northEdgeZ >= redLineNorthZ - 0.05 &&
    southEdgeZ <= redLineSouthZ + 0.05;

  const remainingFreeAreaM2 = Math.max(
    0,
    Math.round(lotWidthM * lotDepthM - houseWidthM * houseDepthM),
  );

  return {
    lotWidthM,
    lotDepthM,
    areaSotkas: params.plotSotkas,
    houseWidthM,
    houseDepthM,
    fitsWithinSnipSetbacks,
    remainingFreeAreaM2,
    setbackStreetM: 5,
    setbackSideM: 3,
  };
}

/** Creates high-DPI backlit architectural signage texture (with headless fallback for Vitest). */
function createPlotSignTexture(isHovered: boolean): THREE.Texture {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = 1024;
    canvas.height = 512;
    const ctx = canvas.getContext('2d');

    if (ctx) {
      // Deep Taiga Twilight obsidian background (#0B1014 -> #151C23)
      const grad = ctx.createLinearGradient(0, 0, 0, 512);
      grad.addColorStop(0, '#182028');
      grad.addColorStop(1, '#0C1116');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, 1024, 512);

      // Subtle architectural amber hairline border
      ctx.strokeStyle = isHovered ? 'rgba(237, 169, 88, 0.92)' : 'rgba(217, 138, 60, 0.52)';
      ctx.lineWidth = 4;
      ctx.strokeRect(22, 22, 980, 468);

      // Corner drafting ticks
      ctx.strokeStyle = '#EDA958';
      ctx.lineWidth = 5;
      const c = 38;
      ctx.beginPath();
      ctx.moveTo(22, 22 + c);
      ctx.lineTo(22, 22);
      ctx.lineTo(22 + c, 22);
      ctx.moveTo(1002 - c, 22);
      ctx.lineTo(1002, 22);
      ctx.lineTo(1002, 22 + c);
      ctx.moveTo(22, 490 - c);
      ctx.lineTo(22, 490);
      ctx.lineTo(22 + c, 490);
      ctx.moveTo(1002 - c, 490);
      ctx.lineTo(1002, 490);
      ctx.lineTo(1002, 490 - c);
      ctx.stroke();

      // Eyebrow
      ctx.fillStyle = '#EDA958';
      ctx.font = '600 24px "JetBrains Mono", "Golos Text", monospace';
      ctx.fillText('УЧАСТОК № 4   ·   КЕДР × ИСКОНИ', 68, 96);

      // Editorial title
      ctx.fillStyle = '#F2ECE1';
      ctx.font = '600 66px "Cormorant Garamond", Georgia, serif';
      ctx.fillText('Свободен под ваш проект', 66, 196);

      // Subtitle
      ctx.fillStyle = '#9AA5AE';
      ctx.font = '400 27px "Golos Text", system-ui, sans-serif';
      ctx.fillText('Индивидуальная архитектура из сибирского кедра и CLT-TERMO', 68, 262);

      // Divider
      ctx.strokeStyle = 'rgba(242, 236, 225, 0.16)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(68, 308);
      ctx.lineTo(956, 308);
      ctx.stroke();

      // Interactive CTA pill
      ctx.fillStyle = isHovered ? 'rgba(237, 169, 88, 0.28)' : 'rgba(217, 138, 60, 0.16)';
      ctx.fillRect(68, 352, 540, 74);
      ctx.strokeStyle = '#EDA958';
      ctx.lineWidth = 2.5;
      ctx.strokeRect(68, 352, 540, 74);

      ctx.fillStyle = '#EDA958';
      ctx.font = '600 25px "JetBrains Mono", "Golos Text", sans-serif';
      ctx.fillText('СОБРАТЬ СВОЙ ДОМ НА УЧАСТКЕ  →', 98, 398);

      ctx.fillStyle = '#9AA5AE';
      ctx.font = '500 23px "JetBrains Mono", monospace';
      ctx.fillText('6 – 15 СОТОК · СНиП', 672, 398);

      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.anisotropy = 16;
      tex.needsUpdate = true;
      return tex;
    }
  }

  // Headless Vitest fallback
  const fallback = new Uint8Array([22, 28, 36, 255]);
  const tex = new THREE.DataTexture(fallback, 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

/** Creates crisp circular architectural grid axis medallion (`А`, `Б`, `В`, `Г` / `1`, `2`, `3`, `4`). */
function createAxisBadgeTexture(label: string): THREE.Texture {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = 128;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.clearRect(0, 0, 128, 128);
      ctx.fillStyle = 'rgba(11, 16, 20, 0.82)';
      ctx.beginPath();
      ctx.arc(64, 64, 52, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = '#EDA958';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.arc(64, 64, 52, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = '#EDA958';
      ctx.font = '700 54px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, 64, 67);

      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.anisotropy = 16;
      tex.needsUpdate = true;
      return tex;
    }
  }
  const tex = new THREE.DataTexture(new Uint8Array([237, 169, 88, 255]), 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

/** Creates a ground callout plaque for SNiP setbacks & Sotkas lot dimensions. */
function createGroundCalloutTexture(text: string, accentHex: string): THREE.Texture {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 96;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.fillStyle = 'rgba(11, 16, 20, 0.84)';
      ctx.fillRect(6, 6, 628, 84);
      ctx.strokeStyle = accentHex;
      ctx.lineWidth = 4;
      ctx.strokeRect(6, 6, 628, 84);

      ctx.fillStyle = '#F2ECE1';
      ctx.font = '600 30px "JetBrains Mono", "Golos Text", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, 320, 50);

      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.generateMipmaps = true;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.anisotropy = 16;
      tex.needsUpdate = true;
      return tex;
    }
  }
  const tex = new THREE.DataTexture(new Uint8Array([237, 169, 88, 255]), 1, 1, THREE.RGBAFormat);
  tex.needsUpdate = true;
  return tex;
}

const SIGN_GLOW_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`;

const SIGN_GLOW_FRAGMENT = /* glsl */ `
uniform float uInteriorGlow;
varying vec2 vUv;
void main() {
  float r = length( ( vUv - 0.5 ) * 2.0 );
  if ( r > 1.0 ) discard;
  float alpha = pow( 1.0 - r, 2.2 ) * 0.46 * clamp( uInteriorGlow, 0.2, 1.0 );
  if ( alpha < 0.005 ) discard;
  gl_FragColor = vec4( vec3( 0.95, 0.65, 0.30 ), alpha );
}
`;

const LASER_GRID_VERTEX = /* glsl */ `
varying vec2 vLocalXZ;
void main() {
  // PlaneGeometry is rotated -PI/2 around X -> local (position.x, -position.y) maps to XZ meters
  vLocalXZ = vec2( position.x, -position.y );
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`;

const LASER_GRID_FRAGMENT = /* glsl */ `
uniform float uTime;
uniform vec2 uHalfFootprint;
uniform float uLaserIntensity;

varying vec2 vLocalXZ;

float laserLine( float dist, float halfWidth ) {
  return smoothstep( halfWidth, 0.0, abs( dist ) );
}

void main() {
  vec2 p = vLocalXZ;
  vec2 hf = max( uHalfFootprint, vec2( 2.5 ) );

  // Outer radial vignette so architectural grid feathers cleanly into the snowfield
  vec2 normOut = abs( p ) / ( hf + vec2( 3.2 ) );
  float boundsFade = 1.0 - smoothstep( 0.72, 1.0, max( normOut.x, normOut.y ) );
  if ( boundsFade <= 0.002 ) discard;

  // 1. Primary perimeter footprint laser rectangle
  float inBoxX = step( abs( p.x ), hf.x + 0.08 );
  float inBoxZ = step( abs( p.y ), hf.y + 0.08 );
  float edgeX = laserLine( abs( p.x ) - hf.x, 0.055 ) * step( abs( p.y ), hf.y + 1.45 );
  float edgeZ = laserLine( abs( p.y ) - hf.y, 0.055 ) * step( abs( p.x ), hf.x + 1.45 );

  // 2. Intermediate structural BIM axes (А-Б-В-Г along X, 1-2-3-4 along Z)
  float subX1 = laserLine( abs( p.x ) - hf.x * 0.333, 0.032 ) * step( abs( p.y ), hf.y + 1.15 ) * 0.62;
  float subZ1 = laserLine( abs( p.y ) - hf.y * 0.333, 0.032 ) * step( abs( p.x ), hf.x + 1.15 ) * 0.62;

  // 3. Fine 1.0m geodesic millimeter-paper sub-grid inside the building footprint
  vec2 grid1m = abs( fract( p + 0.5 ) - 0.5 );
  float fineGrid = ( smoothstep( 0.028, 0.0, grid1m.x ) + smoothstep( 0.028, 0.0, grid1m.y ) ) * inBoxX * inBoxZ * 0.22;

  // 4. Breathing / sweeping laser level scan wave across the snow
  float breathe = 0.76 + 0.24 * sin( uTime * 2.2 );
  float scanZ = sin( uTime * 0.95 ) * ( hf.y + 0.6 );
  float scanBeam = exp( -abs( p.y - scanZ ) * 3.8 ) * inBoxX * 0.34;

  // 5. Corner survey target reticles
  vec2 cornerDelta = abs( p ) - hf;
  float cornerCross = smoothstep( 0.36, 0.0, length( cornerDelta ) ) * 0.75;

  float mask = clamp( ( max( edgeX, edgeZ ) * 1.15 + max( subX1, subZ1 ) + fineGrid + scanBeam + cornerCross ) * breathe, 0.0, 1.6 );
  float alpha = clamp( mask * boundsFade * uLaserIntensity, 0.0, 0.95 );
  if ( alpha < 0.008 ) discard;

  // Cedar Hearth Amber (#EDA958) boosted slightly on core lines so Bloom catches the laser!
  vec3 laserAmber = vec3( 0.93, 0.663, 0.345 ) * ( 1.0 + mask * 0.55 );
  gl_FragColor = vec4( laserAmber, alpha );
}
`;

/**
 * Plot #4 («Ваш будущий дом» at `[0, 0, +16]`) interactive geodesy stage:
 * - Illuminated timber architectural sign near street curb (`[-6.5, 0, +6.5]`) facing street;
 * - 4 geodesic survey stakes with breathing `#EDA958` laser level beam & projected axes `А–Г / 1–4`;
 * - Live `6 / 10 / 12 / 15 соток` fence boundary & dashed `5m` street / `3m` neighbor SNiP red-line overlay;
 * - Clicking Plot #4 or its architectural sign in `STREET_OVERVIEW` calls `enterCustomBuilder()`.
 */
export function PlotFourGeodesyCanvas() {
  const mode = useSceneStore((s) => s.mode);
  const hoveredHouseId = useSceneStore((s) => s.hoveredHouseId);
  const customParams = useSceneStore((s) => s.customParams);
  const enterCustomBuilder = useSceneStore((s) => s.enterCustomBuilder);
  const setHoveredHouseId = useSceneStore((s) => s.setHoveredHouseId);

  const isCustomMode =
    mode === 'CUSTOM_PLOT_BUILDER' ||
    mode === 'CUSTOM_PLOT_FLOORPLAN_F1' ||
    mode === 'CUSTOM_PLOT_FLOORPLAN_F2';
  const isStreetOverview = mode === 'STREET_OVERVIEW';
  const isHoveredInStreet = isStreetOverview && hoveredHouseId === 'custom';
  const showSotkasAndSnip = isCustomMode || isHoveredInStreet;

  const fit = useMemo(() => evaluatePlotFourFootprint(customParams), [customParams]);
  const halfW = fit.houseWidthM * 0.5;
  const halfD = fit.houseDepthM * 0.5;

  // Survey stake offset just outside building corners so rising walls never clip the stakes
  const stakeHalfW = halfW + 0.78;
  const stakeHalfD = halfD + 0.78;

  const cedarTex = useMemo(() => getWoodPbrTextures('cedar'), []);
  const signCedarMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#B87444'),
      map: cedarTex.map,
      normalMap: cedarTex.normalMap,
      roughness: 0.48,
      metalness: 0.02,
    });
    return patchSeasonalMaterial(mat, {
      allowSnow: true,
      snowStrength: 0.45,
      allowWetness: true,
    });
  }, [cedarTex]);

  const darkFrameMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#1F242B'),
      roughness: 0.34,
      metalness: 0.68,
    });
    return patchSeasonalMaterial(mat, {
      allowSnow: true,
      snowStrength: 0.38,
      allowWetness: true,
    });
  }, []);

  const signTexture = useMemo(() => createPlotSignTexture(isHoveredInStreet), [isHoveredInStreet]);

  const axisBadges = useMemo(
    () => ({
      a: createAxisBadgeTexture('А'),
      b: createAxisBadgeTexture('Б'),
      v: createAxisBadgeTexture('В'),
      g: createAxisBadgeTexture('Г'),
      n1: createAxisBadgeTexture('1'),
      n2: createAxisBadgeTexture('2'),
      n3: createAxisBadgeTexture('3'),
      n4: createAxisBadgeTexture('4'),
    }),
    [],
  );

  const sotkasLabelTex = useMemo(
    () =>
      createGroundCalloutTexture(
        `УЧАСТОК ${fit.areaSotkas} СОТОК · ${fit.lotWidthM} × ${fit.lotDepthM} М · СВОБОДНО ${fit.remainingFreeAreaM2} М²`,
        '#EDA958',
      ),
    [fit.areaSotkas, fit.lotWidthM, fit.lotDepthM, fit.remainingFreeAreaM2],
  );

  const snipStreetTex = useMemo(
    () =>
      createGroundCalloutTexture(
        fit.fitsWithinSnipSetbacks
          ? 'КРАСНАЯ ЛИНИЯ УЛИЦЫ · ОТСТУП 5.0 М (СНиП ОК)'
          : 'ВНИМАНИЕ: ВЫХОД ЗА КРАСНУЮ ЛИНИЮ СНиП (5.0 / 3.0 М)',
        fit.fitsWithinSnipSetbacks ? '#E85D4A' : '#FF3B30',
      ),
    [fit.fitsWithinSnipSetbacks],
  );

  const snipSideTex = useMemo(
    () => createGroundCalloutTexture('ОТСТУП ОТ СОСЕДА · 3.0 М (СП 53.13330)', '#E85D4A'),
    [],
  );

  useEffect(() => {
    return () => {
      signTexture.dispose();
    };
  }, [signTexture]);

  useEffect(() => {
    return () => {
      sotkasLabelTex.dispose();
    };
  }, [sotkasLabelTex]);

  useEffect(() => {
    return () => {
      snipStreetTex.dispose();
    };
  }, [snipStreetTex]);

  useEffect(() => {
    return () => {
      signCedarMat.dispose();
      darkFrameMat.dispose();
      snipSideTex.dispose();
      Object.values(axisBadges).forEach((t) => t.dispose());
    };
  }, [signCedarMat, darkFrameMat, snipSideTex, axisBadges]);

  const laserGridUniforms = useMemo(
    () => ({
      uTime: GlobalSeasonalUniforms.uTime,
      uHalfFootprint: { value: new THREE.Vector2(halfW, halfD) },
      uLaserIntensity: { value: 0.92 },
    }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const signGlowUniforms = useMemo(
    () => ({
      uInteriorGlow: GlobalSeasonalUniforms.uInteriorGlow,
    }),
    [],
  );

  const laserBeamLoopRef = useRef<THREE.MeshBasicMaterial>(null);

  useFrame((_, delta) => {
    const dt = Math.min(Math.max(delta, 0), 0.1);
    const state = useSceneStore.getState();

    damp(laserGridUniforms.uHalfFootprint.value, 'x', halfW, 0.22, dt);
    damp(laserGridUniforms.uHalfFootprint.value, 'y', halfD, 0.22, dt);

    // Keep laser geodesy vivid before assembly and subtly glowing around the perimeter during/after assembly
    const assembledDim = THREE.MathUtils.lerp(
      1.0,
      0.46,
      THREE.MathUtils.clamp(state.assemblyProgress / 4.0, 0, 1),
    );
    const hoverBoost = state.mode === 'STREET_OVERVIEW' && state.hoveredHouseId === 'custom' ? 1.24 : 1.0;
    damp(laserGridUniforms.uLaserIntensity, 'value', 0.9 * assembledDim * hoverBoost, 0.25, dt);

    if (laserBeamLoopRef.current) {
      const pulse = 0.65 + 0.35 * Math.sin(GlobalSeasonalUniforms.uTime.value * 2.6);
      laserBeamLoopRef.current.opacity = pulse * assembledDim;
    }
  });

  // Reset body cursor cleanly on unmount
  useEffect(() => {
    return () => {
      if (typeof document !== 'undefined') {
        document.body.style.cursor = '';
      }
    };
  }, []);

  const handlePointerOver = (e: ThreeEvent<PointerEvent>) => {
    if (useSceneStore.getState().mode !== 'STREET_OVERVIEW') return;
    e.stopPropagation();
    setHoveredHouseId('custom');
    if (typeof document !== 'undefined') {
      document.body.style.cursor = 'pointer';
    }
  };

  const handlePointerOut = () => {
    if (useSceneStore.getState().hoveredHouseId === 'custom') {
      setHoveredHouseId(null);
    }
    if (typeof document !== 'undefined') {
      document.body.style.cursor = '';
    }
  };

  const handleClickToBuild = (e: ThreeEvent<MouseEvent>) => {
    if (useSceneStore.getState().mode !== 'STREET_OVERVIEW') return;
    e.stopPropagation();
    if (typeof document !== 'undefined') {
      document.body.style.cursor = '';
    }
    playWoodClickSound();
    enterCustomBuilder();
  };

  // Closed polyline coordinates for Sotkas fence boundary & SNiP red-line setback rectangle
  const lotHalfW = fit.lotWidthM * 0.5;
  const lotNorthZ = PLOT_FOUR_STREET_FRONT_Z;
  const lotSouthZ = PLOT_FOUR_STREET_FRONT_Z + fit.lotDepthM;

  const boundaryPoints = useMemo<ReadonlyArray<readonly [number, number, number]>>(
    () => [
      [-lotHalfW, 0.062, lotNorthZ],
      [lotHalfW, 0.062, lotNorthZ],
      [lotHalfW, 0.062, lotSouthZ],
      [-lotHalfW, 0.062, lotSouthZ],
      [-lotHalfW, 0.062, lotNorthZ],
    ],
    [lotHalfW, lotNorthZ, lotSouthZ],
  );

  const snipHalfW = Math.max(2, lotHalfW - SNIP_NEIGHBOR_SETBACK_M);
  const snipNorthZ = lotNorthZ + SNIP_STREET_SETBACK_M;
  const snipSouthZ = lotSouthZ - SNIP_NEIGHBOR_SETBACK_M;

  const snipRedLinePoints = useMemo<ReadonlyArray<readonly [number, number, number]>>(
    () => [
      [-snipHalfW, 0.068, snipNorthZ],
      [snipHalfW, 0.068, snipNorthZ],
      [snipHalfW, 0.068, snipSouthZ],
      [-snipHalfW, 0.068, snipSouthZ],
      [-snipHalfW, 0.068, snipNorthZ],
    ],
    [snipHalfW, snipNorthZ, snipSouthZ],
  );

  const laserLevelPoints = useMemo<ReadonlyArray<readonly [number, number, number]>>(
    () => [
      [PLOT_FOUR_ORIGIN_X - stakeHalfW, 0.56, PLOT_FOUR_ORIGIN_Z - stakeHalfD],
      [PLOT_FOUR_ORIGIN_X + stakeHalfW, 0.56, PLOT_FOUR_ORIGIN_Z - stakeHalfD],
      [PLOT_FOUR_ORIGIN_X + stakeHalfW, 0.56, PLOT_FOUR_ORIGIN_Z + stakeHalfD],
      [PLOT_FOUR_ORIGIN_X - stakeHalfW, 0.56, PLOT_FOUR_ORIGIN_Z + stakeHalfD],
      [PLOT_FOUR_ORIGIN_X - stakeHalfW, 0.56, PLOT_FOUR_ORIGIN_Z - stakeHalfD],
    ],
    [stakeHalfW, stakeHalfD],
  );

  const stakeCorners: ReadonlyArray<readonly [number, number]> = [
    [-stakeHalfW, -stakeHalfD],
    [stakeHalfW, -stakeHalfD],
    [stakeHalfW, stakeHalfD],
    [-stakeHalfW, stakeHalfD],
  ];

  const snipColor = fit.fitsWithinSnipSetbacks ? '#E85D4A' : '#FF3B30';

  return (
    <group name="plot-4-geodesy-canvas">
      {/* =====================================================================
          1. INTERACTIVE CLICK-TO-BUILD HIT ZONE ON PLOT #4 (STREET_OVERVIEW)
         ===================================================================== */}
      {isStreetOverview && (
        <mesh
          rotation={[-Math.PI / 2, 0, 0]}
          position={[PLOT_FOUR_ORIGIN_X, 0.044, PLOT_FOUR_ORIGIN_Z]}
          onPointerOver={handlePointerOver}
          onPointerOut={handlePointerOut}
          onClick={handleClickToBuild}
        >
          <planeGeometry args={[24, 24]} />
          <meshBasicMaterial transparent opacity={0} colorWrite={false} depthWrite={false} />
        </mesh>
      )}

      {/* =====================================================================
          2. ILLUMINATED TIMBER ARCHITECTURAL SIGN ([-6.5, 0, +6.5], facing street -Z)
         ===================================================================== */}
      <group
        position={[-6.5, 0, 6.5]}
        rotation={[0, Math.PI, 0]}
        onPointerOver={handlePointerOver}
        onPointerOut={handlePointerOut}
        onClick={handleClickToBuild}
      >
        {/* Twin Siberian cedar portal posts */}
        <mesh position={[-1.22, 0.98, 0]} material={signCedarMat} castShadow receiveShadow>
          <boxGeometry args={[0.14, 1.96, 0.14]} />
        </mesh>
        <mesh position={[1.22, 0.98, 0]} material={signCedarMat} castShadow receiveShadow>
          <boxGeometry args={[0.14, 1.96, 0.14]} />
        </mesh>
        {/* Top overhanging cedar & dark-metal architectural canopy */}
        <mesh position={[0, 1.94, 0]} material={signCedarMat} castShadow receiveShadow>
          <boxGeometry args={[2.76, 0.11, 0.32]} />
        </mesh>
        <mesh position={[0, 2.01, 0]} material={darkFrameMat} castShadow receiveShadow>
          <boxGeometry args={[2.82, 0.035, 0.36]} />
        </mesh>

        {/* Smoked-metal plaque cabinet */}
        <mesh position={[0, 1.24, 0]} material={darkFrameMat} castShadow>
          <boxGeometry args={[2.32, 1.16, 0.08]} />
        </mesh>

        {/* Front & back illuminated graphic plaques (readable from street & from Plot #4) */}
        <mesh position={[0, 1.24, 0.044]}>
          <planeGeometry args={[2.24, 1.10]} />
          <meshStandardMaterial
            map={signTexture}
            emissive="#FFFFFF"
            emissiveMap={signTexture}
            emissiveIntensity={0.62}
            roughness={0.35}
          />
        </mesh>
        <mesh position={[0, 1.24, -0.044]} rotation={[0, Math.PI, 0]}>
          <planeGeometry args={[2.24, 1.10]} />
          <meshStandardMaterial
            map={signTexture}
            emissive="#FFFFFF"
            emissiveMap={signTexture}
            emissiveIntensity={0.55}
            roughness={0.35}
          />
        </mesh>

        {/* Warm 2700K LED grazing light bar under sign canopy + snow amber glow decal (zero PointLight overhead) */}
        <mesh position={[0, 1.87, 0.09]}>
          <boxGeometry args={[2.16, 0.025, 0.03]} />
          <meshBasicMaterial color="#FFDCA6" />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.028, 0.2]} renderOrder={4}>
          <planeGeometry args={[4.4, 3.2]} />
          <shaderMaterial
            vertexShader={SIGN_GLOW_VERTEX}
            fragmentShader={SIGN_GLOW_FRAGMENT}
            uniforms={signGlowUniforms}
            transparent
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-4}
            polygonOffsetUnits={-4}
            blending={THREE.AdditiveBlending}
          />
        </mesh>
      </group>

      {/* =====================================================================
          3. LIVE LASER GEODESY ON SNOW ([0, 0, +16.0])
             4 survey stakes + breathing #EDA958 laser level + grid axes А–Г / 1–4
         ===================================================================== */}
      <group position={[PLOT_FOUR_ORIGIN_X, 0, PLOT_FOUR_ORIGIN_Z]}>
        {/* Projected #EDA958 Laser Architectural Grid on Snow (Layer 5: Y = 0.042, polygonOffset) */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.042, 0]} renderOrder={8}>
          <planeGeometry args={[28, 28]} />
          <shaderMaterial
            vertexShader={LASER_GRID_VERTEX}
            fragmentShader={LASER_GRID_FRAGMENT}
            uniforms={laserGridUniforms}
            transparent
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-5}
            polygonOffsetUnits={-5}
            blending={THREE.AdditiveBlending}
          />
        </mesh>

        {/* 4 Geodesic Survey Stakes driven into the snow around the active footprint */}
        {stakeCorners.map(([sx, sz], idx) => (
          <group key={idx} position={[sx, 0, sz]}>
            {/* Survey stake shaft */}
            <mesh position={[0, 0.44, 0]} material={darkFrameMat} castShadow>
              <cylinderGeometry args={[0.028, 0.032, 0.88, 8]} />
            </mesh>
            {/* High-visibility survey band */}
            <mesh position={[0, 0.68, 0]}>
              <cylinderGeometry args={[0.032, 0.032, 0.16, 8]} />
              <meshStandardMaterial color="#F2ECE1" roughness={0.4} />
            </mesh>
            {/* Glowing #EDA958 laser prism receiver head */}
            <mesh position={[0, 0.90, 0]}>
              <octahedronGeometry args={[0.068, 0]} />
              <meshStandardMaterial
                color="#FFE0B2"
                emissive="#EDA958"
                emissiveIntensity={2.5}
                toneMapped={false}
              />
            </mesh>
            {/* Vertical plumb laser beam down into snow */}
            <mesh position={[0, 0.44, 0]}>
              <cylinderGeometry args={[0.008, 0.008, 0.88, 6]} />
              <meshBasicMaterial
                ref={idx === 0 ? laserBeamLoopRef : undefined}
                color="#EDA958"
                transparent
                opacity={0.78}
              />
            </mesh>
          </group>
        ))}

        {/* Architectural Axis Medallions (А, Б, В, Г along X; 1, 2, 3, 4 along Z) */}
        {(
          [
            [-halfW, -halfD - 1.55, axisBadges.a],
            [-halfW * 0.333, -halfD - 1.55, axisBadges.b],
            [halfW * 0.333, -halfD - 1.55, axisBadges.v],
            [halfW, -halfD - 1.55, axisBadges.g],
            [-halfW - 1.55, -halfD, axisBadges.n1],
            [-halfW - 1.55, -halfD * 0.333, axisBadges.n2],
            [-halfW - 1.55, halfD * 0.333, axisBadges.n3],
            [-halfW - 1.55, halfD, axisBadges.n4],
          ] as const
        ).map(([bx, bz, tex], idx) => (
          <mesh
            key={idx}
            rotation={[-Math.PI / 2, 0, Math.PI]}
            position={[bx, 0.048, bz]}
            renderOrder={9}
          >
            <planeGeometry args={[0.62, 0.62]} />
            <meshBasicMaterial
              map={tex}
              transparent
              depthWrite={false}
              polygonOffset
              polygonOffsetFactor={-6}
              polygonOffsetUnits={-6}
            />
          </mesh>
        ))}
      </group>

      {/* Breathing Horizontal Amber Laser Level Beam connecting the 4 survey stakes */}
      <Line
        points={laserLevelPoints}
        color="#EDA958"
        lineWidth={2.0}
        transparent
        opacity={0.86}
      />

      {/* =====================================================================
          4. REAL PLOT SOTKAS (6 / 10 / 12 / 15 СОТОК) & SNiP RED-LINE OVERLAY
             5.0m Street Red-Line Setback + 3.0m Neighbor Setback (SP 53.13330)
         ===================================================================== */}
      {showSotkasAndSnip && (
        <group name="plot-4-sotkas-snip-overlay">
          {/* Crisp Projected Plot Boundary Fence Outline */}
          <Line
            points={boundaryPoints}
            color="#F2ECE1"
            lineWidth={2.2}
            transparent
            opacity={0.82}
          />

          {/* 4 Lot Corner Boundary Posts */}
          {(
            [
              [-lotHalfW, lotNorthZ],
              [lotHalfW, lotNorthZ],
              [lotHalfW, lotSouthZ],
              [-lotHalfW, lotSouthZ],
            ] as const
          ).map(([cx, cz], idx) => (
            <group key={idx} position={[cx, 0, cz]}>
              <mesh position={[0, 0.32, 0]} material={signCedarMat}>
                <boxGeometry args={[0.11, 0.64, 0.11]} />
              </mesh>
              <mesh position={[0, 0.66, 0]}>
                <boxGeometry args={[0.13, 0.04, 0.13]} />
                <meshBasicMaterial color="#EDA958" />
              </mesh>
            </group>
          ))}

          {/* Dashed 5m Street / 3m Neighbor SNiP Red-Line Setback Border */}
          <Line
            points={snipRedLinePoints}
            color={snipColor}
            lineWidth={2.4}
            dashed
            dashSize={0.62}
            gapSize={0.36}
            transparent
            opacity={0.92}
          />

          {/* Ground Callout Plaques (oriented for camera looking South toward Plot #4, Y = 0.054 + polygonOffset) */}
          <mesh
            rotation={[-Math.PI / 2, 0, Math.PI]}
            position={[0, 0.054, lotNorthZ + 0.65]}
            renderOrder={10}
          >
            <planeGeometry args={[6.8, 1.02]} />
            <meshBasicMaterial
              map={sotkasLabelTex}
              transparent
              depthWrite={false}
              polygonOffset
              polygonOffsetFactor={-7}
              polygonOffsetUnits={-7}
            />
          </mesh>

          <mesh
            rotation={[-Math.PI / 2, 0, Math.PI]}
            position={[0, 0.054, snipNorthZ - 0.62]}
            renderOrder={10}
          >
            <planeGeometry args={[6.2, 0.92]} />
            <meshBasicMaterial
              map={snipStreetTex}
              transparent
              depthWrite={false}
              polygonOffset
              polygonOffsetFactor={-7}
              polygonOffsetUnits={-7}
            />
          </mesh>

          <mesh
            rotation={[-Math.PI / 2, 0, Math.PI / 2]}
            position={[-snipHalfW + 0.55, 0.054, PLOT_FOUR_ORIGIN_Z]}
            renderOrder={10}
          >
            <planeGeometry args={[5.4, 0.82]} />
            <meshBasicMaterial
              map={snipSideTex}
              transparent
              depthWrite={false}
              polygonOffset
              polygonOffsetFactor={-7}
              polygonOffsetUnits={-7}
            />
          </mesh>
        </group>
      )}
    </group>
  );
}
