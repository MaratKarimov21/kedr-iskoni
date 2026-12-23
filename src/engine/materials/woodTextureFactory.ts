import * as THREE from 'three';
import type { RoofMaterialId, WoodSpecies } from '../../contracts';

/** Complete procedural PBR texture bundle for a timber species (facade + end-grain). */
export interface WoodPbrTextureSet {
  readonly species: WoodSpecies;
  readonly map: THREE.Texture;
  readonly normalMap: THREE.Texture;
  readonly bumpMap: THREE.Texture;
  readonly roughnessMap: THREE.Texture;
  readonly endGrainMap: THREE.Texture;
  readonly endGrainNormalMap: THREE.Texture;
  readonly endGrainRoughnessMap: THREE.Texture;
}

/** Procedural PBR surface bundle for architectural secondary materials (roofing, stone, floors, road). */
export interface SurfacePbrTextureSet {
  readonly map: THREE.Texture;
  readonly normalMap: THREE.Texture;
  readonly roughnessMap: THREE.Texture;
}

interface SpeciesProfile {
  readonly baseR: number;
  readonly baseG: number;
  readonly baseB: number;
  readonly lateR: number;
  readonly lateG: number;
  readonly lateB: number;
  readonly ringFreq: number;
  readonly archWarp: number;
  readonly fiberStrength: number;
  readonly knotChance: number;
  readonly staveCount: number;
  readonly minRoughness: number;
  readonly maxRoughness: number;
}

const SPECIES_PROFILES: Readonly<Record<WoodSpecies, SpeciesProfile>> = {
  pine: {
    baseR: 236,
    baseG: 215,
    baseB: 184,
    lateR: 184,
    lateG: 144,
    lateB: 98,
    ringFreq: 11.0,
    archWarp: 2.35,
    fiberStrength: 0.14,
    knotChance: 0.55,
    staveCount: 4,
    minRoughness: 0.36,
    maxRoughness: 0.60,
  },
  spruce: {
    baseR: 244,
    baseG: 232,
    baseB: 210,
    lateR: 207,
    lateG: 181,
    lateB: 143,
    ringFreq: 15.0,
    archWarp: 1.45,
    fiberStrength: 0.10,
    knotChance: 0.25,
    staveCount: 5,
    minRoughness: 0.34,
    maxRoughness: 0.54,
  },
  cedar: {
    baseR: 234,
    baseG: 199,
    baseB: 166,
    lateR: 171,
    lateG: 116,
    lateB: 77,
    ringFreq: 9.0,
    archWarp: 2.85,
    fiberStrength: 0.16,
    knotChance: 0.68,
    staveCount: 4,
    minRoughness: 0.33,
    maxRoughness: 0.56,
  },
};

const woodTextureCache = new Map<WoodSpecies, WoodPbrTextureSet>();
const roofTextureCache = new Map<RoofMaterialId, SurfacePbrTextureSet>();
let plinthStoneCache: SurfacePbrTextureSet | null = null;
let cobblestoneCache: SurfacePbrTextureSet | null = null;
let oakFloorCache: SurfacePbrTextureSet | null = null;
let tileFloorCache: SurfacePbrTextureSet | null = null;
let larchDeckCache: SurfacePbrTextureSet | null = null;
let terrainGroundCache: SurfacePbrTextureSet | null = null;

type Canvas2DContextLike = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

interface CanvasSurfaceHandle {
  readonly canvas: HTMLCanvasElement | OffscreenCanvas;
  readonly ctx: Canvas2DContextLike;
}

/**
 * Attempts to allocate an `OffscreenCanvas` or `HTMLCanvasElement` 2D context.
 * Returns `null` in Node / headless Vitest (`jsdom` without native `canvas`),
 * enabling an instant `THREE.DataTexture` fallback.
 */
function tryCreateCanvas2D(width: number, height: number): CanvasSurfaceHandle | null {
  try {
    if (typeof OffscreenCanvas !== 'undefined') {
      const offscreen = new OffscreenCanvas(width, height);
      const ctx = offscreen.getContext('2d');
      if (ctx && typeof ctx.createImageData === 'function') {
        return { canvas: offscreen, ctx };
      }
    }
  } catch {
    // Fall through to HTMLCanvasElement or DataTexture
  }

  try {
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const el = document.createElement('canvas');
      el.width = width;
      el.height = height;
      const ctx = el.getContext('2d');
      if (ctx && typeof ctx.createImageData === 'function') {
        return { canvas: el, ctx };
      }
    }
  } catch {
    // Headless fallback
  }

  return null;
}

/** Wraps an RGBA byte buffer into a `CanvasTexture` (browser) or `DataTexture` (headless Vitest/Node). */
function createTextureFromRgbaBuffer(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  isSrgb: boolean,
  repeatX = 1,
  repeatY = 1,
): THREE.Texture {
  const surface = tryCreateCanvas2D(width, height);
  let texture: THREE.Texture;

  if (surface) {
    const imgData = surface.ctx.createImageData(width, height);
    imgData.data.set(rgba);
    surface.ctx.putImageData(imgData, 0, 0);
    texture = new THREE.CanvasTexture(surface.canvas as unknown as HTMLCanvasElement);
  } else {
    const rawBytes = new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength);
    const dataTex = new THREE.DataTexture(rawBytes, width, height, THREE.RGBAFormat);
    dataTex.flipY = true;
    texture = dataTex;
  }

  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 16;
  texture.colorSpace = isSrgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** Deterministic integer hash on a periodic 2D lattice `(x mod periodX, y mod periodY)`. */
