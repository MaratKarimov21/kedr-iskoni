import { Environment, Lightformer } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { Bloom, EffectComposer, N8AO, Vignette } from '@react-three/postprocessing';
import { damp, damp3, dampC } from 'maath/easing';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { QualityTier, Season } from '../../contracts';
import { useSoundscapeSync } from '../../engine/audio';
import { updateGlobalSeasonalUniforms } from '../../engine/materials';
import { useSceneStore } from '../../store';

const DEG2RAD = Math.PI / 180;

interface SkyMoodTarget {
  readonly zenith: THREE.ColorRepresentation;
  readonly horizon: THREE.ColorRepresentation;
  readonly nadir: THREE.ColorRepresentation;
  readonly horizonGlow: THREE.ColorRepresentation;
  readonly fogColor: THREE.ColorRepresentation;
  readonly fogDensity: number;
  readonly keyColor: THREE.ColorRepresentation;
  readonly keyIntensity: number;
  readonly hemiSky: THREE.ColorRepresentation;
  readonly hemiGround: THREE.ColorRepresentation;
  readonly hemiIntensity: number;
  readonly ambientColor: THREE.ColorRepresentation;
  readonly ambientIntensity: number;
  readonly horizonGlowStrength: number;
  readonly starStrength: number;
}

const SEASON_MAX_SOLAR_ELEVATION_DEG: Readonly<Record<Season, number>> = {
  winter: 22,
  spring: 44,
  summer: 58,
  autumn: 38,
};

function blendTriadColor(
  dayHex: string,
  dayWeight: number,
  blueHex: string,
  blueWeight: number,
  nightHex: string,
  nightWeight: number,
): THREE.Color {
  const d = new THREE.Color(dayHex);
  const b = new THREE.Color(blueHex);
  const n = new THREE.Color(nightHex);
  return new THREE.Color(
    d.r * dayWeight + b.r * blueWeight + n.r * nightWeight,
    d.g * dayWeight + b.g * blueWeight + n.g * nightWeight,
    d.b * dayWeight + b.b * blueWeight + n.b * nightWeight,
  );
}

/**
 * Computes solar direction & atmospheric palette continuously from `sunHour` (`0..24`),
 * `compassAzimuthDeg` (`0..360°`), and `season`.
 *
 * Calibrated so default `'winter'` + `'evening'` (`17.5h`) delivers authentic Nordic/Siberian
 * Blue Hour (`#0D1726` zenith, `#24344D` horizon, `#1A2636` snow shadows, crisp moonlight shadows).
 */
