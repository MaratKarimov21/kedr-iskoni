import { useFrame } from '@react-three/fiber';
import type { CameraControlsImpl } from '@react-three/drei';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import {
  GlobalSeasonalUniforms,
  patchCameraTreeOcclusion,
  patchSeasonalMaterial,
} from '../../engine/materials';
import { treeOpacity } from './treeVisibility';
import { useSceneStore } from '../../store';
import { STREET_PLOTS } from './StreetEnvironment';

interface TreePlacement {
  readonly x: number;
  readonly z: number;
  readonly scale: number;
  readonly rotY: number;
  readonly seed: number;
}

const GOLDEN_ANGLE_RAD = 2.399963229728653;

function seededRandom(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | s)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Ensures trees never intrude into street roadbed, driveways, or any of the 3 showcase plot footprints. */
function isOutsideKeepoutZones(x: number, z: number): boolean {
  // Cleared village road, curb snow berms & foreground boulder/mound edge
  if (z > -6.0 && z < 7.1) return false;
  // Plot #1 (Begonia) house pad + carport + larch pathway + rear-east glass orangery
  if (x > -30.5 && x < -12.0 && z > -24.8 && z < -4.5) return false;
  // Plot #2 (Acacia) house pad + front alpine rockery + basalt entry alley + L-terrace + rear swing-pergola
  if (x > -10.2 && x < 10.0 && z > -25.4 && z < -4.5) return false;
  // Plot #3 (Junko) house pad + cantilevered carport + spa deck + relocated Corten firepit viewpoint [31.8, -18.4]
  if (x > 11.8 && x < 34.8 && z > -27.5 && z < -4.5) return false;
  return true;
}