function periodicHash2D(ix: number, iy: number, periodX: number, periodY: number, seed: number): number {
  const wx = ((ix % periodX) + periodX) % periodX;
  const wy = ((iy % periodY) + periodY) % periodY;
  let h = (wx * 374761393 + wy * 668265263 + seed * 1442695041) | 0;
  h = ((h ^ (h >>> 13)) * 1274126177) | 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}

/** Precomputes a tileable 2D value-noise grid evaluated at `size × size` resolution for fast PBR synthesis. */
function buildPeriodicNoiseField(
  size: number,
  gridCellsX: number,
  gridCellsY: number,
  seed: number,
): Float32Array {
  const out = new Float32Array(size * size);
  const invSize = 1 / size;

  for (let y = 0; y < size; y++) {
    const fy = y * invSize * gridCellsY;
    const iy0 = Math.floor(fy);
    const ty = fy - iy0;
    const sy = ty * ty * (3 - 2 * ty);
    const rowOffset = y * size;

    for (let x = 0; x < size; x++) {
      const fx = x * invSize * gridCellsX;
      const ix0 = Math.floor(fx);
      const tx = fx - ix0;
      const sx = tx * tx * (3 - 2 * tx);

      const n00 = periodicHash2D(ix0, iy0, gridCellsX, gridCellsY, seed);
      const n10 = periodicHash2D(ix0 + 1, iy0, gridCellsX, gridCellsY, seed);
      const n01 = periodicHash2D(ix0, iy0 + 1, gridCellsX, gridCellsY, seed);
      const n11 = periodicHash2D(ix0 + 1, iy0 + 1, gridCellsX, gridCellsY, seed);

      const nx0 = n00 + (n10 - n00) * sx;
      const nx1 = n01 + (n11 - n01) * sx;
      out[rowOffset + x] = nx0 + (nx1 - nx0) * sy;
    }
  }

  return out;
}