function evaluateAtmosphereTargets(
  season: Season,
  sunHour: number,
  compassAzimuthDeg: number,
): {
  readonly sunDir: THREE.Vector3;
  readonly keyLightPos: THREE.Vector3;
  readonly mood: SkyMoodTarget;
} {
  const maxElevRad = SEASON_MAX_SOLAR_ELEVATION_DEG[season] * DEG2RAD;
  // Local solar noon at 13:00; 17.5h in winter sits ~4° below horizon (authentic Blue Hour)
  const hourPhase = ((sunHour - 13.0) / 12.0) * Math.PI;
  const elevRad = maxElevRad - 42 * DEG2RAD * (1 - Math.cos(hourPhase));

  // Solar azimuth rotates continuously through the day + user's Solar Insolation Compass offset
  const azimuthRad = hourPhase * 0.88 + compassAzimuthDeg * DEG2RAD + Math.PI * 0.18;

  const cosElev = Math.cos(elevRad);
  const sunDir = new THREE.Vector3(
    Math.sin(azimuthRad) * cosElev,
    Math.sin(elevRad),
    -Math.cos(azimuthRad) * cosElev,
  ).normalize();

  const elevDeg = elevRad / DEG2RAD;

  // Normalized atmospheric blend weights: day vs blue-hour twilight vs deep night
  const dayWeight = THREE.MathUtils.smoothstep(elevDeg, -1.0, 12.0);
  const nightWeight = 1.0 - THREE.MathUtils.smoothstep(elevDeg, -16.0, -5.5);
  const blueHourWeight = Math.max(0, 1.0 - dayWeight - nightWeight);

  // Key directional light orbits with the sun during day/dusk, and smoothly hands off
  // to an elevated Arctic silver-blue moon/twilight key vector during Blue Hour & Night
  const moonDir = new THREE.Vector3(
    -Math.sin(azimuthRad + 0.65) * 0.76,
    0.58,
    Math.cos(azimuthRad + 0.65) * 0.76,
  ).normalize();

  const activeLightDir = new THREE.Vector3()
    .copy(sunDir)
    .multiplyScalar(dayWeight)
    .addScaledVector(
      new THREE.Vector3(sunDir.x, Math.max(0.36, sunDir.y + 0.44), sunDir.z).normalize(),
      blueHourWeight,
    )
    .addScaledVector(moonDir, nightWeight)
    .normalize();

  const keyLightPos = activeLightDir.multiplyScalar(78);

  // Interpolate curated Editorial Siberian sky & lighting tokens
  const zenith = blendTriadColor(
    season === 'winter' ? '#4973A6' : '#3168AD',
    dayWeight,
    '#0D1726',
    blueHourWeight,
    '#060B13',
    nightWeight,
  );

  const horizon = blendTriadColor(
    season === 'winter' ? '#CEDBE9' : '#BBD5EE',
    dayWeight,
    '#76849D',
    blueHourWeight,
    '#121D2E',
    nightWeight,
  );

  const nadir = blendTriadColor(
    season === 'winter' ? '#8EA2BA' : '#4C5E4E',
    dayWeight,
    '#101926',
    blueHourWeight,
    '#070C14',
    nightWeight,
  );

  const horizonGlow = blendTriadColor(
    '#FFE4BD',
    dayWeight,
    '#C18268',
    blueHourWeight,
    '#1E2F48',
    nightWeight,
  );

  const fogColor = blendTriadColor(
    season === 'winter' ? '#C7D6E6' : '#B9CFE3',
    dayWeight,
    '#546587',
    blueHourWeight,
    '#0C1421',
    nightWeight,
  );

  const keyColor = blendTriadColor(
    season === 'winter' ? '#FFF1DC' : '#FFF5E4',
    dayWeight,
    '#A2C0F2',
    blueHourWeight,
    '#516F99',
    nightWeight,
  );

  const hemiSky = blendTriadColor(
    '#BFD6F2',
    dayWeight,
    '#8199BE',
    blueHourWeight,
    '#1B2B44',
    nightWeight,
  );

  // Cool twilight snow shadow undertone (#1A2636) in Blue Hour
  const hemiGround = blendTriadColor(
    season === 'winter' ? '#6F8299' : '#3E4D3B',
    dayWeight,
    '#566483',
    blueHourWeight,
    '#0E1622',
    nightWeight,
  );

  const ambientColor = blendTriadColor(
    '#DCE7F5',
    dayWeight,
    '#A6A5B6',
    blueHourWeight,
    '#141E2E',
    nightWeight,
  );

  const baseFogDensity = season === 'winter' ? 0.0092 : season === 'autumn' ? 0.0064 : 0.0046;
  const fogDensity =
    baseFogDensity * (0.62 * dayWeight + 1.0 * blueHourWeight + 1.12 * nightWeight);

  return {
    sunDir,
    keyLightPos,
    mood: {
      zenith,
      horizon,
      nadir,
      horizonGlow,
      fogColor,
      fogDensity,
      keyColor,
      keyIntensity: 2.55 * dayWeight + 1.75 * blueHourWeight + 0.62 * nightWeight,
      hemiSky,
      hemiGround,
      hemiIntensity: 1.05 * dayWeight + 1.05 * blueHourWeight + 0.58 * nightWeight,
      ambientColor,
      ambientIntensity: 0.42 * dayWeight + 0.48 * blueHourWeight + 0.22 * nightWeight,
      horizonGlowStrength: 0.35 * dayWeight + 0.72 * blueHourWeight + 0.14 * nightWeight,
      starStrength: 0.0 * dayWeight + 0.26 * blueHourWeight + 0.92 * nightWeight,
    },
  };
}

