import { useFrame } from '@react-three/fiber';
import { damp } from 'maath/easing';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { QualityTier } from '../../contracts';
import { GlobalSeasonalUniforms } from '../../engine/materials';
import { useSceneStore } from '../../store';

const HERO_SNOW_MAX = 1250;
const MIST_SNOW_MAX = 1650;
const AUTUMN_LEAVES_MAX = 440;

function qualityCountMultiplier(tier: QualityTier): number {
  if (tier === 'high') return 1.0;
  if (tier === 'medium') return 0.6;
  return 0.3;
}

/** Deterministic PRNG for repeatable particle distributions. */
function mulberry32(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildSnowInstancedGeometry(
  maxCount: number,
  bounds: readonly [number, number, number],
  baseRadius: number,
  seed: number,
): THREE.InstancedBufferGeometry {
  const quad = new THREE.PlaneGeometry(baseRadius * 2, baseRadius * 2);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.attributes.position = quad.attributes.position;
  geo.attributes.uv = quad.attributes.uv;

  const rand = mulberry32(seed);
  const seeds = new Float32Array(maxCount * 4);
  const drifts = new Float32Array(maxCount * 3);

  const [spanX, spanY, spanZ] = bounds;
  for (let i = 0; i < maxCount; i++) {
    seeds[i * 4] = (rand() - 0.5) * spanX;
    seeds[i * 4 + 1] = rand() * spanY;
    seeds[i * 4 + 2] = (rand() - 0.5) * spanZ;
    seeds[i * 4 + 3] = rand() * Math.PI * 2;

    drifts[i * 3] = 0.62 + rand() * 0.65; // fallSpeed (m/s)
    drifts[i * 3 + 1] = 0.45 + rand() * 0.85; // lateral sway amplitude
    drifts[i * 3 + 2] = 0.65 + rand() * 0.85; // flake scale
  }

  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  geo.setAttribute('aDrift', new THREE.InstancedBufferAttribute(drifts, 3));
  geo.instanceCount = maxCount;
  return geo;
}

function buildAutumnLeavesGeometry(maxCount: number): THREE.InstancedBufferGeometry {
  // Diamond birch leaf silhouette
  const leafShape = new THREE.BufferGeometry();
  const vertices = new Float32Array([
    0.0, 0.075, 0.0,
    -0.048, 0.0, 0.008,
    0.048, 0.0, -0.008,
    0.0, -0.075, 0.0,
  ]);
  const uvs = new Float32Array([
    0.5, 1.0,
    0.0, 0.5,
    1.0, 0.5,
    0.5, 0.0,
  ]);
  leafShape.setAttribute('position', new THREE.BufferAttribute(vertices, 3));
  leafShape.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  leafShape.setIndex([0, 1, 2, 1, 3, 2]);

  const geo = new THREE.InstancedBufferGeometry();
  geo.index = leafShape.index;
  geo.attributes.position = leafShape.attributes.position;
  geo.attributes.uv = leafShape.attributes.uv;

  const rand = mulberry32(9917);
  const seeds = new Float32Array(maxCount * 4);
  const drifts = new Float32Array(maxCount * 3);

  for (let i = 0; i < maxCount; i++) {
    seeds[i * 4] = (rand() - 0.5) * 76;
    seeds[i * 4 + 1] = rand() * 16;
    seeds[i * 4 + 2] = (rand() - 0.5) * 54;
    seeds[i * 4 + 3] = rand() * Math.PI * 2;

    drifts[i * 3] = 0.85 + rand() * 0.75; // fall speed
    drifts[i * 3 + 1] = 1.1 + rand() * 1.4; // wide autumn glide
    drifts[i * 3 + 2] = rand(); // gold-to-copper hue seed
  }

  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4));
  geo.setAttribute('aDrift', new THREE.InstancedBufferAttribute(drifts, 3));
  geo.instanceCount = maxCount;
  return geo;
}