/** Converts a scalar heightfield `[0..1]` into a seamless tangent-space normal map RGBA buffer. */
function heightFieldToNormalRgba(
  heightField: Float32Array,
  size: number,
  strength: number,
): Uint8ClampedArray {
  const rgba = new Uint8ClampedArray(size * size * 4);
  const mask = size - 1; // size is always power-of-two (64, 512, 1024)

  for (let y = 0; y < size; y++) {
    const ym = ((y - 1) & mask) * size;
    const yp = ((y + 1) & mask) * size;
    const yc = y * size;

    for (let x = 0; x < size; x++) {
      const xm = (x - 1) & mask;
      const xp = (x + 1) & mask;

      const dX = (heightField[yc + xp] - heightField[yc + xm]) * strength;
      const dY = (heightField[yp + x] - heightField[ym + x]) * strength;

      const nx = -dX;
      const ny = -dY;
      const nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);

      const idx = (yc + x) * 4;
      rgba[idx] = Math.round((nx * invLen * 0.5 + 0.5) * 255);
      rgba[idx + 1] = Math.round((ny * invLen * 0.5 + 0.5) * 255);
      rgba[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      rgba[idx + 3] = 255;
    }
  }

  return rgba;
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/** Resolves optimal procedural texture resolution: `512` in browser WebGL (4× faster startup), `64` in headless Vitest. */
function resolveWoodResolution(): number {
  return tryCreateCanvas2D(4, 4) ? 512 : 64;
}

function resolveSecondaryResolution(): number {
  return tryCreateCanvas2D(4, 4) ? 512 : 64;
}

/**
 * Synthesizes a 512×512 seamless PBR timber grain & 256×256 concentric end-grain texture bundle
 * for Pine (`pine`), Spruce (`spruce`), or Siberian Cedar (`cedar`).
 */
export function getWoodPbrTextures(species: WoodSpecies): WoodPbrTextureSet {
  const cached = woodTextureCache.get(species);
  if (cached) {
    return cached;
  }

  const profile = SPECIES_PROFILES[species];
  const size = resolveWoodResolution();
  const seedBase = species === 'pine' ? 101 : species === 'spruce' ? 211 : 307;

  // Multi-scale periodic noise fields (seamless along both X = grain direction and Y = cross-grain)
  const macroNoise = buildPeriodicNoiseField(size, 6, 8, seedBase);
  const mediumNoise = buildPeriodicNoiseField(size, 16, 32, seedBase + 17);
  const fiberNoise = buildPeriodicNoiseField(size, 12, 128, seedBase + 43);

  const pixelCount = size * size;
  const albedoRgba = new Uint8ClampedArray(pixelCount * 4);
  const bumpRgba = new Uint8ClampedArray(pixelCount * 4);
  const roughRgba = new Uint8ClampedArray(pixelCount * 4);
  const heightField = new Float32Array(pixelCount);

  // Deterministic knot centers inside laminated staves
  const knotX = 0.28 + periodicHash2D(1, 2, 8, 8, seedBase + 71) * 0.44;
  const knotStave = Math.floor(periodicHash2D(3, 4, 8, 8, seedBase + 89) * profile.staveCount);
  const hasKnot = profile.knotChance > 0.4;

  const invSize = 1 / size;
  const twoPi = Math.PI * 2;

  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    const staveFloat = v * profile.staveCount;
    const staveIdx = Math.floor(staveFloat);
    const localV = staveFloat - staveIdx;

    // Subtle stave-to-stave tone variation (authentic glued laminated timber from Kedr factory)
    const staveTone = (periodicHash2D(staveIdx, 0, profile.staveCount, 4, seedBase + 97) - 0.5) * 0.08;
    const stavePhase = periodicHash2D(staveIdx, 1, profile.staveCount, 4, seedBase + 113) * twoPi;
    const seamDist = Math.min(localV, 1 - localV);
    const glueSeam = 1 - smoothstep(0.004, 0.022, seamDist);

    const rowOffset = y * size;

    for (let x = 0; x < size; x++) {
      const u = x * invSize;
      const i = rowOffset + x;

      const nMacro = macroNoise[i];
      const nMed = mediumNoise[i];
      const nFiber = fiberNoise[i];

      // Cathedral grain arch modulation along plank length (periodic in u via sin(2*pi*u))
      const archWave =
        Math.sin(u * twoPi + stavePhase) * 0.55 +
        Math.sin(u * twoPi * 2 + stavePhase * 1.7) * 0.22;

      // Optional organic tight timber knot deflection
      let knotFactor = 0;
      if (hasKnot && staveIdx === knotStave) {
        const dx = (u - knotX) * 3.4;
        const dy = localV - 0.52;
        const dist2 = dx * dx + dy * dy;
        if (dist2 < 0.055) {
          knotFactor = Math.exp(-dist2 * 68);
        }
      }

      const ringCoord =
        (localV - 0.5) * profile.ringFreq +
        archWave * profile.archWarp * 0.35 +
        (nMacro - 0.5) * profile.archWarp +
        (nMed - 0.5) * 0.55 +
        knotFactor * 3.2;

      // Asymmetric growth ring profile: gradual earlywood -> crisp dense latewood band
      const ringFract = ringCoord - Math.floor(ringCoord);
      const latewood = Math.pow(Math.sin(ringFract * Math.PI), 2.6);
      const fineFiber = (nFiber - 0.5) * profile.fiberStrength;

      const blend = Math.min(1, Math.max(0, latewood * 0.78 + knotFactor * 0.52 + fineFiber));
      const shadeMul = 1 + staveTone - glueSeam * 0.07 - knotFactor * 0.24;

      const r = (profile.baseR + (profile.lateR - profile.baseR) * blend) * shadeMul;
      const g = (profile.baseG + (profile.lateG - profile.baseG) * blend) * shadeMul;
      const b = (profile.baseB + (profile.lateB - profile.baseB) * blend) * shadeMul;

      const p4 = i * 4;
      albedoRgba[p4] = clampByte(r);
      albedoRgba[p4 + 1] = clampByte(g);
      albedoRgba[p4 + 2] = clampByte(b);
      albedoRgba[p4 + 3] = 255;

      // Tactile height: dense latewood ridges sit slightly proud of porous earlywood; glue line slightly recessed
      const h = Math.min(
        1,
        Math.max(0, 0.52 + latewood * 0.28 + fineFiber * 0.65 - glueSeam * 0.16 - knotFactor * 0.08),
      );
      heightField[i] = h;
      const hByte = clampByte(h * 255);
      bumpRgba[p4] = hByte;
      bumpRgba[p4 + 1] = hByte;
      bumpRgba[p4 + 2] = hByte;
      bumpRgba[p4 + 3] = 255;

      // Roughness: latewood is denser and slightly more satin-glossy under oil than earlywood pores
      const rough =
        profile.maxRoughness -
        (profile.maxRoughness - profile.minRoughness) * Math.min(1, latewood * 0.85 + knotFactor * 0.3) +
        (nFiber - 0.5) * 0.05;
      const roughByte = clampByte(rough * 255);
      roughRgba[p4] = roughByte;
      roughRgba[p4 + 1] = roughByte;
      roughRgba[p4 + 2] = roughByte;
      roughRgba[p4 + 3] = 255;
    }
  }

  const normalRgba = heightFieldToNormalRgba(heightField, size, 2.8);

  // ---------------------------------------------------------------------------
  // Concentric End-Grain Growth Rings (годовые кольца торцов бруса / перерубов)
  // ---------------------------------------------------------------------------
  const endSize = Math.min(size, 256);
  const endNoise = buildPeriodicNoiseField(endSize, 12, 12, seedBase + 251);
  const endPixels = endSize * endSize;
  const endAlbedo = new Uint8ClampedArray(endPixels * 4);
  const endRough = new Uint8ClampedArray(endPixels * 4);
  const endHeight = new Float32Array(endPixels);
  const invEnd = 1 / endSize;

  for (let y = 0; y < endSize; y++) {
    const v = y * invEnd;
    const row = y * endSize;

    for (let x = 0; x < endSize; x++) {
      const u = x * invEnd;
      const i = row + x;

      // Pith center offset slightly below middle for authentic quarter/crown sawn timber section
      const dx = (u - 0.5) * 1.85;
      const dy = (v - 0.32) * 1.85;
      const radius = Math.hypot(dx, dy);
      const angle = Math.atan2(dy, dx);

      const wobble = (endNoise[i] - 0.5) * 0.85 + Math.sin(angle * 5) * 0.09;
      const ringVal = radius * (profile.ringFreq * 1.45) + wobble;
      const ringFract = ringVal - Math.floor(ringVal);
      const ringBand = Math.pow(Math.sin(ringFract * Math.PI), 2.8);

      // Delicate radial medullary rays & anti-aliased vertical glued lamella joints
      const ray = Math.pow(Math.abs(Math.sin(angle * 26 + endNoise[i] * 2.0)), 14) * 0.14;
      const lamellaEdge = Math.abs(((u * 3) % 1) - 0.5);
      const lamellaSeam = smoothstep(0.472, 0.495, lamellaEdge);
      const heartWarmth = Math.max(0, 1 - radius * 0.65) * 0.12;

      const blend = Math.min(1, Math.max(0, ringBand * 0.82 + heartWarmth));
      const cutBright = 1.04 - ray * 0.35 - lamellaSeam * 0.08;

      const r = (profile.baseR + (profile.lateR - profile.baseR) * blend) * cutBright;
      const g = (profile.baseG + (profile.lateG - profile.baseG) * blend) * cutBright;
      const b = (profile.baseB + (profile.lateB - profile.baseB) * blend) * cutBright;

      const p4 = i * 4;
      endAlbedo[p4] = clampByte(r);
      endAlbedo[p4 + 1] = clampByte(g);
      endAlbedo[p4 + 2] = clampByte(b);
      endAlbedo[p4 + 3] = 255;

      const eh = Math.min(1, Math.max(0, 0.5 + ringBand * 0.32 - ray * 0.25 - lamellaSeam * 0.15));
      endHeight[i] = eh;

      const er = clampByte((0.64 - ringBand * 0.14 + ray * 0.08) * 255);
      endRough[p4] = er;
      endRough[p4 + 1] = er;
      endRough[p4 + 2] = er;
      endRough[p4 + 3] = 255;
    }
  }

  const endNormalRgba = heightFieldToNormalRgba(endHeight, endSize, 3.0);

  const bundle: WoodPbrTextureSet = {
    species,
    map: createTextureFromRgbaBuffer(albedoRgba, size, size, true, 1, 1),
    normalMap: createTextureFromRgbaBuffer(normalRgba, size, size, false, 1, 1),
    bumpMap: createTextureFromRgbaBuffer(bumpRgba, size, size, false, 1, 1),
    roughnessMap: createTextureFromRgbaBuffer(roughRgba, size, size, false, 1, 1),
    endGrainMap: createTextureFromRgbaBuffer(endAlbedo, endSize, endSize, true, 1, 1),
    endGrainNormalMap: createTextureFromRgbaBuffer(endNormalRgba, endSize, endSize, false, 1, 1),
    endGrainRoughnessMap: createTextureFromRgbaBuffer(endRough, endSize, endSize, false, 1, 1),
  };

  woodTextureCache.set(species, bundle);
  return bundle;
}

