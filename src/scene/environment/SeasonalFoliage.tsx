import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { GlobalSeasonalUniforms, patchSeasonalMaterial } from '../../engine/materials';

interface TreePlacement {
  readonly x: number;
  readonly z: number;
  readonly scale: number;
  readonly rotY: number;
  readonly seed: number;
}

function seededRandom(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | s)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Ensures trees never intrude into street roadbed, driveways, or any of the 4 plot building footprints. */
function isOutsideKeepoutZones(x: number, z: number): boolean {
  // Cleared village road & curb snow berms
  if (z > -6.0 && z < 6.0) return false;
  // Plot #1 (Begonia) house pad + carport + pathway
  if (x > -29.8 && x < -13.6 && z > -24.2 && z < -4.5) return false;
  // Plot #2 (Acacia) house pad + front sleigh yard + L-terrace
  if (x > -9.2 && x < 9.5 && z > -24.5 && z < -4.5) return false;
  // Plot #3 (Junko) house pad + sauna hot-tub + firepit + driveway
  if (x > 12.2 && x < 32.4 && z > -27.2 && z < -4.5) return false;
  // Plot #4 (Custom Builder) house pad + laser geodesy + street sign sightline
  if (x > -12.5 && x < 12.5 && z > 4.5 && z < 28.5) return false;
  return true;
}

/** Merges simple indexed `BufferGeometry` primitives without external helper imports. */
function mergeIndexedGeometries(geos: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIndices = 0;

  for (const g of geos) {
    totalVerts += g.attributes.position.count;
    totalIndices += g.index ? g.index.count : g.attributes.position.count;
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const indices = new Uint32Array(totalIndices);

  let vertOffset = 0;
  let idxOffset = 0;

  for (const g of geos) {
    const pos = g.attributes.position;
    const norm = g.attributes.normal;
    const uv = g.attributes.uv;
    const vCount = pos.count;

    for (let i = 0; i < vCount; i++) {
      positions[(vertOffset + i) * 3] = pos.getX(i);
      positions[(vertOffset + i) * 3 + 1] = pos.getY(i);
      positions[(vertOffset + i) * 3 + 2] = pos.getZ(i);

      if (norm) {
        normals[(vertOffset + i) * 3] = norm.getX(i);
        normals[(vertOffset + i) * 3 + 1] = norm.getY(i);
        normals[(vertOffset + i) * 3 + 2] = norm.getZ(i);
      }
      if (uv) {
        uvs[(vertOffset + i) * 2] = uv.getX(i);
        uvs[(vertOffset + i) * 2 + 1] = uv.getY(i);
      }
    }

    if (g.index) {
      const idx = g.index;
      for (let i = 0; i < idx.count; i++) {
        indices[idxOffset + i] = idx.getX(i) + vertOffset;
      }
      idxOffset += idx.count;
    } else {
      for (let i = 0; i < vCount; i++) {
        indices[idxOffset + i] = i + vertOffset;
      }
      idxOffset += vCount;
    }

    vertOffset += vCount;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  return merged;
}

/** Builds a sculpted 5-tier Siberian cedar / taiga pine bough crown geometry (height ~10m at scale 1). */
function createSiberianCedarBoughGeometry(): THREE.BufferGeometry {
  const tiers: ReadonlyArray<readonly [number, number, number, number]> = [
    // [radius, height, centerY, radialSegments]
    [2.55, 2.75, 2.65, 9],
    [2.20, 2.55, 4.25, 9],
    [1.82, 2.35, 5.75, 8],
    [1.38, 2.15, 7.15, 8],
    [0.88, 1.95, 8.45, 7],
  ];

  const rand = seededRandom(512);
  const parts: THREE.BufferGeometry[] = [];

  for (const [radius, height, centerY, segs] of tiers) {
    const cone = new THREE.ConeGeometry(radius, height, segs, 2, false);
    const pos = cone.attributes.position;

    // Organic bough droop & natural scalloped silhouette
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const r = Math.hypot(px, pz);
      if (r > 0.05) {
        const angle = Math.atan2(pz, px);
        const scallop = 0.88 + 0.18 * Math.sin(angle * segs * 0.5 + centerY) + (rand() - 0.5) * 0.08;
        const droop = -0.18 * (r / radius);
        pos.setXYZ(i, px * scallop, py + droop, pz * scallop);
      }
    }
    cone.translate(0, centerY, 0);
    cone.computeVertexNormals();
    parts.push(cone);
  }

  return mergeIndexedGeometries(parts);
}

function createCedarTrunkGeometry(): THREE.BufferGeometry {
  const trunk = new THREE.CylinderGeometry(0.14, 0.34, 6.6, 7, 1);
  trunk.translate(0, 3.3, 0);
  return trunk;
}

/** Multi-trunk silver birch skeleton (3 graceful leaning white trunks + upper winter branches). */
function createMultiTrunkBirchSkeletonGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const stems: ReadonlyArray<readonly [number, number, number, number, number]> = [
    [0.0, 0.0, 7.4, 0.06, 0.04],
    [0.24, 0.16, 6.5, -0.09, 0.07],
    [-0.20, 0.22, 5.8, 0.07, -0.08],
  ];

  for (const [ox, oz, h, leanX, leanZ] of stems) {
    const cyl = new THREE.CylinderGeometry(0.042, 0.125, h, 6, 3);
    const pos = cyl.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const yNorm = (pos.getY(i) + h * 0.5) / h;
      const curve = yNorm * yNorm;
      pos.setX(i, pos.getX(i) + ox + leanX * h * curve);
      pos.setY(i, pos.getY(i) + h * 0.5);
      pos.setZ(i, pos.getZ(i) + oz + leanZ * h * curve);
    }
    cyl.computeVertexNormals();
    parts.push(cyl);

    // Delicate upper boughs visible when winter leaves shed
    for (let b = 0; b < 2; b++) {
      const branchLen = 1.65 + b * 0.35;
      const branch = new THREE.CylinderGeometry(0.016, 0.036, branchLen, 5, 1);
      branch.translate(0, branchLen * 0.5, 0);
      branch.rotateZ((b === 0 ? 1 : -1) * 0.52);
      branch.rotateY(b * 2.1 + ox * 4);
      branch.translate(
        ox + leanX * h * (0.62 + b * 0.18),
        h * (0.58 + b * 0.18),
        oz + leanZ * h * (0.62 + b * 0.18),
      );
      branch.computeVertexNormals();
      parts.push(branch);
    }
  }

  return mergeIndexedGeometries(parts);
}