const SKY_DOME_VERTEX = /* glsl */ `
varying vec3 vWorldDir;
void main() {
  vec4 wp = modelMatrix * vec4( position, 1.0 );
  vWorldDir = normalize( wp.xyz );
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SKY_DOME_FRAGMENT = /* glsl */ `
uniform vec3 uZenithColor;
uniform vec3 uHorizonColor;
uniform vec3 uNadirColor;
uniform vec3 uHorizonGlowColor;
uniform vec3 uSunDir;
uniform float uHorizonGlowStrength;
uniform float uStarStrength;
uniform float uTime;

varying vec3 vWorldDir;

float skyHash( vec2 p ) {
  p = fract( p * vec2( 234.34, 435.345 ) );
  p += dot( p, p + 34.23 );
  return fract( p.x * p.y );
}

void main() {
  vec3 dir = normalize( vWorldDir );
  float y = dir.y;

  // Smooth vertical dome gradient: nadir -> horizon -> zenith
  float upperT = pow( clamp( y, 0.0, 1.0 ), 0.56 );
  float lowerT = pow( clamp( -y * 2.4, 0.0, 1.0 ), 0.75 );

  vec3 col = mix( uHorizonColor, uZenithColor, upperT );
  col = mix( col, uNadirColor, lowerT );

  // Directional dusk / solar horizon band
  vec2 horizDir = normalize( dir.xz + vec2( 1e-5 ) );
  vec2 sunHoriz = normalize( uSunDir.xz + vec2( 1e-5 ) );
  float azimAlign = clamp( dot( horizDir, sunHoriz ) * 0.5 + 0.5, 0.0, 1.0 );
  float bandMask = exp( -abs( y - 0.03 ) * 7.5 ) * pow( azimAlign, 2.4 );
  col += uHorizonGlowColor * bandMask * uHorizonGlowStrength * 0.58;

  // Crisp solar disc & corona when sun is above the horizon
  if ( uSunDir.y > -0.04 ) {
    float sunCos = max( dot( dir, normalize( uSunDir ) ), 0.0 );
    float corona = pow( sunCos, 28.0 ) * 0.25 + pow( sunCos, 240.0 ) * 0.65;
    float disc = smoothstep( 0.99945, 0.99985, sunCos ) * 1.4;
    float vis = smoothstep( -0.04, 0.06, uSunDir.y );
    col += uHorizonGlowColor * ( corona + disc ) * vis;
  }

  // Subtle pinpoint boreal stars high in the Blue Hour / Night zenith
  if ( uStarStrength > 0.01 && y > 0.14 ) {
    vec2 starUv = floor( ( dir.xz / ( y + 0.35 ) ) * 220.0 );
    float s = skyHash( starUv );
    if ( s > 0.9945 ) {
      float twinkle = 0.72 + 0.28 * sin( uTime * 1.8 + s * 628.0 );
      float starMask = smoothstep( 0.14, 0.52, y ) * twinkle * uStarStrength;
      col += vec3( 0.80, 0.88, 1.0 ) * starMask * 0.65;
    }
  }

  // Micro-dither to eliminate 8-bit twilight gradient banding
  float dither = ( skyHash( gl_FragCoord.xy ) - 0.5 ) / 255.0;
  gl_FragColor = vec4( col + dither, 1.0 );
  #include <colorspace_fragment>
}
`;

function resolveShadowMapSize(tier: QualityTier): number {
  if (tier === 'high') return 2048;
  if (tier === 'medium') return 1536;
  return 512;
}

/**
 * Master atmospheric lighting, sky dome, exponential frost fog, continuous solar/compass orbit,
 * procedural PBR reflection lightformers, and ACES/Bloom postprocessing rig.
 */
export function AtmosphereRig() {
  useSoundscapeSync();

  const qualityTier = useSceneStore((s) => s.qualityTier);
  const { scene, gl } = useThree();
  const season = useSceneStore((s) => s.season);
  const sunHour = useSceneStore((s) => s.sunHour);
  const compass = useSceneStore((s) => s.compassAzimuthDeg);
  const { sunDir, keyLightPos, mood } = useMemo(
    () => evaluateAtmosphereTargets(season, sunHour, compass),
    [season, sunHour, compass],
  );

  const dirLightRef = useRef<THREE.DirectionalLight>(null);
  const hemiLightRef = useRef<THREE.HemisphereLight>(null);
  const ambientLightRef = useRef<THREE.AmbientLight>(null);
  const fogRef = useRef<THREE.FogExp2>(null);

  // Configure ACESFilmic tone mapping for cinematic Blue Hour highlight roll-off
  useEffect(() => {
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = 1.06;
  }, [gl]);

  const skyUniforms = useMemo(
    () => ({
      uZenithColor: { value: new THREE.Color('#0D1726') },
      uHorizonColor: { value: new THREE.Color('#24344D') },
      uNadirColor: { value: new THREE.Color('#101926') },
      uHorizonGlowColor: { value: new THREE.Color('#7C5752') },
      uSunDir: { value: new THREE.Vector3(-0.6, -0.07, -0.78).normalize() },
      uHorizonGlowStrength: { value: 0.72 },
      uStarStrength: { value: 0.26 },
      uTime: { value: 0 },
    }),
    [],
  );

  // Keep DirectionalLight target centered on the village heart
  useEffect(() => {
    const light = dirLightRef.current;
    if (!light) return;
    light.position.copy(keyLightPos);
    light.target.position.set(0, 0, -4);
    scene.add(light.target);
    // Orbiting the camera does not move shadow casters. Reuse the sun map
    // until the light, season, or house geometry changes.
    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = true;
    return () => {
      gl.shadowMap.autoUpdate = true;
      scene.remove(light.target);
    };
  }, [scene, gl]);

  useFrame((_, delta) => {
    const dt = Math.min(Math.max(delta, 0), 0.1);

    // 1. Advance & damp shared GlobalSeasonalUniforms (snow melt, wetness, birch warmth, scanner wave)
    updateGlobalSeasonalUniforms(dt);
    const floorplan = useSceneStore.getState().mode.includes('FLOORPLAN');

    skyUniforms.uTime.value += dt;
    damp3(skyUniforms.uSunDir.value, sunDir, 0.32, dt);
    dampC(skyUniforms.uZenithColor.value, mood.zenith, 0.38, dt);
    dampC(skyUniforms.uHorizonColor.value, mood.horizon, 0.38, dt);
    dampC(skyUniforms.uNadirColor.value, mood.nadir, 0.38, dt);
    dampC(skyUniforms.uHorizonGlowColor.value, mood.horizonGlow, 0.38, dt);
    damp(skyUniforms.uHorizonGlowStrength, 'value', mood.horizonGlowStrength, 0.38, dt);
    damp(skyUniforms.uStarStrength, 'value', mood.starStrength, 0.45, dt);

    if (fogRef.current) {
      dampC(fogRef.current.color, mood.fogColor, 0.38, dt);
      // The long dolly lens should not put 90 metres of fog inside the rooms.
      damp(fogRef.current, 'density', floorplan ? 0.0004 : mood.fogDensity, 0.32, dt, Infinity, undefined, 0.00001);
    }

    if (dirLightRef.current) {
      const key = dirLightRef.current;
      if (key.position.distanceToSquared(keyLightPos) > 1e-6) {
        damp3(key.position, keyLightPos, 0.32, dt);
        gl.shadowMap.needsUpdate = true;
      }
      dampC(dirLightRef.current.color, mood.keyColor, 0.38, dt);
      damp(dirLightRef.current, 'intensity', mood.keyIntensity, 0.38, dt);
    }

    if (hemiLightRef.current) {
      dampC(hemiLightRef.current.color, mood.hemiSky, 0.38, dt);
      dampC(hemiLightRef.current.groundColor, mood.hemiGround, 0.38, dt);
      damp(hemiLightRef.current, 'intensity', mood.hemiIntensity, 0.38, dt);
    }

    if (ambientLightRef.current) {
      dampC(ambientLightRef.current.color, floorplan ? '#FFFAF5' : mood.ambientColor, 0.38, dt);
      damp(ambientLightRef.current, 'intensity', floorplan ? 0.98 : mood.ambientIntensity, 0.38, dt);
    }
  });

  const shadowMapSize = resolveShadowMapSize(qualityTier);

  return (
    <>
      {/* Exponential frost mist & taiga horizon depth */}
      <fogExp2 ref={fogRef} attach="fog" args={['#1A273B', 0.0076]} />

      {/* Custom Blue-Hour / 4-Season Gradient Sky Dome */}
      <mesh renderOrder={-100} frustumCulled={false}>
        <sphereGeometry args={[460, 36, 22]} />
        <shaderMaterial
          vertexShader={SKY_DOME_VERTEX}
          fragmentShader={SKY_DOME_FRAGMENT}
          uniforms={skyUniforms}
          side={THREE.BackSide}
          depthWrite={false}
          fog={false}
        />
      </mesh>

      {/* Primary Shadow-Casting Sun / Arctic Moon Key Light */}
      <directionalLight
        ref={dirLightRef}
        position={[-46, 38, -52]}
        color="#7698C4"
        intensity={0.96}
        castShadow
        shadow-mapSize-width={shadowMapSize}
        shadow-mapSize-height={shadowMapSize}
        shadow-camera-near={2}
        shadow-camera-far={175}
        shadow-camera-left={-48}
        shadow-camera-right={48}
        shadow-camera-top={44}
        shadow-camera-bottom={-44}
        shadow-bias={-0.00035}
        shadow-normalBias={0.028}
      />

      {/* Cool Twilight Sky / #1A2636 Snow Shadow Hemisphere Fill */}
      <hemisphereLight
        ref={hemiLightRef}
        args={['#314B70', '#1A2636', 0.86]}
        position={[0, 50, 0]}
      />

      {/* Soft ambient bounce floor */}
      <ambientLight ref={ambientLightRef} color="#22324A" intensity={0.3} />

      {/* Zero-network procedural PMREM Environment Lightformers for realistic glass, metal & wet cobbles */}
      <Environment resolution={qualityTier === 'low' ? 64 : 128} frames={1}>
        <color attach="background" args={['#111C2D']} />
        {/* Cool Blue-Hour zenith skylight */}
        <Lightformer
          form="circle"
          intensity={1.35}
          color="#3E5F8A"
          scale={[32, 32, 1]}
          position={[0, 20, 0]}
          rotation={[Math.PI / 2, 0, 0]}
        />
        {/* Soft Nordic twilight horizon band */}
        <Lightformer
          form="rect"
          intensity={1.1}
          color="#58779E"
          scale={[50, 8, 1]}
          position={[0, 4, -22]}
          target={[0, 0, 0]}
        />
        <Lightformer
          form="rect"
          intensity={0.85}
          color="#3D5678"
          scale={[50, 8, 1]}
          position={[0, 4, 22]}
          target={[0, 0, 0]}
        />
        {/* Warm 2700K Cedar Hearth Amber street/window specular accents */}
        <Lightformer
          form="rect"
          intensity={1.45}
          color="#EDA958"
          scale={[18, 3.5, 1]}
          position={[-16, 2.5, -10]}
          target={[0, 1.5, 0]}
        />
        <Lightformer
          form="rect"
          intensity={1.45}
          color="#EDA958"
          scale={[18, 3.5, 1]}
          position={[16, 2.5, -10]}
          target={[0, 1.5, 0]}
        />
      </Environment>

      {/* Direct mobile rendering keeps native MSAA and avoids offscreen half-float buffers. */}
      {qualityTier === 'high' && (
        <EffectComposer multisampling={2}>
          <N8AO
            aoRadius={0.85}
            intensity={1.65}
            distanceFalloff={0.8}
            halfRes
            aoSamples={8}
            denoiseSamples={4}
          />
          <Bloom
            luminanceThreshold={1.08}
            luminanceSmoothing={0.22}
            mipmapBlur
            intensity={0.48}
            radius={0.58}
          />
          <Vignette eskil={false} offset={0.28} darkness={0.34} />
        </EffectComposer>
      )}
    </>
  );
}
