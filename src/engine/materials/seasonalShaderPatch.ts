import { damp } from 'maath/easing';
import * as THREE from 'three';
import type { Season } from '../../contracts';
import { useSceneStore } from '../../store';

/**
 * Shared live GPU uniform objects driving seasonal snow cover, spring wetness,
 * birch foliage warmth/density, interior 2700K window radiance, and the golden
 * "Wave of Craftsmanship" wall-material sweep across all patched materials.
 */
export interface GlobalSeasonalUniformMap {
  readonly uSnowAmount: { value: number };
  readonly uWetness: { value: number };
  readonly uFoliageWarmth: { value: number };
  readonly uLeafDensity: { value: number };
  readonly uTime: { value: number };
  readonly uInteriorGlow: { value: number };
  readonly uScannerWaveY: { value: number };
}

export const GlobalSeasonalUniforms: GlobalSeasonalUniformMap = {
  uSnowAmount: { value: 1.0 },
  uWetness: { value: 0.16 },
  uFoliageWarmth: { value: 0.0 },
  uLeafDensity: { value: 0.0 },
  uTime: { value: 0.0 },
  uInteriorGlow: { value: 1.0 },
  uScannerWaveY: { value: -3.0 },
};

/** Alias matching `docs/TECHNICAL_ARCHITECTURE.md` Section 5. */
export const GlobalAtmosphereUniforms = GlobalSeasonalUniforms;

/**
 * Shared live GPU camera-occlusion uniforms driving zero-CPU-cost smooth vertex-shader
 * architectural maquette tuck/scale-down whenever perimeter conifers or birches cross
 * directly in front of the camera lens or sightline to the inspected house / Plot #4.
 */
export interface GlobalCameraOcclusionUniformMap {
  readonly uCamPos: { value: THREE.Vector3 };
  readonly uFocusPos: { value: THREE.Vector3 };
  readonly uFocusActive: { value: number };
}

export const GlobalCameraOcclusionUniforms: GlobalCameraOcclusionUniformMap = {
  uCamPos: { value: new THREE.Vector3(-11.5, 12.6, 31.5) },
  uFocusPos: { value: new THREE.Vector3(0, 2.5, -15.5) },
  uFocusActive: { value: 0.0 },
};

interface SeasonalTargets {
  readonly snowAmount: number;
  readonly wetness: number;
  readonly foliageWarmth: number;
  readonly leafDensity: number;
}

const SEASONAL_TARGETS: Readonly<Record<Season, SeasonalTargets>> = {
  winter: {
    snowAmount: 1.0,
    wetness: 0.14,
    foliageWarmth: 0.0,
    leafDensity: 0.0,
  },
  spring: {
    snowAmount: 0.0,
    wetness: 0.66,
    foliageWarmth: 0.04,
    leafDensity: 0.78,
  },
  summer: {
    snowAmount: 0.0,
    wetness: 0.06,
    foliageWarmth: 0.18,
    leafDensity: 1.0,
  },
  autumn: {
    snowAmount: 0.0,
    wetness: 0.36,
    foliageWarmth: 1.0,
    leafDensity: 0.88,
  },
};

// Golden "Wave of Craftsmanship" scanner sweep state
let scannerSweepActive = false;
let scannerSweepElapsed = 0;
const SCANNER_SWEEP_DURATION_S = 1.15;
const SCANNER_START_Y = -0.35;
const SCANNER_END_Y = 9.8;

let storeWatchInitialized = false;
let seasonalUniformsInitialized = false;
let lastWatchedWallSignature = '';

function computeWallSignature(): string {
  const s = useSceneStore.getState();
  return [
    s.houseConfigs.begonia.wallSystem,
    s.houseConfigs.begonia.facadeColor,
    s.houseConfigs.acacia.wallSystem,
    s.houseConfigs.acacia.facadeColor,
    s.houseConfigs.junko.wallSystem,
    s.houseConfigs.junko.facadeColor,
    s.customParams.wallSystem,
    s.customParams.facadeColor,
    s.compareWallSystem ?? '',
  ].join('|');
}

