import * as THREE from 'three';
import { describe, expect, it, vi } from 'vitest';
import {
  FOUNDATION_TYPE_IDS,
  FURNITURE_KINDS,
  ROOF_MATERIAL_IDS,
  WALL_SYSTEM_IDS,
  type FurnitureSlotSpec,
  type HouseBlueprint,
  type HouseMaterialProvider,
  type HouseVisualConfig,
} from '@/contracts';
import {
  ACACIA_BLUEPRINT,
  BEGONIA_BLUEPRINT,
  CATALOG_BLUEPRINT_LIST,
  JUNKO_BLUEPRINT,
} from '@/domain/blueprints';
import { generateCustomBlueprint } from '@/domain/custom-generator';
import {
  ASSEMBLY_STAGES,
  compileHouseGeometry,
  createDefaultHouseMaterialProvider,
  evaluateRoofHeightAt,
  patchAssemblyMaterial,
  stampAssemblyAttributes,
  stampAssemblyAttributesPerVertex,
} from '@/engine/geometry';

/* -------------------------------------------------------------------------- */
/*  Rich Realistic Test Fixtures (2-Story Chalet with Void, Gables, Annex)    */
/* -------------------------------------------------------------------------- */

function makeBaseConfig(overrides?: Partial<HouseVisualConfig>): HouseVisualConfig {
  return {
    wallSystem: 'insulated_gutex_200',
    facadeColor: 'golden_honey',
    roofColor: 'ral_7024_graphite',
    trimColor: 'chocolate_ears',
    roofMaterial: 'metal_tile',
    foundationType: 'pile_grillage',
    ...overrides,
  };
}

function makeAllFurnitureSlots(): FurnitureSlotSpec[] {
  return FURNITURE_KINDS.map((kind, i) => ({
    id: `furn_${kind}`,
    kind,
    position: [-3.2 + (i % 5) * 1.5, -2.2 + Math.floor(i / 5) * 1.3] as const,
    rotationY: (i % 4) * (Math.PI / 2),
  }));
}

