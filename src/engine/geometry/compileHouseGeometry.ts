import * as THREE from 'three';
import type {
  CompileHouseOptions,
  CompiledHouseAssembly,
  FloorSpec,
  HouseBlueprint,
  HouseMaterialRole,
  HouseVisualConfig,
  Vec2,
} from '@/contracts';
import {
  createAssemblyDepthMaterial,
  patchAssemblyMaterial,
} from './assemblyShaderHook';
import { createDefaultHouseMaterialProvider } from './defaultMaterialProvider';
import { buildFoundationAssembly } from './foundationMesher';
import {
  MeshBatcher,
  offsetPolygonXZ,
  pointInPolygonXZ,
  polygonSignedAreaUV,
} from './geometryUtils';
import { buildFloorInterior, buildInteriorLights } from './interiorMesher';
import { buildFloorOpeningsAndTrim } from './openingMesher';
import { buildRoofAssembly } from './roofMesher';
import { buildFloorWalls } from './wallMesher';

function minDistanceToRingEdges(px: number, pz: number, ring: readonly Vec2[]): number {
  let minD = Infinity;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    const vx = b[0] - a[0];
    const vz = b[1] - a[1];
    const lenSq = vx * vx + vz * vz;
    const t =
      lenSq > 1e-10 ? Math.max(0, Math.min(1, ((px - a[0]) * vx + (pz - a[1]) * vz) / lenSq)) : 0;
    const d = Math.hypot(px - (a[0] + t * vx), pz - (a[1] + t * vz));
    if (d < minD) minD = d;
  }
  return minD;
}

/**
 * Safely insets `floor.slabPolygon` before invoking `buildFloorInterior` so structural slab
 * perimeter rims sit ~80mm behind exterior timber/CLT wall faces and plinth stone socles
 * (eliminating mobile 16-bit depth-buffer Z-fighting bands on 2-story facades & foundations)
 * while strictly enclosing all `voidCutouts` with clearance.
 */
function createRecessedSlabFloor(floor: FloorSpec): FloorSpec {
  if (floor.slabPolygon.length < 3) {
    return floor;
  }
  const cutouts = floor.voidCutouts ?? [];
  for (const extraInset of [-0.068, -0.042]) {
    const candidate = offsetPolygonXZ(floor.slabPolygon, extraInset);
    if (candidate.length < 3 || Math.abs(polygonSignedAreaUV(candidate)) < 0.5) {
      continue;
    }
    let clearsAllVoids = true;
    for (const hole of cutouts) {
      for (const pt of hole) {
        if (
          !pointInPolygonXZ(pt[0], pt[1], candidate, 0) ||
          minDistanceToRingEdges(pt[0], pt[1], candidate) < 0.025
        ) {
          clearsAllVoids = false;
          break;
        }
      }
      if (!clearsAllVoids) break;
    }
    if (clearsAllVoids) {
      return { ...floor, slabPolygon: candidate };
    }
  }
  return floor;
}

/**
 * High-precision, zero-CSG parametric 3D compiler translating a `HouseBlueprint`
 * and `HouseVisualConfig` into a Dollhouse-ready, GPU-animated `CompiledHouseAssembly`.
 */
