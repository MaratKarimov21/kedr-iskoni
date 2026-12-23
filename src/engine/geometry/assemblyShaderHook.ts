import * as THREE from 'three';
import type { Vec3 } from '@/contracts';

/**
 * Canonical GPU construction stages stamped into `aStage` vertex attributes (`0..6`).
 * Matches the 7-stage animation range `uAssemblyProgress ∈ [0.0, 7.0]`.
 */
export const ASSEMBLY_STAGES = {
  FOUNDATION: 0,
  FLOOR1_SLAB: 1,
  FLOOR1_EXTERIOR_WALLS: 2,
  FLOOR1_INTERIOR: 3,
  FLOOR2_AND_GABLES: 4,
  OPENINGS_AND_RAILINGS: 5,
  ROOF: 6,
} as const;

export type AssemblyStage = (typeof ASSEMBLY_STAGES)[keyof typeof ASSEMBLY_STAGES];

const ASSEMBLY_CACHE_KEY_SUFFIX = '|kedr_assembly_v1';

const ASSEMBLY_PARS_GLSL = /* glsl */ `
attribute float aStage;
attribute float aBuildOrder;
attribute vec3 aAnchor;
uniform float uAssemblyProgress;
`;

const ASSEMBLY_BEGIN_VERTEX_GLSL = /* glsl */ `
{
  float _asmWindowStart = aStage + aBuildOrder * 0.72;
  float _asmT = clamp((uAssemblyProgress - _asmWindowStart) / 0.28, 0.0, 1.0);
  float _asmSmoothT = _asmT * _asmT * (3.0 - 2.0 * _asmT);
  if (_asmT <= 0.001) {
    transformed *= 0.0;
  } else {
    float _asmScale = mix(0.92, 1.0, _asmSmoothT);
    transformed = aAnchor + (transformed - aAnchor) * _asmScale;
    transformed.y += (1.0 - _asmSmoothT) * 0.65;
  }
}
`;

/**
 * Stamps uniform `aStage`, `aBuildOrder`, and element-anchor `aAnchor` attributes
 * onto every vertex of `geometry`.
 */
export function stampAssemblyAttributes(
  geometry: THREE.BufferGeometry,
  stage: number,
  buildOrder: number,
  anchor?: Vec3,
): THREE.BufferGeometry {
  const posAttr = geometry.getAttribute('position');
  if (!posAttr) {
    return geometry;
  }

  const count = posAttr.count;
  const clampedStage = Math.max(0, Math.min(6, stage));
  const clampedOrder = Math.max(0, Math.min(1, buildOrder));

  const stages = new Float32Array(count);
  const orders = new Float32Array(count);
  const anchors = new Float32Array(count * 3);

  let ax = 0;
  let ay = 0;
  let az = 0;
  if (anchor) {
    ax = anchor[0];
    ay = anchor[1];
    az = anchor[2];
  } else if (count > 0) {
    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < count; i++) {
      const x = posAttr.getX(i);
      const y = posAttr.getY(i);
      const z = posAttr.getZ(i);
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (z < minZ) minZ = z;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
      if (z > maxZ) maxZ = z;
    }
    ax = (minX + maxX) * 0.5;
    ay = minY;
    az = (minZ + maxZ) * 0.5;
  }

  stages.fill(clampedStage);
  orders.fill(clampedOrder);
  for (let i = 0; i < count; i++) {
    const o = i * 3;
    anchors[o] = ax;
    anchors[o + 1] = ay;
    anchors[o + 2] = az;
  }

  geometry.setAttribute('aStage', new THREE.Float32BufferAttribute(stages, 1));
  geometry.setAttribute('aBuildOrder', new THREE.Float32BufferAttribute(orders, 1));
  geometry.setAttribute('aAnchor', new THREE.Float32BufferAttribute(anchors, 3));
  return geometry;
}

/**
 * Per-vertex variant of `stampAssemblyAttributes` allowing smoothly varying
 * `stage`, `buildOrder`, and optional `anchor` per vertex position.
 */