/** Triggers the golden "Wave of Craftsmanship" upward scan across timber walls. */
export function triggerCraftsmanshipScannerWave(): void {
  scannerSweepActive = true;
  scannerSweepElapsed = 0;
  GlobalSeasonalUniforms.uScannerWaveY.value = SCANNER_START_Y;
}

function ensureStoreScannerSubscription(): void {
  if (storeWatchInitialized) {
    return;
  }
  storeWatchInitialized = true;
  lastWatchedWallSignature = computeWallSignature();

  useSceneStore.subscribe(() => {
    const nextSig = computeWallSignature();
    if (nextSig !== lastWatchedWallSignature) {
      lastWatchedWallSignature = nextSig;
      triggerCraftsmanshipScannerWave();
    }
  });
}

/** Computes target 2700K interior window & lantern glow from continuous `sunHour` (`0..24`). */
export function computeInteriorGlowTarget(sunHour: number): number {
  // Bright daytime (08:30 .. 15:45) -> minimal interior glow; twilight/evening/night -> warm 1.0 glow
  if (sunHour >= 8.5 && sunHour <= 15.6) {
    return 0.14;
  }
  if (sunHour > 15.6 && sunHour < 17.4) {
    const t = (sunHour - 15.6) / (17.4 - 15.6);
    return 0.14 + t * t * (3 - 2 * t) * 0.88;
  }
  if (sunHour >= 5.5 && sunHour < 8.5) {
    const t = (sunHour - 5.5) / (8.5 - 5.5);
    return 1.0 - t * t * (3 - 2 * t) * 0.86;
  }
  return 1.02;
}

/**
 * Smoothly damps `GlobalSeasonalUniforms` in `useFrame` directly from `useSceneStore.getState()`.
 * `smoothTime = 0.38s` settles snow accumulation / roof-ridge downward melt in `~1.2s`.
 */
export function updateGlobalSeasonalUniforms(delta: number): void {
  ensureStoreScannerSubscription();

  const dt = Math.min(Math.max(delta, 0), 0.1);
  const state = useSceneStore.getState();
  const targets = SEASONAL_TARGETS[state.season];
  const targetGlow = computeInteriorGlowTarget(state.sunHour);

  GlobalSeasonalUniforms.uTime.value += dt;

  // Snap to hydrated initial season/time on frame 0 (e.g. `#cfg=` deep links opened in Autumn/Summer)
  if (!seasonalUniformsInitialized) {
    seasonalUniformsInitialized = true;
    GlobalSeasonalUniforms.uSnowAmount.value = targets.snowAmount;
    GlobalSeasonalUniforms.uWetness.value = targets.wetness;
    GlobalSeasonalUniforms.uFoliageWarmth.value = targets.foliageWarmth;
    GlobalSeasonalUniforms.uLeafDensity.value = targets.leafDensity;
    GlobalSeasonalUniforms.uInteriorGlow.value = targetGlow;
  } else {
    // ~1.2s physical snow melt / accumulation settle (exponential damping smoothTime = 0.38)
    damp(GlobalSeasonalUniforms.uSnowAmount, 'value', targets.snowAmount, 0.38, dt);
    damp(GlobalSeasonalUniforms.uWetness, 'value', targets.wetness, 0.45, dt);
    damp(GlobalSeasonalUniforms.uFoliageWarmth, 'value', targets.foliageWarmth, 0.5, dt);
    damp(GlobalSeasonalUniforms.uLeafDensity, 'value', targets.leafDensity, 0.48, dt);
    damp(GlobalSeasonalUniforms.uInteriorGlow, 'value', targetGlow, 0.32, dt);
  }

  if (scannerSweepActive) {
    scannerSweepElapsed += dt;
    const t = Math.min(1, scannerSweepElapsed / SCANNER_SWEEP_DURATION_S);
    // Ease-out cubic upward scan across facade courses
    const eased = 1 - Math.pow(1 - t, 2.4);
    GlobalSeasonalUniforms.uScannerWaveY.value =
      SCANNER_START_Y + (SCANNER_END_Y - SCANNER_START_Y) * eased;

    if (t >= 1) {
      scannerSweepActive = false;
      GlobalSeasonalUniforms.uScannerWaveY.value = -3.0;
    }
  }
}