export function compileHouseGeometry(
  blueprint: HouseBlueprint,
  config: HouseVisualConfig,
  options?: CompileHouseOptions,
): CompiledHouseAssembly {
  const hasExternalProvider = options?.materialProvider !== undefined;
  const provider = options?.materialProvider ?? createDefaultHouseMaterialProvider();
  const assemblyUniform = {
    value: options?.initialAssemblyProgress ?? 7.0,
  };

  // Per-house cloned & shader-patched materials so animating Plot #4 never leaks to showcase houses
  const materialCache = new Map<HouseMaterialRole, THREE.Material>();
  const ownedMaterials: THREE.Material[] = [];
  const ownedGeometries: THREE.BufferGeometry[] = [];

  const getMaterial = (role: HouseMaterialRole): THREE.Material => {
    let mat = materialCache.get(role);
    if (!mat) {
      const base = provider(role, config, blueprint);
      mat = patchAssemblyMaterial(base, assemblyUniform);
      if (!hasExternalProvider) {
        base.dispose();
      }
      materialCache.set(role, mat);
      ownedMaterials.push(mat);
    }
    return mat;
  };

  const depthMaterial = createAssemblyDepthMaterial(assemblyUniform);
  ownedMaterials.push(depthMaterial);

  const ceilingFixtureBase = new THREE.MeshStandardMaterial({
    color: 0xfff5e4,
    emissive: 0xffb469,
    emissiveIntensity: 1.45,
    roughness: 0.3,
    metalness: 0.05,
  });
  const ceilingFixtureMaterial = patchAssemblyMaterial(ceilingFixtureBase, assemblyUniform);
  ceilingFixtureBase.dispose();
  ownedMaterials.push(ceilingFixtureMaterial);

  // Hierarchical Dollhouse scene groups
  const root = new THREE.Group();
  root.name = `house_${blueprint.id}`;

  const foundation = new THREE.Group();
  foundation.name = 'foundation';

  const floor1 = new THREE.Group();
  floor1.name = 'floor1';

  const floor1SectionCaps = new THREE.Group();
  floor1SectionCaps.name = 'floor1SectionCaps';
  floor1SectionCaps.visible = false;

  const floor2 = new THREE.Group();
  floor2.name = 'floor2';

  const floor2SectionCaps = new THREE.Group();
  floor2SectionCaps.name = 'floor2SectionCaps';
  floor2SectionCaps.visible = false;

  const gableUpperWalls = new THREE.Group();
  gableUpperWalls.name = 'gableUpperWalls';

  const roof = new THREE.Group();
  roof.name = 'roof';

  const interiorLights = new THREE.Group();
  interiorLights.name = 'interiorLights';

  root.add(
    foundation,
    floor1,
    floor1SectionCaps,
    floor2,
    floor2SectionCaps,
    gableUpperWalls,
    roof,
    interiorLights,
  );

  // 1. Foundation, plinth/piles, terrace decks, and entry steps
  const foundationBatcher = new MeshBatcher();
  buildFoundationAssembly(foundationBatcher, blueprint, config);
  ownedGeometries.push(
    ...foundationBatcher.flushToGroup(foundation, getMaterial, depthMaterial, 'foundation'),
  );

  // 2. Floor 1 & Floor 2 walls, section caps, gable upper walls, openings, trim, slabs, stairs & furniture
  const floor1Batcher = new MeshBatcher();
  const floor1CapsBatcher = new MeshBatcher();
  const floor1AnnexGableBatcher = new MeshBatcher();
  const floor2Batcher = new MeshBatcher();
  const floor2CapsBatcher = new MeshBatcher();
  const gableUpperBatcher = new MeshBatcher();

  for (const floor of blueprint.floors) {
    const isF1 = floor.level === 1;
    const isF1Annex = isF1 && blueprint.specs.floors > 1;
    const floorBatcher = isF1 ? floor1Batcher : floor2Batcher;
    const capsBatcher = isF1 ? floor1CapsBatcher : floor2CapsBatcher;
    const targetGableBatcher = isF1Annex ? floor1AnnexGableBatcher : gableUpperBatcher;

    buildFloorWalls({
      blueprint,
      config,
      floor,
      floorBatcher,
      sectionCapBatcher: capsBatcher,
      gableUpperBatcher: targetGableBatcher,
    });

    buildFloorOpeningsAndTrim({
      blueprint,
      config,
      floor,
      floorBatcher,
      gableUpperBatcher: targetGableBatcher,
    });

    buildFloorInterior(floorBatcher, createRecessedSlabFloor(floor), blueprint.roof);
  }

  ownedGeometries.push(
    ...floor1Batcher.flushToGroup(floor1, getMaterial, depthMaterial, 'floor1'),
    ...floor1CapsBatcher.flushToGroup(
      floor1SectionCaps,
      getMaterial,
      depthMaterial,
      'floor1_caps',
      false,
      false,
    ),
    ...floor2Batcher.flushToGroup(floor2, getMaterial, depthMaterial, 'floor2'),
    ...floor2CapsBatcher.flushToGroup(
      floor2SectionCaps,
      getMaterial,
      depthMaterial,
      'floor2_caps',
      false,
      false,
    ),
    ...gableUpperBatcher.flushToGroup(
      gableUpperWalls,
      getMaterial,
      depthMaterial,
      'gable_upper',
    ),
  );

  // 3. Multi-plane sloped roof assembly with floor-layer tags & optional chimney
  buildRoofAssembly({
    blueprint,
    config,
    roofGroup: roof,
    getMaterial,
    depthMaterial,
    ownedGeometries,
  });

  // Floor-1 annex upper gable/cheek walls (e.g. Junko rear 1-story sauna wing) attach into `roof`
  // with `belongsToFloorLayer = 1` so they stay sealed in EXTERIOR & FLOORPLAN_F2 and lift with the annex roof in FLOORPLAN_F1!
  const floor1AnnexGables = new THREE.Group();
  floor1AnnexGables.name = 'roof_floor1_annex_gables';
  floor1AnnexGables.userData.belongsToFloorLayer = 1;
  const annexGeos = floor1AnnexGableBatcher.flushToGroup(
    floor1AnnexGables,
    getMaterial,
    depthMaterial,
    'floor1_annex_gables',
  );
  if (annexGeos.length > 0) {
    ownedGeometries.push(...annexGeos);
    roof.add(floor1AnnexGables);
  }

  // 4. Warm 2700K central interior light, ceiling fixtures & porch-entry sconce glow
  buildInteriorLights(
    interiorLights,
    blueprint.floors,
    config,
    ceilingFixtureMaterial,
    ownedGeometries,
  );

  // 5. Compute tight local-space bounding box covering all visible structural meshes
  root.updateMatrixWorld(true);
  const bounds = new THREE.Box3();
  const tempBox = new THREE.Box3();
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh && obj.geometry) {
      if (!obj.geometry.boundingBox) {
        obj.geometry.computeBoundingBox();
      }
      if (obj.geometry.boundingBox) {
        tempBox.copy(obj.geometry.boundingBox);
        tempBox.applyMatrix4(obj.matrixWorld);
        bounds.union(tempBox);
      }
    }
  });

  let disposed = false;
  const dispose = (): void => {
    if (disposed) {
      return;
    }
    disposed = true;
    for (const geo of ownedGeometries) {
      geo.dispose();
    }
    for (const mat of ownedMaterials) {
      mat.dispose();
    }
    ownedGeometries.length = 0;
    ownedMaterials.length = 0;
    materialCache.clear();
  };

  return {
    root,
    foundation,
    floor1,
    floor1SectionCaps,
    floor2,
    floor2SectionCaps,
    gableUpperWalls,
    roof,
    interiorLights,
    bounds,
    assemblyUniform,
    dispose,
  };
}