export function stampAssemblyAttributesPerVertex(
  geometry: THREE.BufferGeometry,
  evaluator: (
    x: number,
    y: number,
    z: number,
    index: number,
  ) => { readonly stage: number; readonly buildOrder: number; readonly anchor?: Vec3 },
): THREE.BufferGeometry {
  const posAttr = geometry.getAttribute('position');
  if (!posAttr) {
    return geometry;
  }

  const count = posAttr.count;
  const stages = new Float32Array(count);
  const orders = new Float32Array(count);
  const anchors = new Float32Array(count * 3);

  for (let i = 0; i < count; i++) {
    const x = posAttr.getX(i);
    const y = posAttr.getY(i);
    const z = posAttr.getZ(i);
    const res = evaluator(x, y, z, i);
    stages[i] = Math.max(0, Math.min(6, res.stage));
    orders[i] = Math.max(0, Math.min(1, res.buildOrder));
    const o = i * 3;
    if (res.anchor) {
      anchors[o] = res.anchor[0];
      anchors[o + 1] = res.anchor[1];
      anchors[o + 2] = res.anchor[2];
    } else {
      anchors[o] = x;
      anchors[o + 1] = y;
      anchors[o + 2] = z;
    }
  }

  geometry.setAttribute('aStage', new THREE.Float32BufferAttribute(stages, 1));
  geometry.setAttribute('aBuildOrder', new THREE.Float32BufferAttribute(orders, 1));
  geometry.setAttribute('aAnchor', new THREE.Float32BufferAttribute(anchors, 3));
  return geometry;
}

function injectAssemblyVertexShader(shader: THREE.WebGLProgramParametersWithUniforms): void {
  if (!shader.vertexShader.includes('uniform float uAssemblyProgress;')) {
    if (shader.vertexShader.includes('#include <common>')) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <common>',
        `#include <common>\n${ASSEMBLY_PARS_GLSL}`,
      );
    } else {
      shader.vertexShader = `${ASSEMBLY_PARS_GLSL}\n${shader.vertexShader}`;
    }
  }

  if (!shader.vertexShader.includes('_asmWindowStart')) {
    if (shader.vertexShader.includes('#include <begin_vertex>')) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>\n${ASSEMBLY_BEGIN_VERTEX_GLSL}`,
      );
    } else if (shader.vertexShader.includes('#include <project_vertex>')) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <project_vertex>',
        `${ASSEMBLY_BEGIN_VERTEX_GLSL}\n#include <project_vertex>`,
      );
    }
  }
}

/**
 * Clones `baseMaterial` for a single compiled house instance and injects the GPU
 * stage-by-stage construction vertex transform while preserving and chaining any
 * existing `onBeforeCompile` and `customProgramCacheKey` hooks (e.g. seasonal snow).
 */
export function patchAssemblyMaterial<T extends THREE.Material>(
  baseMaterial: T,
  assemblyUniform: { value: number },
): T {
  const prevOnBeforeCompile = baseMaterial.onBeforeCompile;
  const prevCustomProgramCacheKey = baseMaterial.customProgramCacheKey;
  const hasPrevOBC =
    typeof prevOnBeforeCompile === 'function' &&
    prevOnBeforeCompile !== THREE.Material.prototype.onBeforeCompile;
  const hasPrevCacheKey =
    typeof prevCustomProgramCacheKey === 'function' &&
    prevCustomProgramCacheKey !== THREE.Material.prototype.customProgramCacheKey;

  const cloned = baseMaterial.clone() as T;

  // Preserve live uniform object references placed in userData by upstream hooks (e.g. seasonal shader).
  cloned.userData = {
    ...(baseMaterial.userData ?? {}),
    assemblyUniform,
  };

  cloned.customProgramCacheKey = function assemblyProgramCacheKey(): string {
    const baseKey = hasPrevCacheKey ? prevCustomProgramCacheKey.call(this) : '';
    if (baseKey.includes(ASSEMBLY_CACHE_KEY_SUFFIX)) {
      return baseKey;
    }
    return `${baseKey}${ASSEMBLY_CACHE_KEY_SUFFIX}`;
  };

  cloned.onBeforeCompile = function assemblyOnBeforeCompile(
    shader: THREE.WebGLProgramParametersWithUniforms,
    renderer: THREE.WebGLRenderer,
  ): void {
    if (hasPrevOBC) {
      prevOnBeforeCompile.call(this, shader, renderer);
    }
    shader.uniforms.uAssemblyProgress = assemblyUniform;
    injectAssemblyVertexShader(shader);
  };

  cloned.needsUpdate = true;
  return cloned;
}

/**
 * Creates a shared shadow-pass depth material patched with the identical GPU assembly
 * vertex transform so unbuilt Plot #4 stages do not cast phantom shadows.
 */
export function createAssemblyDepthMaterial(
  assemblyUniform: { value: number },
): THREE.MeshDepthMaterial {
  const depthMat = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
  });

  depthMat.userData = { assemblyUniform };

  depthMat.customProgramCacheKey = () => `depth${ASSEMBLY_CACHE_KEY_SUFFIX}`;

  depthMat.onBeforeCompile = (shader: THREE.WebGLProgramParametersWithUniforms) => {
    shader.uniforms.uAssemblyProgress = assemblyUniform;
    injectAssemblyVertexShader(shader);
  };

  depthMat.needsUpdate = true;
  return depthMat;
}