/** Merges indexed or non-indexed `BufferGeometry` primitives while preserving optional vertex colors. */
function mergeGeometries(geos: readonly THREE.BufferGeometry[]): THREE.BufferGeometry {
  let totalVerts = 0;
  let totalIndices = 0;
  let hasColors = false;

  for (const g of geos) {
    totalVerts += g.attributes.position.count;
    totalIndices += g.index ? g.index.count : g.attributes.position.count;
    if (g.attributes.color) {
      hasColors = true;
    }
  }

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const colors = hasColors ? new Float32Array(totalVerts * 3) : null;
  const indices = new Uint32Array(totalIndices);

  let vertOffset = 0;
  let idxOffset = 0;

  for (const g of geos) {
    const pos = g.attributes.position;
    const norm = g.attributes.normal;
    const uv = g.attributes.uv;
    const col = g.attributes.color;
    const vCount = pos.count;

    for (let i = 0; i < vCount; i++) {
      const o3 = (vertOffset + i) * 3;
      positions[o3] = pos.getX(i);
      positions[o3 + 1] = pos.getY(i);
      positions[o3 + 2] = pos.getZ(i);

      if (norm) {
        normals[o3] = norm.getX(i);
        normals[o3 + 1] = norm.getY(i);
        normals[o3 + 2] = norm.getZ(i);
      }
      if (uv) {
        const o2 = (vertOffset + i) * 2;
        uvs[o2] = uv.getX(i);
        uvs[o2 + 1] = uv.getY(i);
      }
      if (colors) {
        if (col) {
          colors[o3] = col.getX(i);
          colors[o3 + 1] = col.getY(i);
          colors[o3 + 2] = col.getZ(i);
        } else {
          colors[o3] = 1;
          colors[o3 + 1] = 1;
          colors[o3 + 2] = 1;
        }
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
  if (colors) {
    merged.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  }
  merged.setIndex(new THREE.BufferAttribute(indices, 1));
  return merged;
}

/**
 * Applies smooth foliage normal transfer (blending geometric normal with outward/upward crown dome normal)
 * and crown-cavity ambient occlusion vertex colors so tufted conifer boughs catch twilight rim lighting
 * and realistic upper-surface snowdrifts without flat cone facets.
 */
function applyFoliageShadingAttributes(
  geo: THREE.BufferGeometry,
  crownBaseY: number,
  crownTopY: number,
  maxRadius: number,
  innerAo: number,
  macroNormalWeight = 0.34,
): void {
  const pos = geo.attributes.position;
  const norm = geo.attributes.normal;
  const count = pos.count;
  const colors = new Float32Array(count * 3);
  const macroNormal = new THREE.Vector3();
  const localNormal = new THREE.Vector3();

  const spanY = Math.max(1.0, crownTopY - crownBaseY);

  for (let i = 0; i < count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    const r = Math.hypot(x, z);
    const hNorm = THREE.MathUtils.clamp((y - crownBaseY) / spanY, 0, 1);

    // Blend smooth per-bough analytical normal with gentle canopy macro-normal so upper boughs
    // catch snowy highlights while drooping undersides preserve rich dark evergreen needle depth
    localNormal.set(norm.getX(i), norm.getY(i), norm.getZ(i)).normalize();
    macroNormal.set(x * 0.9, 0.25 + hNorm * 0.55, z * 0.9).normalize();
    localNormal.lerp(macroNormal, macroNormalWeight).normalize();
    norm.setXYZ(i, localNormal.x, localNormal.y, localNormal.z);

    // Deep shaded evergreen cavity near trunk -> sunlit/snowlit needles at outer drooping tips
    const rNorm = THREE.MathUtils.clamp(r / Math.max(0.25, maxRadius * (1.05 - hNorm * 0.65)), 0, 1);
    const upShade = THREE.MathUtils.clamp(localNormal.y * 0.5 + 0.5, 0, 1);
    const ao = THREE.MathUtils.clamp(
      innerAo + (1.0 - innerAo) * (rNorm * 0.65 + hNorm * 0.20 + upShade * 0.18),
      innerAo,
      1.06,
    );

    colors[i * 3] = ao * 0.96;
    colors[i * 3 + 1] = ao * 1.02;
    colors[i * 3 + 2] = ao * 0.98;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
}

/**
 * Sculpted organic Siberian cedar / taiga pine crown composed of 8 asymmetric drooping
 * branch whorls rotated at golden-angle (`2.399 rad`) steps using smooth shared-vertex
 * sculpted bough pads (zero flat low-poly cone facets) and an irregular windswept spire tip.
 */
function createSiberianCedarBoughGeometry(): THREE.BufferGeometry {
  const rand = seededRandom(51209);
  const parts: THREE.BufferGeometry[] = [];

  const whorls: ReadonlyArray<{
    readonly y: number;
    readonly reach: number;
    readonly arms: number;
    readonly padWidth: number;
    readonly padHeight: number;
    readonly droop: number;
    readonly addSubTufts: boolean;
  }> = [
    { y: 2.18, reach: 2.55, arms: 6, padWidth: 0.94, padHeight: 0.50, droop: 0.48, addSubTufts: true },
    { y: 3.16, reach: 2.34, arms: 5, padWidth: 0.88, padHeight: 0.47, droop: 0.42, addSubTufts: true },
    { y: 4.12, reach: 2.08, arms: 5, padWidth: 0.80, padHeight: 0.44, droop: 0.36, addSubTufts: true },
    { y: 5.06, reach: 1.82, arms: 5, padWidth: 0.74, padHeight: 0.41, droop: 0.30, addSubTufts: false },
    { y: 5.96, reach: 1.54, arms: 5, padWidth: 0.66, padHeight: 0.38, droop: 0.24, addSubTufts: false },
    { y: 6.82, reach: 1.24, arms: 4, padWidth: 0.58, padHeight: 0.35, droop: 0.18, addSubTufts: false },
    { y: 7.62, reach: 0.98, arms: 4, padWidth: 0.52, padHeight: 0.33, droop: 0.12, addSubTufts: false },
    { y: 8.38, reach: 0.78, arms: 5, padWidth: 0.45, padHeight: 0.31, droop: 0.08, addSubTufts: false },
    // Upper bridging whorls overlapping smoothly into the continuous tapered leader spire
    { y: 8.85, reach: 0.58, arms: 4, padWidth: 0.37, padHeight: 0.28, droop: 0.05, addSubTufts: false },
    { y: 9.30, reach: 0.40, arms: 4, padWidth: 0.28, padHeight: 0.24, droop: 0.03, addSubTufts: false },
  ];

  const sculptTuftPad = (
    length: number,
    height: number,
    width: number,
    droopTip: number,
    phase: number,
  ): THREE.BufferGeometry => {
    // Smooth indexed sphere base (zero unshared-vertex crystalline facets!)
    const pad = new THREE.SphereGeometry(1.0, 7, 5);
    const pos = pad.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      // Smooth continuous botanical undulation (periodic in angle so sphere seam stays airtight)
      const angle = Math.atan2(pz, px);
      const wave = 1.0 + 0.15 * Math.sin(angle * 4.0 + phase) + 0.08 * Math.cos(py * 5.0 + phase);
      const outT = THREE.MathUtils.clamp((px + 1.0) * 0.5, 0, 1);
      // Tapered architectural conifer bough blade: flat layered needle spray tapering to a crisp tip
      const tipThicknessTaper = Math.max(0.18, 1.0 - 0.76 * Math.pow(outT, 1.45));
      const archY = -droopTip * outT * outT + (py > 0 ? 0.05 * (1 - outT * 0.65) : -0.02);
      const fanWidth = width * (0.86 - 0.52 * Math.pow(outT, 1.6));
      pos.setXYZ(
        i,
        px * length * wave,
        py * height * 0.58 * tipThicknessTaper + archY,
        pz * fanWidth * wave,
      );
    }
    pad.computeVertexNormals();
    return pad;
  };

  whorls.forEach((w, whorlIdx) => {
    const baseAz = whorlIdx * GOLDEN_ANGLE_RAD;

    // Smooth shaded inner-core evergreen hub around trunk (taller in upper whorls so zero sky gaps appear)
    const coreRadius = Math.max(w.reach * 0.46, 0.24);
    const core = new THREE.SphereGeometry(coreRadius, 7, 4);
    core.scale(1.0, w.y >= 7.5 ? 0.92 : 0.64, 1.0);
    core.rotateY(baseAz);
    core.translate((rand() - 0.5) * 0.08, w.y + 0.10, (rand() - 0.5) * 0.08);
    core.computeVertexNormals();
    parts.push(core);

    for (let a = 0; a < w.arms; a++) {
      const az = baseAz + (a / w.arms) * Math.PI * 2 + (rand() - 0.5) * 0.44;
      const armReach = w.reach * (0.76 + rand() * 0.36);
      const armDroop = w.droop * (0.72 + rand() * 0.52);
      const boughPitch = -(0.18 + rand() * 0.16);
      const phase = rand() * Math.PI * 2;

      const tuft = sculptTuftPad(armReach * 0.64, w.padHeight, w.padWidth, armDroop * 0.68, phase);
      tuft.rotateZ(boughPitch);
      tuft.rotateY(-az);
      tuft.translate(
        Math.cos(az) * armReach * 0.56,
        w.y - armDroop * 0.30 + (rand() - 0.5) * 0.22,
        Math.sin(az) * armReach * 0.56,
      );
      parts.push(tuft);

      // Secondary tufted outer spray on lower heavy cedar boughs for rich organic outline
      if (w.addSubTufts && a % 2 === 0) {
        const subAz = az + (rand() > 0.5 ? 0.36 : -0.36);
        const subReach = armReach * (0.70 + rand() * 0.18);
        const subTuft = sculptTuftPad(
          subReach * 0.42,
          w.padHeight * 0.72,
          w.padWidth * 0.68,
          armDroop * 0.48,
          phase + 1.7,
        );
        subTuft.rotateZ(boughPitch - 0.08);
        subTuft.rotateY(-subAz);
        subTuft.translate(
          Math.cos(subAz) * subReach * 0.78,
          w.y - armDroop * 0.66,
          Math.sin(subAz) * subReach * 0.78,
        );
        parts.push(subTuft);
      }
    }
  });

  // Continuous connected tapered conical leader spire overlapping from y = 8.25m to y = 9.90m
  // (completely engulfs trunk top & bridging whorls at 8.85 / 9.30 — smooth pyramid silhouette, zero gap!)
  const spireBaseY = 8.25;
  const spireTopY = 9.90;
  const spireHeight = spireTopY - spireBaseY;
  const leaderSpire = new THREE.CylinderGeometry(0.026, 0.54, spireHeight, 9, 6);
  const spirePos = leaderSpire.attributes.position;
  for (let i = 0; i < spirePos.count; i++) {
    const px = spirePos.getX(i);
    const py = spirePos.getY(i);
    const pz = spirePos.getZ(i);
    const hT = THREE.MathUtils.clamp((py + spireHeight * 0.5) / spireHeight, 0, 1);
    const az = Math.atan2(pz, px);
    // Natural conical cedar taper with subtle evergreen bough undulation (no bottle-neck bulge)
    const organicWave =
      1.0 +
      (0.11 * Math.sin(az * 3.0 + hT * 4.2) + 0.06 * Math.sin(hT * Math.PI * 3.0)) *
        (1.0 - hT * 0.72);
    spirePos.setXYZ(
      i,
      px * organicWave,
      py + spireBaseY + spireHeight * 0.5,
      pz * organicWave,
    );
  }
  leaderSpire.computeVertexNormals();
  parts.push(leaderSpire);

  // Softly nestled overlapping evergreen needle collars hugging the leader spire
  const spireCollars: ReadonlyArray<readonly [number, number, number, number, number]> = [
    [0.02, 8.70, -0.02, 0.44, 0.34],
    [-0.02, 9.18, 0.02, 0.30, 0.30],
    [0.01, 9.56, -0.01, 0.17, 0.26],
  ];
  for (const [sx, sy, sz, sr, sh] of spireCollars) {
    const collar = new THREE.SphereGeometry(sr, 7, 5);
    collar.scale(1.0, sh / sr, 0.94);
    collar.rotateY(rand() * Math.PI * 2);
    collar.translate(sx, sy, sz);
    collar.computeVertexNormals();
    parts.push(collar);
  }

  const merged = mergeGeometries(parts);
  applyFoliageShadingAttributes(merged, 1.8, 10.2, 2.7, 0.48, 0.28);
  return merged;
}

/** Tapered Siberian cedar trunk extending all the way up to 9.75m inside the leader spire apex. */
function createCedarTrunkGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const trunkH = 9.75;
  const trunk = new THREE.CylinderGeometry(0.025, 0.36, trunkH, 8, 8);
  const pos = trunk.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i) + trunkH * 0.5;
    const pz = pos.getZ(i);
    const t = THREE.MathUtils.clamp(py / trunkH, 0, 1);

    // Subtle basal root flare near snowline + gentle natural wind bow returning cleanly to spire axis at top
    const flare = 1.0 + Math.pow(Math.max(0, 1.0 - t * 4.6), 2.2) * 0.42;
    const bendX = Math.sin(t * Math.PI) * 0.08;
    const bendZ = Math.sin(t * Math.PI) * 0.05;
    pos.setXYZ(i, px * flare + bendX, py, pz * flare + bendZ);
  }
  trunk.computeVertexNormals();
  parts.push(trunk);

  // Subtle lower deadwood branch stubs visible below lowest snow-laden boughs
  const stubs: ReadonlyArray<readonly [number, number, number]> = [
    [1.65, 0.8, 0.52],
    [1.92, 3.1, 0.46],
    [2.12, 5.2, 0.42],
  ];
  for (const [sy, saz, slen] of stubs) {
    const stub = new THREE.CylinderGeometry(0.018, 0.042, slen, 5, 1);
    stub.translate(0, slen * 0.5, 0);
    stub.rotateZ(-1.18);
    stub.rotateY(saz);
    stub.translate(0, sy, 0);
    stub.computeVertexNormals();
    parts.push(stub);
  }

  return mergeGeometries(parts);
}