const SNOW_VERTEX_SHADER = /* glsl */ `
attribute vec4 aSeed;
attribute vec3 aDrift;

uniform float uTime;
uniform vec3 uBoxSpan;

varying vec2 vUv;
varying float vWarmLightMix;
varying float vDepthFade;

void main() {
  vUv = uv;

  float t = uTime;
  float phase = aSeed.w;
  float speed = aDrift.x;
  float sway = aDrift.y;
  float flakeScale = aDrift.z;

  // Continuous GPU wrap inside precipitation volume (zero CPU loop)
  float y = mod( aSeed.y - t * speed, uBoxSpan.y );
  float x = aSeed.x + sin( t * 0.52 + phase ) * sway + cos( t * 0.23 + aSeed.z * 0.15 ) * 0.65;
  float z = aSeed.z + cos( t * 0.44 + phase * 1.3 ) * sway * 0.85 + sin( t * 0.19 ) * 0.45;

  // Smooth ground & ceiling fade so flakes never pop at wrap boundaries
  float verticalFade = smoothstep( 0.0, 0.9, y ) * (1.0 - smoothstep( uBoxSpan.y - 2.2, uBoxSpan.y, y ));

  vec3 centerWorld = vec3( x, y, z );

  // Camera-facing billboard vectors
  vec3 toCam = normalize( cameraPosition - centerWorld );
  vec3 right = normalize( cross( vec3( 0.0, 1.0, 0.0 ), toCam ) );
  vec3 up = cross( toCam, right );

  vec3 worldPos = centerWorld + ( right * position.x + up * position.y ) * flakeScale;

  // Flakes drifting through street bollard corridor (|Z| < 6.2) or near showcase windows catch 2700K amber glow
  float streetOffset = worldPos.z / 5.2;
  float windowOffset = (worldPos.z + 11.5) / 4.8;
  float streetCorridor = exp( -streetOffset * streetOffset ) * (1.0 - smoothstep( 0.4, 6.5, worldPos.y ));
  float windowBounce = exp( -windowOffset * windowOffset ) * (1.0 - smoothstep( 0.6, 7.0, worldPos.y ));
  vWarmLightMix = clamp( streetCorridor * 0.85 + windowBounce * 0.65, 0.0, 1.0 );

  vec4 mvPos = viewMatrix * vec4( worldPos, 1.0 );
  float camDist = -mvPos.z;
  vDepthFade = verticalFade * (1.0 - smoothstep( 14.0, 68.0, camDist )) * smoothstep( 0.6, 2.4, camDist );

  gl_Position = projectionMatrix * mvPos;
}
`;

const SNOW_FRAGMENT_SHADER = /* glsl */ `
uniform float uLayerOpacity;
uniform float uInteriorGlow;

varying vec2 vUv;
varying float vWarmLightMix;
varying float vDepthFade;

void main() {
  float dist = length( vUv - 0.5 ) * 2.0;
  if ( dist > 1.0 ) discard;

  float softFlake = pow( 1.0 - dist, 1.85 );
  float alpha = softFlake * vDepthFade * uLayerOpacity;
  if ( alpha < 0.008 ) discard;

  vec3 twilightFlake = vec3( 0.80, 0.88, 0.98 );
  vec3 warmAmberFlake = vec3( 0.98, 0.74, 0.42 );
  vec3 col = mix( twilightFlake, warmAmberFlake, vWarmLightMix * clamp( uInteriorGlow, 0.0, 1.0 ) );

  gl_FragColor = vec4( col, alpha );
}
`;

const LEAVES_VERTEX_SHADER = /* glsl */ `
attribute vec4 aSeed;
attribute vec3 aDrift;

uniform float uTime;

varying float vColorSeed;
varying float vFade;
varying vec2 vUv;

void main() {
  vUv = uv;
  vColorSeed = aDrift.z;

  float t = uTime;
  float phase = aSeed.w;
  float speed = aDrift.x;
  float glide = aDrift.y;

  float spanY = 16.0;
  float y = mod( aSeed.y - t * speed, spanY );
  float x = aSeed.x + sin( t * 0.75 + phase ) * glide + t * 0.35;
  x = mod( x + 38.0, 76.0 ) - 38.0;
  float z = aSeed.z + cos( t * 0.62 + phase * 1.4 ) * glide * 0.8;

  // GPU 3D tumbling flutter rotation
  float a1 = t * 2.2 + phase;
  float a2 = t * 1.6 + phase * 0.7;
  float c1 = cos( a1 );
  float s1 = sin( a1 );
  float c2 = cos( a2 );
  float s2 = sin( a2 );

  vec3 p = position * ( 0.85 + vColorSeed * 0.5 );
  p = vec3( p.x * c1 - p.z * s1, p.y, p.x * s1 + p.z * c1 );
  p = vec3( p.x, p.y * c2 - p.z * s2, p.y * s2 + p.z * c2 );

  vec3 worldPos = vec3( x, y, z ) + p;
  vFade = smoothstep( 0.0, 0.8, y ) * (1.0 - smoothstep( spanY - 2.0, spanY, y ));

  gl_Position = projectionMatrix * viewMatrix * vec4( worldPos, 1.0 );
}
`;