/**
 * Generates cached procedural PBR maps for roofing systems (`metal_tile`, `standing_seam`, `soft_shingle`).
 */
export function getRoofPbrTextures(roofMaterial: RoofMaterialId): SurfacePbrTextureSet {
  const cached = roofTextureCache.get(roofMaterial);
  if (cached) {
    return cached;
  }

  const size = resolveSecondaryResolution();
  const noise = buildPeriodicNoiseField(size, 24, 24, 503);
  const count = size * size;
  const albedo = new Uint8ClampedArray(count * 4);
  const rough = new Uint8ClampedArray(count * 4);
  const height = new Float32Array(count);
  const inv = 1 / size;
  const twoPi = Math.PI * 2;

  for (let y = 0; y < size; y++) {
    const v = y * inv;
    const row = y * size;

    for (let x = 0; x < size; x++) {
      const u = x * inv;
      const i = row + x;
      let h = 0.5;
      let shade = 1.0;
      let rVal = 0.45;

      if (roofMaterial === 'metal_tile') {
        // 1:1 meter-scale Monterrey matte architectural metal tile (5 ribs/m × 3 stamped courses/m; zero Nyquist moiré)
        const wave = Math.sin(u * twoPi * 5) * 0.5 + 0.5;
        const stepFract = (v * 3) % 1;
        const stepDip =
          smoothstep(0.0, 0.09, stepFract) * (1 - smoothstep(0.09, 0.25, stepFract));
        const subtleGrain = (noise[i] - 0.5) * 0.035;
        h = 0.42 + wave * 0.28 - stepDip * 0.11 + subtleGrain;
        shade = 0.93 + wave * 0.055 - stepDip * 0.055 + subtleGrain * 0.45;
        rVal = 0.60 + (1 - wave) * 0.06 + stepDip * 0.04;
      } else if (roofMaterial === 'standing_seam') {
        // 1:1 meter-scale Nordic standing-seam zinc-steel pans (50cm pan pitch = 2 seams/m)
        const pan = (u * 2) % 1;
        const distToSeam = Math.min(pan, 1 - pan);
        const ribMask = 1 - smoothstep(0.018, 0.062, distToSeam);
        const microOilCanning = Math.sin(v * twoPi) * 0.015;
        h = 0.40 + ribMask * 0.44 + microOilCanning;
        shade = 0.95 + ribMask * 0.065 + (noise[i] - 0.5) * 0.035;
        rVal = 0.50 + (noise[i] - 0.5) * 0.05;
      } else {
        // 1:1 meter-scale architectural bitumen shingles (6 courses/m × 3 staggered tabs/m)
        const courseIdx = Math.floor(v * 6);
        const courseV = (v * 6) % 1;
        const tabU = ((u + (courseIdx % 2) * 0.5) * 3) % 1;
        const courseGap = 1 - smoothstep(0.02, 0.11, Math.min(courseV, 1 - courseV));
        const tabGap = 1 - smoothstep(0.015, 0.065, Math.min(tabU, 1 - tabU));
        const gap = Math.max(courseGap, tabGap);
        const granule = (noise[i] - 0.5) * 0.13;
        h = 0.62 - gap * 0.30 + granule * 0.7 + courseV * 0.08;
        shade = (0.96 - gap * 0.16 + granule * 0.50) * (0.95 + (courseIdx % 3) * 0.025);
        rVal = 0.82 + granule * 0.16;
      }

      const p4 = i * 4;
      const cByte = clampByte(shade * 238);
      albedo[p4] = cByte;
      albedo[p4 + 1] = cByte;
      albedo[p4 + 2] = cByte;
      albedo[p4 + 3] = 255;

      height[i] = Math.min(1, Math.max(0, h));
      const rb = clampByte(rVal * 255);
      rough[p4] = rb;
      rough[p4 + 1] = rb;
      rough[p4 + 2] = rb;
      rough[p4 + 3] = 255;
    }
  }

  const normalRgba = heightFieldToNormalRgba(height, size, 2.2);
  // Roof meshes carry world-meter UVs (1 UV unit = 1m), so repeat = 1 renders true-to-life tile pitch with zero aliasing
  const repeat = 1;

  const set: SurfacePbrTextureSet = {
    map: createTextureFromRgbaBuffer(albedo, size, size, true, repeat, repeat),
    normalMap: createTextureFromRgbaBuffer(normalRgba, size, size, false, repeat, repeat),
    roughnessMap: createTextureFromRgbaBuffer(rough, size, size, false, repeat, repeat),
  };
  roofTextureCache.set(roofMaterial, set);
  return set;
}