/** Procedural dark furrowed Siberian pine/cedar bark texture (reddish-umber plates & charcoal fissures). */
function createCedarBarkTexture(): THREE.DataTexture {
  const w = 128;
  const h = 256;
  const data = new Uint8Array(w * h * 4);
  const rand = seededRandom(7331);

  // Precompute horizontal column ridge phases for continuous vertical bark furrows
  const colRidges = new Float32Array(w);
  for (let x = 0; x < w; x++) {
    const u = (x / w) * Math.PI * 2;
    colRidges[x] =
      Math.sin(u * 9.0) * 0.45 +
      Math.sin(u * 21.0 + 1.4) * 0.35 +
      Math.cos(u * 37.0 + 0.5) * 0.2;
  }

  for (let y = 0; y < h; y++) {
    const v = (y / h) * Math.PI * 2;
    const scaleBreak = Math.sin(v * 14.0) * 0.5 + 0.5;
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const warpX = (x + Math.round(Math.sin(v * 3.0) * 2.5) + w) % w;
      const furrow = colRidges[warpX] + (rand() - 0.5) * 0.32;
      const isFissure = furrow < -0.22;
      const plateWarmth = scaleBreak * 0.25 + (rand() - 0.5) * 0.14;

      // Deep charcoal fissure (#1E1510) vs weathered Siberian reddish-umber bark plate (#5A3B28)
      const baseR = isFissure ? 32 : 76 + plateWarmth * 34;
      const baseG = isFissure ? 22 : 52 + plateWarmth * 22;
      const baseB = isFissure ? 17 : 38 + plateWarmth * 14;

      data[idx] = Math.max(16, Math.min(255, Math.round(baseR)));
      data[idx + 1] = Math.max(12, Math.min(255, Math.round(baseG)));
      data[idx + 2] = Math.max(10, Math.min(255, Math.round(baseB)));
      data[idx + 3] = 255;
    }
  }

  const tex = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 4);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 16;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/** Multi-trunk silver birch skeleton (3 graceful leaning white trunks + fine secondary branches). */
function createMultiTrunkBirchSkeletonGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];

  const stems: ReadonlyArray<readonly [number, number, number, number, number]> = [
    [0.0, 0.0, 7.6, 0.06, 0.04],
    [0.24, 0.16, 6.7, -0.09, 0.07],
    [-0.20, 0.22, 6.0, 0.07, -0.08],
  ];

  stems.forEach(([ox, oz, h, leanX, leanZ], stemIdx) => {
    const cyl = new THREE.CylinderGeometry(0.036, 0.125, h, 6, 4);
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

    // Fine graceful secondary branches fanning out to carry the airy 26-cluster birch crown
    for (let b = 0; b < 4; b++) {
      const hFrac = 0.48 + b * 0.135;
      const branchLen = 1.65 - b * 0.16;
      const az = stemIdx * 2.1 + b * GOLDEN_ANGLE_RAD + 0.4;
      const tilt = 0.54 + (b % 2) * 0.18;

      const branch = new THREE.CylinderGeometry(0.012, 0.032, branchLen, 5, 1);
      branch.translate(0, branchLen * 0.5, 0);
      branch.rotateZ(tilt);
      branch.rotateY(az);

      const anchorCurve = hFrac * hFrac;
      branch.translate(
        ox + leanX * h * anchorCurve,
        h * hFrac,
        oz + leanZ * h * anchorCurve,
      );
      branch.computeVertexNormals();
      parts.push(branch);
    }
  });

  return mergeGeometries(parts);
}

/**
 * Airy botanical silver birch canopy sculpted from 26 smaller, softly flattened,
 * organically tilted foliage discs/ellipsoids (`r = 0.38..0.62m`) with per-cluster
 * multi-tone vertex colors & `aClusterSeed` for gentle wind flutter and rich autumn
 * gold/amber/russet variation (zero potato spheres, zero pixelated discard holes).
 */