const LEAVES_FRAGMENT_SHADER = /* glsl */ `
uniform float uLeafOpacity;
uniform float uInteriorGlow;

varying float vColorSeed;
varying float vFade;
varying vec2 vUv;

void main() {
  float alpha = vFade * uLeafOpacity;
  if ( alpha < 0.01 ) discard;

  vec3 birchGold = vec3( 0.92, 0.70, 0.24 );
  vec3 copperOchre = vec3( 0.83, 0.44, 0.16 );
  vec3 paleAmber = vec3( 0.95, 0.81, 0.38 );

  vec3 baseCol = vColorSeed < 0.5
    ? mix( copperOchre, birchGold, vColorSeed * 2.0 )
    : mix( birchGold, paleAmber, ( vColorSeed - 0.5 ) * 2.0 );

  // Subtle central leaf vein shading
  float vein = 1.0 - smoothstep( 0.0, 0.14, abs( vUv.x - 0.5 ) ) * 0.16;
  vec3 litCol = baseCol * vein * mix( 0.95, 0.68, clamp( uInteriorGlow * 0.6, 0.0, 1.0 ) );

  gl_FragColor = vec4( litCol, alpha );
}
`;

/**
 * Two-layer pure-GPU snowfall (Winter) & tumbling golden birch leaves (Autumn).
 * Zero per-frame CPU particle iteration; scales instance count cleanly by `qualityTier`.
 */