/** Chiseled slate/basalt masonry plinth texture matching Begonia, Acacia, and Junko foundations. */
export function getPlinthStoneTextures(): SurfacePbrTextureSet {
  if (plinthStoneCache) {
    return plinthStoneCache;
  }

  const size = resolveSecondaryResolution();
  const noise = buildPeriodicNoiseField(size, 16, 16, 617);
  const micro = buildPeriodicNoiseField(size, 48, 48, 641);
  const count = size * size;
  const albedo = new Uint8ClampedArray(count * 4);
  const rough = new Uint8ClampedArray(count * 4);
  const height = new Float32Array(count);
  const inv = 1 / size;

  for (let y = 0; y < size; y++) {
    const v = y * inv;
    const rowIdx = Math.floor(v * 6);
    const rowV = (v * 6) % 1;
    const row = y * size;

    for (let x = 0; x < size; x++) {
      const u = x * inv;
      const i = row + x;

      const staggeredU = (u + (rowIdx % 2) * 0.5 + (noise[i] - 0.5) * 0.04) * 4;
      const colIdx = Math.floor(staggeredU);
      const cellU = ((staggeredU % 1) + 1) % 1;
      const edgeY = Math.min(rowV, 1 - rowV);
      const edgeX = Math.min(cellU, 1 - cellU);
      const stoneMask = smoothstep(0.04, 0.13, edgeY) * smoothstep(0.025, 0.09, edgeX);

      const blockTint = 0.86 + periodicHash2D(colIdx, rowIdx, 8, 6, 701) * 0.22;
      const chiseled = (noise[i] - 0.5) * 0.20 + (micro[i] - 0.5) * 0.10;

      const h = 0.22 + stoneMask * Math.min(0.78, Math.max(0.15, 0.44 + chiseled));
      height[i] = h;

      const mortarLum = 104;
      const stoneLum = (146 + chiseled * 72) * blockTint;
      const lum = mortarLum + (stoneLum - mortarLum) * stoneMask;
      const p4 = i * 4;
      albedo[p4] = clampByte(lum * 0.96);
      albedo[p4 + 1] = clampByte(lum * 0.98);
      albedo[p4 + 2] = clampByte(lum * 1.03);
      albedo[p4 + 3] = 255;

      const rVal = 0.90 - stoneMask * (0.24 + chiseled * 0.14);
      const rb = clampByte(Math.min(0.95, Math.max(0.45, rVal)) * 255);
      rough[p4] = rb;
      rough[p4 + 1] = rb;
      rough[p4 + 2] = rb;
      rough[p4 + 3] = 255;
    }
  }

  const normalRgba = heightFieldToNormalRgba(height, size, 3.0);
  plinthStoneCache = {
    map: createTextureFromRgbaBuffer(albedo, size, size, true, 2, 1),
    normalMap: createTextureFromRgbaBuffer(normalRgba, size, size, false, 2, 1),
    roughnessMap: createTextureFromRgbaBuffer(rough, size, size, false, 2, 1),
  };
  return plinthStoneCache;
}

