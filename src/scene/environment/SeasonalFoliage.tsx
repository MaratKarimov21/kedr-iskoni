import { useFrame } from '@react-three/fiber';
import { damp, damp3 } from 'maath/easing';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import {
  GlobalCameraOcclusionUniforms,
  GlobalSeasonalUniforms,
  patchCameraTreeOcclusion,
  patchSeasonalMaterial,
} from '../../engine/materials';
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
    { y: 7.62, reach: 0.94, arms: 4, padWidth: 0.50, padHeight: 0.32, droop: 0.13, addSubTufts: false },
    { y: 8.38, reach: 0.64, arms: 4, padWidth: 0.42, padHeight: 0.29, droop: 0.08, addSubTufts: false },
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

    // Smooth shaded inner-core evergreen hub around trunk
    const core = new THREE.SphereGeometry(w.reach * 0.44, 7, 4);
    core.scale(1.0, 0.56, 1.0);
    core.rotateY(baseAz);
    core.translate((rand() - 0.5) * 0.12, w.y + 0.10, (rand() - 0.5) * 0.12);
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

  // Windswept organic spire leader crown (3 smooth tapered needle tufts at top)
  const spireClusters: ReadonlyArray<readonly [number, number, number, number, number]> = [
    [0.06, 8.95, -0.04, 0.52, 0.72],
    [-0.08, 9.48, 0.06, 0.36, 0.62],
    [0.03, 9.95, -0.02, 0.21, 0.50],
  ];
  for (const [sx, sy, sz, sr, sh] of spireClusters) {
    const tip = new THREE.SphereGeometry(sr, 7, 5);
    tip.scale(1.0, sh / sr, 0.92);
    tip.rotateY(rand() * Math.PI * 2);
    tip.translate(sx, sy, sz);
    tip.computeVertexNormals();
    parts.push(tip);
  }

  const merged = mergeGeometries(parts);
  applyFoliageShadingAttributes(merged, 1.8, 10.2, 2.7, 0.48, 0.28);
  return merged;
}

/** Tapered Siberian cedar trunk with basal root flare, organic subtle sway, and lower branch stubs. */
function createCedarTrunkGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const trunkH = 7.4;
  const trunk = new THREE.CylinderGeometry(0.10, 0.36, trunkH, 8, 5);
  const pos = trunk.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const px = pos.getX(i);
    const py = pos.getY(i) + trunkH * 0.5;
    const pz = pos.getZ(i);
    const t = THREE.MathUtils.clamp(py / trunkH, 0, 1);

    // Subtle basal root flare near snowline + gentle natural wind bow
    const flare = 1.0 + Math.pow(Math.max(0, 1.0 - t * 4.2), 2.2) * 0.42;
    const bendX = Math.sin(t * Math.PI) * 0.09;
    const bendZ = Math.sin(t * Math.PI * 0.8) * 0.06;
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
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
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

  return mergeGeometries(parts);
}