function createBirchCanopyGeometry(): THREE.BufferGeometry {
  const rand = seededRandom(3407);
  // 26 curated airy foliage clusters distributed organically along the 3 leaning silver birch stems
  const clusters: ReadonlyArray<
    readonly [number, number, number, number, number, number, number]
  > = [
    // [x, y, z, radius, yFlatRatio, tiltX, tiltZ]
    // Upper graceful crown tips (y = 6.9..8.1m)
    [0.36, 8.05, 0.24, 0.42, 0.62, 0.18, -0.14],
    [-0.18, 7.82, 0.48, 0.45, 0.58, -0.22, 0.20],
    [0.78, 7.54, -0.14, 0.48, 0.56, 0.16, -0.28],
    [-0.64, 7.36, 0.18, 0.50, 0.60, -0.14, 0.26],
    [0.14, 7.42, -0.58, 0.46, 0.55, -0.25, -0.12],
    [0.52, 7.12, 0.72, 0.52, 0.58, 0.24, -0.18],
    // Mid-upper airy canopy spray (y = 5.8..6.95m)
    [-0.98, 6.72, 0.68, 0.54, 0.56, 0.20, 0.30],
    [1.18, 6.58, 0.32, 0.56, 0.54, 0.14, -0.32],
    [-0.36, 6.64, -0.96, 0.52, 0.58, -0.28, 0.15],
    [0.82, 6.45, -0.84, 0.54, 0.55, -0.24, -0.24],
    [0.08, 6.48, 1.08, 0.56, 0.58, 0.30, 0.08],
    [-1.24, 6.12, -0.28, 0.58, 0.55, -0.16, 0.34],
    [1.36, 5.96, -0.38, 0.54, 0.54, -0.18, -0.30],
    [-0.58, 6.08, 1.16, 0.52, 0.60, 0.28, 0.22],
    // Mid-lower weeping birch boughs (y = 4.7..5.8m)
    [0.92, 5.64, 1.12, 0.60, 0.52, 0.26, -0.26],
    [-1.48, 5.38, 0.42, 0.58, 0.54, 0.18, 0.35],
    [0.34, 5.42, -1.28, 0.56, 0.55, -0.32, -0.10],
    [-0.96, 5.26, -1.04, 0.54, 0.56, -0.26, 0.28],
    [1.56, 5.18, 0.48, 0.52, 0.52, 0.16, -0.36],
    [-0.22, 5.12, 1.46, 0.54, 0.56, 0.34, 0.10],
    [1.12, 4.92, -1.02, 0.56, 0.54, -0.24, -0.28],
    // Lower delicate sunlit skirt tufts (y = 3.8..4.75m)
    [-1.32, 4.46, -0.42, 0.48, 0.54, -0.14, 0.32],
    [1.24, 4.38, 0.88, 0.50, 0.52, 0.24, -0.30],
    [-0.78, 4.22, 1.08, 0.46, 0.56, 0.28, 0.22],
    [0.54, 4.14, -1.16, 0.44, 0.54, -0.28, -0.14],
    [-0.14, 3.88, -0.68, 0.39, 0.58, -0.20, 0.16],
  ];

  const parts: THREE.BufferGeometry[] = [];
  const perPartSeeds: number[] = [];
  const perPartVertCounts: number[] = [];

  for (let cIdx = 0; cIdx < clusters.length; cIdx++) {
    const [x, y, z, r, yFlat, tiltX, tiltZ] = clusters[cIdx]!;
    const sphere = new THREE.SphereGeometry(r, 8, 5);
    const pos = sphere.attributes.position;
    const phase = rand() * Math.PI * 2;
    const xStretch = 0.90 + rand() * 0.26;
    const zStretch = 0.88 + rand() * 0.24;

    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const az = Math.atan2(pz, px);
      // Soft multi-lobe botanical leaf-bunch contour (periodic around azimuth so mesh stays seamless)
      const organic =
        1.0 +
        0.14 * Math.sin(az * 3.0 + phase) +
        0.09 * Math.cos(az * 5.0 - phase * 0.7) +
        0.08 * Math.sin(py * 3.8 + phase);
      pos.setXYZ(
        i,
        px * xStretch * organic,
        py * yFlat * organic,
        pz * zStretch * organic,
      );
    }

    sphere.rotateX(tiltX);
    sphere.rotateZ(tiltZ);
    sphere.rotateY(rand() * Math.PI * 2);
    sphere.translate(x, y, z);
    sphere.computeVertexNormals();

    parts.push(sphere);
    // Deterministic well-distributed cluster tone seed in [0..1] for gold/amber/russet variation
    perPartSeeds.push(((cIdx * 0.61803398875 + rand() * 0.22) % 1 + 1) % 1);
    perPartVertCounts.push(pos.count);
  }

  const merged = mergeGeometries(parts);
  applyFoliageShadingAttributes(merged, 3.4, 8.4, 2.15, 0.58, 0.42);

  // Stamp per-cluster `aClusterSeed` and subtle per-cluster botanical luminance variation into vertex colors
  const totalVerts = merged.attributes.position.count;
  const clusterSeeds = new Float32Array(totalVerts);
  const colorAttr = merged.attributes.color as THREE.BufferAttribute;

  let offset = 0;
  for (let cIdx = 0; cIdx < perPartVertCounts.length; cIdx++) {
    const count = perPartVertCounts[cIdx]!;
    const seed = perPartSeeds[cIdx]!;
    // Subtle sunlit top vs warm amber-russet interior tonal modulation across the 26 clusters
    const lumMul = 0.88 + seed * 0.22;
    const warmR = 0.96 + seed * 0.10;
    const warmG = 0.94 + (1.0 - Math.abs(seed - 0.45)) * 0.10;
    const warmB = 0.88 + (1.0 - seed) * 0.12;

    for (let i = 0; i < count; i++) {
      const vi = offset + i;
      clusterSeeds[vi] = seed;
      colorAttr.setXYZ(
        vi,
        colorAttr.getX(vi) * lumMul * warmR,
        colorAttr.getY(vi) * lumMul * warmG,
        colorAttr.getZ(vi) * lumMul * warmB,
      );
    }
    offset += count;
  }

  colorAttr.needsUpdate = true;
  merged.setAttribute('aClusterSeed', new THREE.BufferAttribute(clusterSeeds, 1));
  return merged;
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
  tex.anisotropy = 16;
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
    // South Taiga Clearing Edge — Layer A: young & mid-scale forest-margin cedars (Z ∈ [8.2, 13.5], X ∈ [-28, +28])
    { x: -27.2, z: 9.6, scale: 0.96, rotY: 0.7, seed: 0.22 },
    { x: -19.8, z: 8.4, scale: 0.82, rotY: 2.3, seed: 0.48 },
    { x: -13.2, z: 10.6, scale: 0.98, rotY: 4.1, seed: 0.67 },
    { x: -5.4, z: 11.4, scale: 0.86, rotY: 1.5, seed: 0.31 },
    { x: 0.9, z: 10.8, scale: 0.79, rotY: 3.8, seed: 0.59 },
    { x: 7.2, z: 10.4, scale: 0.94, rotY: 5.2, seed: 0.16 },
    { x: 13.4, z: 8.6, scale: 0.84, rotY: 0.9, seed: 0.74 },
    { x: 20.8, z: 10.2, scale: 1.02, rotY: 2.8, seed: 0.43 },
    { x: 27.6, z: 9.4, scale: 0.95, rotY: 4.6, seed: 0.85 },

    // South Taiga Clearing — Layer B: mature mid-story cedar groves (Z ∈ [15.0, 20.5], X ∈ [-26, +26])
    { x: -24.6, z: 15.8, scale: 1.24, rotY: 3.2, seed: 0.39 },
    { x: -16.2, z: 16.4, scale: 1.18, rotY: 1.1, seed: 0.81 },
    { x: -10.4, z: 18.2, scale: 1.28, rotY: 4.7, seed: 0.25 },
    { x: -3.2, z: 17.4, scale: 1.16, rotY: 2.0, seed: 0.62 },
    { x: 2.8, z: 16.2, scale: 1.26, rotY: 5.6, seed: 0.18 },
    { x: 10.2, z: 17.6, scale: 1.32, rotY: 0.4, seed: 0.91 },
    { x: 16.8, z: 15.4, scale: 1.15, rotY: 3.5, seed: 0.47 },
    { x: 23.8, z: 16.8, scale: 1.29, rotY: 1.9, seed: 0.69 },

    // South Taiga Clearing — Layer C: century-old towering Siberian cedars (Z ∈ [23.0, 33.4], X ∈ [-27, +25])
    { x: -26.4, z: 24.5, scale: 1.44, rotY: 2.5, seed: 0.54 },
    { x: -17.6, z: 23.8, scale: 1.38, rotY: 5.0, seed: 0.33 },
    { x: -9.8, z: 24.2, scale: 1.46, rotY: 1.3, seed: 0.76 },
    { x: -2.4, z: 23.4, scale: 1.36, rotY: 3.9, seed: 0.12 },
    { x: 4.8, z: 24.6, scale: 1.48, rotY: 0.8, seed: 0.65 },
    { x: 12.6, z: 23.2, scale: 1.40, rotY: 4.3, seed: 0.29 },
    { x: 21.4, z: 25.0, scale: 1.45, rotY: 2.1, seed: 0.87 },
    { x: -8.6, z: 31.2, scale: 1.42, rotY: 0.4, seed: 0.14 },
    { x: 0.7, z: 33.4, scale: 1.56, rotY: 1.9, seed: 0.52 },
    { x: 9.4, z: 30.8, scale: 1.38, rotY: 3.7, seed: 0.83 },

    // Hero Plot divider & perimeter evergreens on North side (between/beside Plots 1, 2, 3)
    { x: -32.2, z: -10.5, scale: 1.18, rotY: 1.1, seed: 0.21 },
    { x: -33.5, z: -20.5, scale: 1.32, rotY: 2.4, seed: 0.64 },
    { x: -11.6, z: -23.8, scale: 1.14, rotY: 0.8, seed: 0.37 },
    { x: 10.9, z: -24.2, scale: 1.22, rotY: 4.1, seed: 0.71 },
    { x: 35.4, z: -12.0, scale: 1.28, rotY: 2.9, seed: 0.45 },
    { x: 35.8, z: -23.0, scale: 1.36, rotY: 5.2, seed: 0.88 },
  ];

  // Dense Siberian taiga backdrop behind showcase houses (North Z = -28..-46) & South woods (Z = +26..+47)
  for (let i = 0; i < 82; i++) {
    const side = i < 46 ? -1 : 1;
    const x = (rand() - 0.5) * 108;
    const z =
      side < 0
        ? -27.8 - rand() * 19.5
        : 26.5 + rand() * 20.5;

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

  // Graceful multi-trunk silver birches accenting plot borders, street bollard pools & south clearing margin
  const birches: TreePlacement[] = [
    // Plot #3 (Junko) architecturally up-lit birches (matching StreetEnvironment uplights!)
    { x: 11.7, z: -7.2, scale: 1.04, rotY: 0.6, seed: 0.18 },
    { x: 33.4, z: -8.4, scale: 1.12, rotY: 2.3, seed: 0.77 },
    // Plot #1 & Plot #2 border birches
    { x: -11.6, z: -7.8, scale: 0.98, rotY: 1.4, seed: 0.34 },
    { x: -31.6, z: -6.8, scale: 1.06, rotY: 3.9, seed: 0.61 },
    { x: 10.6, z: -15.4, scale: 0.94, rotY: 5.1, seed: 0.49 },
    // South forest edge birches illuminated by 2700K street bollards (Z ≈ 7.6..11.5, X ∈ [-26, +26])
    { x: -24.4, z: 7.9, scale: 1.04, rotY: 1.2, seed: 0.19 },
    { x: -16.8, z: 9.4, scale: 1.10, rotY: 3.5, seed: 0.41 },
    { x: -9.8, z: 7.6, scale: 0.98, rotY: 0.8, seed: 0.27 },
    { x: -2.8, z: 9.8, scale: 1.08, rotY: 2.6, seed: 0.63 },
    { x: 4.4, z: 8.1, scale: 1.02, rotY: 4.9, seed: 0.36 },
    { x: 9.9, z: 7.7, scale: 1.06, rotY: 1.7, seed: 0.79 },
    { x: 16.4, z: 9.2, scale: 1.12, rotY: 4.2, seed: 0.86 },
    { x: 24.2, z: 8.0, scale: 1.03, rotY: 5.5, seed: 0.51 },
    // Deeper south-edge multi-trunk birch accents nestled among cedars
    { x: -20.2, z: 16.8, scale: 1.15, rotY: 2.7, seed: 0.55 },
    { x: -6.4, z: 15.2, scale: 1.06, rotY: 0.5, seed: 0.14 },
    { x: 6.8, z: 14.6, scale: 1.11, rotY: 3.1, seed: 0.72 },
    { x: 19.6, z: 17.8, scale: 1.10, rotY: 1.8, seed: 0.92 },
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

/** Curated Nordic Siberian conifer needle color variations applied per-instance. */
const CEDAR_INSTANCE_PALETTE = [
  '#233329',
  '#1C2B23',
  '#283A2C',
  '#1F2D27',
  '#263529',
] as const;

const streetPivots = STREET_PLOTS.slice(0, 3).map(({ position }) => new THREE.Vector3(position[0], 2.5, position[2]));

// The first count entries in each instanced buffer are visible to the eye.
// Keep culled trees at the end so sunlight still casts their full shadows.
function prepareForest(
  trees: readonly TreePlacement[], trunk: THREE.InstancedMesh, crown: THREE.InstancedMesh,
  cedar: boolean,
) {
  const opacity = new THREE.InstancedBufferAttribute(new Float32Array(trees.length), 1);
  const seeds = crown.geometry.getAttribute('aTreeSeed');
  trunk.geometry.setAttribute('aTreeOpacity', opacity);
  crown.geometry.setAttribute('aTreeOpacity', opacity);
  const dummy = new THREE.Object3D();
  const records = trees.map((tree, i) => {
    const { x, z, seed, rotY, scale } = tree;
    dummy.position.set(x, 0, z);
    dummy.rotation.set(0, rotY, 0);
    if (cedar) dummy.scale.set(
      scale * (0.94 + seed * 0.12), scale * (0.94 + seed * 0.18), scale * (1.06 - seed * 0.12),
    );
    else dummy.scale.setScalar(scale);
    dummy.updateMatrix();
    const height = (cedar ? 10 : 9) * dummy.scale.y;
    const radius = (cedar ? 3.6 : 3.2) * scale;
    const center = new THREE.Vector3(x, height / 2, z);
    const sphere = new THREE.Sphere(center, Math.hypot(height / 2, radius));
    const color = new THREE.Color(CEDAR_INSTANCE_PALETTE[i % CEDAR_INSTANCE_PALETTE.length]);
    color.offsetHSL((seed - 0.5) * 0.025, (seed - 0.5) * 0.06, (seed - 0.5) * 0.04);
    return { tree, height, radius, sphere, matrix: dummy.matrix.clone(), color, alpha: 1, distance: 0 };
  });
  let count = 0;
  for (const mesh of [trunk, crown]) {
    mesh.onBeforeShadow = () => { mesh.count = trees.length; };
    mesh.onAfterShadow = () => { mesh.count = count; };
  }
  return (frustum: THREE.Frustum, eye: THREE.Vector3, pivot: THREE.Vector3, radius: number, street: boolean) => {
    for (const entry of records) {
      const { x, z } = entry.tree;
      entry.alpha = frustum.intersectsSphere(entry.sphere)
        ? treeOpacity(x, z, entry.radius, entry.height, eye, pivot, radius) : 0;
      if (street) {
        for (const plot of streetPivots) {
          if (!entry.alpha) break;
          entry.alpha = Math.min(entry.alpha, treeOpacity(x, z, entry.radius, entry.height, eye, plot, 7.8));
        }
      }
      entry.distance = entry.sphere.center.distanceToSquared(eye);
    }
    // Back to front for blending. Fully hidden instances remain shadow casters.
    records.sort((a, b) => Number(b.alpha > 0) - Number(a.alpha > 0) || b.distance - a.distance);
    count = 0;
    for (let i = 0; i < records.length; i++) {
      const { matrix, color, alpha, tree } = records[i];
      if (alpha > 0) count++;
      trunk.setMatrixAt(i, matrix);
      crown.setMatrixAt(i, matrix);
      if (cedar) crown.setColorAt(i, color);
      if (seeds) seeds.setX(i, tree.seed);
      opacity.setX(i, alpha);
    }
    for (const mesh of [trunk, crown]) {
      mesh.count = count;
      mesh.instanceMatrix.needsUpdate = true;
    }
    if (crown.instanceColor) crown.instanceColor.needsUpdate = true;
    if (seeds) seeds.needsUpdate = true;
    opacity.needsUpdate = true;
  };
}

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
      seeds[i] = birches[i]!.seed;
    }
    g.setAttribute('aTreeSeed', new THREE.InstancedBufferAttribute(seeds, 1));
    return g;
  }, [birches]);

  const cedarBarkTex = useMemo(() => createCedarBarkTexture(), []);
  const birchBarkTex = useMemo(() => createBirchBarkTexture(), []);

  const cedarCrownMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#FFFFFF'), // modulated per-instance by CEDAR_INSTANCE_PALETTE + crown vertex AO
      vertexColors: true,
      roughness: 0.84,
      metalness: 0.02,
      flatShading: false,
    });
    patchSeasonalMaterial(mat, {
      allowSnow: true,
      snowStrength: 0.58,
      allowWetness: true,
    });
    return patchCameraTreeOcclusion(mat);
  }, []);

  const cedarTrunkMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#8E7B6E'),
      map: cedarBarkTex,
      roughness: 0.92,
      metalness: 0.0,
    });
    patchSeasonalMaterial(mat, {
      allowSnow: true,
      snowStrength: 0.24,
      allowWetness: true,
    });
    return patchCameraTreeOcclusion(mat);
  }, [cedarBarkTex]);

  const birchTrunkMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#ECEAE4'),
      map: birchBarkTex,
      roughness: 0.72,
      metalness: 0.0,
    });
    patchSeasonalMaterial(mat, {
      allowSnow: true,
      snowStrength: 0.34,
      allowWetness: true,
    });
    return patchCameraTreeOcclusion(mat);
  }, [birchBarkTex]);

  const birchCanopyMat = useMemo(() => {
    const mat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#FFFFFF'),
      vertexColors: true,
      roughness: 0.74,
      metalness: 0.0,
    });

    mat.customProgramCacheKey = () => 'kedr-seasonal-birch-canopy-v3';
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uLeafDensity = GlobalSeasonalUniforms.uLeafDensity;
      shader.uniforms.uFoliageWarmth = GlobalSeasonalUniforms.uFoliageWarmth;
      shader.uniforms.uTime = GlobalSeasonalUniforms.uTime;

      shader.vertexShader = /* glsl */ `
        attribute float aTreeSeed;
        attribute float aClusterSeed;
        uniform float uLeafDensity;
        uniform float uTime;
        varying float vBirchSeed;
        varying float vClusterSeed;
        varying vec3 vLocalCrownPos;
      \n${shader.vertexShader}`.replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
        vBirchSeed = aTreeSeed;
        vClusterSeed = aClusterSeed;
        vLocalCrownPos = position;

        // Smoothly bud/retract airy clusters in spring/winter; cleanly collapse to 0 in deep winter
        // (zero fragment discard, zero pixelated black squares!)
        if ( uLeafDensity < 0.04 ) {
          transformed *= 0.0;
        } else {
          vec3 crownPivot = vec3( 0.0, 5.7, 0.0 );
          float clusterDelay = ( aClusterSeed - 0.5 ) * 0.16;
          float budScale = smoothstep( 0.04, 0.62, clamp( uLeafDensity + clusterDelay, 0.0, 1.0 ) );
          transformed = crownPivot + ( transformed - crownPivot ) * budScale;

          // Organic airy birch leaf flutter — individual cluster phase + height-weighted breeze
          float flutterPhase = uTime * 1.45 + aTreeSeed * 19.0 + aClusterSeed * 11.3;
          float swayAmt = smoothstep( 3.0, 8.0, transformed.y ) * 0.095 * budScale;
          transformed.x += sin( flutterPhase + transformed.y * 0.55 ) * swayAmt;
          transformed.y += sin( flutterPhase * 1.6 + aClusterSeed * 6.28 ) * swayAmt * 0.28;
          transformed.z += cos( flutterPhase * 0.86 + aTreeSeed * 13.0 ) * swayAmt * 0.72;
        }
        `,
      );

      shader.fragmentShader = /* glsl */ `
        uniform float uFoliageWarmth;
        varying float vBirchSeed;
        varying float vClusterSeed;
        varying vec3 vLocalCrownPos;
      \n${shader.fragmentShader}`.replace(
        '#include <color_fragment>',
        /* glsl */ `#include <color_fragment>
        // Smooth continuous organic leaf-dapple modulation (no blocky voxel floor/discard!)
        float dapple = 0.5 + 0.5 * (
          sin( vLocalCrownPos.x * 5.2 + vClusterSeed * 14.0 ) *
          cos( vLocalCrownPos.z * 4.8 + vBirchSeed * 11.0 ) * 0.6 +
          sin( vLocalCrownPos.y * 6.4 + vClusterSeed * 9.0 ) * 0.4
        );
        float toneSeed = fract( vClusterSeed * 0.78 + vBirchSeed * 0.37 );

        // Spring tender birch green -> Summer rich Nordic green -> Autumn multi-tone gold/amber/russet
        vec3 springCol = mix( vec3( 0.36, 0.60, 0.25 ), vec3( 0.56, 0.76, 0.35 ), toneSeed );
        vec3 summerCol = mix( vec3( 0.21, 0.44, 0.19 ), vec3( 0.36, 0.58, 0.26 ), toneSeed );

        // Rich 4-stop autumn Siberian birch palette: lemon-gold -> birch gold -> deep amber -> russet copper
        vec3 autumnGoldLight = vec3( 0.96, 0.79, 0.28 );
        vec3 autumnGoldRich = vec3( 0.91, 0.64, 0.18 );
        vec3 autumnAmber = vec3( 0.84, 0.46, 0.15 );
        vec3 autumnRusset = vec3( 0.72, 0.31, 0.12 );

        vec3 autumnCol = toneSeed < 0.35
          ? mix( autumnGoldLight, autumnGoldRich, toneSeed / 0.35 )
          : toneSeed < 0.72
            ? mix( autumnGoldRich, autumnAmber, ( toneSeed - 0.35 ) / 0.37 )
            : mix( autumnAmber, autumnRusset, ( toneSeed - 0.72 ) / 0.28 );

        float summerMix = clamp( uFoliageWarmth * 4.0, 0.0, 1.0 );
        float autumnMix = smoothstep( 0.24, 0.95, uFoliageWarmth );
        vec3 seasonalCol = mix( springCol, summerCol, summerMix );
        seasonalCol = mix( seasonalCol, autumnCol, autumnMix );

        // Multiply into diffuseColor.rgb (preserves smooth crown AO + per-cluster vertex color variation)
        diffuseColor.rgb *= seasonalCol * ( 0.88 + 0.22 * dapple );
        `,
      );
    };

    return patchCameraTreeOcclusion(mat);
  }, []);

  const forest = useRef<ReturnType<typeof prepareForest>[]>([]);
  const view = useMemo(() => ({
    pivot: new THREE.Vector3(), frustum: new THREE.Frustum(), projection: new THREE.Matrix4(),
    previous: new THREE.Matrix4(), radius: 0,
  }), []);
  useLayoutEffect(() => {
    forest.current = [
      prepareForest(cedars, cedarTrunkRef.current!, cedarCrownRef.current!, true),
      prepareForest(birches, birchTrunkRef.current!, birchCanopyRef.current!, false),
    ];
    view.radius = 0;
  }, [cedars, birches, view]);

  useFrame(({ camera, controls }) => {
    camera.updateMatrixWorld();
    view.projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const orbit = controls as CameraControlsImpl | null;
    if (!orbit) return;
    orbit.getTarget(view.pivot, false);
    const distance = camera.position.distanceTo(view.pivot);
    const street = useSceneStore.getState().mode === 'STREET_OVERVIEW';
    const radius = street ? 9 : THREE.MathUtils.clamp(distance * 0.33, 7.7, 12);
    if (view.radius === radius && view.projection.equals(view.previous)) return;
    view.previous.copy(view.projection);
    view.radius = radius;
    view.frustum.setFromProjectionMatrix(view.projection);
    for (const update of forest.current) update(view.frustum, camera.position, view.pivot, radius, street);
  });

  useEffect(() => {
    return () => {
      cedarCrownGeo.dispose();
      cedarTrunkGeo.dispose();
      birchTrunkGeo.dispose();
      birchCanopyGeo.dispose();
      cedarBarkTex.dispose();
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
    cedarBarkTex,
    cedarCrownMat,
    cedarTrunkMat,
    birchBarkTex,
    birchTrunkMat,
    birchCanopyMat,
  ]);

  return (
    <group name="kedr-seasonal-foliage">
      {/* Mature Siberian Cedars & Taiga Pines (2 draw calls total; frustumCulled=false prevents origin-sphere popping) */}
      <instancedMesh
        ref={cedarTrunkRef}
        args={[cedarTrunkGeo, cedarTrunkMat, cedars.length]}
        renderOrder={3}
        frustumCulled={false}
        castShadow
        receiveShadow
      />
      <instancedMesh
        ref={cedarCrownRef}
        args={[cedarCrownGeo, cedarCrownMat, cedars.length]}
        renderOrder={3}
        frustumCulled={false}
        castShadow
        receiveShadow
      />

      {/* Multi-Trunk Silver Birches with 4-Season Crown Shader (2 draw calls total) */}
      <instancedMesh
        ref={birchTrunkRef}
        args={[birchTrunkGeo, birchTrunkMat, birches.length]}
        renderOrder={3}
        frustumCulled={false}
        castShadow
        receiveShadow
      />
      <instancedMesh
        ref={birchCanopyRef}
        args={[birchCanopyGeo, birchCanopyMat, birches.length]}
        renderOrder={3}
        frustumCulled={false}
        castShadow
        receiveShadow
      />
    </group>
  );
}