function makeShowcaseTwoStoryBlueprint(overrides?: {
  cornerCapMode?: HouseBlueprint['architecturalStyle']['cornerCapMode'];
  defaultCasingStyle?: HouseBlueprint['architecturalStyle']['defaultCasingStyle'];
}): HouseBlueprint {
  const f1Elev = 0.5;
  const f1WallH = 2.8;
  const f2Elev = 3.55;
  const f2WallH = 1.65;

  return {
    id: 'acacia',
    nameRu: 'Тестовый Дом',
    taglineRu: 'Эталонный двухэтажный дом для тестов компилятора',
    archetypeRu: 'Шале со вторым светом',
    isCatalogProject: true,
    baseWarmContourRub: 9_425_000,
    specs: {
      totalAreaM2: 140,
      footprintWidthM: 10,
      footprintDepthM: 8,
      overallWidthM: 12,
      overallDepthM: 10,
      floors: 2,
      bedrooms: 3,
      bathrooms: 2,
      hasSecondLight: true,
      hasSauna: true,
      dimensionsLabelRu: '10,0 × 8,0 м',
    },
    defaultConfig: makeBaseConfig(),
    architecturalStyle: {
      cornerCapMode: overrides?.cornerCapMode ?? 'white_plank',
      defaultCasingStyle: overrides?.defaultCasingStyle ?? 'eared_dark',
      hasGableBrackets: true,
      hasChimney: true,
      chimneyPosition: [1.5, -0.5],
      hasWhiteSoffits: true,
    },
    foundation: {
      defaultType: 'pile_grillage',
      heightAboveGround: f1Elev,
      mainFootprint: [
        [-5, -4],
        [5, -4],
        [5, 4],
        [-5, 4],
      ],
      terraceFootprints: [
        {
          id: 'front_terrace',
          polygon: [
            [-5, 4],
            [5, 4],
            [5, 6],
            [-5, 6],
          ],
          deckElevationY: f1Elev,
          roofed: true,
        },
      ],
      entrySteps: [
        {
          id: 'main_steps',
          origin: [0, 6],
          width: 2.0,
          depth: 0.9,
          rotationY: 0,
          stepsCount: 3,
        },
      ],
    },
    floors: [
      {
        level: 1,
        elevationY: f1Elev,
        wallHeight: f1WallH,
        slabThickness: 0.22,
        slabPolygon: [
          [-5, -4],
          [5, -4],
          [5, 4],
          [-5, 4],
        ],
        walls: [
          {
            id: 'f1_south',
            start: [-5, 4],
            end: [5, 4],
            role: 'exterior',
            pererubStart: true,
            pererubEnd: true,
            openings: [
              {
                id: 'begonia_grid_win',
                kind: 'window',
                offsetAlongWall: 1.0,
                width: 1.5,
                height: 1.4,
                sillHeight: 0.85,
                mullions: { cols: 3, rows: 3 },
                casingStyle: 'eared_dark',
              },
              {
                id: 'entry_door',
                kind: 'door_exterior',
                offsetAlongWall: 4.4,
                width: 1.0,
                height: 2.1,
                sillHeight: 0,
                hasGlazing: true,
              },
              {
                id: 'panoramic_living',
                kind: 'panoramic',
                offsetAlongWall: 6.5,
                width: 2.4,
                height: 2.2,
                sillHeight: 0.2,
                mullions: { cols: 3, rows: 1, transomHeight: 1.7 },
              },
            ],
          },
          {
            id: 'f1_east',
            start: [5, 4],
            end: [5, -4],
            role: 'exterior',
            pererubStart: true,
            pererubEnd: true,
            openings: [],
          },
          {
            id: 'f1_north',
            start: [5, -4],
            end: [-5, -4],
            role: 'exterior',
            pererubStart: true,
            pererubEnd: true,
            openings: [],
          },
          {
            id: 'f1_west',
            start: [-5, -4],
            end: [-5, 4],
            role: 'exterior',
            pererubStart: true,
            pererubEnd: true,
            openings: [],
          },
          {
            id: 'f1_partition_center',
            start: [0, -4],
            end: [0, 4],
            role: 'partition',
            thicknessOverride: 0.12,
            openings: [
              {
                id: 'int_door_1',
                kind: 'door_interior',
                offsetAlongWall: 1.2,
                width: 0.9,
                height: 2.05,
                sillHeight: 0,
              },
              {
                id: 'arch_1',
                kind: 'arch',
                offsetAlongWall: 4.5,
                width: 1.6,
                height: 2.2,
                sillHeight: 0,
              },
            ],
          },
        ],
        rooms: [
          {
            id: 'living',
            nameRu: 'Гостиная',
            kind: 'living',
            polygon: [
              [0, -4],
              [5, -4],
              [5, 4],
              [0, 4],
            ],
            declaredAreaM2: 38,
            labelPosition: [2.5, 0],
            floorMaterial: 'oak_parquet',
            furniture: makeAllFurnitureSlots().slice(0, 10),
          },
          {
            id: 'sauna_and_bath',
            nameRu: 'Парная и С/У',
            kind: 'sauna',
            polygon: [
              [-5, -4],
              [0, -4],
              [0, 0],
              [-5, 0],
            ],
            declaredAreaM2: 18,
            labelPosition: [-2.5, -2],
            floorMaterial: 'cedar_slats',
            furniture: makeAllFurnitureSlots().slice(10),
          },
          {
            id: 'vestibule',
            nameRu: 'Тамбур',
            kind: 'vestibule',
            polygon: [
              [-5, 0],
              [0, 0],
              [0, 4],
              [-5, 4],
            ],
            declaredAreaM2: 18,
            labelPosition: [-2.5, 2],
            floorMaterial: 'ceramic_tile',
            furniture: [],
          },
        ],
        columns: [
          {
            id: 'col_fl',
            position: [-4.8, 5.8],
            height: 2.6,
            sectionSize: 0.18,
            colorRole: 'trim',
            hasDecorativeBracket: true,
          },
          {
            id: 'col_fr',
            position: [4.8, 5.8],
            height: 2.6,
            sectionSize: 0.18,
            colorRole: 'dark',
          },
        ],
        railings: [
          {
            id: 'rail_porch_left',
            start: [-4.8, 5.8],
            end: [-1.1, 5.8],
            height: 0.95,
            style: 'balusters',
            colorRole: 'trim',
          },
          {
            id: 'rail_porch_right',
            start: [1.1, 5.8],
            end: [4.8, 5.8],
            height: 0.95,
            style: 'horizontal_slats',
            colorRole: 'dark',
          },
        ],
        stairs: [
          {
            id: 'main_stair',
            kind: 'u_shaped',
            origin: [-1.5, -1.5],
            totalWidth: 2.0,
            totalDepth: 2.8,
            flightWidth: 0.95,
            rotationY: 0,
            riseHeight: f2Elev - f1Elev,
            stepsCount: 16,
            turnDirection: 'right',
          },
        ],
      },
      {
        level: 2,
        elevationY: f2Elev,
        wallHeight: f2WallH,
        slabThickness: 0.25,
        slabPolygon: [
          [-5, -4],
          [5, -4],
          [5, 4],
          [-5, 4],
        ],
        // Acacia-style Второй свет double-height cutout in SE quadrant [1..4.5, 0.5..3.5]
        voidCutouts: [
          [
            [1.0, 0.5],
            [4.5, 0.5],
            [4.5, 3.5],
            [1.0, 3.5],
          ],
        ],
        walls: [
          {
            id: 'f2_gable_south',
            start: [-5, 4],
            end: [5, 4],
            role: 'exterior',
            pererubStart: true,
            pererubEnd: true,
            extendsToRoof: true,
            openings: [
              // Junko-style left sloped trapezoid window
              {
                id: 'trap_left',
                kind: 'window',
                offsetAlongWall: 0.8,
                width: 1.8,
                height: 1.1,
                sillHeight: 0.8,
                topShape: 'trapezoid_right',
                topRiseHeight: 0.75,
                mullions: { cols: 2, rows: 1 },
              },
              // Acacia-style center gable triangle pentagon window rising into gableUpperWalls
              {
                id: 'gable_center',
                kind: 'panoramic',
                offsetAlongWall: 3.8,
                width: 2.4,
                height: 1.5,
                sillHeight: 0.6,
                topShape: 'gable_triangle',
                topRiseHeight: 0.9,
                mullions: { cols: 3, rows: 1, transomHeight: 1.3 },
              },
              // Junko-style right sloped trapezoid window
              {
                id: 'trap_right',
                kind: 'window',
                offsetAlongWall: 7.4,
                width: 1.8,
                height: 1.1,
                sillHeight: 0.8,
                topShape: 'trapezoid_left',
                topRiseHeight: 0.75,
                mullions: { cols: 2, rows: 1 },
              },
            ],
          },
          {
            id: 'f2_east',
            start: [5, 4],
            end: [5, -4],
            role: 'exterior',
            pererubStart: true,
            pererubEnd: true,
            openings: [],
          },
          {
            id: 'f2_gable_north',
            start: [5, -4],
            end: [-5, -4],
            role: 'exterior',
            pererubStart: true,
            pererubEnd: true,
            extendsToRoof: true,
            openings: [],
          },
          {
            id: 'f2_west',
            start: [-5, -4],
            end: [-5, 4],
            role: 'exterior',
            pererubStart: true,
            pererubEnd: true,
            openings: [],
          },
        ],
        rooms: [
          {
            id: 'master_bed',
            nameRu: 'Мастер-спальня',
            kind: 'bedroom',
            polygon: [
              [-5, -4],
              [0, -4],
              [0, 4],
              [-5, 4],
            ],
            declaredAreaM2: 36,
            labelPosition: [-2.5, 0],
            floorMaterial: 'oak_parquet',
            furniture: [
              { kind: 'bed_double', position: [-3.0, -1.0], rotationY: 0 },
              { kind: 'desk', position: [-1.5, 2.5], rotationY: Math.PI },
            ],
          },
          {
            id: 'second_light_void',
            nameRu: 'Второй свет',
            kind: 'second_light',
            polygon: [
              [1.0, 0.5],
              [4.5, 0.5],
              [4.5, 3.5],
              [1.0, 3.5],
            ],
            declaredAreaM2: 10.5,
            labelPosition: [2.75, 2.0],
            floorMaterial: 'oak_parquet',
            furniture: [],
          },
        ],
        columns: [],
        railings: [
          {
            id: 'gallery_rail',
            start: [1.0, 0.5],
            end: [1.0, 3.5],
            height: 1.0,
            style: 'glass_minimal',
            isInterior: true,
          },
        ],
        stairs: [],
      },
    ],
    roof: [
      {
        id: 'main_west_slope',
        footprintPolygon: [
          [-5.7, -4.7],
          [0, -4.7],
          [0, 4.7],
          [-5.7, 4.7],
        ],
        ridgeOrAnchorPoint: [0, 7.6, 0],
        slopeDirection: [-1, 0],
        pitchDeg: 26,
        rafterSpacing: 0.6,
        overhangSoffit: true,
        gableBrackets: true,
        belongsToFloorLayer: 2,
        hasGutter: true,
      },
      {
        id: 'main_east_slope',
        footprintPolygon: [
          [0, -4.7],
          [5.7, -4.7],
          [5.7, 4.7],
          [0, 4.7],
        ],
        ridgeOrAnchorPoint: [0, 7.6, 0],
        slopeDirection: [1, 0],
        pitchDeg: 26,
        rafterSpacing: 0.6,
        overhangSoffit: true,
        gableBrackets: true,
        belongsToFloorLayer: 2,
        hasGutter: true,
      },
      {
        id: 'terrace_canopy',
        footprintPolygon: [
          [-5.4, 4.0],
          [5.4, 4.0],
          [5.4, 6.4],
          [-5.4, 6.4],
        ],
        ridgeOrAnchorPoint: [0, 3.5, 4.0],
        slopeDirection: [0, 1],
        pitchDeg: 14,
        rafterSpacing: 0.65,
        overhangSoffit: true,
        belongsToFloorLayer: 1,
        hasGutter: true,
      },
    ],
    povPortals: [],
  };
}