/** Dark Nordic granite cobblestone street texture for the cleared village lane & heated aprons. */
export function getCobblestoneStreetTextures(): SurfacePbrTextureSet {
  if (cobblestoneCache) {
    return cobblestoneCache;
  }

  const size = resolveSecondaryResolution();
  const noise = buildPeriodicNoiseField(size, 20, 20, 811);
  const micro = buildPeriodicNoiseField(size, 64, 64, 829);
  const count = size * size;
  const albedo = new Uint8ClampedArray(count * 4);
  const rough = new Uint8ClampedArray(count * 4);
  const height = new Float32Array(count);
  const inv = 1 / size;

  const cols = 10;
  const rows = 14;

  for (let y = 0; y < size; y++) {
    const v = y * inv;
    const rFloat = v * rows;
    const rIdx = Math.floor(rFloat);
    const rv = rFloat - rIdx;
    const row = y * size;

    for (let x = 0; x < size; x++) {
      const u = x * inv;
      const i = row + x;

      const cFloat = (u + (rIdx % 2) * 0.5) * cols + (noise[i] - 0.5) * 0.18;
      const cIdx = Math.floor(cFloat);
      const cu = ((cFloat % 1) + 1) % 1;

      // Smooth anti-aliased pillow bevel of worn granite cobble (eliminates oblique lane shimmering)
      const edgeDistX = Math.min(cu, 1 - cu);
      const edgeDistY = Math.min(rv, 1 - rv);
      const minEdge = Math.min(edgeDistX, edgeDistY);
      const stoneMask = smoothstep(0.04, 0.17, minEdge);

      const crown = smoothstep(0.08, 0.34, minEdge);
      const stoneSeed = periodicHash2D(cIdx, rIdx, cols, rows, 853);
      const grain = (micro[i] - 0.5) * 0.10;

      const h = Math.min(1, Math.max(0, 0.24 + stoneMask * (0.28 + crown * 0.28) + grain * 0.55));
      height[i] = h;

      const jointTone = 58;
      const stoneTone = 78 + stoneSeed * 22 + grain * 22;
      const baseTone = jointTone + (stoneTone - jointTone) * stoneMask;
      const p4 = i * 4;
      albedo[p4] = clampByte(baseTone * 0.96);
      albedo[p4 + 1] = clampByte(baseTone * 0.99);
      albedo[p4 + 2] = clampByte(baseTone * 1.05);
      albedo[p4 + 3] = 255;

      // Smooth satin-granite roughness avoids specular pixel sparkle while retaining soft wet sheen
      const stoneRough = 0.52 + (1 - crown) * 0.14 + (0.5 - stoneSeed) * 0.06;
      const rVal = 0.84 + (stoneRough - 0.84) * stoneMask;
      const rb = clampByte(Math.min(0.95, Math.max(0.42, rVal)) * 255);
      rough[p4] = rb;
      rough[p4 + 1] = rb;
      rough[p4 + 2] = rb;
      rough[p4 + 3] = 255;
    }
  }

  const normalRgba = heightFieldToNormalRgba(height, size, 2.5);
  cobblestoneCache = {
    map: createTextureFromRgbaBuffer(albedo, size, size, true, 22, 3.5),
    normalMap: createTextureFromRgbaBuffer(normalRgba, size, size, false, 22, 3.5),
    roughnessMap: createTextureFromRgbaBuffer(rough, size, size, false, 22, 3.5),
  };
  return cobblestoneCache;
}