export interface PatchSeasonalMaterialOptions {
  /** Enables world-normal + procedural 2D drift snow accumulation & ridge-downward melt. */
  readonly allowSnow?: boolean;
  /** Peak snow blanket opacity/coverage (`0..1`, default `0.88`). */
  readonly snowStrength?: number;
  /** Enables spring snowmelt / wet cobblestone & timber specular darkening. */
  readonly allowWetness?: boolean;
  /** Enables the golden "Wave of Craftsmanship" upward scan line on timber walls. */
  readonly allowScannerWave?: boolean;
  /** Enables organic seasonal meadow grass tint shifting (Spring moss -> Summer turf -> Autumn russet). */
  readonly allowSeasonalGrassTint?: boolean;
}

interface SeasonalMaterialUserData {
  __kedrSeasonalPatched?: boolean;
  __kedrSnowStrengthUniform?: { value: number };
  __kedrAllowSnowUniform?: { value: number };
  __kedrAllowWetnessUniform?: { value: number };
  __kedrAllowScannerUniform?: { value: number };
  __kedrAllowGrassTintUniform?: { value: number };
}

const SEASONAL_VERTEX_HEADER = /* glsl */ `
varying vec3 vKedrWorldPos;
varying vec3 vKedrWorldNormal;
`;

const SEASONAL_VERTEX_BODY = /* glsl */ `
vec4 kedrLocalPos = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  kedrLocalPos = instanceMatrix * kedrLocalPos;
#endif
vKedrWorldPos = ( modelMatrix * kedrLocalPos ).xyz;

vec3 kedrObjNormal = objectNormal;
#ifdef USE_INSTANCING
  kedrObjNormal = mat3( instanceMatrix ) * kedrObjNormal;
#endif
vKedrWorldNormal = normalize( mat3( modelMatrix ) * kedrObjNormal );
`;

const SEASONAL_FRAGMENT_HEADER = /* glsl */ `
uniform float uSnowAmount;
uniform float uWetness;
uniform float uFoliageWarmth;
uniform float uTime;
uniform float uInteriorGlow;
uniform float uScannerWaveY;
uniform float uKedrSnowStrength;
uniform float uKedrAllowSnow;
uniform float uKedrAllowWetness;
uniform float uKedrAllowScanner;
uniform float uKedrAllowGrassTint;

varying vec3 vKedrWorldPos;
varying vec3 vKedrWorldNormal;

float kedrHash21( vec2 p ) {
  p = fract( p * vec2( 123.34, 456.21 ) );
  p += dot( p, p + 45.32 );
  return fract( p.x * p.y );
}

float kedrNoise2D( vec2 p ) {
  vec2 i = floor( p );
  vec2 f = fract( p );
  vec2 u = f * f * ( 3.0 - 2.0 * f );
  float a = kedrHash21( i );
  float b = kedrHash21( i + vec2( 1.0, 0.0 ) );
  float c = kedrHash21( i + vec2( 0.0, 1.0 ) );
  float d = kedrHash21( i + vec2( 1.0, 1.0 ) );
  return mix( mix( a, b, u.x ), mix( c, d, u.x ), u.y );
}

float kedrFbm2D( vec2 p ) {
  float v = 0.0;
  v += 0.64 * kedrNoise2D( p );
  v += 0.36 * kedrNoise2D( p * 2.37 + vec2( 11.3, 7.1 ) );
  return v;
}

float kedrComputeSnowMask( vec3 worldPos, vec3 worldNormal ) {
  if ( uKedrAllowSnow < 0.5 || uSnowAmount <= 0.004 ) {
    return 0.0;
  }
  float upDot = clamp( normalize( worldNormal ).y, 0.0, 1.0 );
  float drift = kedrFbm2D( worldPos.xz * 0.42 ) * 0.66 + kedrNoise2D( worldPos.xz * 1.95 ) * 0.34;

  // Physical ridge-downward melt: elevated roof ridges (Y ~ 5..9m) melt first as uSnowAmount -> 0
  float ridgeExposure = clamp( worldPos.y / 8.5, 0.0, 1.0 );
  float meltThreshold = mix( 1.06, -0.14, uSnowAmount ) + ridgeExposure * 0.34 * ( 1.0 - uSnowAmount );

  float slopePotential = smoothstep( 0.31, 0.67, upDot + ( drift - 0.5 ) * 0.24 );
  float rawCover = smoothstep(
    meltThreshold - 0.16,
    meltThreshold + 0.22,
    slopePotential * ( 0.72 + drift * 0.38 )
  );

  return clamp( rawCover * uKedrSnowStrength * smoothstep( 0.008, 0.15, uSnowAmount ), 0.0, 1.0 );
}
`;

