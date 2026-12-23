import { useFrame } from '@react-three/fiber';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { PlotDescriptor } from '../../contracts';
import {
  GlobalSeasonalUniforms,
  getCobblestoneStreetTextures,
  getFloorSurfaceTextures,
  getPlinthStoneTextures,
  getTerrainGroundTextures,
  getWoodPbrTextures,
  patchSeasonalMaterial,
} from '../../engine/materials';
import { useSceneStore } from '../../store';

/**
 * Canonical spatial layout of the 4 «Кедровый квартал» village plots.
 * North side (`-Z`): Showcase Plots #1 (Бегония), #2 (Акация — centerpiece), #3 (Юнко).
 * South side (`+Z`, across the cobblestone lane): Plot #4 (Interactive Custom Builder).
 */
export const STREET_PLOTS: readonly PlotDescriptor[] = [
  {
    plotNumber: 1,
    houseId: 'begonia',
    position: [-21, 0, -15.5],
    rotationY: 0,
    lotSize: [18, 22],
    storyTitleRu: 'Уютный скандинавский ретрит',
  },
  {
    plotNumber: 2,
    houseId: 'acacia',
    position: [0, 0, -15.5],
    rotationY: 0,
    lotSize: [20, 24],
    storyTitleRu: 'Родовой семейный очаг',
  },
  {
    plotNumber: 3,
    houseId: 'junko',
    position: [22, 0, -16.0],
    rotationY: 0,
    lotSize: [22, 26],
    storyTitleRu: 'Панорамная резиденция и велнес',
  },
  {
    plotNumber: 4,
    houseId: 'custom',
    position: [0, 0, 16.0],
    rotationY: Math.PI,
    lotSize: [20, 25],
    storyTitleRu: 'Ваш будущий дом',
  },
] as const;

interface BollardPlacement {
  readonly x: number;
  readonly z: number;
  readonly hasPointLight?: boolean;
}

const STREET_BOLLARDS: readonly BollardPlacement[] = [
  // North curb bollards framing Plots #1, #2, #3 (1 central soft fill PointLight matching 1 per focused house -> zero shader recompile!)
  { x: -31.5, z: -4.15 },
  { x: -22.6, z: -4.15 },
  { x: -12.2, z: -4.15 },
  { x: -3.2, z: -4.15, hasPointLight: true },
  { x: 4.8, z: -4.15 },
  { x: 12.6, z: -4.15 },
  { x: 20.4, z: -4.15 },
  { x: 31.8, z: -4.15 },
  // South curb bollards framing Plot #4 & lane perspective
  { x: -26.0, z: 4.15 },
  { x: -8.4, z: 4.15 },
  { x: 8.4, z: 4.15 },
  { x: 25.5, z: 4.15 },
];

/** Curb snow berm segments cleanly interrupted by heated driveway aprons & entry walks. */
const SNOW_BERM_SEGMENTS: ReadonlyArray<{
  readonly x: number;
  readonly z: number;
  readonly length: number;
  readonly width: number;
  readonly height: number;
}> = [
  // North curb berms (openings at -28.1 carport, -21.0 Begonia walk, +0..+3 Acacia walk, +14.5 Junko apron, +22 Junko walk)
  { x: -39.0, z: -4.35, length: 17.5, width: 1.25, height: 0.34 },
  { x: -24.6, z: -4.32, length: 4.2, width: 1.15, height: 0.30 },
  { x: -11.4, z: -4.35, length: 16.2, width: 1.25, height: 0.35 },
  { x: 8.2, z: -4.32, length: 7.4, width: 1.18, height: 0.32 },
  { x: 18.4, z: -4.30, length: 3.6, width: 1.12, height: 0.28 },
  { x: 33.5, z: -4.35, length: 19.0, width: 1.28, height: 0.36 },
  // South curb berms (opening at X = -2.5..+2.5 for Plot #4 approach)
  { x: -23.0, z: 4.38, length: 39.0, width: 1.32, height: 0.36 },
  { x: 23.0, z: 4.38, length: 39.0, width: 1.32, height: 0.36 },
];

/** Builds a soft GPU vapour/smoke particle geometry (used for Acacia chimney smoke & Junko hot-tub steam). */
function createRisingPlumeGeometry(
  count: number,
  riseHeight: number,
  spreadRadius: number,
  baseQuadSize: number,
): THREE.InstancedBufferGeometry {
  const quad = new THREE.PlaneGeometry(baseQuadSize, baseQuadSize);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = quad.index;
  geo.attributes.position = quad.attributes.position;
  geo.attributes.uv = quad.attributes.uv;

  const params = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const phase = i / count;
    const angle = i * 2.39996; // Golden angle spiral
    params[i * 4] = phase;
    params[i * 4 + 1] = Math.cos(angle) * spreadRadius;
    params[i * 4 + 2] = Math.sin(angle) * spreadRadius;
    params[i * 4 + 3] = riseHeight;
  }

  geo.setAttribute('aPlume', new THREE.InstancedBufferAttribute(params, 4));
  geo.instanceCount = count;
  return geo;
}

const PLUME_VERTEX_SHADER = /* glsl */ `
attribute vec4 aPlume;
uniform float uTime;
uniform float uSpeed;
uniform float uWindDriftX;

varying vec2 vUv;
varying float vAlpha;

void main() {
  vUv = uv;

  float life = fract( aPlume.x + uTime * uSpeed );
  float rise = life * aPlume.w;

  // Curl & expand softly as plume rises into cold air
  float expand = 0.55 + life * 1.95;
  float curlX = aPlume.y * ( 0.3 + life * 1.6 ) + sin( uTime * 0.9 + life * 5.2 ) * 0.22 * life + uWindDriftX * life * life;
  float curlZ = aPlume.z * ( 0.3 + life * 1.6 ) + cos( uTime * 0.75 + life * 4.4 ) * 0.18 * life;

  vec3 localOrigin = vec3( curlX, rise, curlZ );
  vec3 worldCenter = ( modelMatrix * vec4( localOrigin, 1.0 ) ).xyz;

  vec3 toCam = normalize( cameraPosition - worldCenter );
  vec3 right = normalize( cross( vec3( 0.0, 1.0, 0.0 ), toCam ) );
  vec3 up = cross( toCam, right );

  vec3 worldPos = worldCenter + ( right * position.x + up * position.y ) * expand;
  vAlpha = smoothstep( 0.0, 0.18, life ) * pow( 1.0 - life, 1.45 );

  gl_Position = projectionMatrix * viewMatrix * vec4( worldPos, 1.0 );
}
`;