/** Airy multi-lobe birch leaf canopy geometry scaled/tinted dynamically across 4 seasons. */
function createBirchCanopyGeometry(): THREE.BufferGeometry {
  const lobes: ReadonlyArray<readonly [number, number, number, number]> = [
    [0.0, 6.2, 0.0, 1.45],
    [0.85, 5.4, 0.55, 1.18],
    [-0.78, 5.1, 0.48, 1.12],
    [0.35, 4.6, -0.75, 1.08],
    [-0.35, 6.9, -0.25, 1.05],
  ];

  const parts: THREE.BufferGeometry[] = [];
  for (const [x, y, z, r] of lobes) {
    const ico = new THREE.IcosahedronGeometry(r, 1);
    ico.scale(1.0, 1.18, 1.0);
    ico.translate(x, y, z);
    ico.computeVertexNormals();
    parts.push(ico);
  }
  return mergeIndexedGeometries(parts);
}

/** Creates a procedural chalk-white silver birch bark texture with dark horizontal lenticel markings. */
function createBirchBarkTexture(): THREE.DataTexture {
  const w = 64;
  const h = 128;
  const data = new Uint8Array(w * h * 4);
  const rand = seededRandom(8841);

  for (let y = 0; y < h; y++) {
    const baseDark = y < 16 ? (16 - y) / 16 : 0; // Rugged dark basal bark near snowline
    const hasLenticelRow = rand() > 0.72;
    const lenticelStart = Math.floor(rand() * w);
    const lenticelWidth = 6 + Math.floor(rand() * 16);

    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const inDash =
        hasLenticelRow &&
        ((x - lenticelStart + w) % w) < lenticelWidth;

      let lum = 232 - baseDark * 165 + (rand() - 0.5) * 14;
      if (inDash) {
        lum *= 0.28;
      }
      const c = Math.max(24, Math.min(246, Math.round(lum)));
      data[idx] = c;
      data[idx + 1] = Math.round(c * 0.99);
      data[idx + 2] = Math.round(c * 0.97);
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 3);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Curated & procedural village forest placements (cedars/pines + multi-trunk silver birches). */
function generateVillageForestPlacements(): {
  readonly cedars: readonly TreePlacement[];
  readonly birches: readonly TreePlacement[];
} {
  const rand = seededRandom(1995);
  const cedars: TreePlacement[] = [
    // Three iconic century-old Siberian cedars framing the backdrop behind Plot #4 («Ваш будущий дом»)
    { x: -8.6, z: 31.2, scale: 1.42, rotY: 0.4, seed: 0.14 },
    { x: 0.7, z: 33.4, scale: 1.56, rotY: 1.9, seed: 0.52 },
    { x: 9.4, z: 30.8, scale: 1.38, rotY: 3.7, seed: 0.83 },

    // Hero Plot divider & perimeter evergreens on North side (between/beside Plots 1, 2, 3)
    { x: -32.2, z: -10.5, scale: 1.18, rotY: 1.1, seed: 0.21 },
    { x: -33.5, z: -20.5, scale: 1.32, rotY: 2.4, seed: 0.64 },
    { x: -11.6, z: -23.8, scale: 1.14, rotY: 0.8, seed: 0.37 },
    { x: 10.9, z: -24.2, scale: 1.22, rotY: 4.1, seed: 0.71 },
    { x: 34.8, z: -12.0, scale: 1.28, rotY: 2.9, seed: 0.45 },
    { x: 35.6, z: -22.5, scale: 1.36, rotY: 5.2, seed: 0.88 },
  ];

  // Dense Siberian taiga backdrop behind showcase houses (North Z = -28..-46) & South woods (Z = +29..+46)
  for (let i = 0; i < 78; i++) {
    const side = i < 46 ? -1 : 1;
    const x = (rand() - 0.5) * 108;
    const z =
      side < 0
        ? -27.5 - rand() * 19.5
        : 28.5 + rand() * 18.5;

    if (isOutsideKeepoutZones(x, z)) {
      cedars.push({
        x,
        z,
        scale: 0.92 + rand() * 0.68,
        rotY: rand() * Math.PI * 2,
        seed: rand(),
      });
    }
  }

  // Lateral village entrance pine corridors (West X < -34, East X > +35)
  for (let i = 0; i < 16; i++) {
    const west = i % 2 === 0;
    const x = west ? -35 - rand() * 20 : 36 + rand() * 20;
    const z = (rand() - 0.5) * 46;
    if (isOutsideKeepoutZones(x, z)) {
      cedars.push({
        x,
        z,
        scale: 0.95 + rand() * 0.5,
        rotY: rand() * Math.PI * 2,
        seed: rand(),
      });
    }
  }

  // Graceful multi-trunk silver birches accenting plot borders, street approaches & Junko wellness corners
  const birches: TreePlacement[] = [
    // Plot #3 (Junko) architecturally up-lit birches (matching StreetEnvironment uplights!)
    { x: 12.1, z: -7.2, scale: 1.04, rotY: 0.6, seed: 0.18 },
    { x: 32.6, z: -8.4, scale: 1.12, rotY: 2.3, seed: 0.77 },
    // Plot #1 & Plot #2 border birches
    { x: -12.4, z: -7.8, scale: 0.98, rotY: 1.4, seed: 0.34 },
    { x: -31.2, z: -6.8, scale: 1.06, rotY: 3.9, seed: 0.61 },
    { x: 10.6, z: -15.4, scale: 0.94, rotY: 5.1, seed: 0.49 },
    // South curb & Plot #4 flanking silver birches
    { x: -14.2, z: 8.2, scale: 1.08, rotY: 0.9, seed: 0.25 },
    { x: 14.5, z: 8.6, scale: 1.05, rotY: 4.4, seed: 0.86 },
    { x: -18.8, z: 18.5, scale: 1.15, rotY: 2.7, seed: 0.55 },
    { x: 18.4, z: 19.2, scale: 1.10, rotY: 1.8, seed: 0.92 },
  ];

  for (let i = 0; i < 16; i++) {
    const x = (rand() - 0.5) * 86;
    const z = (rand() > 0.45 ? -1 : 1) * (8 + rand() * 26);
    if (isOutsideKeepoutZones(x, z)) {
      birches.push({
        x,
        z,
        scale: 0.86 + rand() * 0.36,
        rotY: rand() * Math.PI * 2,
        seed: rand(),
      });
    }
  }

  return { cedars, birches };
}

/**
 * Instanced Siberian cedars/pines (`#1E2B24` slate-evergreen with organic winter snow boughs)
 * and multi-trunk silver birches transitioning smoothly across all 4 seasons:
 * Winter bare frosty branches -> Spring tender green -> Summer lush canopy -> Autumn October gold.
 */
export function SeasonalFoliage() {
  const cedarCrownRef = useRef<THREE.InstancedMesh>(null);
  const cedarTrunkRef = useRef<THREE.InstancedMesh>(null);
  const birchTrunkRef = useRef<THREE.InstancedMesh>(null);
  const birchCanopyRef = useRef<THREE.InstancedMesh>(null);

  const { cedars, birches } = useMemo(() => generateVillageForestPlacements(), []);

  const cedarCrownGeo = useMemo(() => createSiberianCedarBoughGeometry(), []);
  const cedarTrunkGeo = useMemo(() => createCedarTrunkGeometry(), []);
  const birchTrunkGeo = useMemo(() => createMultiTrunkBirchSkeletonGeometry(), []);

  const birchCanopyGeo = useMemo(() => {
    const g = createBirchCanopyGeometry();
    const seeds = new Float32Array(birches.length);
    for (let i = 0; i < birches.length; i++) {
      seeds[i] = birches[i].seed;
    }
    g.setAttribute('aTreeSeed', new THREE.InstancedBufferAttribute(seeds, 1));
    return g;
  }, [birches]);

  const cedarCrownMat = useMemo(() => {
    // Noble deep slate-evergreen (#1E2B24) with heavy snow-laden upper bough slopes
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#1E2B24'),
      roughness: 0.82,
      metalness: 0.02,
      flatShading: false,
    });
    return patchSeasonalMaterial(mat, {
      allowSnow: true,
      snowStrength: 0.90,
      allowWetness: true,
    });
  }, []);

  const cedarTrunkMat = useMemo(
    () =>
      new THREE.MeshStandardMaterial({
        color: new THREE.Color('#3B2A20'),
        roughness: 0.9,
        metalness: 0.0,
      }),
    [],
  );

  const birchBarkTex = useMemo(() => createBirchBarkTexture(), []);
  const birchTrunkMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#ECEAE4'),
      map: birchBarkTex,
      roughness: 0.72,
      metalness: 0.0,
    });
    return patchSeasonalMaterial(mat, {
      allowSnow: true,
      snowStrength: 0.34,
      allowWetness: true,
    });
  }, [birchBarkTex]);

  const birchCanopyMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#5E9448'),
      roughness: 0.76,
      metalness: 0.0,
      alphaTest: 0.35,
    });

    mat.customProgramCacheKey = () => 'kedr-seasonal-birch-canopy-v1';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uLeafDensity = GlobalSeasonalUniforms.uLeafDensity;
      shader.uniforms.uFoliageWarmth = GlobalSeasonalUniforms.uFoliageWarmth;
      shader.uniforms.uTime = GlobalSeasonalUniforms.uTime;

      shader.vertexShader = /* glsl */ `
        attribute float aTreeSeed;
        uniform float uLeafDensity;
        uniform float uTime;
        varying float vBirchSeed;
        varying vec3 vLocalCrownPos;
      \n${shader.vertexShader}`.replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        vBirchSeed = aTreeSeed;
        vLocalCrownPos = position;

        // Smoothly bud/shrink foliage around upper crown center (0, 5.6, 0) as uLeafDensity transitions 0 <-> 1
        vec3 crownPivot = vec3( 0.0, 5.6, 0.0 );
        float budScale = smoothstep( 0.04, 0.55, uLeafDensity );
        transformed = crownPivot + ( transformed - crownPivot ) * budScale;

        // Gentle wind sway in spring/summer/autumn
        float swayAmt = smoothstep( 2.8, 7.5, transformed.y ) * 0.08 * budScale;
        transformed.x += sin( uTime * 1.15 + aTreeSeed * 19.0 + transformed.y * 0.6 ) * swayAmt;
        transformed.z += cos( uTime * 0.92 + aTreeSeed * 13.0 ) * swayAmt * 0.7;
        `,
      );

      shader.fragmentShader = /* glsl */ `
        uniform float uLeafDensity;
        uniform float uFoliageWarmth;
        varying float vBirchSeed;
        varying vec3 vLocalCrownPos;
      \n${shader.fragmentShader}`.replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        // Dissolve leaves completely in winter so bare silver birch skeletons stand clean
        float leafHash = fract( sin( dot( floor( vLocalCrownPos * 9.5 ), vec3( 12.9898, 78.233, 37.719 ) ) + vBirchSeed * 43.0 ) * 43758.5453 );
        if ( uLeafDensity < 0.06 || leafHash > uLeafDensity * 1.05 ) {
          discard;
        }

        // Spring fresh green -> Summer lush green -> Autumn golden-copper birch palette
        vec3 springGreen = vec3( 0.45, 0.68, 0.32 );
        vec3 summerLush = vec3( 0.27, 0.50, 0.23 );
        vec3 autumnGold = mix( vec3( 0.93, 0.71, 0.22 ), vec3( 0.84, 0.43, 0.15 ), fract( vBirchSeed * 3.7 + leafHash * 0.35 ) );

        float summerMix = clamp( uFoliageWarmth * 4.0, 0.0, 1.0 );
        float autumnMix = smoothstep( 0.24, 0.95, uFoliageWarmth );
        vec3 seasonalCol = mix( springGreen, summerLush, summerMix );
        seasonalCol = mix( seasonalCol, autumnGold, autumnMix );

        diffuseColor.rgb = seasonalCol * ( 0.88 + 0.24 * leafHash );
        `,
      );
    };

    return mat;
  }, []);

  // Populate instance transform matrices once at mount
  useEffect(() => {
    const dummy = new THREE.Object3D();

    if (cedarCrownRef.current && cedarTrunkRef.current) {
      for (let i = 0; i < cedars.length; i++) {
        const t = cedars[i];
        dummy.position.set(t.x, 0, t.z);
        dummy.rotation.set(0, t.rotY, 0);
        dummy.scale.set(t.scale, t.scale * (0.95 + t.seed * 0.15), t.scale);
        dummy.updateMatrix();
        cedarCrownRef.current.setMatrixAt(i, dummy.matrix);
        cedarTrunkRef.current.setMatrixAt(i, dummy.matrix);
      }
      cedarCrownRef.current.instanceMatrix.needsUpdate = true;
      cedarTrunkRef.current.instanceMatrix.needsUpdate = true;
    }

    if (birchTrunkRef.current && birchCanopyRef.current) {
      for (let i = 0; i < birches.length; i++) {
        const b = birches[i];
        dummy.position.set(b.x, 0, b.z);
        dummy.rotation.set(0, b.rotY, 0);
        dummy.scale.setScalar(b.scale);
        dummy.updateMatrix();
        birchTrunkRef.current.setMatrixAt(i, dummy.matrix);
        birchCanopyRef.current.setMatrixAt(i, dummy.matrix);
      }
      birchTrunkRef.current.instanceMatrix.needsUpdate = true;
      birchCanopyRef.current.instanceMatrix.needsUpdate = true;
    }
  }, [cedars, birches]);

  useEffect(() => {
    return () => {
      cedarCrownGeo.dispose();
      cedarTrunkGeo.dispose();
      birchTrunkGeo.dispose();
      birchCanopyGeo.dispose();
      cedarCrownMat.dispose();
      cedarTrunkMat.dispose();
      birchBarkTex.dispose();
      birchTrunkMat.dispose();
      birchCanopyMat.dispose();
    };
  }, [
    cedarCrownGeo,
    cedarTrunkGeo,
    birchTrunkGeo,
    birchCanopyGeo,
    cedarCrownMat,
    cedarTrunkMat,
    birchBarkTex,
    birchTrunkMat,
    birchCanopyMat,
  ]);

  return (
    <group name="kedr-seasonal-foliage">
      {/* Mature Siberian Cedars & Taiga Pines (2 draw calls total) */}
      <instancedMesh
        ref={cedarTrunkRef}
        args={[cedarTrunkGeo, cedarTrunkMat, cedars.length]}
        castShadow
        receiveShadow
      />
      <instancedMesh
        ref={cedarCrownRef}
        args={[cedarCrownGeo, cedarCrownMat, cedars.length]}
        castShadow
        receiveShadow
      />

      {/* Multi-Trunk Silver Birches with 4-Season Crown Shader (2 draw calls total) */}
      <instancedMesh
        ref={birchTrunkRef}
        args={[birchTrunkGeo, birchTrunkMat, birches.length]}
        castShadow
        receiveShadow
      />
      <instancedMesh
        ref={birchCanopyRef}
        args={[birchCanopyGeo, birchCanopyMat, birches.length]}
        castShadow
        receiveShadow
      />
    </group>
  );
}