function assertValidBufferGeometry(geo: THREE.BufferGeometry, meshName: string): void {
  const pos = geo.getAttribute('position');
  const norm = geo.getAttribute('normal');
  const uv = geo.getAttribute('uv');
  const aStage = geo.getAttribute('aStage');
  const aBuildOrder = geo.getAttribute('aBuildOrder');
  const aAnchor = geo.getAttribute('aAnchor');

  expect(pos, `${meshName} missing position`).toBeDefined();
  expect(norm, `${meshName} missing normal`).toBeDefined();
  expect(uv, `${meshName} missing uv`).toBeDefined();
  expect(aStage, `${meshName} missing aStage`).toBeDefined();
  expect(aBuildOrder, `${meshName} missing aBuildOrder`).toBeDefined();
  expect(aAnchor, `${meshName} missing aAnchor`).toBeDefined();

  const vCount = pos.count;
  expect(vCount, `${meshName} empty position`).toBeGreaterThan(0);
  expect(norm.count).toBe(vCount);
  expect(aStage.count).toBe(vCount);
  expect(aBuildOrder.count).toBe(vCount);
  expect(aAnchor.count).toBe(vCount);

  const posArr = pos.array as Float32Array;
  for (let i = 0; i < posArr.length; i++) {
    if (!Number.isFinite(posArr[i])) {
      throw new Error(`${meshName} non-finite position[${i}] = ${posArr[i]}`);
    }
  }

  const normArr = norm.array as Float32Array;
  for (let i = 0; i < vCount; i++) {
    const nx = normArr[i * 3]!;
    const ny = normArr[i * 3 + 1]!;
    const nz = normArr[i * 3 + 2]!;
    if (!Number.isFinite(nx) || !Number.isFinite(ny) || !Number.isFinite(nz)) {
      throw new Error(`${meshName} non-finite normal at vertex ${i}`);
    }
    const len = Math.hypot(nx, ny, nz);
    if (len < 0.95 || len > 1.05) {
      throw new Error(`${meshName} non-unit normal len=${len} at vertex ${i}`);
    }
  }

  const stageArr = aStage.array as Float32Array;
  const orderArr = aBuildOrder.array as Float32Array;
  for (let i = 0; i < vCount; i++) {
    const s = stageArr[i]!;
    const o = orderArr[i]!;
    if (!Number.isFinite(s) || s < 0 || s > 6) {
      throw new Error(`${meshName} invalid aStage=${s} at vertex ${i}`);
    }
    if (!Number.isFinite(o) || o < 0 || o > 1) {
      throw new Error(`${meshName} invalid aBuildOrder=${o} at vertex ${i}`);
    }
  }

  const index = geo.getIndex();
  if (index) {
    expect(index.count % 3).toBe(0);
    expect(index.count).toBeGreaterThan(0);
    const idxArr = index.array;
    for (let i = 0; i < index.count; i++) {
      const idx = idxArr[i]!;
      if (idx < 0 || idx >= vCount) {
        throw new Error(`${meshName} out-of-range index[${i}]=${idx} (vCount=${vCount})`);
      }
    }
  }
}

function collectMeshes(obj: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  obj.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      meshes.push(child);
    }
  });
  return meshes;
}

function countTriangles(obj: THREE.Object3D): number {
  let tris = 0;
  for (const m of collectMeshes(obj)) {
    const idx = m.geometry.getIndex();
    if (idx) {
      tris += idx.count / 3;
    } else {
      tris += (m.geometry.getAttribute('position')?.count ?? 0) / 3;
    }
  }
  return tris;
}

/* -------------------------------------------------------------------------- */
/*  Test Suites                                                               */
/* -------------------------------------------------------------------------- */

describe('assemblyShaderHook', () => {
  it('stamps uniform and per-vertex aStage, aBuildOrder, and aAnchor attributes', () => {
    const box = new THREE.BoxGeometry(1, 2, 1);
    stampAssemblyAttributes(box, ASSEMBLY_STAGES.FLOOR1_EXTERIOR_WALLS, 0.42);
    const stageAttr = box.getAttribute('aStage');
    const orderAttr = box.getAttribute('aBuildOrder');
    const anchorAttr = box.getAttribute('aAnchor');

    expect(stageAttr.count).toBe(box.getAttribute('position').count);
    expect(stageAttr.getX(0)).toBeCloseTo(2);
    expect(orderAttr.getX(0)).toBeCloseTo(0.42);
    expect(anchorAttr.getY(0)).toBeCloseTo(-1); // bottom-center of 2m centered box

    stampAssemblyAttributesPerVertex(box, (_x, y) => ({
      stage: y > 0 ? 4 : 2,
      buildOrder: y > 0 ? 0.9 : 0.1,
    }));
    const stages = Array.from(box.getAttribute('aStage').array as Float32Array);
    expect(stages.includes(4)).toBe(true);
    expect(stages.includes(2)).toBe(true);
    box.dispose();
  });

  it('clones baseMaterial per house instance and chains existing onBeforeCompile + customProgramCacheKey', () => {
    const seasonalUniform = { value: 0.85 };
    const seasonalHook = vi.fn((shader: THREE.WebGLProgramParametersWithUniforms) => {
      shader.uniforms.uSnowAmount = seasonalUniform;
      shader.fragmentShader = `// SEASONAL_PATCH\n${shader.fragmentShader}`;
    });

    const base = new THREE.MeshStandardMaterial({ color: 0xcc9966 });
    base.userData = { seasonalUniform };
    base.onBeforeCompile = seasonalHook;
    base.customProgramCacheKey = () => 'seasonal_snow_v1';

    const uniformA = { value: 7.0 };
    const uniformB = { value: 2.3 };
    const matA = patchAssemblyMaterial(base, uniformA);
    const matB = patchAssemblyMaterial(base, uniformB);

    expect(matA).not.toBe(base);
    expect(matB).not.toBe(base);
    expect(matA).not.toBe(matB);

    // Live seasonal uniform reference in userData must survive clone!
    expect(matA.userData.seasonalUniform).toBe(seasonalUniform);
    expect(matA.userData.assemblyUniform).toBe(uniformA);
    expect(matB.userData.assemblyUniform).toBe(uniformB);

    // Cache key must chain both seasonal and assembly keys
    expect(matA.customProgramCacheKey()).toContain('seasonal_snow_v1');
    expect(matA.customProgramCacheKey()).toContain('kedr_assembly_v1');

    // Simulate Three.js WebGLPrograms shader compilation
    const mockShaderA = {
      uniforms: {} as Record<string, THREE.IUniform>,
      vertexShader: '#include <common>\nvoid main() {\n#include <begin_vertex>\n#include <project_vertex>\n}',
      fragmentShader: 'void main() {}',
    } as unknown as THREE.WebGLProgramParametersWithUniforms;

    const mockShaderB = {
      uniforms: {} as Record<string, THREE.IUniform>,
      vertexShader: '#include <common>\nvoid main() {\n#include <begin_vertex>\n#include <project_vertex>\n}',
      fragmentShader: 'void main() {}',
    } as unknown as THREE.WebGLProgramParametersWithUniforms;

    matA.onBeforeCompile(mockShaderA, {} as THREE.WebGLRenderer);
    matB.onBeforeCompile(mockShaderB, {} as THREE.WebGLRenderer);

    expect(seasonalHook).toHaveBeenCalledTimes(2);
    expect(mockShaderA.uniforms.uSnowAmount).toBe(seasonalUniform);
    expect(mockShaderA.uniforms.uAssemblyProgress).toBe(uniformA);
    expect(mockShaderB.uniforms.uAssemblyProgress).toBe(uniformB);
    expect(mockShaderA.fragmentShader).toContain('SEASONAL_PATCH');
    expect(mockShaderA.vertexShader).toContain('uAssemblyProgress');
    expect(mockShaderA.vertexShader).toContain('aStage');
    expect(mockShaderA.vertexShader).toContain('aBuildOrder');

    // Mutating Plot #4 uniformB never affects Showcase uniformA
    uniformB.value = 4.1;
    expect(mockShaderA.uniforms.uAssemblyProgress?.value).toBe(7.0);
    expect(mockShaderB.uniforms.uAssemblyProgress?.value).toBe(4.1);

    base.dispose();
    matA.dispose();
    matB.dispose();
  });
});