const PLUME_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uPlumeColor;
uniform float uPlumeOpacity;

varying vec2 vUv;
varying float vAlpha;

void main() {
  float d = length( vUv - 0.5 ) * 2.0;
  if ( d > 1.0 ) discard;
  float radial = pow( 1.0 - d, 2.1 );
  float a = radial * vAlpha * uPlumeOpacity;
  if ( a < 0.004 ) discard;
  gl_FragColor = vec4( uPlumeColor, a );
}
`;

const AMBER_POOL_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`;

const AMBER_POOL_FRAGMENT = /* glsl */ `
uniform float uInteriorGlow;
uniform float uPoolStrength;
uniform float uWindowGrid;

varying vec2 vUv;

void main() {
  vec2 centered = ( vUv - 0.5 ) * 2.0;
  float r = length( centered );
  if ( r > 1.0 ) discard;

  float falloff = pow( 1.0 - r, 2.2 );

  // Optional window-mullion grid projection on snow right in front of Acacia's 2-story glazed bay
  if ( uWindowGrid > 0.5 ) {
    float paneX = smoothstep( 0.04, 0.09, abs( fract( ( vUv.x - 0.5 ) * 3.2 ) - 0.5 ) );
    float paneY = smoothstep( 0.05, 0.11, abs( fract( vUv.y * 2.4 ) - 0.5 ) );
    float gridFrame = mix( 0.45, 1.15, paneX * paneY );
    falloff *= gridFrame;
  }

  float alpha = falloff * uPoolStrength * clamp( uInteriorGlow, 0.0, 1.0 );
  if ( alpha < 0.005 ) discard;

  vec3 hearthAmber = vec3( 0.95, 0.65, 0.30 );
  gl_FragColor = vec4( hearthAmber, alpha );
}
`;

const CONTACT_AO_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`;

const CONTACT_AO_FRAGMENT = /* glsl */ `
uniform float uAoOpacity;
uniform float uFeather;
uniform float uSnowAmount;

varying vec2 vUv;

