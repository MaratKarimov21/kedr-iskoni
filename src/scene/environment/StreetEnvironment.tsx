import { usePlotVisibility } from '../camera/usePlotVisibility';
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
 * Canonical spatial layout of the «Кедровый квартал» village plots.
 * North side (`-Z`): Showcase Plots #1 (Бегония), #2 (Акация — centerpiece), #3 (Юнко).
 * Entry #4 is retained in the descriptor array for catalog/compass contract compatibility while
 * the South side (`+Z`) renders a living century-old Siberian cedar & birch forest clearing.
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
  // North curb bollards framing Plots #1, #2, #3 (cleanly clear of aligned driveways & walkways; max 1 PointLight!)
  { x: -31.5, z: -4.15 },
  { x: -23.3, z: -4.15 },
  { x: -12.2, z: -4.15 },
  { x: -3.2, z: -4.15, hasPointLight: true },
  { x: 5.35, z: -4.15 },
  { x: 12.05, z: -4.15 },
  { x: 19.85, z: -4.15 },
  { x: 31.8, z: -4.15 },
  // South curb bollards illuminating the living taiga forest clearing & silver birches
  { x: -26.0, z: 4.15 },
  { x: -8.4, z: 4.15 },
  { x: 8.4, z: 4.15 },
  { x: 25.5, z: 4.15 },
];

/**
 * Curb snow berm segments cleanly interrupted by the exact North plot driveway aprons & entry walks,
 * and continuously closed along the South forest margin (`z = 4.38`).
 */
const SNOW_BERM_SEGMENTS: ReadonlyArray<{
  readonly x: number;
  readonly z: number;
  readonly length: number;
  readonly width: number;
  readonly height: number;
}> = [
  // North curb berms (openings at -28.45 carport, -21.88 Begonia walk, +3.375 Acacia alley, +14.5 Junko apron, +21.52 Junko walk)
  { x: -39.5, z: -4.35, length: 18.2, width: 1.25, height: 0.34 },
  { x: -24.85, z: -4.32, length: 3.3, width: 1.15, height: 0.30 },
  { x: -9.6, z: -4.35, length: 22.0, width: 1.25, height: 0.35 },
  { x: 8.8, z: -4.32, length: 7.0, width: 1.18, height: 0.32 },
  { x: 18.35, z: -4.30, length: 3.3, width: 1.12, height: 0.28 },
  { x: 35.5, z: -4.35, length: 25.0, width: 1.28, height: 0.36 },
  // Continuous unbroken South curb snow berm bordering the taiga forest clearing
  { x: 0.0, z: 4.38, length: 92.0, width: 1.32, height: 0.36 },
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

/** Creates a sculpted Karelian granite boulder geometry with natural split rock planes & grounded base. */
function createKarelianBoulderGeometry(seedPhase: number): THREE.BufferGeometry {
  const geo = new THREE.IcosahedronGeometry(1.0, 1);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const az = Math.atan2(z, x);
    const ridge =
      1.0 +
      0.16 * Math.sin(az * 3.0 + seedPhase) +
      0.11 * Math.cos(y * 4.2 - seedPhase * 1.3) +
      0.08 * Math.sin((x - z) * 3.7 + seedPhase);
    // Flatten underside below snowline so boulders sit heavily in earth/snow without floating
    const groundedY = y < 0 ? y * 0.42 : y * 0.78;
    pos.setXYZ(i, x * ridge * 1.12, groundedY * ridge + 0.16, z * ridge * 0.94);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Sculpted fallen century-old Siberian cedar trunk geometry with root flare & broken branch stubs. */
function createFallenCedarTrunkGeometry(): THREE.BufferGeometry {
  const len = 6.6;
  const trunk = new THREE.CylinderGeometry(0.18, 0.36, len, 10, 12);
  const pos = trunk.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i);
    const pz = pos.getZ(i);
    const t = (py + len * 0.5) / len; // 0 = thick root butt, 1 = tapered crown end
    const rootFlare = 1.0 + Math.pow(Math.max(0, 1.0 - t * 4.2), 2.0) * 0.48;
    const bowZ = Math.sin(t * Math.PI) * 0.24;
    const settleY = Math.sin(t * Math.PI * 1.5) * 0.05;
    const az = Math.atan2(pz, px);
    const barkIrregularity = 1.0 + 0.07 * Math.sin(az * 5.0 + t * 8.0);
    pos.setXYZ(
      i,
      px * rootFlare * barkIrregularity + settleY,
      py,
      pz * rootFlare * barkIrregularity + bowZ,
    );
  }
  // Lay horizontally along X axis with gentle resting settle into the snow
  trunk.rotateZ(Math.PI / 2 - 0.03);
  trunk.translate(0, 0.21, 0);
  trunk.computeVertexNormals();
  return trunk;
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
      snowStrength: sheltered ? 0.24 : 0.72,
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

const PINUS_MUGO_LOBES: ReadonlyArray<
  readonly [number, number, number, number, number, number]
> = [
  // [dx, dy, dz, rx, ry, rz] — organic multi-sphere cushion of dwarf mountain pine (zero sharp facets!)
  [0.0, 0.24, 0.0, 0.48, 0.30, 0.46],
  [-0.32, 0.19, 0.14, 0.36, 0.24, 0.34],
  [0.34, 0.20, -0.10, 0.38, 0.25, 0.35],
  [0.08, 0.21, 0.30, 0.35, 0.23, 0.33],
  [-0.14, 0.18, -0.28, 0.33, 0.22, 0.34],
  [0.18, 0.31, 0.10, 0.30, 0.22, 0.28],
];

/** Multi-sphere botanical Pinus mugo (dwarf mountain pine) cushion with soft seasonal snow caps. */
function PinusMugoCluster({
  position,
  scale = 1,
  rotationY = 0,
  material,
}: {
  readonly position: readonly [number, number, number];
  readonly scale?: number;
  readonly rotationY?: number;
  readonly material: THREE.Material;
}) {
  return (
    <group
      position={[position[0], position[1], position[2]]}
      rotation={[0, rotationY, 0]}
      scale={scale}
    >
      {PINUS_MUGO_LOBES.map(([dx, dy, dz, rx, ry, rz], idx) => (
        <mesh
          key={idx}
          position={[dx, dy, dz]}
          scale={[rx, ry, rz]}
          material={material}
          castShadow
          receiveShadow
        >
          <sphereGeometry args={[1.0, 9, 7]} />
        </mesh>
      ))}
    </group>
  );
}

/** Slender pyramidal Thuja occidentalis 'Smaragd' conifer composed of layered evergreen whorls. */
function PyramidalThujaSmaragd({
  position,
  height = 2.7,
  material,
  trunkMaterial,
}: {
  readonly position: readonly [number, number, number];
  readonly height?: number;
  readonly material: THREE.Material;
  readonly trunkMaterial: THREE.Material;
}) {
  const tiers: ReadonlyArray<readonly [number, number, number]> = [
    [0.20, 0.44, 0.36],
    [0.34, 0.41, 0.34],
    [0.48, 0.36, 0.32],
    [0.62, 0.30, 0.30],
    [0.75, 0.24, 0.26],
    [0.86, 0.17, 0.22],
    [0.95, 0.10, 0.17],
  ];
  return (
    <group position={[position[0], position[1], position[2]]}>
      <mesh position={[0, height * 0.14, 0]} material={trunkMaterial} castShadow>
        <cylinderGeometry args={[0.04, 0.065, height * 0.28, 6]} />
      </mesh>
      {tiers.map(([hFrac, r, vScale], idx) => (
        <mesh
          key={idx}
          position={[
            (idx % 2 === 0 ? 0.015 : -0.015),
            height * hFrac,
            (idx % 3 === 0 ? 0.012 : -0.01),
          ]}
          scale={[r, height * vScale * 0.55, r * 0.95]}
          material={material}
          castShadow
          receiveShadow
        >
          <sphereGeometry args={[1.0, 9, 7]} />
        </mesh>
      ))}
    </group>
  );
}

/** Intimate 44cm Nordic architectural garden path mini-bollard (2700K emissive lens + snow pool, zero PointLights). */
function GardenMiniBollard({
  position,
  darkMetalMat,
  lensMat,
  poolUniforms,
  showPool = true,
}: {
  readonly position: readonly [number, number, number];
  readonly darkMetalMat: THREE.Material;
  readonly lensMat: THREE.Material;
  readonly poolUniforms: Record<string, THREE.IUniform>;
  readonly showPool?: boolean;
}) {
  return (
    <group position={[position[0], position[1], position[2]]}>
      <mesh position={[0, 0.19, 0]} material={darkMetalMat} castShadow>
        <cylinderGeometry args={[0.038, 0.044, 0.38, 10]} />
      </mesh>
      <mesh position={[0, 0.43, 0]} material={darkMetalMat} castShadow>
        <cylinderGeometry args={[0.056, 0.048, 0.032, 10]} />
      </mesh>
      <mesh position={[0, 0.395, 0]} material={lensMat}>
        <cylinderGeometry args={[0.034, 0.034, 0.05, 10]} />
      </mesh>
      {showPool && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.029, 0]} renderOrder={4}>
          <planeGeometry args={[2.3, 2.3]} />
          <shaderMaterial
            vertexShader={AMBER_POOL_VERTEX}
            fragmentShader={AMBER_POOL_FRAGMENT}
            uniforms={poolUniforms}
            transparent
            depthWrite={false}
            polygonOffset
            polygonOffsetFactor={-4}
            polygonOffsetUnits={-4}
            blending={THREE.AdditiveBlending}
          />
        </mesh>
      )}
    </group>
  );
}