/** Procedural interior floor & grooved outdoor larch deck PBR maps. */
export function getFloorSurfaceTextures(kind: 'oak' | 'tile' | 'deck'): SurfacePbrTextureSet {
  if (kind === 'oak' && oakFloorCache) return oakFloorCache;
  if (kind === 'tile' && tileFloorCache) return tileFloorCache;
  if (kind === 'deck' && larchDeckCache) return larchDeckCache;

  const size = resolveSecondaryResolution();
  const noise = buildPeriodicNoiseField(size, 16, 48, kind === 'oak' ? 907 : kind === 'tile' ? 919 : 937);
  const count = size * size;
  const albedo = new Uint8ClampedArray(count * 4);
  const rough = new Uint8ClampedArray(count * 4);
  const height = new Float32Array(count);
  const inv = 1 / size;

  for (let y = 0; y < size; y++) {
    const v = y * inv;
    const row = y * size;

    for (let x = 0; x < size; x++) {
      const u = x * inv;
      const i = row + x;
      const p4 = i * 4;

      if (kind === 'tile') {
        const gu = (u * 4) % 1;
        const gv = (v * 4) % 1;
        const minEdge = Math.min(Math.min(gu, 1 - gu), Math.min(gv, 1 - gv));
        const tileMask = smoothstep(0.014, 0.05, minEdge);
        const subtle = (noise[i] - 0.5) * 14;
        const c = 126 + (168 + subtle - 126) * tileMask;
        albedo[p4] = clampByte(c);
        albedo[p4 + 1] = clampByte(c * 0.99);
        albedo[p4 + 2] = clampByte(c * 0.97);
        albedo[p4 + 3] = 255;
        height[i] = 0.28 + tileMask * (0.37 + (noise[i] - 0.5) * 0.05);
        const rb = clampByte((0.82 - tileMask * 0.46) * 255);
        rough[p4] = rb;
        rough[p4 + 1] = rb;
        rough[p4 + 2] = rb;
        rough[p4 + 3] = 255;
      } else if (kind === 'deck') {
        // Anti-slip ribbed larch terrace boards with smooth anti-aliased gaps
        const boardIdx = Math.floor(v * 8);
        const bv = (v * 8) % 1;
        const boardMask = smoothstep(0.025, 0.095, Math.min(bv, 1 - bv));
        const rib = Math.sin(bv * Math.PI * 2 * 5) * 0.5 + 0.5;
        const grain = (noise[i] - 0.5) * 22;
        const tone = 1 + (periodicHash2D(0, boardIdx, 4, 8, 947) - 0.5) * 0.1;
        const boardCol = (192 + rib * 10 + grain) * tone;
        const base = 76 + (boardCol - 76) * boardMask;
        albedo[p4] = clampByte(base);
        albedo[p4 + 1] = clampByte(base * 0.78);
        albedo[p4 + 2] = clampByte(base * 0.56);
        albedo[p4 + 3] = 255;
        height[i] = 0.18 + boardMask * (0.36 + rib * 0.24);
        const rb = clampByte((0.90 - boardMask * (0.34 + rib * 0.06)) * 255);
        rough[p4] = rb;
        rough[p4 + 1] = rb;
        rough[p4 + 2] = rb;
        rough[p4 + 3] = 255;
      } else {
        // Nordic brushed oak parquet planks with smooth anti-aliased seams
        const plankRow = Math.floor(v * 8);
        const pv = (v * 8) % 1;
        const pu = ((u + (plankRow % 2) * 0.5) * 2) % 1;
        const plankMask =
          smoothstep(0.012, 0.045, Math.min(pv, 1 - pv)) *
          smoothstep(0.006, 0.024, Math.min(pu, 1 - pu));
        const pSeed = periodicHash2D(Math.floor(u * 2), plankRow, 4, 8, 967);
        const grain = (noise[i] - 0.5) * 24;
        const woodBase = (208 + grain) * (0.94 + pSeed * 0.12);
        const base = 132 + (woodBase - 132) * plankMask;
        albedo[p4] = clampByte(base);
        albedo[p4 + 1] = clampByte(base * 0.84);
        albedo[p4 + 2] = clampByte(base * 0.65);
        albedo[p4 + 3] = 255;
        height[i] = 0.28 + plankMask * (0.34 + (noise[i] - 0.5) * 0.12);
        const rb = clampByte((0.78 - plankMask * (0.34 - (noise[i] - 0.5) * 0.08)) * 255);
        rough[p4] = rb;
        rough[p4 + 1] = rb;
        rough[p4 + 2] = rb;
        rough[p4 + 3] = 255;
      }
    }
  }

  const normalRgba = heightFieldToNormalRgba(height, size, 2.6);
  const set: SurfacePbrTextureSet = {
    map: createTextureFromRgbaBuffer(albedo, size, size, true, 2, 2),
    normalMap: createTextureFromRgbaBuffer(normalRgba, size, size, false, 2, 2),
    roughnessMap: createTextureFromRgbaBuffer(rough, size, size, false, 2, 2),
  };

  if (kind === 'oak') oakFloorCache = set;
  else if (kind === 'tile') tileFloorCache = set;
  else larchDeckCache = set;

  return set;
}

/**
 * Synthesizes a 1024×1024 seamless procedural Taiga Meadow / Moss / Pine-Needle & Micro-Snow
 * PBR texture bundle (`repeat(28, 28)`) for the «Кедровый квартал» landscape ground.
 *
 * Provides lush organic moss/grass/needle micro-detail across Spring, Summer & Autumn,
 * while its soft wind-swept heightfield normal map creates realistic snow-drift relief in Winter.
 */