/**
 * Patches any PBR `THREE.Material` (`MeshStandardMaterial` / `MeshPhysicalMaterial`)
 * with seasonal snow accumulation, ridge-downward melting, wetness reflections, frost micro-sparkle,
 * and the golden "Wave of Craftsmanship" wall scanner.
 *
 * Strictly chains any existing `material.onBeforeCompile` and appends to `customProgramCacheKey`
 * so it composes seamlessly in either order with Worktree A's `patchAssemblyMaterial`.
 */
export function patchSeasonalMaterial<T extends THREE.Material>(
  material: T,
  options: PatchSeasonalMaterialOptions = {},
): T {
  const allowSnow = options.allowSnow ?? true;
  const snowStrength = options.snowStrength ?? 0.88;
  const allowWetness = options.allowWetness ?? true;
  const allowScannerWave = options.allowScannerWave ?? false;
  const allowSeasonalGrassTint = options.allowSeasonalGrassTint ?? false;

  const userData = material.userData as SeasonalMaterialUserData;
  if (userData.__kedrSeasonalPatched) {
    if (userData.__kedrSnowStrengthUniform) {
      userData.__kedrSnowStrengthUniform.value = snowStrength;
    }
    if (userData.__kedrAllowSnowUniform) {
      userData.__kedrAllowSnowUniform.value = allowSnow ? 1 : 0;
    }
    if (userData.__kedrAllowWetnessUniform) {
      userData.__kedrAllowWetnessUniform.value = allowWetness ? 1 : 0;
    }
    if (userData.__kedrAllowScannerUniform) {
      userData.__kedrAllowScannerUniform.value = allowScannerWave ? 1 : 0;
    }
    if (userData.__kedrAllowGrassTintUniform) {
      userData.__kedrAllowGrassTintUniform.value = allowSeasonalGrassTint ? 1 : 0;
    }
    return material;
  }

  const uKedrSnowStrength = { value: snowStrength };
  const uKedrAllowSnow = { value: allowSnow ? 1 : 0 };
  const uKedrAllowWetness = { value: allowWetness ? 1 : 0 };
  const uKedrAllowScanner = { value: allowScannerWave ? 1 : 0 };
  const uKedrAllowGrassTint = { value: allowSeasonalGrassTint ? 1 : 0 };

  userData.__kedrSeasonalPatched = true;
  userData.__kedrSnowStrengthUniform = uKedrSnowStrength;
  userData.__kedrAllowSnowUniform = uKedrAllowSnow;
  userData.__kedrAllowWetnessUniform = uKedrAllowWetness;
  userData.__kedrAllowScannerUniform = uKedrAllowScanner;
  userData.__kedrAllowGrassTintUniform = uKedrAllowGrassTint;

  const prevOnBeforeCompile = material.onBeforeCompile;
  const prevCacheKey = material.customProgramCacheKey
    ? material.customProgramCacheKey.bind(material)
    : null;

  const patchKeySuffix = `|kedr-season-v2:${allowSnow ? 1 : 0}:${allowWetness ? 1 : 0}:${allowScannerWave ? 1 : 0}:${allowSeasonalGrassTint ? 1 : 0}`;
  material.customProgramCacheKey = function customSeasonalCacheKey(): string {
    const base = prevCacheKey ? prevCacheKey() : '';
    return `${base}${patchKeySuffix}`;
  };

  material.onBeforeCompile = function seasonalOnBeforeCompile(
    shader: THREE.WebGLProgramParametersWithUniforms,
    renderer: THREE.WebGLRenderer,
  ): void {
    if (prevOnBeforeCompile) {
      prevOnBeforeCompile.call(material, shader, renderer);
    }

    // Bind global and per-material seasonal uniforms
    shader.uniforms.uSnowAmount = GlobalSeasonalUniforms.uSnowAmount;
    shader.uniforms.uWetness = GlobalSeasonalUniforms.uWetness;
    shader.uniforms.uFoliageWarmth = GlobalSeasonalUniforms.uFoliageWarmth;
    shader.uniforms.uTime = GlobalSeasonalUniforms.uTime;
    shader.uniforms.uInteriorGlow = GlobalSeasonalUniforms.uInteriorGlow;
    shader.uniforms.uScannerWaveY = GlobalSeasonalUniforms.uScannerWaveY;
    shader.uniforms.uKedrSnowStrength = uKedrSnowStrength;
    shader.uniforms.uKedrAllowSnow = uKedrAllowSnow;
    shader.uniforms.uKedrAllowWetness = uKedrAllowWetness;
    shader.uniforms.uKedrAllowScanner = uKedrAllowScanner;
    shader.uniforms.uKedrAllowGrassTint = uKedrAllowGrassTint;

    if (
      shader.vertexShader.includes('#include <project_vertex>') &&
      shader.vertexShader.includes('#include <beginnormal_vertex>') &&
      !shader.vertexShader.includes('vKedrWorldPos')
    ) {
      shader.vertexShader = `${SEASONAL_VERTEX_HEADER}\n${shader.vertexShader}`.replace(
        '#include <project_vertex>',
        `#include <project_vertex>\n${SEASONAL_VERTEX_BODY}`,
      );
    }

    if (
      shader.fragmentShader.includes('#include <map_fragment>') &&
      !shader.fragmentShader.includes('kedrComputeSnowMask')
    ) {
      let frag = `${SEASONAL_FRAGMENT_HEADER}\n${shader.fragmentShader}`;

      // 1. Albedo snow blanket (with #1A2636 Blue Hour cavity shadow tint & warm bounce reflectance) + wetness darkening
      frag = frag.replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        float kedrSnowMask = kedrComputeSnowMask( vKedrWorldPos, vKedrWorldNormal );
        float kedrWetMask = uKedrAllowWetness * uWetness * ( 1.0 - kedrSnowMask );

        if ( uKedrAllowGrassTint > 0.5 && kedrSnowMask < 0.99 ) {
          // Large-scale organic meadow/moss variation eliminates visible tiling across 210m ground
          float macroVar = kedrFbm2D( vKedrWorldPos.xz * 0.065 );
          float detailVar = kedrNoise2D( vKedrWorldPos.xz * 0.24 );
          vec3 mossTone = vec3( 0.84, 0.96, 0.82 );
          vec3 dryTurfTone = vec3( 1.08, 1.02, 0.84 );
          diffuseColor.rgb *= mix( mossTone, dryTurfTone, clamp( macroVar * 0.72 + detailVar * 0.28, 0.0, 1.0 ) );

          // Autumn russet/ochre meadow & fallen golden leaf dapple
          float autumnBlend = smoothstep( 0.28, 0.95, uFoliageWarmth );
          if ( autumnBlend > 0.005 ) {
            vec3 russetMeadow = diffuseColor.rgb * vec3( 1.24, 0.88, 0.54 ) + vec3( 0.045, 0.028, 0.008 ) * detailVar;
            diffuseColor.rgb = mix( diffuseColor.rgb, russetMeadow, autumnBlend * 0.78 );
          }
        }

        if ( kedrWetMask > 0.001 ) {
          diffuseColor.rgb *= mix( 1.0, 0.74, kedrWetMask );
        }

        if ( kedrSnowMask > 0.001 ) {
          float kedrUp = clamp( normalize( vKedrWorldNormal ).y, 0.0, 1.0 );
          float kedrMicroDrift = kedrFbm2D( vKedrWorldPos.xz * 0.16 ) * 0.55 + kedrNoise2D( vKedrWorldPos.xz * 3.4 ) * 0.45;
          // Cool twilight snow shadow undertone (#1A2636) blending into fresh crisp powder (#EEF3FA)
          vec3 kedrBlueHourShadow = vec3( 0.102, 0.149, 0.212 );
          vec3 kedrFreshPowder = vec3( 0.92, 0.95, 0.985 );
          vec3 kedrSnowAlbedo = mix(
            kedrBlueHourShadow,
            kedrFreshPowder,
            clamp( 0.74 + 0.18 * kedrUp + 0.10 * kedrMicroDrift, 0.0, 1.0 )
          );
          diffuseColor.rgb = mix( diffuseColor.rgb, kedrSnowAlbedo, kedrSnowMask );
        }`,
      );

      // 2. Physical roughness adjustment for snow crystal blanket vs wet spring sheen
      if (frag.includes('#include <roughnessmap_fragment>')) {
        frag = frag.replace(
          '#include <roughnessmap_fragment>',
          /* glsl */ `#include <roughnessmap_fragment>
          if ( kedrWetMask > 0.001 ) {
            roughnessFactor = mix( roughnessFactor, 0.21, kedrWetMask * 0.85 );
          }
          if ( kedrSnowMask > 0.001 ) {
            roughnessFactor = mix( roughnessFactor, 0.68, kedrSnowMask );
          }`,
        );
      }

      if (frag.includes('#include <metalnessmap_fragment>')) {
        frag = frag.replace(
          '#include <metalnessmap_fragment>',
          /* glsl */ `#include <metalnessmap_fragment>
          if ( kedrSnowMask > 0.001 ) {
            metalnessFactor = mix( metalnessFactor, 0.0, kedrSnowMask );
          }`,
        );
      }

      // 3. Delicate frost micro-sparkle under street lanterns + Golden "Wave of Craftsmanship" scan line
      if (frag.includes('#include <emissivemap_fragment>')) {
        frag = frag.replace(
          '#include <emissivemap_fragment>',
          /* glsl */ `#include <emissivemap_fragment>
          if ( kedrSnowMask > 0.12 ) {
            vec2 crystalCell = floor( vKedrWorldPos.xz * 48.0 + vKedrWorldPos.y * 23.0 );
            float crystalSeed = kedrHash21( crystalCell );
            if ( crystalSeed > 0.965 ) {
              float viewGlint = fract( crystalSeed * 97.31 + dot( normalize( vViewPosition ), vec3( 1.7, 2.3, 1.9 ) ) * 2.4 );
              float sparkle = smoothstep( 0.91, 0.995, viewGlint );
              // Warm 2700K lantern glint mixed with crisp ice reflection
              vec3 sparkleTint = mix( vec3( 0.76, 0.86, 1.0 ), vec3( 1.0, 0.80, 0.52 ), clamp( uInteriorGlow, 0.0, 1.0 ) );
              totalEmissiveRadiance += sparkleTint * sparkle * kedrSnowMask * ( 0.35 + 0.65 * uInteriorGlow );
            }
          }

          if ( uKedrAllowScanner > 0.5 && uScannerWaveY > -1.0 && uScannerWaveY < 11.0 ) {
            float waveDelta = uScannerWaveY - vKedrWorldPos.y;
            float laserCore = exp( -abs( waveDelta ) * 22.0 );
            float trailingWash = smoothstep( 0.95, 0.0, waveDelta ) * step( 0.0, waveDelta ) * 0.20;
            vec3 cedarLaserAmber = vec3( 0.93, 0.663, 0.345 );
            totalEmissiveRadiance += cedarLaserAmber * ( laserCore * 1.65 + trailingWash );
          }`,
        );
      }

      shader.fragmentShader = frag;
    }
  };

  material.needsUpdate = true;
  return material;
}

const TREE_OCCLUSION_VERTEX_HEADER = /* glsl */ `
uniform vec3 uCamPos;
uniform vec3 uFocusPos;
uniform float uFocusActive;
`;

const TREE_OCCLUSION_VERTEX_BODY = /* glsl */ `
{
  vec3 kedrInstOrigin = ( modelMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
  #ifdef USE_INSTANCING
    kedrInstOrigin = ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
  #endif

  vec2 kedrTreeXZ = kedrInstOrigin.xz;
  vec2 kedrCamXZ = uCamPos.xz;
  vec2 kedrFocusXZ = uFocusPos.xz;

  // 1. Tight camera lens proximity clearance (dCam < 5.2m)
  float kedrDCam = length( kedrTreeXZ - kedrCamXZ );
  float kedrProxBlock = 1.0 - smoothstep( 2.0, 5.2, kedrDCam );

  // 2. Tight surgical sightline cone between camera and active house (t in [0.10, 0.78], perpDist < 4.8m)
  float kedrRayBlock = 0.0;
  if ( uFocusActive > 0.01 ) {
    vec2 kedrSeg = kedrFocusXZ - kedrCamXZ;
    float kedrSegLen = max( length( kedrSeg ), 0.001 );
    vec2 kedrSegDir = kedrSeg / kedrSegLen;
    vec2 kedrToTree = kedrTreeXZ - kedrCamXZ;
    float kedrProj = dot( kedrToTree, kedrSegDir );
    float kedrT = kedrProj / kedrSegLen;

    float kedrAlongMask = smoothstep( 0.06, 0.14, kedrT ) * ( 1.0 - smoothstep( 0.72, 0.82, kedrT ) );
    float kedrClampedProj = clamp( kedrProj, kedrSegLen * 0.10, kedrSegLen * 0.78 );
    float kedrPerpDist = length( kedrToTree - kedrSegDir * kedrClampedProj );
    kedrRayBlock = kedrAlongMask * ( 1.0 - smoothstep( 1.9, 4.8, kedrPerpDist ) ) * uFocusActive;
  }

  float kedrVis = clamp( 1.0 - max( kedrProxBlock, kedrRayBlock ), 0.0, 1.0 );
  float kedrSmoothVis = kedrVis * kedrVis * ( 3.0 - 2.0 * kedrVis );

  // Architectural maquette smooth tuck toward ground root (0, 0, 0) — zero checkerboard discard!
  if ( kedrSmoothVis < 0.05 ) {
    transformed *= 0.0;
  } else if ( kedrSmoothVis < 0.999 ) {
    transformed.xz *= mix( 0.08, 1.0, kedrSmoothVis );
    transformed.y *= kedrSmoothVis;
  }
}
`;

/**
 * Patches instanced tree materials (trunks & crowns) with a GPU-only smooth vertex-shader
 * architectural maquette tuck/scale-down whenever a tree enters the camera lens proximity
 * (`dCam < 5.2m`) or crosses directly along the sightline to the inspected house (`perpDist < 4.8m`,
 * `t ∈ [0.10, 0.78]`). Zero screen-space checkerboard discard, zero alpha-sort artifacts,
 * zero per-frame CPU tree iteration, and composable with `patchSeasonalMaterial`.
 */
export function patchCameraTreeOcclusion<T extends THREE.Material>(material: T): T {
  const userData = material.userData as { __kedrTreeOccPatched?: boolean };
  if (userData.__kedrTreeOccPatched) {
    return material;
  }
  userData.__kedrTreeOccPatched = true;

  const prevOnBeforeCompile = material.onBeforeCompile;
  const prevCacheKey = material.customProgramCacheKey
    ? material.customProgramCacheKey.bind(material)
    : null;

  material.customProgramCacheKey = function treeOccCacheKey(): string {
    const base = prevCacheKey ? prevCacheKey() : '';
    return `${base}|kedr-tree-occ-v2`;
  };

  material.onBeforeCompile = function treeOccOnBeforeCompile(
    shader: THREE.WebGLProgramParametersWithUniforms,
    renderer: THREE.WebGLRenderer,
  ): void {
    if (prevOnBeforeCompile) {
      prevOnBeforeCompile.call(material, shader, renderer);
    }

    shader.uniforms.uCamPos = GlobalCameraOcclusionUniforms.uCamPos;
    shader.uniforms.uFocusPos = GlobalCameraOcclusionUniforms.uFocusPos;
    shader.uniforms.uFocusActive = GlobalCameraOcclusionUniforms.uFocusActive;

    if (
      shader.vertexShader.includes('#include <project_vertex>') &&
      !shader.vertexShader.includes('kedrSmoothVis')
    ) {
      shader.vertexShader = `${TREE_OCCLUSION_VERTEX_HEADER}\n${shader.vertexShader}`.replace(
        '#include <project_vertex>',
        `${TREE_OCCLUSION_VERTEX_BODY}\n#include <project_vertex>`,
      );
    }
  };

  material.needsUpdate = true;
  return material;
}