describe('compileHouseGeometry core parametric compiler', () => {
  it('compiles a full 2-story showcase house with valid BufferGeometries, all 7 stages, and fast performance', () => {
    const bp = makeShowcaseTwoStoryBlueprint();
    const cfg = makeBaseConfig();

    const t0 = performance.now();
    const assembly = compileHouseGeometry(bp, cfg);
    const elapsedMs = performance.now() - t0;

    // Verify full hierarchy
    expect(assembly.root.children).toContain(assembly.foundation);
    expect(assembly.root.children).toContain(assembly.floor1);
    expect(assembly.root.children).toContain(assembly.floor1SectionCaps);
    expect(assembly.root.children).toContain(assembly.floor2);
    expect(assembly.root.children).toContain(assembly.floor2SectionCaps);
    expect(assembly.root.children).toContain(assembly.gableUpperWalls);
    expect(assembly.root.children).toContain(assembly.roof);
    expect(assembly.root.children).toContain(assembly.interiorLights);

    // Section caps MUST be hidden by default until Dollhouse controller lifts the roof
    expect(assembly.floor1SectionCaps.visible).toBe(false);
    expect(assembly.floor2SectionCaps.visible).toBe(false);
    expect(collectMeshes(assembly.floor1SectionCaps).length).toBeGreaterThan(0);
    expect(collectMeshes(assembly.floor2SectionCaps).length).toBeGreaterThan(0);

    // Every single compiled mesh must have valid finite geometry and assembly attributes
    const allMeshes = collectMeshes(assembly.root);
    expect(allMeshes.length).toBeGreaterThan(10);

    const observedStages = new Set<number>();
    for (const mesh of allMeshes) {
      assertValidBufferGeometry(mesh.geometry, mesh.name);
      const stageArr = mesh.geometry.getAttribute('aStage').array as Float32Array;
      for (let i = 0; i < stageArr.length; i++) {
        observedStages.add(Math.round(stageArr[i]!));
      }
    }

    // All 7 construction stages 0..6 must be populated
    for (let s = 0; s <= 6; s++) {
      expect(observedStages.has(s), `Missing assembly stage ${s}`).toBe(true);
    }

    // Gable upper walls must sit strictly above floor 2 plate height
    const gableMeshes = collectMeshes(assembly.gableUpperWalls);
    expect(gableMeshes.length).toBeGreaterThan(0);
    const gableBox = new THREE.Box3();
    for (const gm of gableMeshes) {
      gm.geometry.computeBoundingBox();
      if (gm.geometry.boundingBox) {
        gableBox.union(gm.geometry.boundingBox);
      }
    }
    const f2PlateY = bp.floors[1]!.elevationY + bp.floors[1]!.wallHeight;
    expect(gableBox.min.y).toBeGreaterThanOrEqual(f2PlateY - 0.02);
    expect(gableBox.max.y).toBeGreaterThan(f2PlateY + 1.5);

    // Roof sub-groups must be tagged with belongsToFloorLayer (1 for canopy, 2 for main roof + chimney)
    const floor1Roofs = assembly.roof.children.filter((g) => g.userData.belongsToFloorLayer === 1);
    const floor2Roofs = assembly.roof.children.filter((g) => g.userData.belongsToFloorLayer === 2);
    expect(floor1Roofs.length).toBe(1);
    expect(floor2Roofs.length).toBe(3); // 2 main slopes + chimney

    // Exactly 1 central warm 2700K non-shadow PointLight inside interiorLights (60 FPS PBR budget)
    const pointLights = assembly.interiorLights.children.filter(
      (c): c is THREE.PointLight => c instanceof THREE.PointLight,
    );
    expect(pointLights.length).toBe(1);
    const pl = pointLights[0]!;
    expect(pl.castShadow).toBe(false);
    expect(pl.color.getHex()).toBe(0xffb469);
    expect(pl.distance).toBe(9.5);
    expect(pl.decay).toBe(1.8);
    expect(assembly.interiorLights.getObjectByName('exterior_entry_sconces')).toBeDefined();

    // Bounding box sanity check
    expect(assembly.bounds.isEmpty()).toBe(false);
    expect(assembly.bounds.max.y).toBeGreaterThan(7.5);
    expect(assembly.bounds.max.x - assembly.bounds.min.x).toBeGreaterThan(10);

    // Steady-state warm compilation speed & 60 FPS draw-call / triangle budgets
    let warmElapsedMs = Infinity;
    for (let i = 0; i < 2; i++) {
      const warmStart = performance.now();
      const warmAssembly = compileHouseGeometry(bp, cfg);
      warmElapsedMs = Math.min(warmElapsedMs, performance.now() - warmStart);
      warmAssembly.dispose();
    }

    expect(elapsedMs).toBeLessThan(100);
    expect(warmElapsedMs).toBeLessThan(28);
    expect(allMeshes.length).toBeLessThanOrEqual(50);
    expect(countTriangles(assembly.root)).toBeLessThan(65_000);

    assembly.dispose();
  });

  it('distinguishes timber_courses (beveled logs + pererubs + end-grain + white corner planks) from clt_thermo_220 (flush 90° smooth panels)', () => {
    const bp = makeShowcaseTwoStoryBlueprint({ cornerCapMode: 'white_plank' });

    const timber = compileHouseGeometry(bp, makeBaseConfig({ wallSystem: 'insulated_gutex_200' }));
    const clt = compileHouseGeometry(bp, makeBaseConfig({ wallSystem: 'clt_thermo_220' }));

    const timberF1Meshes = collectMeshes(timber.floor1);
    const cltF1Meshes = collectMeshes(clt.floor1);

    // Timber emits end_grain_timber caps on pererubs; CLT has zero pererubs and zero end_grain_timber
    expect(timberF1Meshes.some((m) => m.userData.materialRole === 'end_grain_timber')).toBe(true);
    expect(cltF1Meshes.some((m) => m.userData.materialRole === 'end_grain_timber')).toBe(false);

    // Timber facade walls extend past +-5.0m by pererub overhang (~0.24m), while CLT stops flush at 5.0 + halfThickness (0.11m)
    const timberFacade = timberF1Meshes.find((m) => m.userData.materialRole === 'facade_timber')!;
    const cltFacade = cltF1Meshes.find((m) => m.userData.materialRole === 'facade_timber')!;
    timberFacade.geometry.computeBoundingBox();
    cltFacade.geometry.computeBoundingBox();

    expect(timberFacade.geometry.boundingBox!.max.x).toBeGreaterThan(5.2);
    expect(cltFacade.geometry.boundingBox!.max.x).toBeLessThan(5.15);
    expect(cltFacade.geometry.boundingBox!.max.x).toBeGreaterThan(5.09);

    // Beveled timber courses produce significantly richer course geometry than smooth vertical CLT panels
    expect(countTriangles(timber.floor1)).toBeGreaterThan(countTriangles(clt.floor1));

    timber.dispose();
    clt.dispose();
  });

  it('compiles all 6 wall systems, 3 roof materials, and 3 foundation types cleanly', () => {
    const bp = makeShowcaseTwoStoryBlueprint();

    for (const wallSystem of WALL_SYSTEM_IDS) {
      const a = compileHouseGeometry(bp, makeBaseConfig({ wallSystem }));
      expect(collectMeshes(a.root).length).toBeGreaterThan(8);
      for (const m of collectMeshes(a.root)) {
        assertValidBufferGeometry(m.geometry, `${wallSystem}:${m.name}`);
      }
      a.dispose();
    }

    const roofTriCounts = new Map<string, number>();
    for (const roofMaterial of ROOF_MATERIAL_IDS) {
      const a = compileHouseGeometry(bp, makeBaseConfig({ roofMaterial }));
      roofTriCounts.set(roofMaterial, countTriangles(a.roof));
      a.dispose();
    }
    // Only standing_seam emits 3D lock ribs; metal_tile and soft_shingle emit zero solar-grid 3D relief boxes
    expect(roofTriCounts.get('standing_seam')).toBeGreaterThan(roofTriCounts.get('metal_tile')!);
    expect(roofTriCounts.get('metal_tile')).toBe(roofTriCounts.get('soft_shingle')!);

    const foundTriCounts = new Map<string, number>();
    for (const foundationType of FOUNDATION_TYPE_IDS) {
      const a = compileHouseGeometry(bp, makeBaseConfig({ foundationType }));
      foundTriCounts.set(foundationType, countTriangles(a.foundation));
      a.dispose();
    }
    // pile_grillage adds perimeter cylindrical screw piles
    expect(foundTriCounts.get('pile_grillage')).toBeGreaterThan(foundTriCounts.get('monolith_slab')!);
  });

  it('punches exact floor 2 voidCutouts holes (Acacia Второй свет) with zero floor triangles covering the void', () => {
    const bp = makeShowcaseTwoStoryBlueprint();
    const assembly = compileHouseGeometry(bp, makeBaseConfig());

    const f2Meshes = collectMeshes(assembly.floor2);
    const f2Elev = bp.floors[1]!.elevationY;
    const voidMinX = 1.05;
    const voidMaxX = 4.45;
    const voidMinZ = 0.55;
    const voidMaxZ = 3.45;

    // Check every horizontal slab/floor triangle at floor 2 elevation: none may have its centroid inside the void!
    for (const mesh of f2Meshes) {
      const pos = mesh.geometry.getAttribute('position');
      const norm = mesh.geometry.getAttribute('normal');
      const idx = mesh.geometry.getIndex();
      if (!idx) continue;

      for (let t = 0; t < idx.count; t += 3) {
        const ia = idx.getX(t);
        const ib = idx.getX(t + 1);
        const ic = idx.getX(t + 2);
        const ny = (norm.getY(ia) + norm.getY(ib) + norm.getY(ic)) / 3;
        const cy = (pos.getY(ia) + pos.getY(ib) + pos.getY(ic)) / 3;

        // Only inspect upward-facing floor/slab triangles at floor 2 slab height
        if (ny > 0.9 && Math.abs(cy - f2Elev) < 0.04) {
          const cx = (pos.getX(ia) + pos.getX(ib) + pos.getX(ic)) / 3;
          const cz = (pos.getZ(ia) + pos.getZ(ib) + pos.getZ(ic)) / 3;
          const insideVoid =
            cx > voidMinX && cx < voidMaxX && cz > voidMinZ && cz < voidMaxZ;
          expect(
            insideVoid,
            `Unexpected floor 2 slab triangle at (${cx.toFixed(2)}, ${cz.toFixed(2)}) inside Второй свет void!`,
          ).toBe(false);
        }
      }
    }

    assembly.dispose();
  });

  it('compiles sloped trapezoid and gable_triangle windows with glazing, mullions, and Begonia dark eared casings', () => {
    const bp = makeShowcaseTwoStoryBlueprint({ defaultCasingStyle: 'eared_dark' });
    const assembly = compileHouseGeometry(
      bp,
      makeBaseConfig({ trimColor: 'chocolate_ears' }),
    );

    const f1Meshes = collectMeshes(assembly.floor1);
    const f2Meshes = collectMeshes(assembly.floor2);

    // Begonia dark_eared_casing must be emitted when trimColor === 'chocolate_ears'
    expect(f1Meshes.some((m) => m.userData.materialRole === 'dark_eared_casing')).toBe(true);
    expect(f2Meshes.some((m) => m.userData.materialRole === 'dark_eared_casing')).toBe(true);

    // Glass glazing must exist on both floors and never cast shadows
    const f2Glass = f2Meshes.find((m) => m.userData.materialRole === 'glass');
    expect(f2Glass).toBeDefined();
    expect(f2Glass!.castShadow).toBe(false);

    // The center gable_triangle window extends up to elevationY + 0.6 + 1.5 + 0.9 = 6.55m
    f2Glass!.geometry.computeBoundingBox();
    expect(f2Glass!.geometry.boundingBox!.max.y).toBeGreaterThan(6.35);

    assembly.dispose();
  });

  it('supports straight and l_shaped staircases as well as u_shaped staircases cleanly', () => {
    for (const kind of ['straight', 'l_shaped', 'u_shaped'] as const) {
      const bp = makeShowcaseTwoStoryBlueprint();
      const modified: HouseBlueprint = {
        ...bp,
        floors: [
          {
            ...bp.floors[0]!,
            stairs: [
              {
                id: `stair_${kind}`,
                kind,
                origin: [-1.5, -1.5],
                totalWidth: 2.0,
                totalDepth: 2.8,
                flightWidth: 0.95,
                rotationY: Math.PI / 4,
                riseHeight: 3.05,
                stepsCount: 15,
                turnDirection: 'left',
              },
            ],
          },
          bp.floors[1]!,
        ],
      };

      const assembly = compileHouseGeometry(modified, makeBaseConfig());
      for (const m of collectMeshes(assembly.floor1)) {
        assertValidBufferGeometry(m.geometry, `stair_${kind}:${m.name}`);
      }
      assembly.dispose();
    }
  });

  it('evaluates roof plane height accurately across multi-slope gable roof', () => {
    const bp = makeShowcaseTwoStoryBlueprint();
    const yRidge = evaluateRoofHeightAt(0, 0, bp.roof, 2);
    const yEaveEast = evaluateRoofHeightAt(5, 0, bp.roof, 2);
    const yEaveWest = evaluateRoofHeightAt(-5, 0, bp.roof, 2);

    expect(yRidge).toBeCloseTo(7.6, 4);
    expect(yEaveEast).toBeCloseTo(7.6 - 5 * Math.tan((26 * Math.PI) / 180), 4);
    expect(yEaveWest).toBeCloseTo(yEaveEast!, 4);
  });

  it('disposes all owned geometries and cloned materials without disposing external shared provider materials', () => {
    const bp = makeShowcaseTwoStoryBlueprint();
    const fallback = createDefaultHouseMaterialProvider();
    const sharedExternalMaterials = new Map<string, THREE.Material>();

    const externalProvider: HouseMaterialProvider = (role, config, blueprint) => {
      let mat = sharedExternalMaterials.get(role);
      if (!mat) {
        mat = fallback(role, config, blueprint);
        sharedExternalMaterials.set(role, mat);
      }
      return mat;
    };

    const assembly = compileHouseGeometry(bp, makeBaseConfig(), {
      materialProvider: externalProvider,
      initialAssemblyProgress: 0.0,
    });

    expect(assembly.assemblyUniform.value).toBe(0.0);

    const meshGeos = collectMeshes(assembly.root).map((m) => m.geometry);
    const geoDisposeSpies = meshGeos.map((g) => vi.spyOn(g, 'dispose'));

    const externalDisposeSpies = Array.from(sharedExternalMaterials.values()).map((m) =>
      vi.spyOn(m, 'dispose'),
    );

    const uniqueOwnedMaterials = new Set<THREE.Material>();
    for (const m of collectMeshes(assembly.root)) {
      if (!Array.isArray(m.material)) {
        uniqueOwnedMaterials.add(m.material);
      }
    }
    const ownedMatSpies = Array.from(uniqueOwnedMaterials).map((m) => vi.spyOn(m, 'dispose'));

    assembly.dispose();
    // Second dispose call should be a safe idempotent no-op
    assembly.dispose();

    for (const spy of geoDisposeSpies) {
      expect(spy).toHaveBeenCalledTimes(1);
    }
    for (const spy of ownedMatSpies) {
      expect(spy).toHaveBeenCalledTimes(1);
    }
    // External shared materials must NOT have been disposed by the house instance
    for (const spy of externalDisposeSpies) {
      expect(spy).not.toHaveBeenCalled();
    }

    for (const mat of sharedExternalMaterials.values()) {
      mat.dispose();
    }
  });

  it('compiles all 3 catalog houses cleanly with notched roof valleys, closed porch tympanums, stone plinths, slatted decks, anchored downspouts, and 1 PointLight per house', () => {
    const custom1F = generateCustomBlueprint({
      foundationType: 'pile_grillage',
      floors: 1,
      targetAreaM2: 110,
      roomsCount: 3,
      includeSauna: false,
      includeSecondLight: false,
      includeTerrace: true,
      wallSystem: 'insulated_gutex_200',
      roofStyle: 'gable',
      roofMaterial: 'metal_tile',
      facadeColor: 'golden_honey',
      roofColor: 'ral_7024_graphite',
      trimColor: 'white_ral9003',
      plotSotkas: 10,
      snappedCatalogId: null,
    });

    for (const bp of [...CATALOG_BLUEPRINT_LIST, custom1F]) {
      const assembly = compileHouseGeometry(bp, bp.defaultConfig);
      const allMeshes = collectMeshes(assembly.root);
      expect(allMeshes.length).toBeGreaterThan(10);
      for (const m of allMeshes) {
        assertValidBufferGeometry(m.geometry, `${bp.id}:${m.name}`);
      }

      // 1. Strict 1 PointLight per house for 60 FPS WebGL performance + warm porch-entry sconces
      const pointLights = assembly.interiorLights.children.filter(
        (c): c is THREE.PointLight => c instanceof THREE.PointLight,
      );
      expect(pointLights.length, `${bp.id} PointLight budget`).toBe(1);
      expect(pointLights[0]!.castShadow).toBe(false);
      expect(pointLights[0]!.color.getHex()).toBe(0xffb469);
      expect(pointLights[0]!.distance).toBe(9.5);
      expect(pointLights[0]!.decay).toBe(1.8);
      expect(assembly.interiorLights.getObjectByName('exterior_entry_sconces')).toBeDefined();

      // 2. Foundation plinth stone embeds cleanly down to -0.12m & slatted larch deck renders in foundation (NOT duplicated as interior room floor!)
      const foundMeshes = collectMeshes(assembly.foundation);
      const plinthMesh = foundMeshes.find((m) => m.userData.materialRole === 'plinth_stone')!;
      const deckMesh = foundMeshes.find((m) => m.userData.materialRole === 'floor_deck')!;
      expect(plinthMesh).toBeDefined();
      expect(deckMesh).toBeDefined();
      plinthMesh.geometry.computeBoundingBox();
      expect(plinthMesh.geometry.boundingBox!.min.y).toBeLessThanOrEqual(-0.11);

      // Exterior rooms must NOT emit floor_deck quads inside floor1!
      const f1FloorDeck = collectMeshes(assembly.floor1).find(
        (m) => m.userData.materialRole === 'floor_deck',
      );
      expect(f1FloorDeck, `${bp.id} exterior rooms must not duplicate floor_deck in floor1`).toBeUndefined();

      // 3. Section caps sit >= +0.004m above cut wall top Y (zero Z-fighting!)
      const f1CapMeshes = collectMeshes(assembly.floor1SectionCaps);
      expect(f1CapMeshes.length).toBeGreaterThan(0);
      const f1PlateY = bp.floors[0]!.elevationY + bp.floors[0]!.wallHeight;
      for (const capMesh of f1CapMeshes) {
        capMesh.geometry.computeBoundingBox();
        expect(capMesh.geometry.boundingBox!.min.y).toBeGreaterThanOrEqual(f1PlateY + 0.0039);
      }

      // 4. Every vertical downspout pipe must anchor cleanly onto a real exterior wall corner or ColumnSpec post (ZERO floating pipes!)
      const f1 = bp.floors[0]!;
      const f1ExtCorners: [number, number][] = [];
      for (const w of f1.walls) {
        if (w.role === 'exterior') {
          f1ExtCorners.push([w.start[0], w.start[1]], [w.end[0], w.end[1]]);
        }
      }
      const f1Cols = f1.columns;
      for (const roofMesh of collectMeshes(assembly.roof)) {
        if (roofMesh.userData.materialRole !== 'gutter_metal') continue;
        const pos = roofMesh.geometry.getAttribute('position');
        const norm = roofMesh.geometry.getAttribute('normal');
        const idx = roofMesh.geometry.getIndex();
        if (!idx) continue;
        for (let t = 0; t < idx.count; t += 3) {
          const ia = idx.getX(t);
          const ib = idx.getX(t + 1);
          const ic = idx.getX(t + 2);
          const ny = Math.abs((norm.getY(ia) + norm.getY(ib) + norm.getY(ic)) / 3);
          const cy = (pos.getY(ia) + pos.getY(ib) + pos.getY(ic)) / 3;
          // Inspect vertical downspout shaft triangles in lower 1.8m (above ground kickout, below eave elbow)
          if (ny < 0.15 && cy > 0.35 && cy < 1.85) {
            const cx = (pos.getX(ia) + pos.getX(ib) + pos.getX(ic)) / 3;
            const cz = (pos.getZ(ia) + pos.getZ(ib) + pos.getZ(ic)) / 3;
            const nearCol = f1Cols.some((c) => Math.hypot(c.position[0] - cx, c.position[1] - cz) <= 0.35);
            const nearCorner = f1ExtCorners.some(([wx, wz]) => Math.hypot(wx - cx, wz - cz) <= 0.42);
            expect(
              nearCol || nearCorner,
              `${bp.id}: floating downspout detected at (${cx.toFixed(2)}, ${cy.toFixed(2)}, ${cz.toFixed(2)}) in ${roofMesh.name}`,
            ).toBe(true);
          }
        }
      }

      assembly.dispose();
    }

    // 5. Acacia-specific forensic checks: zero main-roof slab inside 2F atrium, zero gutter spearing across glazed bay,
    //    grounded fireplace chimney, and zero gable purlin brackets penetrating behind or sitting in front of bay glazing!
    const acacia = compileHouseGeometry(ACACIA_BLUEPRINT, ACACIA_BLUEPRINT.defaultConfig);
    const acaciaMainFrontGroup = acacia.roof.getObjectByName('roof_plane_acacia-roof-main-front')!;
    expect(acaciaMainFrontGroup).toBeDefined();
    for (const m of collectMeshes(acaciaMainFrontGroup)) {
      const pos = m.geometry.getAttribute('position');
      const idx = m.geometry.getIndex();
      if (!idx) continue;
      for (let t = 0; t < idx.count; t += 3) {
        const ia = idx.getX(t);
        const ib = idx.getX(t + 1);
        const ic = idx.getX(t + 2);
        const cx = (pos.getX(ia) + pos.getX(ib) + pos.getX(ic)) / 3;
        const cz = (pos.getZ(ia) + pos.getZ(ib) + pos.getZ(ic)) / 3;
        if (m.userData.materialRole === 'gutter_metal') {
          expect(
            Math.abs(cx) < 2.2 && cz > 2.35,
            `Acacia main-front gutter spears glazed bay at (${cx.toFixed(2)}, ${cz.toFixed(2)})`,
          ).toBe(false);
        }
        if (m.userData.materialRole === 'roof_cladding' || m.userData.materialRole === 'soffit_wood') {
          const valleyZ = 0.0001 + (Math.abs(cx) / 2.3) * (2.48 - 0.0001);
          expect(
            Math.abs(cx) < 2.15 && cz > valleyZ + 0.08,
            `Acacia main-front roof intrudes into 2F cathedral atrium at (${cx.toFixed(2)}, ${cz.toFixed(2)})`,
          ).toBe(false);
        }
      }
    }

    // Verify Acacia cross-gable bay purlin brackets stay strictly outside the exterior wall face (Z >= 3.38m)
    // and never project in front of the 3 glazed openings (|X| < 1.45m)
    for (const bayRoofName of ['roof_plane_acacia-roof-bay-left', 'roof_plane_acacia-roof-bay-right']) {
      const bayGrp = acacia.roof.getObjectByName(bayRoofName)!;
      expect(bayGrp).toBeDefined();
      for (const m of collectMeshes(bayGrp)) {
        if (m.userData.materialRole !== 'soffit_wood') continue;
        const pos = m.geometry.getAttribute('position');
        const idx = m.geometry.getIndex();
        if (!idx) continue;
        for (let t = 0; t < idx.count; t += 3) {
          const ia = idx.getX(t);
          const ib = idx.getX(t + 1);
          const ic = idx.getX(t + 2);
          const cx = (pos.getX(ia) + pos.getX(ib) + pos.getX(ic)) / 3;
          const cy = (pos.getY(ia) + pos.getY(ib) + pos.getY(ic)) / 3;
          const cz = (pos.getZ(ia) + pos.getZ(ib) + pos.getZ(ic)) / 3;
          // Any wood beam well below the sloped soffit at the front bay overhang (Z > 3.15) is a gable bracket
          const soffitY = 6.1329 - Math.abs(cx) * Math.tan((35 * Math.PI) / 180) - 0.06;
          if (cy < soffitY - 0.04 && cz > 3.15 && Math.abs(cx) < 1.85) {
            expect(
              cz >= 3.38,
              `${bayRoofName} bracket pokes inside bay wall/glass at (${cx.toFixed(2)}, ${cy.toFixed(2)}, ${cz.toFixed(2)})`,
            ).toBe(true);
            expect(
              Math.abs(cx) >= 1.45,
              `${bayRoofName} bracket sits in front of glazed bay window at (${cx.toFixed(2)}, ${cy.toFixed(2)}, ${cz.toFixed(2)})`,
            ).toBe(true);
          }
        }
      }
    }

    // Verify Acacia chimney shaft extends down to Floor 1 slab (never floating in mid-air!)
    const acaciaChimney = acacia.roof.getObjectByName('roof_chimney')!;
    expect(acaciaChimney).toBeDefined();
    expect(acaciaChimney.userData.belongsToFloorLayer).toBe(2);
    const acaciaChimneyBox = new THREE.Box3().setFromObject(acaciaChimney);
    expect(acaciaChimneyBox.min.y).toBeLessThanOrEqual(ACACIA_BLUEPRINT.foundation.heightAboveGround + 0.12);
    acacia.dispose();

    // 6. Begonia-specific forensic checks: zero main-roof gutter spearing porches + closed porch gable tympanums
    const begonia = compileHouseGeometry(BEGONIA_BLUEPRINT, BEGONIA_BLUEPRINT.defaultConfig);
    for (const mainName of ['roof_plane_begonia-roof-main-front', 'roof_plane_begonia-roof-main-rear']) {
      const grp = begonia.roof.getObjectByName(mainName)!;
      for (const m of collectMeshes(grp)) {
        if (m.userData.materialRole !== 'gutter_metal') continue;
        const pos = m.geometry.getAttribute('position');
        const idx = m.geometry.getIndex();
        if (!idx) continue;
        for (let t = 0; t < idx.count; t += 3) {
          const ia = idx.getX(t);
          const ib = idx.getX(t + 1);
          const ic = idx.getX(t + 2);
          const cx = (pos.getX(ia) + pos.getX(ib) + pos.getX(ic)) / 3;
          expect(Math.abs(cx) < 2.15, `${mainName} gutter spears porch gable at x=${cx.toFixed(2)}`).toBe(false);
        }
      }
    }
    // Verify Begonia front porch gable tympanum & honey timber header beam are emitted
    const begFrontPorch = begonia.roof.getObjectByName('roof_plane_begonia-roof-porch-front-left')!;
    expect(
      collectMeshes(begFrontPorch).some((m) => m.userData.materialRole === 'facade_timber'),
      'Begonia front porch missing timber header beam',
    ).toBe(true);
    let begTympanumVerts = 0;
    for (const m of collectMeshes(begFrontPorch)) {
      if (m.userData.materialRole !== 'white_accent') continue;
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        if (Math.abs(x) < 1.5 && y > 3.25 && y < 4.02 && Math.abs(z - 5.53) < 0.12) {
          begTympanumVerts++;
        }
      }
    }
    expect(begTympanumVerts).toBeGreaterThan(20);
    begonia.dispose();

    // 7. Junko-specific forensic checks: zero sauna gutter spearing rear porch, closed front/rear porch tympanums,
    //    zero interior_wall poking outside exterior facade, zero mid-wall white_plank strip at (-4.735, -2.87)
    const junko = compileHouseGeometry(JUNKO_BLUEPRINT, JUNKO_BLUEPRINT.defaultConfig);
    const junkoSaunaGrp = junko.roof.getObjectByName('roof_plane_junko-roof-sauna-wing')!;
    for (const m of collectMeshes(junkoSaunaGrp)) {
      if (m.userData.materialRole !== 'gutter_metal') continue;
      const pos = m.geometry.getAttribute('position');
      const idx = m.geometry.getIndex();
      if (!idx) continue;
      for (let t = 0; t < idx.count; t += 3) {
        const ia = idx.getX(t);
        const ib = idx.getX(t + 1);
        const ic = idx.getX(t + 2);
        const cx = (pos.getX(ia) + pos.getX(ib) + pos.getX(ic)) / 3;
        const cz = (pos.getZ(ia) + pos.getZ(ib) + pos.getZ(ic)) / 3;
        expect(
          cx > -1.6 && cx < 2.1 && cz < -6.2,
          `Junko sauna gutter spears rear porch gable at (${cx.toFixed(2)}, ${cz.toFixed(2)})`,
        ).toBe(false);
      }
    }
    for (const floorGroup of [junko.floor1, junko.floor2]) {
      const intWallMesh = collectMeshes(floorGroup).find(
        (m) => m.userData.materialRole === 'interior_wall',
      );
      if (intWallMesh) {
        intWallMesh.geometry.computeBoundingBox();
        const bb = intWallMesh.geometry.boundingBox!;
        expect(bb.min.x).toBeGreaterThan(-4.88);
        expect(bb.max.x).toBeLessThan(4.88);
        expect(bb.max.z).toBeLessThan(5.73);
        expect(bb.min.z).toBeGreaterThan(-5.73);
      }
    }
    const junkoF1White = collectMeshes(junko.floor1).find(
      (m) => m.userData.materialRole === 'white_accent',
    )!;
    const wPos = junkoF1White.geometry.getAttribute('position');
    let strayMidLeftVerts = 0;
    for (let i = 0; i < wPos.count; i++) {
      const x = wPos.getX(i);
      const z = wPos.getZ(i);
      if (Math.abs(x - -4.735) < 0.16 && Math.abs(z - -2.87) < 0.35) {
        strayMidLeftVerts++;
      }
    }
    expect(strayMidLeftVerts).toBe(0);

    // Verify Junko front & rear porch gable tympanums are closed with horizontal boarding
    for (const [grpName, targetZ, minY, maxY] of [
      ['roof_plane_junko-roof-porch-front-left', 7.08, 3.38, 3.84],
      ['roof_plane_junko-roof-porch-rear-left', -6.82, 3.2, 3.7],
    ] as const) {
      const porchGrp = junko.roof.getObjectByName(grpName)!;
      let tympVerts = 0;
      for (const m of collectMeshes(porchGrp)) {
        if (m.userData.materialRole !== 'white_accent') continue;
        const pos = m.geometry.getAttribute('position');
        for (let i = 0; i < pos.count; i++) {
          const y = pos.getY(i);
          const z = pos.getZ(i);
          if (y > minY && y < maxY && Math.abs(z - targetZ) < 0.12) {
            tympVerts++;
          }
        }
      }
      expect(tympVerts, `${grpName} missing closed gable tympanum`).toBeGreaterThan(12);
    }

    // Verify Junko rear 1-story sauna wing triangular cheek walls are sealed inside `roof_floor1_annex_gables`
    // (belongsToFloorLayer = 1 so they stay closed in EXTERIOR & FLOORPLAN_F2 and lift with the sauna roof in FLOORPLAN_F1!)
    const junkoAnnexGables = junko.roof.getObjectByName('roof_floor1_annex_gables')!;
    expect(junkoAnnexGables, 'Junko missing roof_floor1_annex_gables sealing rear sauna wing').toBeDefined();
    expect(junkoAnnexGables.userData.belongsToFloorLayer).toBe(1);
    const annexBox = new THREE.Box3().setFromObject(junkoAnnexGables);
    expect(annexBox.min.y).toBeGreaterThanOrEqual(3.38);
    // Must clip to 1-story sauna wing roof (Y ≈ 3.76m, strictly below 2F windows!), NEVER to the 7.6m 2nd-floor main roof!
    expect(annexBox.max.y).toBeGreaterThan(3.65);
    expect(annexBox.max.y).toBeLessThanOrEqual(3.86);

    // Check both right cheek (X ≈ +1.85) and left cheek (X ≈ -4.735) seal the sauna wing above 3.40m
    let rightCheekVerts = 0;
    let leftCheekVerts = 0;
    for (const m of collectMeshes(junkoAnnexGables)) {
      if (m.userData.materialRole !== 'facade_timber') continue;
      const pos = m.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        if (y > 3.55 && z < -2.92 && z > -5.55) {
          if (Math.abs(x - 1.85) < 0.16) rightCheekVerts++;
          if (Math.abs(x - -4.735) < 0.16) leftCheekVerts++;
        }
      }
    }
    expect(rightCheekVerts, 'Junko sauna right cheek wall must be sealed above 3.40m').toBeGreaterThan(20);
    expect(leftCheekVerts, 'Junko sauna left cheek wall must be sealed above 3.40m').toBeGreaterThan(20);

    // Verify Junko sauna chimney extends solidly down to Floor 1 slab (never floating!) and belongs to layer 1
    const junkoChimney = junko.roof.getObjectByName('roof_chimney')!;
    expect(junkoChimney).toBeDefined();
    expect(junkoChimney.userData.belongsToFloorLayer).toBe(1);
    const junkoChimneyBox = new THREE.Box3().setFromObject(junkoChimney);
    expect(junkoChimneyBox.min.y).toBeLessThanOrEqual(JUNKO_BLUEPRINT.foundation.heightAboveGround + 0.12);
    junko.dispose();

    // Verify Junko sauna wing cheek walls & CLT panels compile cleanly across all 6 wall systems
    for (const wallSystem of WALL_SYSTEM_IDS) {
      const j = compileHouseGeometry(JUNKO_BLUEPRINT, { ...JUNKO_BLUEPRINT.defaultConfig, wallSystem });
      const annex = j.roof.getObjectByName('roof_floor1_annex_gables')!;
      expect(annex, `Junko ${wallSystem} missing roof_floor1_annex_gables`).toBeDefined();
      const box = new THREE.Box3().setFromObject(annex);
      expect(box.max.y, `Junko ${wallSystem} annex cheek overshot sauna roof`).toBeLessThanOrEqual(3.86);
      expect(box.max.y, `Junko ${wallSystem} annex cheek too low`).toBeGreaterThan(3.65);
      j.dispose();
    }
  });
});