/** Airy 9-cluster asymmetric birch leaf canopy with smooth indexed lobes, transferred normals & AO. */
function createBirchCanopyGeometry(): THREE.BufferGeometry {
  const rand = seededRandom(3407);
  const lobes: ReadonlyArray<readonly [number, number, number, number, number]> = [
    [0.12, 6.45, 0.08, 1.24, 1.26],
    [1.02, 5.55, 0.62, 1.05, 1.15],
    [-0.92, 5.25, 0.52, 1.02, 1.12],
    [0.44, 4.75, -0.88, 0.96, 1.08],
    [-0.52, 6.95, -0.28, 0.92, 1.24],
    [0.68, 6.85, -0.45, 0.86, 1.18],
    [-1.12, 4.25, -0.24, 0.82, 1.02],
    [0.95, 4.35, -0.32, 0.84, 1.04],
    [0.05, 7.65, 0.18, 0.72, 1.15],
  ];

  const parts: THREE.BufferGeometry[] = [];
  for (const [x, y, z, r, yScale] of lobes) {
    const sphere = new THREE.SphereGeometry(r, 9, 6);
    const pos = sphere.attributes.position;
    const phase = rand() * Math.PI * 2;
    for (let i = 0; i < pos.count; i++) {
      const px = pos.getX(i);
      const py = pos.getY(i);
      const pz = pos.getZ(i);
      const az = Math.atan2(pz, px);
      const organic = 1.0 + 0.11 * Math.sin(az * 3.0 + phase) + 0.08 * Math.cos(py * 2.5 + phase);
      pos.setXYZ(i, px * organic, py * yScale * organic, pz * organic);
    }
    sphere.computeVertexNormals();
    sphere.translate(x, y, z);
    parts.push(sphere);
  }
  const merged = mergeGeometries(parts);
  applyFoliageShadingAttributes(merged, 3.4, 8.6, 2.25, 0.62, 0.45);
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

/** Curated Nordic Siberian conifer needle color variations applied per-instance. */
const CEDAR_INSTANCE_PALETTE = [
  '#233329',
  '#1C2B23',
  '#283A2C',
  '#1F2D27',
  '#263529',
] as const;

/**
 * Instanced sculpted Siberian cedars/pines (8 golden-angle drooping bough whorls,
 * furrowed bark, vertex AO, and per-instance color variation) and multi-trunk silver
 * birches with GPU 4×4 Bayer camera-sightline & proximity dissolve so orbiting around
 * any house is always 100% unobstructed.
 */
export function SeasonalFoliage() {
  const cedarCrownRef = useRef<THREE.InstancedMesh>(null);
  const cedarTrunkRef = useRef<THREE.InstancedMesh>(null);
  const birchTrunkRef = useRef<THREE.InstancedMesh>(null);
  const birchCanopyRef = useRef<THREE.InstancedMesh>(null);
  const targetFocusVecRef = useRef(new THREE.Vector3(0, 2.5, -15.5));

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
      snowStrength: 0.78,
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
      roughness: 0.78,
      metalness: 0.0,
      alphaTest: 0.35,
    });

    mat.customProgramCacheKey = () => 'kedr-seasonal-birch-canopy-v2';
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

        // Multiply into diffuseColor.rgb (which already carries crown vertex-AO from #include <color_fragment>)
        diffuseColor.rgb *= seasonalCol * ( 0.86 + 0.26 * leafHash );
        `,
      );
    };

    return patchCameraTreeOcclusion(mat);
  }, []);

  // Drive GPU camera-occlusion uniforms every frame with zero React renders & zero CPU tree loops
  useFrame(({ camera }, delta) => {
    const dt = Math.min(Math.max(delta, 0), 0.1);
    const state = useSceneStore.getState();

    GlobalCameraOcclusionUniforms.uCamPos.value.copy(camera.position);

    let targetActive = 0.0;
    const focusVec = targetFocusVecRef.current;

    if (
      state.mode === 'HOUSE_EXTERIOR' ||
      state.mode === 'HOUSE_FLOORPLAN_F1' ||
      state.mode === 'HOUSE_FLOORPLAN_F2'
    ) {
      const plot =
        STREET_PLOTS.find((p) => p.houseId === state.selectedHouseId) ?? STREET_PLOTS[1]!;
      focusVec.set(plot.position[0], 2.4, plot.position[2]);
      targetActive = 1.0;
    } else if (
      state.mode === 'CUSTOM_PLOT_BUILDER' ||
      state.mode === 'CUSTOM_PLOT_FLOORPLAN_F1' ||
      state.mode === 'CUSTOM_PLOT_FLOORPLAN_F2'
    ) {
      const plot4 = STREET_PLOTS[3]!;
      focusVec.set(plot4.position[0], 2.4, plot4.position[2]);
      targetActive = 1.0;
    }

    damp3(GlobalCameraOcclusionUniforms.uFocusPos.value, focusVec, 0.16, dt);
    damp(GlobalCameraOcclusionUniforms.uFocusActive, 'value', targetActive, 0.18, dt);
  });

  // Populate instance transform matrices & per-instance organic foliage colors once at mount
  useEffect(() => {
    const dummy = new THREE.Object3D();
    const color = new THREE.Color();

    if (cedarCrownRef.current && cedarTrunkRef.current) {
      for (let i = 0; i < cedars.length; i++) {
        const t = cedars[i]!;
        dummy.position.set(t.x, 0, t.z);
        dummy.rotation.set(0, t.rotY, 0);
        dummy.scale.set(
          t.scale * (0.94 + t.seed * 0.12),
          t.scale * (0.94 + t.seed * 0.18),
          t.scale * (0.94 + (1 - t.seed) * 0.12),
        );
        dummy.updateMatrix();
        cedarCrownRef.current.setMatrixAt(i, dummy.matrix);
        cedarTrunkRef.current.setMatrixAt(i, dummy.matrix);

        const hex = CEDAR_INSTANCE_PALETTE[i % CEDAR_INSTANCE_PALETTE.length]!;
        color.set(hex);
        // Subtle per-tree luminance & warm-pine tint jitter
        color.offsetHSL((t.seed - 0.5) * 0.025, (t.seed - 0.5) * 0.06, (t.seed - 0.5) * 0.04);
        cedarCrownRef.current.setColorAt(i, color);
      }
      cedarCrownRef.current.instanceMatrix.needsUpdate = true;
      cedarTrunkRef.current.instanceMatrix.needsUpdate = true;
      if (cedarCrownRef.current.instanceColor) {
        cedarCrownRef.current.instanceColor.needsUpdate = true;
      }
    }

    if (birchTrunkRef.current && birchCanopyRef.current) {
      for (let i = 0; i < birches.length; i++) {
        const b = birches[i]!;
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
        frustumCulled={false}
        castShadow
        receiveShadow
      />
      <instancedMesh
        ref={cedarCrownRef}
        args={[cedarCrownGeo, cedarCrownMat, cedars.length]}
        frustumCulled={false}
        castShadow
        receiveShadow
      />

      {/* Multi-Trunk Silver Birches with 4-Season Crown Shader (2 draw calls total) */}
      <instancedMesh
        ref={birchTrunkRef}
        args={[birchTrunkGeo, birchTrunkMat, birches.length]}
        frustumCulled={false}
        castShadow
        receiveShadow
      />
      <instancedMesh
        ref={birchCanopyRef}
        args={[birchCanopyGeo, birchCanopyMat, birches.length]}
        frustumCulled={false}
        castShadow
        receiveShadow
      />
    </group>
  );
}