void main() {
  vec2 p = abs( vUv - 0.5 ) * 2.0;
  float feather = clamp( uFeather, 0.08, 1.0 );
  vec2 q = max( p - vec2( 1.0 - feather ), 0.0 );
  float d = length( q ) / feather;
  if ( d >= 1.0 ) discard;

  float ao = pow( 1.0 - smoothstep( 0.0, 1.0, d ), 1.65 );
  float alpha = ao * uAoOpacity;
  if ( alpha < 0.004 ) discard;

  // Cool Nordic navy-slate contact shadow on snow vs rich earth shadow on summer meadow
  vec3 summerAo = vec3( 0.04, 0.06, 0.04 );
  vec3 winterAo = vec3( 0.04, 0.07, 0.12 );
  vec3 col = mix( summerAo, winterAo, clamp( uSnowAmount, 0.0, 1.0 ) );
  gl_FragColor = vec4( col, alpha );
}
`;

/** Minimalist Scandinavian low-poly SUV silhouette with optional snow dusting on roof/hood. */
function ArchitecturalSuvSilhouette({
  position,
  rotationY = 0,
  bodyColor = '#272E38',
  scale = 1,
  sheltered = false,
}: {
  readonly position: readonly [number, number, number];
  readonly rotationY?: number;
  readonly bodyColor?: string;
  readonly scale?: number;
  readonly sheltered?: boolean;
}) {
  const bodyMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(bodyColor),
      roughness: 0.28,
      metalness: 0.62,
      envMapIntensity: 1.25,
    });
    return patchSeasonalMaterial(mat, {
      allowSnow: true,
      snowStrength: sheltered ? 0.26 : 0.72,
      allowWetness: true,
    });
  }, [bodyColor, sheltered]);

  const cabinGlassMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: new THREE.Color('#151D28'),
        roughness: 0.14,
        metalness: 0.35,
        envMapIntensity: 1.3,
      }),
    [],
  );

  const wheelMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: new THREE.Color('#181A1E'),
        roughness: 0.78,
        metalness: 0.15,
      }),
    [],
  );

  useEffect(() => {
    return () => {
      bodyMat.dispose();
      cabinGlassMat.dispose();
      wheelMat.dispose();
    };
  }, [bodyMat, cabinGlassMat, wheelMat]);

  const wheelPositions: ReadonlyArray<readonly [number, number, number]> = [
    [-0.86, 0.34, 1.36],
    [0.86, 0.34, 1.36],
    [-0.86, 0.34, -1.36],
    [0.86, 0.34, -1.36],
  ];

  return (
    <group position={[position[0], position[1], position[2]]} rotation={[0, rotationY, 0]} scale={scale}>
      {/* Lower SUV chassis */}
      <mesh position={[0, 0.58, 0]} material={bodyMat} castShadow receiveShadow>
        <boxGeometry args={[1.88, 0.58, 4.42]} />
      </mesh>
      {/* Sculpted greenhouse cabin */}
      <mesh position={[0, 1.12, -0.18]} material={bodyMat} castShadow receiveShadow>
        <boxGeometry args={[1.64, 0.54, 2.48]} />
      </mesh>
      {/* Flush dark panoramic cabin glass */}
      <mesh position={[0, 1.11, -0.16]} material={cabinGlassMat}>
        <boxGeometry args={[1.67, 0.42, 2.18]} />
      </mesh>
      {/* Subtle warm Nordic rear/front position light strips */}
      <mesh position={[0, 0.68, 2.22]}>
        <boxGeometry args={[1.48, 0.045, 0.03]} />
        <meshBasicMaterial color="#F3DEC0" />
      </mesh>
      <mesh position={[0, 0.72, -2.22]}>
        <boxGeometry args={[1.54, 0.04, 0.03]} />
        <meshBasicMaterial color="#C83E2B" />
      </mesh>
      {/* Four wheels */}
      {wheelPositions.map(([wx, wy, wz], idx) => (
        <mesh
          key={idx}
          position={[wx, wy, wz]}
          rotation={[0, 0, Math.PI / 2]}
          material={wheelMat}
          castShadow
        >
          <cylinderGeometry args={[0.34, 0.34, 0.24, 14]} />
        </mesh>
      ))}
    </group>
  );
}

/**
 * Complete «Кедровый квартал» village ground, cleared dark cobblestone lane, sculpted snow berms,
 * 2700K bollard lanterns, heated aprons, and thoughtful lifestyle storytelling on Plots #1, #2, #3.
 *
 * Strictly keeps ~13.5×13.5m flat ground pads centered on every plot origin clear at `Y = 0`
 * so compiled 3D houses sit cleanly with zero prop collisions.
 */
export function StreetEnvironment() {
  const bermGroupRef = useRef<THREE.Group>(null);
  const sleighGroupRef = useRef<THREE.Group>(null);
  const westStreetLightRef = useRef<THREE.PointLight>(null);
  const eastStreetLightRef = useRef<THREE.PointLight>(null);

  // Shared procedural PBR surface sets
  const terrainTex = useMemo(() => getTerrainGroundTextures(), []);
  const cobbleTex = useMemo(() => getCobblestoneStreetTextures(), []);
  const stoneTex = useMemo(() => getPlinthStoneTextures(), []);
  const deckTex = useMemo(() => getFloorSurfaceTextures('deck'), []);
  const cedarTex = useMemo(() => getWoodPbrTextures('cedar'), []);
  const pineTex = useMemo(() => getWoodPbrTextures('pine'), []);

  // Materials patched with GlobalSeasonalUniforms + progressive polygonOffset to prevent any ground Z-fighting
  const meadowSnowGroundMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#D8DFCE'),
      map: terrainTex.map,
      normalMap: terrainTex.normalMap,
      normalScale: new THREE.Vector2(0.88, 0.88),
      roughnessMap: terrainTex.roughnessMap,
      roughness: 0.9,
      metalness: 0.0,
    });
    return patchSeasonalMaterial(mat, {
      allowSnow: true,
      snowStrength: 0.96,
      allowWetness: true,
      allowSeasonalGrassTint: true,
    });
  }, [terrainTex]);

  const roadCobbleMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#343942'),
      map: cobbleTex.map,
      normalMap: cobbleTex.normalMap,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughnessMap: cobbleTex.roughnessMap,
      roughness: 0.46,
      metalness: 0.06,
      envMapIntensity: 1.25,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    // Cleared roadbed with subtle winter frost edges & wet specular sheen
    return patchSeasonalMaterial(mat, {
      allowSnow: true,
      snowStrength: 0.11,
      allowWetness: true,
    });
  }, [cobbleTex]);

  const heatedApronMat = useMemo(() => {
    // Heated driveway aprons stay dark wet snow-free basalt granite even in deep winter!
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#39404A'),
      map: stoneTex.map,
      normalMap: stoneTex.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughnessMap: stoneTex.roughnessMap,
      roughness: 0.34,
      metalness: 0.08,
      envMapIntensity: 1.3,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    return patchSeasonalMaterial(mat, {
      allowSnow: false,
      allowWetness: true,
    });
  }, [stoneTex]);

  const snowBermMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#32412E'),
      roughness: 0.75,
      metalness: 0.0,
    });
    return patchSeasonalMaterial(mat, {
      allowSnow: true,
      snowStrength: 0.99,
      allowWetness: false,
    });
  }, []);

  const larchWalkMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#B97845'),
      map: deckTex.map,
      normalMap: deckTex.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughness: 0.52,
      metalness: 0.02,
    });
    return patchSeasonalMaterial(mat, {
      allowSnow: true,
      snowStrength: 0.34,
      allowWetness: true,
    });
  }, [deckTex]);

  const cedarPropMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#C17E4B'),
      map: cedarTex.map,
      normalMap: cedarTex.normalMap,
      normalScale: new THREE.Vector2(0.5, 0.5),
      roughness: 0.52,
      metalness: 0.02,
    });
    return patchSeasonalMaterial(mat, {
      allowSnow: true,
      snowStrength: 0.42,
      allowWetness: true,
    });
  }, [cedarTex]);

  const darkMetalMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#25282E'),
      roughness: 0.36,
      metalness: 0.68,
      envMapIntensity: 1.15,
    });
    return patchSeasonalMaterial(mat, {
      allowSnow: true,
      snowStrength: 0.32,
      allowWetness: true,
    });
  }, []);

  const cortenSteelMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: new THREE.Color('#7C3F25'),
        normalMap: pineTex.normalMap,
        normalScale: new THREE.Vector2(0.25, 0.25),
        roughness: 0.78,
        metalness: 0.28,
      }),
    [pineTex],
  );

  const dwarfPineMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#213127'),
      roughness: 0.84,
      metalness: 0.0,
    });
    return patchSeasonalMaterial(mat, {
      allowSnow: true,
      snowStrength: 0.82,
      allowWetness: true,
    });
  }, []);

  const bollardLensMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: new THREE.Color('#FFE4BD'),
        emissive: new THREE.Color('#EDA958'),
        emissiveIntensity: 2.45,
        roughness: 0.2,
        toneMapped: false,
      }),
    [],
  );

  const firepitEmberMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: new THREE.Color('#3A180B'),
        emissive: new THREE.Color('#FF7424'),
        emissiveIntensity: 2.6,
        roughness: 0.85,
        toneMapped: false,
      }),
    [],
  );

  // Rising smoke (Plot #2 Acacia chimney) & warm steam (Plot #3 Junko cedar hot-tub)
  const chimneySmokeGeo = useMemo(() => createRisingPlumeGeometry(26, 4.6, 0.38, 0.95), []);
  const hotTubSteamGeo = useMemo(() => createRisingPlumeGeometry(24, 2.5, 0.72, 1.05), []);

  const chimneySmokeUniforms = useMemo(
    () => ({
      uTime: GlobalSeasonalUniforms.uTime,
      uSpeed: { value: 0.16 },
      uWindDriftX: { value: 1.35 },
      uPlumeColor: { value: new THREE.Color('#BAC8DA') },
      uPlumeOpacity: { value: 0.24 },
    }),
    [],
  );

  const hotTubSteamUniforms = useMemo(
    () => ({
      uTime: GlobalSeasonalUniforms.uTime,
      uSpeed: { value: 0.24 },
      uWindDriftX: { value: 0.48 },
      uPlumeColor: { value: new THREE.Color('#E8DEC9') },
      uPlumeOpacity: { value: 0.30 },
    }),
    [],
  );

  const bollardPoolUniforms = useMemo(
    () => ({
      uInteriorGlow: GlobalSeasonalUniforms.uInteriorGlow,
      uPoolStrength: { value: 0.48 },
      uWindowGrid: { value: 0.0 },
    }),
    [],
  );

  const acaciaWindowPoolUniforms = useMemo(
    () => ({
      uInteriorGlow: GlobalSeasonalUniforms.uInteriorGlow,
      uPoolStrength: { value: 0.64 },
      uWindowGrid: { value: 1.0 },
    }),
    [],
  );

  const firepitPoolUniforms = useMemo(
    () => ({
      uInteriorGlow: GlobalSeasonalUniforms.uInteriorGlow,
      uPoolStrength: { value: 0.56 },
      uWindowGrid: { value: 0.0 },
    }),
    [],
  );

  const houseAoMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: CONTACT_AO_VERTEX,
        fragmentShader: CONTACT_AO_FRAGMENT,
        uniforms: {
          uAoOpacity: { value: 0.56 },
          uFeather: { value: 0.34 },
          uSnowAmount: GlobalSeasonalUniforms.uSnowAmount,
        },
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    [],
  );

  const stripAoMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: CONTACT_AO_VERTEX,
        fragmentShader: CONTACT_AO_FRAGMENT,
        uniforms: {
          uAoOpacity: { value: 0.36 },
          uFeather: { value: 0.48 },
          uSnowAmount: GlobalSeasonalUniforms.uSnowAmount,
        },
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1,
      }),
    [],
  );

  const radialAoMat = useMemo(
    () =>
      new THREE.ShaderMaterial({
        vertexShader: CONTACT_AO_VERTEX,
        fragmentShader: CONTACT_AO_FRAGMENT,
        uniforms: {
          uAoOpacity: { value: 0.46 },
          uFeather: { value: 1.0 },
          uSnowAmount: GlobalSeasonalUniforms.uSnowAmount,
        },
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -4,
        polygonOffsetUnits: -4,
      }),
    [],
  );

  useEffect(() => {
    return () => {
      meadowSnowGroundMat.dispose();
      roadCobbleMat.dispose();
      heatedApronMat.dispose();
      snowBermMat.dispose();
      larchWalkMat.dispose();
      cedarPropMat.dispose();
      darkMetalMat.dispose();
      cortenSteelMat.dispose();
      dwarfPineMat.dispose();
      bollardLensMat.dispose();
      firepitEmberMat.dispose();
      houseAoMat.dispose();
      stripAoMat.dispose();
      radialAoMat.dispose();
      chimneySmokeGeo.dispose();
      hotTubSteamGeo.dispose();
    };
  }, [
    meadowSnowGroundMat,
    roadCobbleMat,
    heatedApronMat,
    snowBermMat,
    larchWalkMat,
    cedarPropMat,
    darkMetalMat,
    cortenSteelMat,
    dwarfPineMat,
    bollardLensMat,
    firepitEmberMat,
    houseAoMat,
    stripAoMat,
    radialAoMat,
    chimneySmokeGeo,
    hotTubSteamGeo,
  ]);

  useFrame(() => {
    const snowAmt = GlobalSeasonalUniforms.uSnowAmount.value;
    const glow = GlobalSeasonalUniforms.uInteriorGlow.value;
    const t = GlobalSeasonalUniforms.uTime.value;
    const state = useSceneStore.getState();

    // Physically melt sculpted curb snow berms into the ground as uSnowAmount -> 0
    if (bermGroupRef.current) {
      const bermScaleY = Math.max(0.001, snowAmt);
      bermGroupRef.current.scale.set(1, bermScaleY, 1);
      bermGroupRef.current.visible = snowAmt > 0.015;
    }

    if (sleighGroupRef.current) {
      sleighGroupRef.current.visible = snowAmt > 0.15;
    }

    // Modulate chimney smoke & hot-tub frost steam intensity cleanly by winter cold & twilight
    chimneySmokeUniforms.uPlumeOpacity.value = 0.09 + 0.17 * snowAmt;
    hotTubSteamUniforms.uPlumeOpacity.value = 0.10 + 0.24 * snowAmt;

    // Synchronize 2700K bollard lenses & at most 2 soft street fill lights
    bollardLensMat.emissiveIntensity = 0.18 + glow * 2.35;

    const flicker = 0.88 + 0.12 * Math.sin(t * 7.3) * Math.cos(t * 4.1);
    firepitEmberMat.emissiveIntensity = (1.35 + glow * 1.45) * flicker;
    firepitPoolUniforms.uPoolStrength.value = 0.54 * flicker;

    // Constant NUM_POINT_LIGHTS=2 invariant across all modes (zero Three.js shader recompiles!):
    // - STREET_OVERVIEW: 2 street fill PointLights active + 0 house interior PointLights = 2 total
    // - Focused house / Plot #4: 0 street fill PointLights + 2 focused house interior PointLights = 2 total
    const isOverview = state.mode === 'STREET_OVERVIEW';

    if (westStreetLightRef.current) {
      westStreetLightRef.current.visible = isOverview;
      westStreetLightRef.current.intensity = isOverview ? glow * 2.6 : 0;
    }
    if (eastStreetLightRef.current) {
      eastStreetLightRef.current.visible = isOverview;
      eastStreetLightRef.current.intensity = isOverview ? glow * 2.6 : 0;
    }
  });

  // Larch plank stepping stones for Plot #1 (Begonia) from curb (-4.3) to porch (-9.5)
  const begoniaWalkPlanks = useMemo(() => {
    const planks: number[] = [];
    for (let z = -4.45; z >= -9.45; z -= 0.46) {
      planks.push(z);
    }
    return planks;
  }, []);

  return (
    <group name="kedr-street-environment">
      {/* =====================================================================
          1. VILLAGE GROUND PLANE (Layer 0: Y = 0.000, textured seasonal turf & snow)
         ===================================================================== */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0, 0]}
        material={meadowSnowGroundMat}
        receiveShadow
      >
        <planeGeometry args={[210, 170, 1, 1]} />
      </mesh>

      {/* =====================================================================
          1B. SOFT FEATHERED CONTACT-AO SHADOW APRONS (Layer 1: Y = 0.008)
              Anchors all 3 showcase houses, curbs, walkways, carport & spa deck cleanly
         ===================================================================== */}
      <group name="contact-ao-aprons">
        {/* Plot #1 «Бегония» house contact AO */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-21, 0.008, -15.5]} material={houseAoMat} renderOrder={1}>
          <planeGeometry args={[13.6, 10.6]} />
        </mesh>
        {/* Plot #2 «Акация» house contact AO */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.008, -15.5]} material={houseAoMat} renderOrder={1}>
          <planeGeometry args={[13.4, 11.4]} />
        </mesh>
        {/* Plot #3 «Юнко» house contact AO */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[22, 0.008, -16.0]} material={houseAoMat} renderOrder={1}>
          <planeGeometry args={[13.4, 14.4]} />
        </mesh>
        {/* Road curb grounding shadows */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.008, -4.08]} material={stripAoMat} renderOrder={1}>
          <planeGeometry args={[148, 1.15]} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.008, 4.08]} material={stripAoMat} renderOrder={1}>
          <planeGeometry args={[148, 1.15]} />
        </mesh>
        {/* Begonia carport & walkway grounding shadows */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-28.1, 0.008, -14.0]} material={stripAoMat} renderOrder={1}>
          <planeGeometry args={[4.2, 6.6]} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-21, 0.008, -6.95]} material={stripAoMat} renderOrder={1}>
          <planeGeometry args={[2.3, 5.8]} />
        </mesh>
        {/* Acacia stone walk grounding shadow */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[2.6, 0.008, -6.8]} material={stripAoMat} renderOrder={1}>
          <planeGeometry args={[2.6, 5.8]} />
        </mesh>
        {/* Junko spa deck & firepit patio grounding shadows */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[18.5, 0.008, -23.95]} material={stripAoMat} renderOrder={1}>
          <planeGeometry args={[4.8, 4.6]} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[30.1, 0.008, -15.0]} material={radialAoMat} renderOrder={1}>
          <planeGeometry args={[5.5, 5.5]} />
        </mesh>
      </group>

      {/* =====================================================================
          2. CLEARED DARK COBBLESTONE VILLAGE LANE (Layer 2: Y = 0.014) & CURBS
         ===================================================================== */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0.014, 0]}
        material={roadCobbleMat}
        receiveShadow
      >
        <planeGeometry args={[148, 7.6]} />
      </mesh>

      {/* Granite road curbs */}
      <mesh position={[0, 0.046, -3.86]} material={heatedApronMat} receiveShadow>
        <boxGeometry args={[148, 0.08, 0.14]} />
      </mesh>
      <mesh position={[0, 0.046, 3.86]} material={heatedApronMat} receiveShadow>
        <boxGeometry args={[148, 0.08, 0.14]} />
      </mesh>

      {/* Sculpted roadside snow berms (melt physically in 1.2s when switching season) */}
      <group ref={bermGroupRef} name="street-snow-berms">
        {SNOW_BERM_SEGMENTS.map((seg, idx) => (
          <mesh
            key={idx}
            position={[seg.x, seg.height * 0.36, seg.z]}
            rotation={[0, 0, Math.PI / 2]}
            scale={[seg.height, 1, seg.width]}
            material={snowBermMat}
            receiveShadow
          >
            <capsuleGeometry args={[0.5, Math.max(0.2, seg.length - 1.0), 5, 10]} />
          </mesh>
        ))}
      </group>

      {/* Heated wet-stone driveway aprons (Layer 3: Y = 0.020, cleanly outside roadbed curbs) */}
      {/* Plot #1 (Begonia) carport apron */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[-28.1, 0.02, -9.25]}
        material={heatedApronMat}
        receiveShadow
      >
        <planeGeometry args={[3.4, 10.5]} />
      </mesh>
      {/* Plot #2 (Acacia) stone entry apron */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[2.6, 0.02, -6.75]}
        material={heatedApronMat}
        receiveShadow
      >
        <planeGeometry args={[2.2, 5.5]} />
      </mesh>
      {/* Plot #3 (Junko) dark wet-stone heated executive driveway apron */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[14.5, 0.02, -8.4]}
        material={heatedApronMat}
        receiveShadow
      >
        <planeGeometry args={[3.8, 8.8]} />
      </mesh>
      {/* Plot #4 (Custom Builder) street entry threshold */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0.02, 5.25]}
        material={heatedApronMat}
        receiveShadow
      >
        <planeGeometry args={[4.4, 2.5]} />
      </mesh>

      {/* =====================================================================
          3. WARM 2700K ARCHITECTURAL BOLLARD LANTERNS & SNOW AMBER POOLS
             At most 2 soft street fill PointLights total; all bollards use emissive lenses + decals
         ===================================================================== */}
      {STREET_BOLLARDS.map((b, idx) => (
        <group key={idx} position={[b.x, 0, b.z]}>
          {/* Grounding radial contact-AO shadow at bollard base */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.023, 0]} material={radialAoMat} renderOrder={2}>
            <planeGeometry args={[0.92, 0.92]} />
          </mesh>
          {/* Dark anodized graphite bollard column */}
          <mesh position={[0, 0.36, 0]} material={darkMetalMat} castShadow receiveShadow>
            <boxGeometry args={[0.14, 0.72, 0.14]} />
          </mesh>
          {/* Louvered top cap */}
          <mesh position={[0, 0.86, 0]} material={darkMetalMat} castShadow>
            <boxGeometry args={[0.16, 0.06, 0.16]} />
          </mesh>
          {/* Glowing 2700K Cedar Hearth Amber glass diffuser (dims automatically in daytime!) */}
          <mesh position={[0, 0.77, 0]} material={bollardLensMat}>
            <boxGeometry args={[0.11, 0.12, 0.11]} />
          </mesh>
          {/* Soft warm amber pool projected onto surrounding snow & cobbles (Layer 4: Y = 0.028) */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.028, 0]} renderOrder={4}>
            <planeGeometry args={[4.8, 4.8]} />
            <shaderMaterial
              vertexShader={AMBER_POOL_VERTEX}
              fragmentShader={AMBER_POOL_FRAGMENT}
              uniforms={bollardPoolUniforms}
              transparent
              depthWrite={false}
              polygonOffset
              polygonOffsetFactor={-4}
              polygonOffsetUnits={-4}
              blending={THREE.AdditiveBlending}
            />
          </mesh>
          {b.hasPointLight && (
            <pointLight
              ref={b.x < 0 ? westStreetLightRef : eastStreetLightRef}
              position={[0, 1.35, 0]}
              color="#EDA958"
              intensity={2.6}
              distance={22}
              decay={1.65}
            />
          )}
        </group>
      ))}

      {/* =====================================================================
          4. PLOT #1 STORYTELLING — «БЕГОНИЯ» (Origin [-21, 0, -15.5])
             Lit larch pathway, timber carport pergola + snow-dusted SUV,
             pine underbrush, handcrafted cedar bird feeder.
         ===================================================================== */}
      <group name="plot-1-begonia-story">
        {/* Lit larch pathway from curb (-4.45) to front porch steps ([-21, 0, -9.5]) */}
        {begoniaWalkPlanks.map((zPos, idx) => (
          <mesh
            key={idx}
            position={[-21, 0.036, zPos]}
            material={larchWalkMat}
            castShadow
            receiveShadow
          >
            <boxGeometry args={[1.45, 0.036, 0.34]} />
          </mesh>
        ))}
        {/* Subtle warm under-boardwalk LED grazing strips */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-21, 0.028, -6.95]} renderOrder={4}>
          <planeGeometry args={[2.5, 5.6]} />
          <shaderMaterial
            vertexShader={AMBER_POOL_VERTEX}
            fragmentShader={AMBER_POOL_FRAGMENT}
            uniforms={bollardPoolUniforms}
            transparent
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-4}
            polygonOffsetUnits={-4}
            blending={THREE.AdditiveBlending}
          />
        </mesh>

        {/* Timber Carport Pergola on the West side (X = -28.1, Z = -14.0, clear of Begonia walls) */}
        <group position={[-28.1, 0, -14.0]}>
          {/* 4 glued-timber posts */}
          {(
            [
              [-1.42, -2.5],
              [1.18, -2.5],
              [-1.42, 2.5],
              [1.18, 2.5],
            ] as const
          ).map(([px, pz], idx) => (
            <mesh key={idx} position={[px, 1.24, pz]} material={cedarPropMat} castShadow receiveShadow>
              <boxGeometry args={[0.15, 2.48, 0.15]} />
            </mesh>
          ))}
          {/* Longitudinal beams */}
          <mesh position={[-1.42, 2.52, 0]} material={cedarPropMat} castShadow>
            <boxGeometry args={[0.16, 0.18, 5.6]} />
          </mesh>
          <mesh position={[1.18, 2.52, 0]} material={cedarPropMat} castShadow>
            <boxGeometry args={[0.16, 0.18, 5.6]} />
          </mesh>
          {/* Pergola roof rafters & snow-catching batten canopy */}
          {[-2.4, -1.6, -0.8, 0, 0.8, 1.6, 2.4].map((rz, idx) => (
            <mesh key={idx} position={[-0.12, 2.66, rz]} material={cedarPropMat} castShadow receiveShadow>
              <boxGeometry args={[3.05, 0.12, 0.42]} />
            </mesh>
          ))}
          {/* Warm downlight strip inside carport */}
          <mesh position={[-0.12, 2.44, 0]} material={bollardLensMat}>
            <boxGeometry args={[0.06, 0.03, 3.6]} />
          </mesh>

          {/* Minimalist low-poly crossover SUV sheltered inside pergola */}
          <ArchitecturalSuvSilhouette
            position={[-0.12, 0.01, 0.1]}
            rotationY={0}
            bodyColor="#394452"
            scale={0.96}
            sheltered
          />
        </group>

        {/* Dwarf mountain pine underbrush clusters */}
        {(
          [
            [-24.2, -6.4, 0.85],
            [-25.1, -7.2, 0.65],
            [-17.2, -6.2, 0.78],
            [-15.6, -8.8, 0.92],
          ] as const
        ).map(([bx, bz, s], idx) => (
          <mesh
            key={idx}
            position={[bx, 0.28 * s, bz]}
            scale={[s * 1.2, s * 0.75, s * 1.2]}
            material={dwarfPineMat}
            castShadow
            receiveShadow
          >
            <dodecahedronGeometry args={[0.58, 1]} />
          </mesh>
        ))}

        {/* Handcrafted Nordic Cedar Bird Feeder at [-16.2, 0, -7.4] */}
        <group position={[-16.2, 0, -7.4]} rotation={[0, -0.35, 0]}>
          <mesh position={[0, 0.72, 0]} material={cedarPropMat} castShadow>
            <cylinderGeometry args={[0.045, 0.055, 1.44, 8]} />
          </mesh>
          <mesh position={[0, 1.46, 0]} material={cedarPropMat} castShadow>
            <boxGeometry args={[0.42, 0.04, 0.36]} />
          </mesh>
          {/* Miniature pitched gable roof */}
          <mesh position={[-0.12, 1.64, 0]} rotation={[0, 0, 0.58]} material={cedarPropMat} castShadow>
            <boxGeometry args={[0.28, 0.035, 0.42]} />
          </mesh>
          <mesh position={[0.12, 1.64, 0]} rotation={[0, 0, -0.58]} material={cedarPropMat} castShadow>
            <boxGeometry args={[0.28, 0.035, 0.42]} />
          </mesh>
          {/* Warm seed lantern glow */}
          <mesh position={[0, 1.52, 0]}>
            <sphereGeometry args={[0.045, 8, 8]} />
            <meshBasicMaterial color="#F3B86B" />
          </mesh>
        </group>
      </group>

      {/* =====================================================================
          5. PLOT #2 STORYTELLING — «АКАЦИЯ» (Centerpiece, Origin [0, 0, -15.5])
             Dark-metal & horizontal-planken low perimeter fence, stone walk,
             classic wooden winter sleigh, silver chimney smoke above [0, 7.6, -16],
             and 2700K glazed-bay amber bounce pool on snow at [0, 0.2, -9].
         ===================================================================== */}
      <group name="plot-2-acacia-story">
        {/* Architectural dark-metal & horizontal-planken low front perimeter fence */}
        {(
          [
            [-6.4, -4.58, 7.2],
            [7.1, -4.58, 6.2],
          ] as const
        ).map(([fx, fz, flen], sectionIdx) => (
          <group key={sectionIdx} position={[fx, 0, fz]}>
            {/* Vertical dark-metal posts */}
            {[-flen * 0.48, -flen * 0.16, flen * 0.16, flen * 0.48].map((px, pIdx) => (
              <mesh key={pIdx} position={[px, 0.44, 0]} material={darkMetalMat} castShadow>
                <boxGeometry args={[0.07, 0.88, 0.07]} />
              </mesh>
            ))}
            {/* 3 horizontal cedar planken slats */}
            {[0.24, 0.48, 0.72].map((py, sIdx) => (
              <mesh key={sIdx} position={[0, py, 0]} material={cedarPropMat} castShadow receiveShadow>
                <boxGeometry args={[flen, 0.12, 0.035]} />
              </mesh>
            ))}
            {/* Top dark-metal snow-catching coping rail */}
            <mesh position={[0, 0.87, 0]} material={darkMetalMat} castShadow receiveShadow>
              <boxGeometry args={[flen + 0.08, 0.035, 0.10]} />
            </mesh>
          </group>
        ))}

        {/* Side boundary low planken divider posts along X = -10.2 & X = +10.4 */}
        {([-10.2, 10.4] as const).map((sideX, idx) => (
          <group key={idx} position={[sideX, 0, -14.5]}>
            <mesh position={[0, 0.38, 0]} material={cedarPropMat} castShadow receiveShadow>
              <boxGeometry args={[0.04, 0.56, 19.6]} />
            </mesh>
            <mesh position={[0, 0.68, 0]} material={darkMetalMat} castShadow receiveShadow>
              <boxGeometry args={[0.08, 0.035, 19.7]} />
            </mesh>
          </group>
        ))}

        {/* Natural stone stepping pavers resting flush on top of Acacia apron (bottom = 0.020) */}
        {[-4.8, -5.8, -6.8, -7.8, -8.8].map((sz, idx) => (
          <mesh
            key={idx}
            position={[2.6, 0.036, sz]}
            material={heatedApronMat}
            receiveShadow
          >
            <boxGeometry args={[1.38, 0.032, 0.68]} />
          </mesh>
        ))}

        {/* Classic wooden winter sleigh resting near the front walk ([-3.2, 0, -7.4]) */}
        <group ref={sleighGroupRef} position={[-3.2, 0.02, -7.4]} rotation={[0, 0.46, 0]}>
          {/* Twin runners + curved front prows */}
          {([-0.24, 0.24] as const).map((rx, idx) => (
            <group key={idx} position={[rx, 0, 0]}>
              <mesh position={[0, 0.03, 0]} material={darkMetalMat} castShadow>
                <boxGeometry args={[0.03, 0.04, 1.16]} />
              </mesh>
              <mesh position={[0, 0.12, 0.58]} rotation={[-0.65, 0, 0]} material={cedarPropMat} castShadow>
                <boxGeometry args={[0.032, 0.035, 0.34]} />
              </mesh>
              <mesh position={[0, 0.12, -0.34]} material={cedarPropMat} castShadow>
                <boxGeometry args={[0.035, 0.18, 0.04]} />
              </mesh>
              <mesh position={[0, 0.12, 0.28]} material={cedarPropMat} castShadow>
                <boxGeometry args={[0.035, 0.18, 0.04]} />
              </mesh>
            </group>
          ))}
          {/* Cedar sleigh seat slats */}
          {[-0.17, -0.085, 0, 0.085, 0.17].map((sx, idx) => (
            <mesh key={idx} position={[sx, 0.22, -0.04]} material={cedarPropMat} castShadow>
              <boxGeometry args={[0.062, 0.024, 0.92]} />
            </mesh>
          ))}
          {/* Curved child backrest hoop */}
          <mesh position={[0, 0.34, -0.44]} material={cedarPropMat} castShadow>
            <boxGeometry args={[0.50, 0.03, 0.04]} />
          </mesh>
          <mesh position={[-0.23, 0.28, -0.44]} material={cedarPropMat}>
            <boxGeometry args={[0.03, 0.12, 0.03]} />
          </mesh>
          <mesh position={[0.23, 0.28, -0.44]} material={cedarPropMat}>
            <boxGeometry args={[0.03, 0.12, 0.03]} />
          </mesh>
        </group>

        {/* Gentle rising silver chimney smoke above Acacia's hearth flue ([0, 7.6, -16]) */}
        <mesh
          position={[0, 7.6, -16]}
          geometry={chimneySmokeGeo}
          frustumCulled={false}
          renderOrder={20}
        >
          <shaderMaterial
            vertexShader={PLUME_VERTEX_SHADER}
            fragmentShader={PLUME_FRAGMENT_SHADER}
            uniforms={chimneySmokeUniforms}
            transparent
            depthWrite={false}
          />
        </mesh>

        {/* Warm 2700K double-height glazed bay window-grid projection on snow (above pavers, zero Z-fighting) */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.056, -7.4]} renderOrder={5}>
          <planeGeometry args={[7.2, 5.6]} />
          <shaderMaterial
            vertexShader={AMBER_POOL_VERTEX}
            fragmentShader={AMBER_POOL_FRAGMENT}
            uniforms={acaciaWindowPoolUniforms}
            transparent
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-5}
            polygonOffsetUnits={-5}
            blending={THREE.AdditiveBlending}
          />
        </mesh>
      </group>

      {/* =====================================================================
          6. PLOT #3 STORYTELLING — «ЮНКО» (Wellness Flagship, Origin [+22, 0, -16.0])
             Outdoor Siberian cedar hot-tub (купель) with rising frost steam behind
             rear sauna exit ([+18.5, 0, -23.8]), Corten-steel firepit bowl with
             glowing embers & lounge benches near right terrace ([+30.2, 0, -15]),
             up-lit birch trunks, and executive SUV on heated apron ([+14.5, 0, -9.5]).
         ===================================================================== */}
      <group name="plot-3-junko-story">
        {/* Grounding contact shadow beneath executive SUV on heated driveway */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[14.5, 0.024, -9.5]} material={radialAoMat} renderOrder={2}>
          <planeGeometry args={[2.8, 5.2]} />
        </mesh>
        {/* Executive SUV parked on heated dark wet-stone driveway apron */}
        <ArchitecturalSuvSilhouette
          position={[14.5, 0.02, -9.5]}
          rotationY={0.04}
          bodyColor="#1D222B"
          scale={1.03}
        />

        {/* Rear Wellness Spa Deck & Siberian Cedar Hot-Tub (купель) at [+18.5, 0, -24.1] */}
        <group position={[18.5, 0, -24.1]}>
          {/* Grooved larch spa deck platform */}
          <mesh position={[0, 0.07, 0.15]} material={larchWalkMat} castShadow receiveShadow>
            <boxGeometry args={[3.8, 0.14, 3.6]} />
          </mesh>
          {/* Cedar stave barrel hot-tub */}
          <mesh position={[0, 0.62, -0.15]} material={cedarPropMat} castShadow receiveShadow>
            <cylinderGeometry args={[1.08, 1.02, 0.98, 24]} />
          </mesh>
          {/* Brushed dark stainless tension bands */}
          {[0.32, 0.64, 0.94].map((hy, idx) => (
            <mesh key={idx} position={[0, hy, -0.15]} material={darkMetalMat}>
              <cylinderGeometry args={[1.09, 1.09, 0.035, 24, 1, true]} />
            </mesh>
          ))}
          {/* Cedar coping rim */}
          <mesh position={[0, 1.11, -0.15]} rotation={[Math.PI / 2, 0, 0]} material={cedarPropMat}>
            <torusGeometry args={[1.03, 0.065, 8, 24]} />
          </mesh>
          {/* Illuminated warm underwater amber-teal spa water disc */}
          <mesh position={[0, 1.04, -0.15]} rotation={[-Math.PI / 2, 0, 0]}>
            <circleGeometry args={[0.98, 24]} />
            <meshStandardMaterial
              color="#3A7A7C"
              emissive="#EDA958"
              emissiveIntensity={1.25}
              roughness={0.12}
              metalness={0.15}
            />
          </mesh>
          {/* Warm amber spa spill decal on larch deck */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.148, -0.15]} renderOrder={4}>
            <planeGeometry args={[3.5, 3.5]} />
            <shaderMaterial
              vertexShader={AMBER_POOL_VERTEX}
              fragmentShader={AMBER_POOL_FRAGMENT}
              uniforms={bollardPoolUniforms}
              transparent
              depthWrite={false}
              polygonOffset
              polygonOffsetFactor={-4}
              polygonOffsetUnits={-4}
              blending={THREE.AdditiveBlending}
            />
          </mesh>
          {/* Two-tier cedar entry steps facing sauna exit (+Z) */}
          <mesh position={[0, 0.24, 1.12]} material={cedarPropMat} castShadow>
            <boxGeometry args={[0.88, 0.22, 0.34]} />
          </mesh>
          <mesh position={[0, 0.46, 0.86]} material={cedarPropMat} castShadow>
            <boxGeometry args={[0.88, 0.22, 0.34]} />
          </mesh>

          {/* Gently rising warm spa steam clouds in winter frost */}
          <mesh
            position={[0, 1.08, -0.15]}
            geometry={hotTubSteamGeo}
            frustumCulled={false}
            renderOrder={21}
          >
            <shaderMaterial
              vertexShader={PLUME_VERTEX_SHADER}
              fragmentShader={PLUME_FRAGMENT_SHADER}
              uniforms={hotTubSteamUniforms}
              transparent
              depthWrite={false}
            />
          </mesh>
        </group>

        {/* Corten-Steel Firepit Patio & Lounge Benches near right side terrace ([+30.1, 0, -15.0]) */}
        <group position={[30.1, 0, -15.0]}>
          {/* Circular dark stone gravel patio pad (Layer 3: Y = 0.020) */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]} material={heatedApronMat} receiveShadow>
            <circleGeometry args={[2.35, 24]} />
          </mesh>
          {/* Stepping stone link flush on top of patio edge (bottom = 0.020 -> zero Z-fighting) */}
          <mesh position={[-2.45, 0.034, 0]} material={heatedApronMat} receiveShadow>
            <boxGeometry args={[1.1, 0.028, 1.1]} />
          </mesh>

          {/* Warm flickering ember glow decal projected across firepit patio */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.028, 0]} renderOrder={4}>
            <planeGeometry args={[5.4, 5.4]} />
            <shaderMaterial
              vertexShader={AMBER_POOL_VERTEX}
              fragmentShader={AMBER_POOL_FRAGMENT}
              uniforms={firepitPoolUniforms}
              transparent
              depthWrite={false}
              polygonOffset
              polygonOffsetFactor={-4}
              polygonOffsetUnits={-4}
              blending={THREE.AdditiveBlending}
            />
          </mesh>

          {/* Corten-steel firepit pedestal & weathered hemisphere bowl */}
          <mesh position={[0, 0.14, 0]} material={cortenSteelMat} castShadow>
            <cylinderGeometry args={[0.38, 0.44, 0.24, 16]} />
          </mesh>
          <mesh
            position={[0, 0.42, 0]}
            rotation={[Math.PI, 0, 0]}
            material={cortenSteelMat}
            castShadow
          >
            <sphereGeometry args={[0.64, 20, 10, 0, Math.PI * 2, 0, Math.PI * 0.52]} />
          </mesh>
          {/* Glowing cedar & charcoal embers (crosses 1.08 Bloom threshold!) */}
          <mesh position={[0, 0.36, 0]} rotation={[-Math.PI / 2, 0, 0]} material={firepitEmberMat}>
            <circleGeometry args={[0.50, 18]} />
          </mesh>
          {/* Stacked charred firewood billets */}
          <mesh position={[0.04, 0.43, 0]} rotation={[0.2, 0.4, 1.32]} material={darkMetalMat}>
            <cylinderGeometry args={[0.045, 0.05, 0.52, 7]} />
          </mesh>
          <mesh position={[-0.05, 0.44, 0.03]} rotation={[-0.25, -0.7, 1.28]} material={darkMetalMat}>
            <cylinderGeometry args={[0.045, 0.05, 0.48, 7]} />
          </mesh>

          {/* Twin architectural cedar & dark-steel lounge benches flanking the firepit */}
          {(
            [
              [1.38, 0, Math.PI / 2],
              [0, -1.42, 0],
            ] as const
          ).map(([bx, bz, brot], idx) => (
            <group key={idx} position={[bx, 0, bz]} rotation={[0, brot, 0]}>
              <mesh position={[-0.58, 0.21, 0]} material={darkMetalMat} castShadow>
                <boxGeometry args={[0.08, 0.42, 0.44]} />
              </mesh>
              <mesh position={[0.58, 0.21, 0]} material={darkMetalMat} castShadow>
                <boxGeometry args={[0.08, 0.42, 0.44]} />
              </mesh>
              <mesh position={[0, 0.44, 0]} material={cedarPropMat} castShadow receiveShadow>
                <boxGeometry args={[1.48, 0.065, 0.48]} />
              </mesh>
            </group>
          ))}
        </group>

        {/* Architectural Ground Uplights grazing Junko's flanking Silver Birch trunks (emissive + warm decal) */}
        {(
          [
            [12.1, -7.2],
            [32.6, -8.4],
          ] as const
        ).map(([ux, uz], idx) => (
          <group key={idx} position={[ux, 0, uz]}>
            <mesh position={[0.32, 0.025, 0.32]} material={darkMetalMat}>
              <cylinderGeometry args={[0.09, 0.11, 0.05, 12]} />
            </mesh>
            <mesh position={[0.32, 0.052, 0.32]} rotation={[-Math.PI / 2, 0, 0]} material={bollardLensMat}>
              <circleGeometry args={[0.065, 12]} />
            </mesh>
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0.32, 0.028, 0.32]} renderOrder={4}>
              <planeGeometry args={[2.8, 2.8]} />
              <shaderMaterial
                vertexShader={AMBER_POOL_VERTEX}
                fragmentShader={AMBER_POOL_FRAGMENT}
                uniforms={bollardPoolUniforms}
                transparent
                depthWrite={false}
                polygonOffset
                polygonOffsetFactor={-4}
                polygonOffsetUnits={-4}
                blending={THREE.AdditiveBlending}
              />
            </mesh>
          </group>
        ))}
      </group>
    </group>
  );
}