/** Neat architectural stack of split birch firewood billets inside a sheltered woodshed bay. */
function SplitBirchFirewoodStack({
  width,
  height,
  depth = 0.44,
  barkMat,
  endGrainMat,
}: {
  readonly width: number;
  readonly height: number;
  readonly depth?: number;
  readonly barkMat: THREE.Material;
  readonly endGrainMat: THREE.Material;
}) {
  const logs = useMemo(() => {
    const items: Array<{
      readonly x: number;
      readonly y: number;
      readonly r: number;
      readonly useEndTone: boolean;
    }> = [];
    const rowH = 0.115;
    const rows = Math.max(2, Math.floor(height / rowH));
    for (let rIdx = 0; rIdx < rows; rIdx++) {
      const y = 0.065 + rIdx * rowH;
      const stagger = (rIdx % 2) * 0.062;
      const cols = Math.max(3, Math.floor((width - 0.12) / 0.125));
      const startX = -((cols - 1) * 0.122) * 0.5 + (stagger - 0.03);
      for (let cIdx = 0; cIdx < cols; cIdx++) {
        const x = startX + cIdx * 0.122;
        if (Math.abs(x) < width * 0.48) {
          const rad = 0.048 + ((rIdx * 7 + cIdx * 3) % 4) * 0.005;
          items.push({
            x,
            y,
            r: rad,
            useEndTone: (rIdx + cIdx) % 3 !== 0,
          });
        }
      }
    }
    return items;
  }, [width, height]);

  return (
    <group>
      {/* Solid dark inner shadow core behind billets so stack reads dense & deep */}
      <mesh position={[0, height * 0.5, -0.02]} material={barkMat}>
        <boxGeometry args={[width * 0.92, height * 0.9, depth * 0.82]} />
      </mesh>
      {logs.map((log, idx) => (
        <mesh
          key={idx}
          position={[log.x, log.y, 0]}
          rotation={[Math.PI / 2, 0, ((idx % 5) - 2) * 0.025]}
          material={log.useEndTone ? endGrainMat : barkMat}
          castShadow
        >
          <cylinderGeometry args={[log.r, log.r * 0.96, depth, 6]} />
        </mesh>
      ))}
    </group>
  );
}

/** Low Scandinavian horizontal cedar-planken & dark-graphite post perimeter fence section. */
function PlankenFenceSection({
  position,
  length,
  rotationY = 0,
  cedarMat,
  darkMetalMat,
}: {
  readonly position: readonly [number, number, number];
  readonly length: number;
  readonly rotationY?: number;
  readonly cedarMat: THREE.Material;
  readonly darkMetalMat: THREE.Material;
}) {
  const postOffsets = useMemo(() => {
    const bays = Math.max(2, Math.round(length / 2.4));
    const pts: number[] = [];
    for (let i = 0; i <= bays; i++) {
      pts.push(-length * 0.5 + (length * i) / bays);
    }
    return pts;
  }, [length]);

  return (
    <group position={[position[0], position[1], position[2]]} rotation={[0, rotationY, 0]}>
      {postOffsets.map((px, idx) => (
        <mesh key={idx} position={[px, 0.42, 0]} material={darkMetalMat} castShadow>
          <boxGeometry args={[0.065, 0.84, 0.065]} />
        </mesh>
      ))}
      {[0.22, 0.45, 0.68].map((py, idx) => (
        <mesh key={idx} position={[0, py, 0]} material={cedarMat} castShadow receiveShadow>
          <boxGeometry args={[length, 0.115, 0.035]} />
        </mesh>
      ))}
      <mesh position={[0, 0.83, 0]} material={darkMetalMat} castShadow receiveShadow>
        <boxGeometry args={[length + 0.08, 0.032, 0.095]} />
      </mesh>
    </group>
  );
}

/**
 * Complete «Кедровый квартал» village ground, cleared dark cobblestone lane, sculpted snow berms,
 * 2700K bollard lanterns, living South Siberian forest margin, and architectural landscaping
 * tailored 1:1 to the exact world footprints and porch steps of «Бегония», «Акация», and «Юнко».
 */