export function WeatherParticles() {
  const qualityTier = useSceneStore((s) => s.qualityTier);
  const mult = qualityCountMultiplier(qualityTier);

  const heroSnowMeshRef = useRef<THREE.Mesh>(null);
  const mistSnowMeshRef = useRef<THREE.Mesh>(null);
  const leavesMeshRef = useRef<THREE.Mesh>(null);
  const hasInitializedFrameRef = useRef(false);

  const heroSnowGeo = useMemo(
    () => buildSnowInstancedGeometry(HERO_SNOW_MAX, [88, 17, 64], 0.046, 4101),
    [],
  );
  const mistSnowGeo = useMemo(
    () => buildSnowInstancedGeometry(MIST_SNOW_MAX, [124, 23, 88], 0.028, 7207),
    [],
  );
  const autumnLeavesGeo = useMemo(() => buildAutumnLeavesGeometry(AUTUMN_LEAVES_MAX), []);

  useEffect(() => {
    heroSnowGeo.instanceCount = Math.floor(HERO_SNOW_MAX * mult);
    mistSnowGeo.instanceCount = Math.floor(MIST_SNOW_MAX * mult);
    autumnLeavesGeo.instanceCount = Math.floor(AUTUMN_LEAVES_MAX * mult);
  }, [heroSnowGeo, mistSnowGeo, autumnLeavesGeo, mult]);

  useEffect(() => {
    return () => {
      heroSnowGeo.dispose();
      mistSnowGeo.dispose();
      autumnLeavesGeo.dispose();
    };
  }, [heroSnowGeo, mistSnowGeo, autumnLeavesGeo]);

  // Initialize particle opacity directly from active season so `#cfg` links in Autumn/Summer start with 0 snow immediately
  const initialMountFlags = useMemo(() => {
    const s = useSceneStore.getState();
    return {
      snowActive: s.precipitationEnabled && s.season === 'winter',
      leavesActive: s.precipitationEnabled && s.season === 'autumn',
    };
  }, []);

  const heroSnowUniforms = useMemo(
    () => ({
      uTime: GlobalSeasonalUniforms.uTime,
      uInteriorGlow: GlobalSeasonalUniforms.uInteriorGlow,
      uBoxSpan: { value: new THREE.Vector3(88, 17, 64) },
      uLayerOpacity: { value: initialMountFlags.snowActive ? 0.84 : 0.0 },
    }),
    [initialMountFlags.snowActive],
  );

  const mistSnowUniforms = useMemo(
    () => ({
      uTime: GlobalSeasonalUniforms.uTime,
      uInteriorGlow: GlobalSeasonalUniforms.uInteriorGlow,
      uBoxSpan: { value: new THREE.Vector3(124, 23, 88) },
      uLayerOpacity: { value: initialMountFlags.snowActive ? 0.52 : 0.0 },
    }),
    [initialMountFlags.snowActive],
  );

  const leavesUniforms = useMemo(
    () => ({
      uTime: GlobalSeasonalUniforms.uTime,
      uInteriorGlow: GlobalSeasonalUniforms.uInteriorGlow,
      uLeafOpacity: { value: initialMountFlags.leavesActive ? 0.94 : 0.0 },
    }),
    [initialMountFlags.leavesActive],
  );

  useFrame((_, delta) => {
    const dt = Math.min(Math.max(delta, 0), 0.1);
    const { season, mode, precipitationEnabled } = useSceneStore.getState();
    const outdoors = precipitationEnabled && !mode.includes('FLOORPLAN') && mode !== 'HOUSE_POV';

    const snowTarget = outdoors && season === 'winter' ? 1.0 : 0.0;
    const leafTarget = outdoors && season === 'autumn' ? 0.94 : 0.0;

    if (!hasInitializedFrameRef.current) {
      // Snap on frame 0 after URL hash hydration so non-winter `#cfg=` links show 0.0 snow immediately
      hasInitializedFrameRef.current = true;
      heroSnowUniforms.uLayerOpacity.value = snowTarget * 0.84;
      mistSnowUniforms.uLayerOpacity.value = snowTarget * 0.52;
      leavesUniforms.uLeafOpacity.value = leafTarget;
    } else {
      // Fast 0.14s snow clear so switching to Autumn/Spring/Summer leaves zero lingering white snow dots
      damp(heroSnowUniforms.uLayerOpacity, 'value', snowTarget * 0.84, 0.14, dt);
      damp(mistSnowUniforms.uLayerOpacity, 'value', snowTarget * 0.52, 0.14, dt);
      damp(leavesUniforms.uLeafOpacity, 'value', leafTarget, 0.24, dt);
    }

    if (snowTarget === 0 && heroSnowUniforms.uLayerOpacity.value <= 0.015) {
      heroSnowUniforms.uLayerOpacity.value = 0;
    }
    if (snowTarget === 0 && mistSnowUniforms.uLayerOpacity.value <= 0.015) {
      mistSnowUniforms.uLayerOpacity.value = 0;
    }
    if (leafTarget === 0 && leavesUniforms.uLeafOpacity.value <= 0.015) {
      leavesUniforms.uLeafOpacity.value = 0;
    }

    if (heroSnowMeshRef.current) {
      heroSnowMeshRef.current.visible = heroSnowUniforms.uLayerOpacity.value > 0.015;
    }
    if (mistSnowMeshRef.current) {
      mistSnowMeshRef.current.visible = mistSnowUniforms.uLayerOpacity.value > 0.015;
    }
    if (leavesMeshRef.current) {
      leavesMeshRef.current.visible = leavesUniforms.uLeafOpacity.value > 0.015;
    }
  });

  return (
    <group name="kedr-weather-particles">
      {/* Layer 1: Foreground/Midground fluffy flakes catching 2700K amber lantern glow */}
      <mesh
        ref={heroSnowMeshRef}
        geometry={heroSnowGeo}
        visible={initialMountFlags.snowActive}
        frustumCulled={false}
        renderOrder={25}
      >
        <shaderMaterial
          vertexShader={SNOW_VERTEX_SHADER}
          fragmentShader={SNOW_FRAGMENT_SHADER}
          uniforms={heroSnowUniforms}
          transparent
          depthWrite={false}
          blending={THREE.NormalBlending}
        />
      </mesh>

      {/* Layer 2: Distant atmospheric Blue Hour snow mist */}
      <mesh
        ref={mistSnowMeshRef}
        geometry={mistSnowGeo}
        visible={initialMountFlags.snowActive}
        frustumCulled={false}
        renderOrder={24}
      >
        <shaderMaterial
          vertexShader={SNOW_VERTEX_SHADER}
          fragmentShader={SNOW_FRAGMENT_SHADER}
          uniforms={mistSnowUniforms}
          transparent
          depthWrite={false}
          blending={THREE.NormalBlending}
        />
      </mesh>

      {/* Autumn: Tumbling golden October birch leaves */}
      <mesh
        ref={leavesMeshRef}
        geometry={autumnLeavesGeo}
        visible={initialMountFlags.leavesActive}
        frustumCulled={false}
        renderOrder={23}
      >
        <shaderMaterial
          vertexShader={LEAVES_VERTEX_SHADER}
          fragmentShader={LEAVES_FRAGMENT_SHADER}
          uniforms={leavesUniforms}
          transparent
          depthWrite={false}
          side={THREE.DoubleSide}
        />
      </mesh>
    </group>
  );
}