export function getTerrainGroundTextures(): SurfacePbrTextureSet {
  if (terrainGroundCache) {
    return terrainGroundCache;
  }

  const size = resolveWoodResolution();
  const macroNoise = buildPeriodicNoiseField(size, 6, 6, 1103);
  const midNoise = buildPeriodicNoiseField(size, 18, 18, 1129);
  const tuftNoise = buildPeriodicNoiseField(size, 56, 56, 1151);
  const fineNoise = buildPeriodicNoiseField(size, 128, 64, 1181);

  const count = size * size;
  const albedo = new Uint8ClampedArray(count * 4);
  const rough = new Uint8ClampedArray(count * 4);
  const height = new Float32Array(count);

  const invSize = 1 / size;
  const twoPi = Math.PI * 2;

  for (let y = 0; y < size; y++) {
    const v = y * invSize;
    const row = y * size;

    for (let x = 0; x < size; x++) {
      const u = x * invSize;
      const i = row + x;

      const nMacro = macroNoise[i];
      const nMid = midNoise[i];
      const nTuft = tuftNoise[i];
      const nFine = fineNoise[i];

      // Broad organic Nordic moss vs meadow turf zones
      const meadowPatch = Math.min(1, Math.max(0, nMacro * 0.62 + nMid * 0.38));
      // Fallen taiga pine-needle / forest humus dapple pockets
      const needlePocket = Math.max(0, 1 - Math.abs(nMid - 0.24) * 5.2) * (0.4 + 0.6 * nTuft);
      // Fine grass-blade & moss-tuft tonal micro-variation
      const bladeTone = (nTuft - 0.5) * 0.18 + (nFine - 0.5) * 0.12;

      // Curated Nordic Siberian meadow palette (muted boreal olive/moss/pine — never flat plastic green)
      // Deep damp taiga moss (#2F3F29) -> natural sunlit fescue grass (#4D5E3A)
      let r = 47 + (78 - 47) * meadowPatch;
      let g = 63 + (95 - 63) * meadowPatch;
      let b = 41 + (58 - 41) * meadowPatch;

      // Blend warm fallen pine-needle litter & peat humus (#4C402D)
      const needleMix = Math.min(0.65, needlePocket * 0.72);
      r = r * (1 - needleMix) + 78 * needleMix;
      g = g * (1 - needleMix) + 65 * needleMix;
      b = b * (1 - needleMix) + 46 * needleMix;

      // Apply organic blade highlights & micro-shadow crevices
      const shade = 1 + bladeTone;
      const p4 = i * 4;
      albedo[p4] = clampByte(r * shade);
      albedo[p4 + 1] = clampByte(g * shade);
      albedo[p4 + 2] = clampByte(b * shade);
      albedo[p4 + 3] = 255;

      // Dual-purpose relief heightfield: gentle wind-swept snow-drift ripples + grass/moss micro-tufts
      const windDrift =
        Math.sin((u * 2.0 + v * 1.0) * twoPi + (nMacro - 0.5) * 3.4) * 0.24 +
        Math.sin((u * 4.0 - v * 2.0) * twoPi + (nMid - 0.5) * 2.2) * 0.10;
      const h = Math.min(
        1,
        Math.max(0, 0.5 + windDrift + (nMid - 0.5) * 0.22 + (nTuft - 0.5) * 0.20 + (nFine - 0.5) * 0.12),
      );
      height[i] = h;

      // Matte natural ground roughness (0.78..0.96) with slightly smoother damp moss pockets
      const rVal = 0.88 - meadowPatch * 0.06 + needleMix * 0.07 + (nFine - 0.5) * 0.08;
      const rb = clampByte(Math.min(0.97, Math.max(0.74, rVal)) * 255);
      rough[p4] = rb;
      rough[p4 + 1] = rb;
      rough[p4 + 2] = rb;
      rough[p4 + 3] = 255;
    }
  }

  const normalRgba = heightFieldToNormalRgba(height, size, 2.8);
  terrainGroundCache = {
    map: createTextureFromRgbaBuffer(albedo, size, size, true, 28, 28),
    normalMap: createTextureFromRgbaBuffer(normalRgba, size, size, false, 28, 28),
    roughnessMap: createTextureFromRgbaBuffer(rough, size, size, false, 28, 28),
  };
  return terrainGroundCache;
}

function yieldAnimationFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => resolve());
    } else {
      setTimeout(resolve, 0);
    }
  });
}

/**
 * Asynchronously synthesizes and caches all procedural PBR texture bundles across
 * `requestAnimationFrame` yields (`wood pine` -> `wood cedar` -> `wood spruce` ->
 * `roofs` -> `stone & road` -> `terrain & floors`) so the opening preloader bar
 * animates smoothly at 60 FPS with zero main-thread stalls.
 */
export async function prewarmAllMaterialsAsync(
  onProgress?: (pct: number, stageLabelRu: string) => void,
): Promise<void> {
  const stages: ReadonlyArray<{
    readonly pct: number;
    readonly label: string;
    readonly run: () => void;
  }> = [
    {
      pct: 16,
      label: 'Фактура сосны и клееного бруса…',
      run: () => {
        getWoodPbrTextures('pine');
      },
    },
    {
      pct: 32,
      label: 'Фактура сибирского кедра…',
      run: () => {
        getWoodPbrTextures('cedar');
      },
    },
    {
      pct: 48,
      label: 'Панели CLT-TERMO и ели…',
      run: () => {
        getWoodPbrTextures('spruce');
      },
    },
    {
      pct: 64,
      label: 'Кровельные покрытия…',
      run: () => {
        getRoofPbrTextures('metal_tile');
        getRoofPbrTextures('standing_seam');
        getRoofPbrTextures('soft_shingle');
      },
    },
    {
      pct: 78,
      label: 'Камень цоколя и брусчатка…',
      run: () => {
        getPlinthStoneTextures();
        getCobblestoneStreetTextures();
      },
    },
    {
      pct: 90,
      label: 'Ландшафт и интерьерные полы…',
      run: () => {
        getTerrainGroundTextures();
        getFloorSurfaceTextures('oak');
        getFloorSurfaceTextures('tile');
        getFloorSurfaceTextures('deck');
      },
    },
  ];

  for (const stage of stages) {
    onProgress?.(stage.pct, stage.label);
    await yieldAnimationFrame();
    stage.run();
  }
}