export function StreetEnvironment() {
  const bermGroupRef = useRef<THREE.Group>(null);
  const sleighGroupRef = useRef<THREE.Group>(null);
  const begoniaRef = usePlotVisibility(STREET_PLOTS[0]!);
  const acaciaRef = usePlotVisibility(STREET_PLOTS[1]!);
  const junkoRef = usePlotVisibility(STREET_PLOTS[2]!);
  const streetLightRef = useRef<THREE.PointLight>(null);

  // Shared procedural PBR surface sets
  const terrainTex = useMemo(() => getTerrainGroundTextures(), []);
  const cobbleTex = useMemo(() => getCobblestoneStreetTextures(), []);
  const stoneTex = useMemo(() => getPlinthStoneTextures(), []);
  const deckTex = useMemo(() => getFloorSurfaceTextures('deck'), []);
  const cedarTex = useMemo(() => getWoodPbrTextures('cedar'), []);
  const pineTex = useMemo(() => getWoodPbrTextures('pine'), []);

  // Shared sculpted natural rock & fallen taiga cedar geometries (reused across all plots & south edge)
  const boulderGeoA = useMemo(() => createKarelianBoulderGeometry(0.7), []);
  const boulderGeoB = useMemo(() => createKarelianBoulderGeometry(2.4), []);
  const fallenCedarGeo = useMemo(() => createFallenCedarTrunkGeometry(), []);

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
      normalScale: new THREE.Vector2(0.58, 0.58),
      roughnessMap: cobbleTex.roughnessMap,
      roughness: 0.54,
      metalness: 0.05,
      envMapIntensity: 1.0,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    return patchSeasonalMaterial(mat, {
      allowSnow: true,
      snowStrength: 0.11,
      allowWetness: true,
    });
  }, [cobbleTex]);

  const heatedApronMat = useMemo(() => {
    // Heated basalt entry alleys & driveway aprons stay dark wet snow-free granite even in deep winter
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

  const steppingStoneMat = useMemo(() => {
    // Unheated dressed Karelian granite garden stepping slabs (subtle frost dusting on upper faces)
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#4B525C'),
      map: stoneTex.map,
      normalMap: stoneTex.normalMap,
      normalScale: new THREE.Vector2(0.75, 0.75),
      roughnessMap: stoneTex.roughnessMap,
      roughness: 0.62,
      metalness: 0.05,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    return patchSeasonalMaterial(mat, {
      allowSnow: true,
      snowStrength: 0.28,
      allowWetness: true,
    });
  }, [stoneTex]);

  const graniteBoulderMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#646B73'),
      map: stoneTex.map,
      normalMap: stoneTex.normalMap,
      normalScale: new THREE.Vector2(0.95, 0.95),
      roughness: 0.82,
      metalness: 0.04,
    });
    return patchSeasonalMaterial(mat, {
      allowSnow: true,
      snowStrength: 0.80,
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
      snowStrength: 0.32,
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

  const fallenCedarMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#4B382A'),
      map: cedarTex.map,
      normalMap: cedarTex.normalMap,
      normalScale: new THREE.Vector2(0.85, 0.85),
      roughness: 0.9,
      metalness: 0.0,
    });
    return patchSeasonalMaterial(mat, {
      allowSnow: true,
      snowStrength: 0.90,
      allowWetness: true,
    });
  }, [cedarTex]);

  const birchFirewoodBarkMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#DDD8CF'),
      roughness: 0.78,
      metalness: 0.0,
    });
    return patchSeasonalMaterial(mat, {
      allowSnow: true,
      snowStrength: 0.12,
      allowWetness: false,
    });
  }, []);

  const splitFirewoodEndMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#D7B384'),
      map: pineTex.map,
      roughness: 0.72,
      metalness: 0.0,
    });
    return patchSeasonalMaterial(mat, {
      allowSnow: true,
      snowStrength: 0.08,
      allowWetness: false,
    });
  }, [pineTex]);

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

  const cortenSteelMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#7C3F25'),
      normalMap: pineTex.normalMap,
      normalScale: new THREE.Vector2(0.25, 0.25),
      roughness: 0.78,
      metalness: 0.28,
    });
    return patchSeasonalMaterial(mat, {
      allowSnow: true,
      snowStrength: 0.26,
      allowWetness: true,
    });
  }, [pineTex]);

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

  const thujaFoliageMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#253D2C'),
      roughness: 0.80,
      metalness: 0.0,
    });
    return patchSeasonalMaterial(mat, {
      allowSnow: true,
      snowStrength: 0.64,
      allowWetness: true,
    });
  }, []);

  const orangeryGlassMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#2F3B42'),
      emissive: new THREE.Color('#EDA958'),
      emissiveIntensity: 0.45,
      roughness: 0.16,
      metalness: 0.12,
      transparent: true,
      opacity: 0.56,
      side: THREE.DoubleSide,
    });
    return patchSeasonalMaterial(mat, {
      allowSnow: true,
      snowStrength: 0.48,
      allowWetness: true,
    });
  }, []);

  const spaLinenMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: new THREE.Color('#EAE4D8'),
        roughness: 0.88,
        metalness: 0.0,
      }),
    [],
  );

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

  const gardenAccentPoolUniforms = useMemo(
    () => ({
      uInteriorGlow: GlobalSeasonalUniforms.uInteriorGlow,
      uPoolStrength: { value: 0.34 },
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
      steppingStoneMat.dispose();
      graniteBoulderMat.dispose();
      snowBermMat.dispose();
      larchWalkMat.dispose();
      cedarPropMat.dispose();
      fallenCedarMat.dispose();
      birchFirewoodBarkMat.dispose();
      splitFirewoodEndMat.dispose();
      darkMetalMat.dispose();
      cortenSteelMat.dispose();
      dwarfPineMat.dispose();
      thujaFoliageMat.dispose();
      orangeryGlassMat.dispose();
      spaLinenMat.dispose();
      bollardLensMat.dispose();
      firepitEmberMat.dispose();
      houseAoMat.dispose();
      stripAoMat.dispose();
      radialAoMat.dispose();
      chimneySmokeGeo.dispose();
      hotTubSteamGeo.dispose();
      boulderGeoA.dispose();
      boulderGeoB.dispose();
      fallenCedarGeo.dispose();
    };
  }, [
    meadowSnowGroundMat,
    roadCobbleMat,
    heatedApronMat,
    steppingStoneMat,
    graniteBoulderMat,
    snowBermMat,
    larchWalkMat,
    cedarPropMat,
    fallenCedarMat,
    birchFirewoodBarkMat,
    splitFirewoodEndMat,
    darkMetalMat,
    cortenSteelMat,
    dwarfPineMat,
    thujaFoliageMat,
    orangeryGlassMat,
    spaLinenMat,
    bollardLensMat,
    firepitEmberMat,
    houseAoMat,
    stripAoMat,
    radialAoMat,
    chimneySmokeGeo,
    hotTubSteamGeo,
    boulderGeoA,
    boulderGeoB,
    fallenCedarGeo,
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

    // Synchronize 2700K bollard lenses & warm orangery phyto-glazing glow
    bollardLensMat.emissiveIntensity = 0.18 + glow * 2.35;
    orangeryGlassMat.emissiveIntensity = 0.10 + glow * 0.58;

    const flicker = 0.88 + 0.12 * Math.sin(t * 7.3) * Math.cos(t * 4.1);
    firepitEmberMat.emissiveIntensity = (1.35 + glow * 1.45) * flicker;
    firepitPoolUniforms.uPoolStrength.value = 0.54 * flicker;

    // Match the single street fill light in overview mode (zero dynamic shader recompile)
    const isOverview = state.mode === 'STREET_OVERVIEW';
    if (streetLightRef.current) {
      streetLightRef.current.visible = isOverview;
      streetLightRef.current.intensity = isOverview ? glow * 2.6 : 0;
    }
  });

  // Plot #1 («Бегония») entry larch planks aligned 1:1 with front steps axis X = -21.88, Z = -4.35..-8.70
  const begoniaWalkPlanks = useMemo(() => {
    const planks: number[] = [];
    for (let z = -4.38; z >= -8.70; z -= 0.43) {
      planks.push(Number(z.toFixed(3)));
    }
    return planks;
  }, []);

  // Plot #1 transverse larch garden planks from carport apron (X = -26.65) to entry walk (X = -22.85) at Z = -7.35
  const begoniaCarportLinkPlanks = useMemo(() => {
    const planks: number[] = [];
    for (let x = -26.55; x <= -22.95; x += 0.45) {
      planks.push(Number(x.toFixed(3)));
    }
    return planks;
  }, []);

  // Plot #1 garden stepping stones curving around east lawn (X > -14.95 clear of roof eaves!) to orangery & rear steps
  const begoniaGardenSteppingStones: ReadonlyArray<readonly [number, number, number]> = [
    // East branch from front walk toward glass orangery door [-13.35, -19.62]
    [-20.4, -8.35, 0.08],
    [-19.1, -8.55, 0.14],
    [-17.8, -8.95, 0.22],
    [-16.5, -9.55, 0.30],
    [-15.3, -10.35, 0.42],
    [-14.35, -11.4, 0.12],
    [-14.15, -12.65, 0.04],
    [-14.10, -13.95, -0.03],
    [-14.05, -15.25, 0.02],
    [-13.95, -16.55, 0.08],
    [-13.75, -17.85, 0.12],
    [-13.45, -19.10, 0.04],
    // Rear garden continuation (cleanly between Begonia rear-east corner [-15.57, -19.395] & orangery [-14.43, -19.62])
    [-14.55, -18.55, 0.42],
    [-15.25, -19.95, 0.55],
    [-16.40, -20.90, 0.48],
    [-17.70, -21.70, 0.34],
    [-19.05, -22.30, 0.16],
    [-20.48, -22.56, 0.05],
    [-21.88, -22.58, 0.0],
  ];

  // Plot #2 («Акация») stepping stones from basalt entry alley (X = +4.85) to front L-terrace steps (X = +6.075, Z = -16.35)
  const acaciaTerraceSteppingStones: ReadonlyArray<readonly [number, number, number]> = [
    [5.28, -9.35, -0.35],
    [5.76, -10.35, -0.22],
    [6.02, -11.45, -0.08],
    [6.075, -12.60, 0.0],
    [6.075, -13.75, 0.02],
    [6.075, -14.90, -0.02],
    [6.075, -15.98, 0.0],
  ];

  // Plot #2 rear garden stepping stones linking L-terrace rear-left steps (X = -1.10, Z = -20.075) to A-frame swing [-4.8, -22.8]
  const acaciaSwingSteppingStones: ReadonlyArray<readonly [number, number, number]> = [
    [-1.55, -20.15, 0.38],
    [-2.55, -20.88, 0.44],
    [-3.55, -21.62, 0.40],
  ];

  // Plot #3 («Юнко») east front stepping path from main granite walk (X = 22.6) to side terrace front steps (X = 27.85, Z = -9.16)
  const junkoFrontTerraceStones: ReadonlyArray<readonly [number, number, number]> = [
    [23.15, -6.85, -0.18],
    [24.30, -7.20, -0.24],
    [25.45, -7.62, -0.28],
    [26.55, -8.10, -0.30],
    [27.45, -8.56, -0.16],
    [27.85, -8.86, 0.0],
  ];

  // Plot #3 rear garden stepping stones connecting Corten firepit patio [31.8, -18.4] to side terrace rear steps [27.85, -15.90] & spa deck
  const junkoFirepitSteppingStones: ReadonlyArray<readonly [number, number, number]> = [
    // North-west link to side terrace rear steps (X = 27.85, Z = -15.90)
    [29.55, -17.15, 0.46],
    [28.55, -16.62, 0.42],
    [27.85, -16.22, 0.05],
    // South-west scenic link to larch wellness spa deck [24.35, -24.9]
    [30.15, -20.65, -0.55],
    [28.95, -21.85, -0.52],
    [27.65, -22.95, -0.46],
    [26.20, -23.90, -0.36],
    [24.85, -24.65, -0.18],
  ];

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
              Anchors all 3 showcase houses, curbs, walkways, orangery, swing, spa & firepit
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
        {/* Begonia carport, aligned entry walk & glass orangery grounding shadows */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-28.45, 0.008, -14.5]} material={stripAoMat} renderOrder={1}>
          <planeGeometry args={[4.2, 8.2]} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-21.88, 0.008, -6.55]} material={stripAoMat} renderOrder={1}>
          <planeGeometry args={[2.35, 5.1]} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-13.35, 0.008, -21.10]} material={houseAoMat} renderOrder={1}>
          <planeGeometry args={[3.1, 3.9]} />
        </mesh>
        {/* Acacia heated basalt entry alley & rear A-frame swing grounding shadows */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[3.375, 0.008, -7.5]} material={stripAoMat} renderOrder={1}>
          <planeGeometry args={[3.5, 7.4]} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-4.8, 0.008, -22.8]} material={stripAoMat} renderOrder={1}>
          <planeGeometry args={[3.6, 2.6]} />
        </mesh>
        {/* Junko grand entry walk, unified spa deck & relocated Corten firepit grounding shadows */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[21.52, 0.008, -5.8]} material={stripAoMat} renderOrder={1}>
          <planeGeometry args={[2.7, 4.2]} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[20.4, 0.008, -24.4]} material={stripAoMat} renderOrder={1}>
          <planeGeometry args={[8.4, 4.4]} />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[31.8, 0.008, -18.4]} material={radialAoMat} renderOrder={1}>
          <planeGeometry args={[5.8, 5.8]} />
        </mesh>
        {/* South forest fallen cedar trunk contact shadow */}
        <mesh
          rotation={[-Math.PI / 2, 0, -0.34]}
          position={[2.4, 0.008, 8.35]}
          material={stripAoMat}
          renderOrder={1}
        >
          <planeGeometry args={[7.2, 1.35]} />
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

      {/* Sculpted roadside snow berms (melt physically when switching season) */}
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

      {/* =====================================================================
          2B. HEATED WET-BASALT DRIVEWAYS & ENTRY ALLEYS (Layer 3: Y = 0.020..0.022)
         ===================================================================== */}
      {/* Plot #1 (Begonia) heated carport driveway apron */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[-28.45, 0.02, -10.35]}
        material={heatedApronMat}
        receiveShadow
      >
        <planeGeometry args={[3.4, 12.7]} />
      </mesh>

      {/* Plot #2 (Acacia) heated basalt main entry alley aligned 1:1 to porch steps (X = +3.375, width 2.85m, Z = -3.95..-10.98) */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[3.375, 0.021, -7.46]}
        material={heatedApronMat}
        receiveShadow
      >
        <planeGeometry args={[2.85, 7.04]} />
      </mesh>

      {/* Plot #3 (Junko) heated executive SUV driveway apron (X = +14.5, Z = -4.0..-12.8) */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[14.5, 0.02, -8.4]}
        material={heatedApronMat}
        receiveShadow
      >
        <planeGeometry args={[3.8, 8.8]} />
      </mesh>
      {/* Plot #3 (Junko) grand heated granite entry walk aligned 1:1 to main porch steps (X = +21.52, width 2.10m, Z = -3.95..-7.58) */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[21.52, 0.021, -5.76]}
        material={heatedApronMat}
        receiveShadow
      >
        <planeGeometry args={[2.10, 3.64]} />
      </mesh>
      {/* Plot #3 (Junko) transverse heated granite walkway linking SUV carport apron (X = 16.4) to main walk (X = 20.48) */}
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[18.44, 0.021, -6.70]}
        material={heatedApronMat}
        receiveShadow
      >
        <planeGeometry args={[4.12, 1.44]} />
      </mesh>

      {/* =====================================================================
          2C. SOUTH TAIGA FOREST CLEARING FOREGROUND (Z ≈ 5.8..11.5, X ∈ [-28, +28])
              Soft snow-moss forest mounds, Karelian granite boulders, Pinus mugo
              cushions, and a picturesque fallen Siberian cedar trunk under snow.
         ===================================================================== */}
      <group name="south-taiga-forest-margin">
        {/* Soft undulating snow-and-moss forest mounds grounding the clearing margin */}
        {(
          [
            [-21.5, 8.6, 5.4, 0.32, 3.5],
            [-11.8, 7.8, 4.8, 0.28, 3.0],
            [-3.4, 9.2, 5.2, 0.30, 3.3],
            [6.2, 8.9, 5.6, 0.34, 3.6],
            [15.4, 8.2, 5.0, 0.29, 3.1],
            [23.8, 9.4, 5.4, 0.31, 3.4],
          ] as const
        ).map(([mx, mz, sx, sy, sz], idx) => (
          <mesh
            key={idx}
            position={[mx, -sy * 0.45, mz]}
            scale={[sx, sy, sz]}
            material={meadowSnowGroundMat}
            receiveShadow
          >
            <sphereGeometry args={[1.0, 28, 12, 0, Math.PI * 2, 0, Math.PI * 0.5]} />
          </mesh>
        ))}

        {/* Karelian granite boulder groups along the south forest clearing (Z ≈ 5.9..10.8) */}
        {(
          [
            [-23.6, 6.4, 0.76, 0.5, true],
            [-17.8, 7.2, 0.92, 1.9, false],
            [-16.9, 7.6, 0.54, 0.8, true],
            [-10.6, 6.2, 0.84, 2.7, false],
            [-5.2, 7.1, 0.96, 1.2, true],
            [-4.3, 6.6, 0.56, 3.4, false],
            [-0.8, 6.8, 0.68, 2.1, true],
            [5.8, 6.5, 0.88, 0.4, false],
            [10.9, 6.3, 0.74, 2.9, true],
            [11.7, 6.9, 0.48, 1.5, false],
            [17.6, 7.4, 0.95, 3.8, true],
            [22.4, 6.6, 0.78, 1.1, false],
          ] as const
        ).map(([bx, bz, s, rotY, useA], idx) => (
          <mesh
            key={idx}
            position={[bx, 0, bz]}
            rotation={[0, rotY, 0]}
            scale={[s * 1.15, s * 0.85, s]}
            geometry={useA ? boulderGeoA : boulderGeoB}
            material={graniteBoulderMat}
            castShadow
            receiveShadow
          />
        ))}

        {/* Multi-sphere Pinus mugo cushions nestled among the south clearing boulders */}
        {(
          [
            [-22.4, 6.9, 1.05, 0.4],
            [-15.6, 6.8, 0.92, 1.8],
            [-9.4, 6.7, 1.12, 2.6],
            [-6.1, 7.9, 0.88, 0.9],
            [-1.6, 7.5, 0.95, 3.1],
            [6.8, 7.2, 1.08, 1.4],
            [12.4, 6.8, 0.90, 2.2],
            [18.8, 6.7, 1.10, 0.7],
            [24.8, 7.2, 0.96, 2.9],
          ] as const
        ).map(([px, pz, s, rotY], idx) => (
          <PinusMugoCluster
            key={idx}
            position={[px, 0, pz]}
            scale={s}
            rotationY={rotY}
            material={dwarfPineMat}
          />
        ))}

        {/* Picturesque fallen century-old Siberian cedar trunk resting under winter snow at [2.4, 0, 8.35] */}
        <group position={[2.4, 0, 8.35]} rotation={[0, -0.34, 0]}>
          <mesh
            geometry={fallenCedarGeo}
            material={fallenCedarMat}
            castShadow
            receiveShadow
          />
          {/* Weathered broken branch stubs along the fallen trunk */}
          <mesh position={[-1.4, 0.38, 0.14]} rotation={[0.45, 0.2, 0.4]} material={fallenCedarMat} castShadow>
            <cylinderGeometry args={[0.025, 0.06, 0.65, 6]} />
          </mesh>
          <mesh position={[0.9, 0.34, -0.12]} rotation={[-0.5, -0.3, -0.35]} material={fallenCedarMat} castShadow>
            <cylinderGeometry args={[0.02, 0.05, 0.54, 6]} />
          </mesh>
        </group>
      </group>

      {/* =====================================================================
          3. WARM 2700K ARCHITECTURAL BOLLARD LANTERNS & SNOW AMBER POOLS
             At most 1 soft street fill PointLight; all bollards use emissive lenses + decals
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
          {/* Glowing 2700K Cedar Hearth Amber glass diffuser (dims automatically in daytime) */}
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
              ref={streetLightRef}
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
             «Камерный скандинавский ретрит»:
             - Aligned larch boardwalk with dark-metal curb on steps axis X = -21.88 (Z = -4.38..-8.70)
             - Transverse garden link from carport (X = -26.55..-22.95, Z = -7.35)
             - Timber carport pergola + covered cedar woodshed with split birch billets
             - Multi-sphere Pinus mugo cushions, Karelian boulders, low Scandinavian fence & 2700K mini-bollards
             - Scandinavian glass greenhouse-orangery in dark graphite profile ([-13.55, 0, -20.85], X > -14.95)
               connected by stepping stones to both the front walk and Begonia's rear porch steps ([-21.88, -22.2])
         ===================================================================== */}
      <group ref={begoniaRef} name="plot-1-begonia-story">
        {/* Low Scandinavian front perimeter fence sections along Z = -4.58 (clean openings for carport & entry walk) */}
        <PlankenFenceSection
          position={[-24.75, 0, -4.58]}
          length={3.3}
          cedarMat={cedarPropMat}
          darkMetalMat={darkMetalMat}
        />
        <PlankenFenceSection
          position={[-16.65, 0, -4.58]}
          length={8.1}
          cedarMat={cedarPropMat}
          darkMetalMat={darkMetalMat}
        />

        {/* Lit larch boardwalk strictly aligned to Begonia front steps axis X = -21.88, Z = -4.38..-8.70 */}
        {begoniaWalkPlanks.map((zPos, idx) => (
          <mesh
            key={idx}
            position={[-21.88, 0.038, zPos]}
            material={larchWalkMat}
            castShadow
            receiveShadow
          >
            <boxGeometry args={[1.64, 0.036, 0.32]} />
          </mesh>
        ))}
        {/* Dark-metal edging curbs along Begonia's larch boardwalk (west curb split at Z = -7.35 for carport link) */}
        <mesh position={[-21.03, 0.038, -6.54]} material={darkMetalMat} receiveShadow>
          <boxGeometry args={[0.045, 0.042, 4.42]} />
        </mesh>
        <mesh position={[-22.73, 0.038, -5.54]} material={darkMetalMat} receiveShadow>
          <boxGeometry args={[0.045, 0.042, 2.42]} />
        </mesh>
        <mesh position={[-22.73, 0.038, -8.35]} material={darkMetalMat} receiveShadow>
          <boxGeometry args={[0.045, 0.042, 0.80]} />
        </mesh>

        {/* Transverse larch garden link from carport apron (X = -26.55) to entry walk (X = -22.95) at Z = -7.35 */}
        {begoniaCarportLinkPlanks.map((xPos, idx) => (
          <mesh
            key={idx}
            position={[xPos, 0.038, -7.35]}
            material={larchWalkMat}
            castShadow
            receiveShadow
          >
            <boxGeometry args={[0.32, 0.036, 1.12]} />
          </mesh>
        ))}
        <mesh position={[-24.75, 0.038, -6.77]} material={darkMetalMat} receiveShadow>
          <boxGeometry args={[3.95, 0.04, 0.04]} />
        </mesh>
        <mesh position={[-24.75, 0.038, -7.93]} material={darkMetalMat} receiveShadow>
          <boxGeometry args={[3.95, 0.04, 0.04]} />
        </mesh>

        {/* Subtle warm under-boardwalk 2700K LED grazing strips */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[-21.88, 0.028, -6.55]} renderOrder={4}>
          <planeGeometry args={[2.5, 4.8]} />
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

        {/* Stepping-stone garden path around east side to glass orangery & Begonia rear porch steps */}
        {begoniaGardenSteppingStones.map(([sx, sz, rotY], idx) => (
          <mesh
            key={idx}
            position={[sx, 0.038, sz]}
            rotation={[0, rotY, 0]}
            material={steppingStoneMat}
            receiveShadow
          >
            <boxGeometry args={[0.82, 0.032, 0.56]} />
          </mesh>
        ))}

        {/* Intimate 2700K garden mini-bollards framing walk, carport link & orangery path */}
        <GardenMiniBollard
          position={[-20.78, 0, -8.35]}
          darkMetalMat={darkMetalMat}
          lensMat={bollardLensMat}
          poolUniforms={gardenAccentPoolUniforms}
        />
        <GardenMiniBollard
          position={[-26.25, 0, -8.18]}
          darkMetalMat={darkMetalMat}
          lensMat={bollardLensMat}
          poolUniforms={gardenAccentPoolUniforms}
        />
        <GardenMiniBollard
          position={[-14.65, 0, -18.55]}
          darkMetalMat={darkMetalMat}
          lensMat={bollardLensMat}
          poolUniforms={gardenAccentPoolUniforms}
        />

        {/* Timber Carport Pergola on the West side (X = -28.45, Z = -14.0, clear of Begonia walls & eaves) */}
        <group position={[-28.45, 0, -14.0]}>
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
          <mesh position={[-1.42, 2.52, 0]} material={cedarPropMat} castShadow>
            <boxGeometry args={[0.16, 0.18, 5.6]} />
          </mesh>
          <mesh position={[1.18, 2.52, 0]} material={cedarPropMat} castShadow>
            <boxGeometry args={[0.16, 0.18, 5.6]} />
          </mesh>
          {[-2.4, -1.6, -0.8, 0, 0.8, 1.6, 2.4].map((rz, idx) => (
            <mesh key={idx} position={[-0.12, 2.66, rz]} material={cedarPropMat} castShadow receiveShadow>
              <boxGeometry args={[3.0, 0.12, 0.42]} />
            </mesh>
          ))}
          <mesh position={[-0.12, 2.44, 0]} material={bollardLensMat}>
            <boxGeometry args={[0.06, 0.03, 3.6]} />
          </mesh>

          <ArchitecturalSuvSilhouette
            position={[-0.12, 0.02, 0.1]}
            rotationY={0}
            bodyColor="#394452"
            scale={0.96}
            sheltered
          />
        </group>

        {/* Covered Cedar Woodshed with Split Birch Firewood Stack behind Carport ([-28.57, 0, -17.55]) */}
        <group position={[-28.57, 0, -17.55]}>
          {/* Elevated larch base grate */}
          <mesh position={[0, 0.06, 0]} material={larchWalkMat} castShadow receiveShadow>
            <boxGeometry args={[2.28, 0.08, 0.74]} />
          </mesh>
          {/* Dark-metal corner posts */}
          {(
            [
              [-1.08, -0.32],
              [1.08, -0.32],
              [-1.08, 0.32],
              [1.08, 0.32],
            ] as const
          ).map(([px, pz], idx) => (
            <mesh key={idx} position={[px, 0.82, pz]} material={darkMetalMat} castShadow>
              <boxGeometry args={[0.06, 1.56, 0.06]} />
            </mesh>
          ))}
          {/* Slatted cedar side & rear walls */}
          {[0.34, 0.68, 1.02, 1.34].map((sy, idx) => (
            <group key={idx}>
              <mesh position={[0, sy, -0.32]} material={cedarPropMat} castShadow>
                <boxGeometry args={[2.16, 0.18, 0.03]} />
              </mesh>
              <mesh position={[-1.08, sy, 0]} material={cedarPropMat} castShadow>
                <boxGeometry args={[0.03, 0.18, 0.62]} />
              </mesh>
              <mesh position={[1.08, sy, 0]} material={cedarPropMat} castShadow>
                <boxGeometry args={[0.03, 0.18, 0.62]} />
              </mesh>
            </group>
          ))}
          {/* Mono-pitch snow-catching roof with dark-metal coping */}
          <mesh position={[0, 1.66, 0.02]} rotation={[-0.14, 0, 0]} material={darkMetalMat} castShadow receiveShadow>
            <boxGeometry args={[2.46, 0.055, 0.94]} />
          </mesh>
          {/* Warm architectural 2700K LED grazing strip under front eave */}
          <mesh position={[0, 1.60, 0.36]} material={bollardLensMat}>
            <boxGeometry args={[1.85, 0.025, 0.03]} />
          </mesh>
          {/* Neatly stacked split birch firewood billets */}
          <group position={[0, 0.10, 0.02]}>
            <SplitBirchFirewoodStack
              width={2.02}
              height={1.36}
              depth={0.52}
              barkMat={birchFirewoodBarkMat}
              endGrainMat={splitFirewoodEndMat}
            />
          </group>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.028, 0.45]} renderOrder={4}>
            <planeGeometry args={[2.6, 1.8]} />
            <shaderMaterial
              vertexShader={AMBER_POOL_VERTEX}
              fragmentShader={AMBER_POOL_FRAGMENT}
              uniforms={gardenAccentPoolUniforms}
              transparent
              depthWrite={false}
              polygonOffset
              polygonOffsetFactor={-4}
              polygonOffsetUnits={-4}
              blending={THREE.AdditiveBlending}
            />
          </mesh>
        </group>

        {/* Natural multi-sphere Pinus mugo clusters & Karelian granite boulders */}
        {(
          [
            [-24.5, -5.8, 0.95, 0.6],
            [-25.4, -8.8, 0.84, 2.1],
            [-18.6, -5.9, 1.02, 1.3],
            [-15.4, -7.2, 0.92, 2.8],
            [-13.8, -10.8, 1.06, 0.4],
          ] as const
        ).map(([px, pz, s, rotY], idx) => (
          <PinusMugoCluster
            key={idx}
            position={[px, 0, pz]}
            scale={s}
            rotationY={rotY}
            material={dwarfPineMat}
          />
        ))}
        {(
          [
            [-23.8, -6.2, 0.54, 1.1, true],
            [-17.6, -6.4, 0.66, 2.4, false],
            [-14.6, -8.1, 0.58, 0.5, true],
            [-13.2, -17.2, 0.62, 1.9, false],
          ] as const
        ).map(([bx, bz, s, rotY, useA], idx) => (
          <mesh
            key={idx}
            position={[bx, 0, bz]}
            rotation={[0, rotY, 0]}
            scale={[s * 1.1, s * 0.82, s]}
            geometry={useA ? boulderGeoA : boulderGeoB}
            material={graniteBoulderMat}
            castShadow
            receiveShadow
          />
        ))}

        {/* Handcrafted Nordic Cedar Bird Feeder at [-16.2, 0, -7.4] */}
        <group position={[-16.2, 0, -7.4]} rotation={[0, -0.35, 0]}>
          <mesh position={[0, 0.72, 0]} material={cedarPropMat} castShadow>
            <cylinderGeometry args={[0.045, 0.055, 1.44, 8]} />
          </mesh>
          <mesh position={[0, 1.46, 0]} material={cedarPropMat} castShadow>
            <boxGeometry args={[0.42, 0.04, 0.36]} />
          </mesh>
          <mesh position={[-0.12, 1.64, 0]} rotation={[0, 0, 0.58]} material={cedarPropMat} castShadow>
            <boxGeometry args={[0.28, 0.035, 0.42]} />
          </mesh>
          <mesh position={[0.12, 1.64, 0]} rotation={[0, 0, -0.58]} material={cedarPropMat} castShadow>
            <boxGeometry args={[0.28, 0.035, 0.42]} />
          </mesh>
          <mesh position={[0, 1.52, 0]} material={bollardLensMat}>
            <sphereGeometry args={[0.045, 8, 8]} />
          </mesh>
        </group>

        {/* Scandinavian Glass Greenhouse-Orangery in Dark Graphite Profile ([-13.35, 0, -21.10], strictly X > -14.95) */}
        <group position={[-13.35, 0, -21.10]}>
          {/* Dark granite plinth kerb (width 2.16m -> X ∈ [-14.43, -12.27], depth 2.96m) */}
          <mesh position={[0, 0.08, 0]} material={heatedApronMat} castShadow receiveShadow>
            <boxGeometry args={[2.16, 0.16, 2.96]} />
          </mesh>
          {/* Interior raised cedar garden beds + evergreen winter herbs */}
          {([-0.70, 0.70] as const).map((bx, idx) => (
            <group key={idx} position={[bx, 0.16, 0]}>
              <mesh position={[0, 0.22, 0]} material={cedarPropMat} castShadow>
                <boxGeometry args={[0.56, 0.44, 2.58]} />
              </mesh>
              {[-0.85, -0.28, 0.28, 0.85].map((gz, gIdx) => (
                <mesh
                  key={gIdx}
                  position={[0, 0.50, gz]}
                  scale={[0.22, 0.16, 0.24]}
                  material={thujaFoliageMat}
                >
                  <sphereGeometry args={[1.0, 8, 6]} />
                </mesh>
              ))}
            </group>
          ))}
          {/* Overhead warm 2700K phyto-light linear bar suspended inside ridge */}
          <mesh position={[0, 1.98, 0]} material={bollardLensMat}>
            <boxGeometry args={[0.07, 0.04, 2.35]} />
          </mesh>
          {/* Warm amber greenhouse glow spilling softly onto surrounding winter snow */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.029, 0]} renderOrder={4}>
            <planeGeometry args={[4.4, 5.0]} />
            <shaderMaterial
              vertexShader={AMBER_POOL_VERTEX}
              fragmentShader={AMBER_POOL_FRAGMENT}
              uniforms={gardenAccentPoolUniforms}
              transparent
              depthWrite={false}
              polygonOffset
              polygonOffsetFactor={-4}
              polygonOffsetUnits={-4}
              blending={THREE.AdditiveBlending}
            />
          </mesh>

          {/* Graphite aluminum wall & eave structural mullions (4 bays along Z) */}
          {[-1.46, -0.49, 0.49, 1.46].map((mz, idx) => (
            <group key={idx} position={[0, 0, mz]}>
              <mesh position={[-1.06, 0.94, 0]} material={darkMetalMat} castShadow>
                <boxGeometry args={[0.045, 1.56, 0.045]} />
              </mesh>
              <mesh position={[1.06, 0.94, 0]} material={darkMetalMat} castShadow>
                <boxGeometry args={[0.045, 1.56, 0.045]} />
              </mesh>
              {/* Pitched gable rafters meeting at ridge Y = 2.34 */}
              <mesh
                position={[-0.54, 2.02, 0]}
                rotation={[0, 0, 0.52]}
                material={darkMetalMat}
                castShadow
              >
                <boxGeometry args={[1.25, 0.045, 0.045]} />
              </mesh>
              <mesh
                position={[0.54, 2.02, 0]}
                rotation={[0, 0, -0.52]}
                material={darkMetalMat}
                castShadow
              >
                <boxGeometry args={[1.25, 0.045, 0.045]} />
              </mesh>
            </group>
          ))}
          {/* Eave & ridge longitudinal beams + front door frame */}
          <mesh position={[-1.06, 1.72, 0]} material={darkMetalMat}>
            <boxGeometry args={[0.045, 0.045, 2.98]} />
          </mesh>
          <mesh position={[1.06, 1.72, 0]} material={darkMetalMat}>
            <boxGeometry args={[0.045, 0.045, 2.98]} />
          </mesh>
          <mesh position={[0, 2.35, 0]} material={darkMetalMat} castShadow>
            <boxGeometry args={[0.055, 0.055, 3.00]} />
          </mesh>
          {/* Front entrance door posts facing +Z stepping stone path */}
          <mesh position={[-0.38, 0.96, 1.46]} material={darkMetalMat}>
            <boxGeometry args={[0.045, 1.64, 0.045]} />
          </mesh>
          <mesh position={[0.38, 0.96, 1.46]} material={darkMetalMat}>
            <boxGeometry args={[0.045, 1.64, 0.045]} />
          </mesh>
          <mesh position={[0, 1.72, 1.46]} material={darkMetalMat}>
            <boxGeometry args={[2.14, 0.045, 0.045]} />
          </mesh>
          <mesh position={[0, 1.72, -1.46]} material={darkMetalMat}>
            <boxGeometry args={[2.14, 0.045, 0.045]} />
          </mesh>

          {/* Translucent warm glass wall & pitched snow-dusted roof panels */}
          <mesh position={[-1.05, 0.94, 0]} material={orangeryGlassMat}>
            <boxGeometry args={[0.016, 1.52, 2.90]} />
          </mesh>
          <mesh position={[1.05, 0.94, 0]} material={orangeryGlassMat}>
            <boxGeometry args={[0.016, 1.52, 2.90]} />
          </mesh>
          <mesh position={[0, 0.94, 1.45]} material={orangeryGlassMat}>
            <boxGeometry args={[2.08, 1.52, 0.016]} />
          </mesh>
          <mesh position={[0, 0.94, -1.45]} material={orangeryGlassMat}>
            <boxGeometry args={[2.08, 1.52, 0.016]} />
          </mesh>
          {/* Pitched glass roof slopes (catch seasonal snow cap naturally via upward surface normal!) */}
          <mesh
            position={[-0.54, 2.03, 0]}
            rotation={[0, 0, 0.52]}
            material={orangeryGlassMat}
            receiveShadow
          >
            <boxGeometry args={[1.24, 0.022, 2.94]} />
          </mesh>
          <mesh
            position={[0.54, 2.03, 0]}
            rotation={[0, 0, -0.52]}
            material={orangeryGlassMat}
            receiveShadow
          >
            <boxGeometry args={[1.24, 0.022, 2.94]} />
          </mesh>
        </group>
      </group>

      {/* =====================================================================
          5. PLOT #2 STORYTELLING — «АКАЦИЯ» (Centerpiece, Origin [0, 0, -15.5])
             «Родовой семейный очаг»:
             - Heated basalt main entry alley (X = +3.375, width 2.85m, Z = -3.95..-10.98) with granite curbs
             - Stepping-stone garden path curving right to L-terrace front steps (X = +6.075, Z = -16.25)
             - Alpine rockery on the left (X ∈ [-8.2, -2.4], Z ∈ [-10.6, -5.4], clear of 2-story glazed bay!):
               sculpted grey boulders, 3 pyramidal Thuja Smaragd, Pinus mugo, warm rock lighting & winter sleigh
             - Rear private garden glulam A-frame swing-pergola ([-4.8, 0, -22.8]) + hearth woodshed at blind pier
         ===================================================================== */}
      <group ref={acaciaRef} name="plot-2-acacia-story">
        {/* Front perimeter fence along Z = -4.58 with clean gate opening aligned to X = +3.375 (width 2.85m) */}
        <PlankenFenceSection
          position={[-4.15, 0, -4.58]}
          length={11.3}
          cedarMat={cedarPropMat}
          darkMetalMat={darkMetalMat}
        />
        <PlankenFenceSection
          position={[7.72, 0, -4.58]}
          length={5.05}
          cedarMat={cedarPropMat}
          darkMetalMat={darkMetalMat}
        />

        {/* Side boundary low planken divider fences along X = -10.2 & X = +10.4 */}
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

        {/* Dressed granite curbs flanking Acacia's 2.85m heated basalt entry alley (X = +3.375) */}
        <mesh position={[1.91, 0.038, -7.46]} material={steppingStoneMat} receiveShadow>
          <boxGeometry args={[0.09, 0.044, 7.02]} />
        </mesh>
        {/* East curb interrupted cleanly at Z = -8.8..-9.8 where stepping stones branch toward L-terrace */}
        <mesh position={[4.84, 0.038, -6.32]} material={steppingStoneMat} receiveShadow>
          <boxGeometry args={[0.09, 0.044, 4.74]} />
        </mesh>
        <mesh position={[4.84, 0.038, -10.42]} material={steppingStoneMat} receiveShadow>
          <boxGeometry args={[0.09, 0.044, 1.12]} />
        </mesh>
        {/* Subtle flush architectural basalt band courses along the 2.85m entry alley */}
        {[-4.8, -6.0, -7.2, -8.4, -9.6, -10.55].map((sz, idx) => (
          <mesh key={idx} position={[3.375, 0.028, sz]} material={heatedApronMat} receiveShadow>
            <boxGeometry args={[2.68, 0.014, 0.86]} />
          </mesh>
        ))}

        {/* Stepping-stone path curving east from entry alley to L-terrace front steps (X = +6.075, Z = -16.35) */}
        {acaciaTerraceSteppingStones.map(([sx, sz, rotY], idx) => (
          <mesh
            key={idx}
            position={[sx, 0.038, sz]}
            rotation={[0, rotY, 0]}
            material={steppingStoneMat}
            receiveShadow
          >
            <boxGeometry args={[1.24, 0.032, 0.64]} />
          </mesh>
        ))}

        {/* Low 2700K garden bollards flanking Acacia's basalt entry alley & terrace approach */}
        <GardenMiniBollard
          position={[1.66, 0, -5.85]}
          darkMetalMat={darkMetalMat}
          lensMat={bollardLensMat}
          poolUniforms={gardenAccentPoolUniforms}
        />
        <GardenMiniBollard
          position={[5.08, 0, -7.15]}
          darkMetalMat={darkMetalMat}
          lensMat={bollardLensMat}
          poolUniforms={gardenAccentPoolUniforms}
        />
        <GardenMiniBollard
          position={[1.66, 0, -9.95]}
          darkMetalMat={darkMetalMat}
          lensMat={bollardLensMat}
          poolUniforms={gardenAccentPoolUniforms}
        />
        <GardenMiniBollard
          position={[7.05, 0, -14.85]}
          darkMetalMat={darkMetalMat}
          lensMat={bollardLensMat}
          poolUniforms={gardenAccentPoolUniforms}
        />

        {/* Expressive Alpine Rockery (X ∈ [-8.2, -2.4], Z ∈ [-10.6, -5.4], clear of central 2-story glazed bay!) */}
        <group name="acacia-alpine-rockery">
          {/* Soft sculpted rockery earth/snow mound */}
          <mesh
            position={[-5.4, -0.14, -7.7]}
            scale={[2.8, 0.28, 2.2]}
            material={meadowSnowGroundMat}
            receiveShadow
          >
            <sphereGeometry args={[1.0, 26, 12, 0, Math.PI * 2, 0, Math.PI * 0.5]} />
          </mesh>

          {/* 3 Slender Pyramidal Thuja Smaragd Conifers (inspired by akatsiya/exterior_04.jpg) */}
          <PyramidalThujaSmaragd
            position={[-7.75, 0, -6.05]}
            height={2.65}
            material={thujaFoliageMat}
            trunkMaterial={cedarPropMat}
          />
          <PyramidalThujaSmaragd
            position={[-7.35, 0, -7.95]}
            height={2.95}
            material={thujaFoliageMat}
            trunkMaterial={cedarPropMat}
          />
          <PyramidalThujaSmaragd
            position={[-6.65, 0, -9.65]}
            height={2.45}
            material={thujaFoliageMat}
            trunkMaterial={cedarPropMat}
          />

          {/* Sculpted Karelian grey granite boulders */}
          {(
            [
              [-4.45, -6.35, 0.82, 0.6, true],
              [-5.35, -6.95, 0.62, 2.1, false],
              [-3.45, -8.35, 0.74, 1.4, true],
              [-6.25, -8.55, 0.68, 3.0, false],
              [-4.95, -9.45, 0.52, 0.9, true],
            ] as const
          ).map(([bx, bz, s, rotY, useA], idx) => (
            <mesh
              key={idx}
              position={[bx, 0.02, bz]}
              rotation={[0, rotY, 0]}
              scale={[s * 1.15, s * 0.86, s]}
              geometry={useA ? boulderGeoA : boulderGeoB}
              material={graniteBoulderMat}
              castShadow
              receiveShadow
            />
          ))}

          {/* Multi-sphere Pinus mugo cushions weaving around the boulders */}
          <PinusMugoCluster
            position={[-5.85, 0.02, -6.10]}
            scale={0.96}
            rotationY={0.8}
            material={dwarfPineMat}
          />
          <PinusMugoCluster
            position={[-4.05, 0.03, -7.35]}
            scale={0.86}
            rotationY={2.2}
            material={dwarfPineMat}
          />
          <PinusMugoCluster
            position={[-5.55, 0.02, -9.05]}
            scale={0.92}
            rotationY={1.5}
            material={dwarfPineMat}
          />

          {/* Warm 2700K landscape rock-grazing accent spike & snow amber wash */}
          <GardenMiniBollard
            position={[-3.25, 0, -6.85]}
            darkMetalMat={darkMetalMat}
            lensMat={bollardLensMat}
            poolUniforms={gardenAccentPoolUniforms}
          />
        </group>

        {/* Classic wooden winter sleigh resting beside Acacia's entry walk ([1.18, 0.02, -7.45]) */}
        <group ref={sleighGroupRef} position={[1.18, 0.02, -7.45]} rotation={[0, -0.32, 0]}>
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
          {[-0.17, -0.085, 0, 0.085, 0.17].map((sx, idx) => (
            <mesh key={idx} position={[sx, 0.22, -0.04]} material={cedarPropMat} castShadow>
              <boxGeometry args={[0.062, 0.024, 0.92]} />
            </mesh>
          ))}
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

        {/* Rear garden stepping stones from L-terrace rear-left steps ([-1.10, -20.075]) to Swing-Pergola */}
        {acaciaSwingSteppingStones.map(([sx, sz, rotY], idx) => (
          <mesh
            key={idx}
            position={[sx, 0.038, sz]}
            rotation={[0, rotY, 0]}
            material={steppingStoneMat}
            receiveShadow
          >
            <boxGeometry args={[0.88, 0.032, 0.58]} />
          </mesh>
        ))}

        {/* Architectural Glulam A-Frame Garden Swing-Pergola in private rear garden ([-4.8, 0, -22.8]) */}
        <group position={[-4.8, 0, -22.8]} rotation={[0, 0.20, 0]}>
          {/* Larch garden deck pad beneath swing */}
          <mesh position={[0, 0.038, 0]} material={larchWalkMat} castShadow receiveShadow>
            <boxGeometry args={[2.86, 0.04, 1.92]} />
          </mesh>
          {/* Twin splayed glulam A-frame end supports */}
          {([-1.18, 1.18] as const).map((ax, idx) => (
            <group key={idx} position={[ax, 0, 0]}>
              <mesh
                position={[0, 1.16, 0.42]}
                rotation={[-0.33, 0, 0]}
                material={cedarPropMat}
                castShadow
              >
                <boxGeometry args={[0.13, 2.38, 0.13]} />
              </mesh>
              <mesh
                position={[0, 1.16, -0.42]}
                rotation={[0.33, 0, 0]}
                material={cedarPropMat}
                castShadow
              >
                <boxGeometry args={[0.13, 2.38, 0.13]} />
              </mesh>
              {/* Dark-steel A-frame tie collar & base anchor shoes */}
              <mesh position={[0, 1.78, 0]} material={darkMetalMat}>
                <boxGeometry args={[0.145, 0.07, 0.52]} />
              </mesh>
              <mesh position={[0, 0.08, 0.78]} material={darkMetalMat}>
                <boxGeometry args={[0.16, 0.08, 0.18]} />
              </mesh>
              <mesh position={[0, 0.08, -0.78]} material={darkMetalMat}>
                <boxGeometry args={[0.16, 0.08, 0.18]} />
              </mesh>
            </group>
          ))}
          {/* Heavy glulam top ridge beam + snow-catching canopy louvers */}
          <mesh position={[0, 2.30, 0]} material={cedarPropMat} castShadow receiveShadow>
            <boxGeometry args={[2.92, 0.16, 0.16]} />
          </mesh>
          {[-0.36, -0.18, 0.18, 0.36].map((lz, idx) => (
            <mesh key={idx} position={[0, 2.38, lz]} material={cedarPropMat} castShadow receiveShadow>
              <boxGeometry args={[2.84, 0.045, 0.10]} />
            </mesh>
          ))}
          {/* Warm 2700K canopy downlight diffuser + soft amber glow pool */}
          <mesh position={[0, 2.21, 0]} material={bollardLensMat}>
            <boxGeometry args={[1.65, 0.025, 0.05]} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.062, 0]} renderOrder={4}>
            <planeGeometry args={[3.2, 2.4]} />
            <shaderMaterial
              vertexShader={AMBER_POOL_VERTEX}
              fragmentShader={AMBER_POOL_FRAGMENT}
              uniforms={gardenAccentPoolUniforms}
              transparent
              depthWrite={false}
              polygonOffset
              polygonOffsetFactor={-4}
              polygonOffsetUnits={-4}
              blending={THREE.AdditiveBlending}
            />
          </mesh>
          {/* Suspended contoured cedar swing bench on 4 dark-graphite steel suspension rods */}
          {([-0.76, 0.76] as const).map((rx, idx) => (
            <group key={idx} position={[rx, 0, 0]}>
              <mesh position={[0, 1.42, 0.16]} rotation={[-0.08, 0, 0]} material={darkMetalMat}>
                <cylinderGeometry args={[0.012, 0.012, 1.66, 6]} />
              </mesh>
              <mesh position={[0, 1.46, -0.18]} rotation={[0.06, 0, 0]} material={darkMetalMat}>
                <cylinderGeometry args={[0.012, 0.012, 1.58, 6]} />
              </mesh>
              {/* Cedar armrest */}
              <mesh position={[0, 0.72, 0.02]} material={cedarPropMat} castShadow>
                <boxGeometry args={[0.065, 0.04, 0.54]} />
              </mesh>
            </group>
          ))}
          <mesh position={[0, 0.56, 0.06]} material={cedarPropMat} castShadow>
            <boxGeometry args={[1.62, 0.055, 0.50]} />
          </mesh>
          <mesh position={[0, 0.84, -0.20]} rotation={[-0.18, 0, 0]} material={cedarPropMat} castShadow>
            <boxGeometry args={[1.62, 0.48, 0.045]} />
          </mesh>
        </group>

        {/* Hearth Firewood Shelter against Acacia's blind rear log wall pier (X = -3.35, Z = -19.38) */}
        <group position={[-3.35, 0, -19.38]}>
          <mesh position={[0, 0.05, 0]} material={darkMetalMat}>
            <boxGeometry args={[1.68, 0.06, 0.58]} />
          </mesh>
          <mesh position={[-0.81, 0.66, 0]} material={darkMetalMat} castShadow>
            <boxGeometry args={[0.05, 1.24, 0.58]} />
          </mesh>
          <mesh position={[0.81, 0.66, 0]} material={darkMetalMat} castShadow>
            <boxGeometry args={[0.05, 1.24, 0.58]} />
          </mesh>
          <mesh position={[0, 1.30, -0.02]} rotation={[0.12, 0, 0]} material={darkMetalMat} castShadow receiveShadow>
            <boxGeometry args={[1.80, 0.045, 0.68]} />
          </mesh>
          <group position={[0, 0.08, -0.01]}>
            <SplitBirchFirewoodStack
              width={1.52}
              height={1.12}
              depth={0.48}
              barkMat={birchFirewoodBarkMat}
              endGrainMat={splitFirewoodEndMat}
            />
          </group>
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

        {/* Warm 2700K double-height glazed bay window-grid projection on snow (unobstructed front lawn) */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.056, -7.4]} renderOrder={5}>
          <planeGeometry args={[6.2, 5.4]} />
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
             «Панорамная резиденция и велнес 180 м²»:
             - Grand heated granite walk to main porch steps (X = +21.52, Z = -3.95..-7.58)
               connected transversely to SUV driveway apron (X = 14.5) and side terrace front steps (X = 27.85, Z = -9.16)
             - Cantilevered glulam & dark-steel executive carport pergola ([14.5, 0, -9.8]) with linear 2700K LEDs
             - Relocated Corten-steel firepit viewpoint patio at [31.8, 0, -18.4] (100% clear of terrace & X = 30.30 roof eaves!)
               linked by stepping stones to side terrace rear steps ([27.85, -15.90]) and rear spa deck
             - Unified larch wellness spa deck connecting rear sauna steps ([22.95, -24.09]) to steaming cedar hot-tub ([18.5, -24.1])
               with contour warm glow, towel/robe rack, cedar spa bench & louvered spa lantern
             - Low dark-stone gabion & horizontal cedar street perimeter sections along Z = -4.58
         ===================================================================== */}
      <group ref={junkoRef} name="plot-3-junko-story">
        {/* Low architectural dark-stone gabion & horizontal cedar street perimeter sections (Z = -4.58) */}
        {(
          [
            [18.40, 3.25],
            [27.25, 8.35],
          ] as const
        ).map(([gx, glen], idx) => (
          <group key={idx} position={[gx, 0, -4.58]}>
            {/* Dark stone gabion base plinth */}
            <mesh position={[0, 0.19, 0]} material={graniteBoulderMat} castShadow receiveShadow>
              <boxGeometry args={[glen, 0.38, 0.28]} />
            </mesh>
            {/* Dark-steel gabion cage frames */}
            {[-glen * 0.49, -glen * 0.16, glen * 0.16, glen * 0.49].map((px, pIdx) => (
              <mesh key={pIdx} position={[px, 0.40, 0]} material={darkMetalMat} castShadow>
                <boxGeometry args={[0.06, 0.80, 0.31]} />
              </mesh>
            ))}
            {/* Twin horizontal glulam cedar beams above gabion plinth */}
            <mesh position={[0, 0.51, 0]} material={cedarPropMat} castShadow receiveShadow>
              <boxGeometry args={[glen, 0.11, 0.08]} />
            </mesh>
            <mesh position={[0, 0.68, 0]} material={cedarPropMat} castShadow receiveShadow>
              <boxGeometry args={[glen, 0.11, 0.08]} />
            </mesh>
            {/* Snow-catching dark-metal coping cap */}
            <mesh position={[0, 0.80, 0]} material={darkMetalMat} castShadow receiveShadow>
              <boxGeometry args={[glen + 0.08, 0.032, 0.14]} />
            </mesh>
          </group>
        ))}

        {/* Dressed granite curbs & low 2700K mini-bollards along Junko's grand entry walk (X = +21.52) */}
        <mesh position={[20.44, 0.038, -4.96]} material={steppingStoneMat} receiveShadow>
          <boxGeometry args={[0.08, 0.044, 2.02]} />
        </mesh>
        <mesh position={[22.60, 0.038, -5.10]} material={steppingStoneMat} receiveShadow>
          <boxGeometry args={[0.08, 0.044, 2.30]} />
        </mesh>
        <GardenMiniBollard
          position={[20.15, 0, -7.25]}
          darkMetalMat={darkMetalMat}
          lensMat={bollardLensMat}
          poolUniforms={gardenAccentPoolUniforms}
        />
        <GardenMiniBollard
          position={[22.92, 0, -7.25]}
          darkMetalMat={darkMetalMat}
          lensMat={bollardLensMat}
          poolUniforms={gardenAccentPoolUniforms}
        />
        <GardenMiniBollard
          position={[28.95, 0, -8.85]}
          darkMetalMat={darkMetalMat}
          lensMat={bollardLensMat}
          poolUniforms={gardenAccentPoolUniforms}
        />

        {/* Front garden Pinus mugo & Karelian boulder accents flanking Junko's terrace walk */}
        <PinusMugoCluster
          position={[18.5, 0, -5.55]}
          scale={0.94}
          rotationY={0.7}
          material={dwarfPineMat}
        />
        <PinusMugoCluster
          position={[25.6, 0, -5.85]}
          scale={1.04}
          rotationY={2.1}
          material={dwarfPineMat}
        />
        <mesh
          position={[26.7, 0, -6.15]}
          rotation={[0, 1.4, 0]}
          scale={[0.68, 0.52, 0.62]}
          geometry={boulderGeoA}
          material={graniteBoulderMat}
          castShadow
          receiveShadow
        />

        {/* East front stepping-stone path to side terrace front steps (X = +27.85, Z = -9.16) */}
        {junkoFrontTerraceStones.map(([sx, sz, rotY], idx) => (
          <mesh
            key={idx}
            position={[sx, 0.038, sz]}
            rotation={[0, rotY, 0]}
            material={steppingStoneMat}
            receiveShadow
          >
            <boxGeometry args={[1.06, 0.032, 0.62]} />
          </mesh>
        ))}

        {/* Cantilevered Glulam & Dark-Steel Executive Carport Pergola ([14.5, 0, -9.8], canopy X ∈ [12.60, 16.12]) */}
        <group position={[14.5, 0, -9.8]}>
          {/* Grounding contact shadow beneath sheltered executive SUV */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.024, 0]} material={radialAoMat} renderOrder={2}>
            <planeGeometry args={[2.8, 5.2]} />
          </mesh>

          {/* 3 heavy dark-steel cantilevered I-columns + diagonal knee braces along outer west edge (local X = -1.68 -> world 12.82) */}
          {([-2.2, 0, 2.2] as const).map((cz, idx) => (
            <group key={idx} position={[0, 0, cz]}>
              <mesh position={[-1.68, 1.36, 0]} material={darkMetalMat} castShadow receiveShadow>
                <boxGeometry args={[0.18, 2.72, 0.22]} />
              </mesh>
              {/* Diagonal dark-steel cantilever strut */}
              <mesh
                position={[-0.96, 2.22, 0]}
                rotation={[0, 0, -0.84]}
                material={darkMetalMat}
                castShadow
              >
                <boxGeometry args={[0.10, 1.65, 0.12]} />
              </mesh>
              {/* Cantilevered glulam cedar cross-beam spanning X ∈ [-1.88, +1.58] (world X ≤ 16.08, clear of 17.165 wall & eaves!) */}
              <mesh position={[-0.15, 2.70, 0]} material={cedarPropMat} castShadow receiveShadow>
                <boxGeometry args={[3.46, 0.20, 0.16]} />
              </mesh>
            </group>
          ))}

          {/* Longitudinal dark-steel fascia girders & glulam snow-catching roof louvers */}
          <mesh position={[-1.68, 2.72, 0]} material={darkMetalMat} castShadow>
            <boxGeometry args={[0.14, 0.22, 5.4]} />
          </mesh>
          <mesh position={[1.52, 2.72, 0]} material={darkMetalMat} castShadow>
            <boxGeometry args={[0.10, 0.18, 5.4]} />
          </mesh>
          {[-2.4, -1.8, -1.2, -0.6, 0, 0.6, 1.2, 1.8, 2.4].map((rz, idx) => (
            <mesh key={idx} position={[-0.12, 2.84, rz]} material={cedarPropMat} castShadow receiveShadow>
              <boxGeometry args={[3.38, 0.08, 0.34]} />
            </mesh>
          ))}
          {/* Twin warm 2700K linear architectural LED strips integrated under carport beams */}
          <mesh position={[-0.75, 2.59, 0]} material={bollardLensMat}>
            <boxGeometry args={[0.05, 0.025, 4.4]} />
          </mesh>
          <mesh position={[0.65, 2.59, 0]} material={bollardLensMat}>
            <boxGeometry args={[0.05, 0.025, 4.4]} />
          </mesh>

          {/* Flagship executive SUV sheltered beneath cantilevered pergola */}
          <ArchitecturalSuvSilhouette
            position={[0.02, 0.02, 0]}
            rotationY={0.02}
            bodyColor="#1D222B"
            scale={1.03}
            sheltered
          />
        </group>

        {/* Unified Rear Larch Wellness Spa Deck connecting Sauna Steps ([22.95, -24.09]) & Steaming Cedar Hot-Tub ([18.5, -24.1]) */}
        <group name="junko-rear-wellness-spa">
          {/* Sauna-exit larch boardwalk deck (X ∈ [20.45, 24.35], Z ∈ [-25.85, -24.14], flush outside sauna steps Z = -24.09) */}
          <mesh position={[22.40, 0.058, -25.00]} material={larchWalkMat} castShadow receiveShadow>
            <boxGeometry args={[3.90, 0.116, 1.72]} />
          </mesh>
          {/* Warm 2700K under-deck contour LED strip & snow glow along rear spa boardwalk */}
          <mesh position={[22.40, 0.045, -25.87]} material={bollardLensMat}>
            <boxGeometry args={[3.6, 0.022, 0.03]} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[22.40, 0.028, -25.35]} renderOrder={4}>
            <planeGeometry args={[4.6, 2.6]} />
            <shaderMaterial
              vertexShader={AMBER_POOL_VERTEX}
              fragmentShader={AMBER_POOL_FRAGMENT}
              uniforms={gardenAccentPoolUniforms}
              transparent
              depthWrite={false}
              polygonOffset
              polygonOffsetFactor={-4}
              polygonOffsetUnits={-4}
              blending={THREE.AdditiveBlending}
            />
          </mesh>

          {/* Architectural dark-steel & cedar bath towel / robe stand ([20.92, 0.116, -25.32]) */}
          <group position={[20.92, 0.116, -25.32]} rotation={[0, 0.18, 0]}>
            <mesh position={[0, 0.015, 0]} material={darkMetalMat}>
              <boxGeometry args={[0.62, 0.03, 0.32]} />
            </mesh>
            <mesh position={[-0.26, 0.62, 0]} material={darkMetalMat} castShadow>
              <boxGeometry args={[0.032, 1.22, 0.032]} />
            </mesh>
            <mesh position={[0.26, 0.62, 0]} material={darkMetalMat} castShadow>
              <boxGeometry args={[0.032, 1.22, 0.032]} />
            </mesh>
            <mesh position={[0, 1.20, 0]} rotation={[0, 0, Math.PI / 2]} material={cedarPropMat} castShadow>
              <cylinderGeometry args={[0.022, 0.022, 0.56, 8]} />
            </mesh>
            <mesh position={[0, 0.86, 0.06]} rotation={[0, 0, Math.PI / 2]} material={cedarPropMat}>
              <cylinderGeometry args={[0.018, 0.018, 0.52, 8]} />
            </mesh>
            {/* Draped ivory-linen spa towels */}
            <mesh position={[-0.08, 1.02, 0.02]} material={spaLinenMat} castShadow>
              <boxGeometry args={[0.24, 0.36, 0.07]} />
            </mesh>
            <mesh position={[0.12, 0.72, 0.07]} material={spaLinenMat} castShadow>
              <boxGeometry args={[0.20, 0.28, 0.06]} />
            </mesh>
          </group>

          {/* Slatted cedar hot-tub lounge bench ([22.65, 0.116, -25.42]) */}
          <group position={[22.65, 0.116, -25.42]}>
            <mesh position={[-0.52, 0.21, 0]} material={darkMetalMat} castShadow>
              <boxGeometry args={[0.06, 0.42, 0.40]} />
            </mesh>
            <mesh position={[0.52, 0.21, 0]} material={darkMetalMat} castShadow>
              <boxGeometry args={[0.06, 0.42, 0.40]} />
            </mesh>
            <mesh position={[0, 0.44, 0]} material={cedarPropMat} castShadow receiveShadow>
              <boxGeometry args={[1.36, 0.055, 0.44]} />
            </mesh>
          </group>

          {/* Steaming Siberian Cedar Hot-Tub (купель) & main spa platform at [+18.5, 0, -24.1] */}
          <group position={[18.5, 0, -24.1]}>
            <mesh position={[0, 0.07, -0.05]} material={larchWalkMat} castShadow receiveShadow>
              <boxGeometry args={[4.0, 0.14, 3.7]} />
            </mesh>
            {/* Intimate louvered cedar & graphite 2700K spa lantern on corner of deck */}
            <group position={[-1.62, 0.14, 1.42]}>
              <mesh position={[0, 0.28, 0]} material={darkMetalMat} castShadow>
                <boxGeometry args={[0.22, 0.56, 0.22]} />
              </mesh>
              <mesh position={[0, 0.30, 0]} material={bollardLensMat}>
                <boxGeometry args={[0.15, 0.36, 0.15]} />
              </mesh>
              <mesh position={[0, 0.58, 0]} material={cedarPropMat} castShadow>
                <boxGeometry args={[0.28, 0.04, 0.28]} />
              </mesh>
            </group>

            <mesh position={[0, 0.62, -0.15]} material={cedarPropMat} castShadow receiveShadow>
              <cylinderGeometry args={[1.08, 1.02, 0.98, 24]} />
            </mesh>
            {[0.32, 0.64, 0.94].map((hy, idx) => (
              <mesh key={idx} position={[0, hy, -0.15]} material={darkMetalMat}>
                <cylinderGeometry args={[1.09, 1.09, 0.035, 24, 1, true]} />
              </mesh>
            ))}
            <mesh position={[0, 1.11, -0.15]} rotation={[Math.PI / 2, 0, 0]} material={cedarPropMat}>
              <torusGeometry args={[1.03, 0.065, 8, 24]} />
            </mesh>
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
            <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.148, -0.15]} renderOrder={4}>
              <planeGeometry args={[3.8, 3.8]} />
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
            {/* Two-tier cedar hot-tub steps facing east toward sauna-exit boardwalk */}
            <mesh position={[1.26, 0.24, -0.15]} material={cedarPropMat} castShadow>
              <boxGeometry args={[0.34, 0.22, 0.88]} />
            </mesh>
            <mesh position={[0.98, 0.46, -0.15]} material={cedarPropMat} castShadow>
              <boxGeometry args={[0.34, 0.22, 0.88]} />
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
        </group>

        {/* Stepping-stone paths linking relocated Corten firepit patio [31.8, -18.4] to terrace rear steps & spa deck */}
        {junkoFirepitSteppingStones.map(([sx, sz, rotY], idx) => (
          <mesh
            key={idx}
            position={[sx, 0.038, sz]}
            rotation={[0, rotY, 0]}
            material={steppingStoneMat}
            receiveShadow
          >
            <boxGeometry args={[1.04, 0.032, 0.64]} />
          </mesh>
        ))}

        {/* Relocated Corten-Steel Firepit Viewpoint Patio & Angular Cedar Lounge Benches ([+31.8, 0, -18.4]) */}
        <group position={[31.8, 0, -18.4]}>
          {/* Circular dark basalt gravel patio pad (Layer 3: Y = 0.020, strictly clear of terrace roof X = 30.30, Z = -15.20!) */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0]} material={heatedApronMat} receiveShadow>
            <circleGeometry args={[2.45, 28]} />
          </mesh>
          {/* Corten-steel outer patio edging ring */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.026, 0]} material={cortenSteelMat}>
            <ringGeometry args={[2.39, 2.48, 28]} />
          </mesh>

          {/* Warm flickering ember glow decal projected across firepit patio */}
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.028, 0]} renderOrder={4}>
            <planeGeometry args={[5.6, 5.6]} />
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
          {/* Glowing cedar & charcoal embers */}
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

          {/* 3-Segment Angular Semi-Circular Cedar & Dark-Steel Lounge Seating Alcove */}
          {(
            [
              [1.56, 0.08, -Math.PI / 2],
              [0.86, -1.36, -0.52],
              [-0.64, -1.48, 0.42],
            ] as const
          ).map(([bx, bz, brot], idx) => (
            <group key={idx} position={[bx, 0, bz]} rotation={[0, brot, 0]}>
              <mesh position={[-0.54, 0.21, 0]} material={darkMetalMat} castShadow>
                <boxGeometry args={[0.075, 0.42, 0.46]} />
              </mesh>
              <mesh position={[0.54, 0.21, 0]} material={darkMetalMat} castShadow>
                <boxGeometry args={[0.075, 0.42, 0.46]} />
              </mesh>
              <mesh position={[0, 0.44, 0.02]} material={cedarPropMat} castShadow receiveShadow>
                <boxGeometry args={[1.38, 0.065, 0.48]} />
              </mesh>
              <mesh position={[0, 0.68, -0.21]} rotation={[-0.16, 0, 0]} material={cedarPropMat} castShadow>
                <boxGeometry args={[1.38, 0.34, 0.045]} />
              </mesh>
            </group>
          ))}
        </group>

        {/* Architectural Ground Uplights grazing Junko's flanking Silver Birch trunks ([11.7, -7.2], [33.4, -8.4]) */}
        {(
          [
            [11.7, -7.2],
            [33.4, -8.4],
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
