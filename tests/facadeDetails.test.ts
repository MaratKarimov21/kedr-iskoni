import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { HouseBlueprint, HouseVisualConfig } from '@/contracts';
import {
  ACACIA_BLUEPRINT,
  BEGONIA_BLUEPRINT,
  CATALOG_BLUEPRINT_LIST,
  JUNKO_BLUEPRINT,
} from '@/domain/blueprints';
import { generateCustomBlueprint } from '@/domain/custom-generator';
import {
  compileHouseGeometry,
  createDefaultHouseMaterialProvider,
} from '@/engine/geometry';

interface AuditedTri {
  readonly meshName: string;
  readonly role: string;
  readonly a: readonly [number, number, number];
  readonly b: readonly [number, number, number];
  readonly c: readonly [number, number, number];
  readonly n: readonly [number, number, number];
  readonly d: number;
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
  readonly minZ: number;
  readonly maxZ: number;
}

function collectVisibleMeshes(root: THREE.Object3D): THREE.Mesh[] {
  const meshes: THREE.Mesh[] = [];
  root.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    let p: THREE.Object3D | null = obj;
    while (p) {
      if (!p.visible) return;
      p = p.parent;
    }
    meshes.push(obj);
  });
  return meshes;
}

function extractTrisFromMesh(mesh: THREE.Mesh): AuditedTri[] {
  const out: AuditedTri[] = [];
  const geo = mesh.geometry;
  const pos = geo.getAttribute('position');
  const idx = geo.getIndex();
  if (!pos) return out;
  const count = idx ? idx.count : pos.count;
  const role = String(mesh.userData.materialRole ?? 'unknown');

  const vA = new THREE.Vector3();
  const vB = new THREE.Vector3();
  const vC = new THREE.Vector3();
  const e1 = new THREE.Vector3();
  const e2 = new THREE.Vector3();
  const cr = new THREE.Vector3();

  for (let i = 0; i < count; i += 3) {
    const ia = idx ? idx.getX(i) : i;
    const ib = idx ? idx.getX(i + 1) : i + 1;
    const ic = idx ? idx.getX(i + 2) : i + 2;
    vA.fromBufferAttribute(pos, ia).applyMatrix4(mesh.matrixWorld);
    vB.fromBufferAttribute(pos, ib).applyMatrix4(mesh.matrixWorld);
    vC.fromBufferAttribute(pos, ic).applyMatrix4(mesh.matrixWorld);
    e1.subVectors(vB, vA);
    e2.subVectors(vC, vA);
    cr.crossVectors(e1, e2);
    const len = cr.length();
    if (len < 1e-8) continue;
    cr.divideScalar(len);
    const n: [number, number, number] = [cr.x, cr.y, cr.z];
    const d = n[0] * vA.x + n[1] * vA.y + n[2] * vA.z;
    out.push({
      meshName: mesh.name,
      role,
      a: [vA.x, vA.y, vA.z],
      b: [vB.x, vB.y, vB.z],
      c: [vC.x, vC.y, vC.z],
      n,
      d,
      minX: Math.min(vA.x, vB.x, vC.x),
      maxX: Math.max(vA.x, vB.x, vC.x),
      minY: Math.min(vA.y, vB.y, vC.y),
      maxY: Math.max(vA.y, vB.y, vC.y),
      minZ: Math.min(vA.z, vB.z, vC.z),
      maxZ: Math.max(vA.z, vB.z, vC.z),
    });
  }
  return out;
}

function project2D(p: readonly [number, number, number], axis: 0 | 1 | 2): [number, number] {
  if (axis === 0) return [p[1], p[2]];
  if (axis === 1) return [p[0], p[2]];
  return [p[0], p[1]];
}

function cross2(a: [number, number], b: [number, number], c: [number, number]): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function clipPoly(poly: [number, number][], eA: [number, number], eB: [number, number]): [number, number][] {
  if (poly.length === 0) return [];
  const out: [number, number][] = [];
  for (let i = 0; i < poly.length; i++) {
    const cur = poly[i]!;
    const prev = poly[(i - 1 + poly.length) % poly.length]!;
    const cIn = cross2(eA, eB, cur) >= -1e-7;
    const pIn = cross2(eA, eB, prev) >= -1e-7;
    if (cIn) {
      if (!pIn) {
        const dP = cross2(eA, eB, prev);
        const dC = cross2(eA, eB, cur);
        const t = dP / (dP - dC);
        out.push([prev[0] + t * (cur[0] - prev[0]), prev[1] + t * (cur[1] - prev[1])]);
      }
      out.push(cur);
    } else if (pIn) {
      const dP = cross2(eA, eB, prev);
      const dC = cross2(eA, eB, cur);
      const t = dP / (dP - dC);
      out.push([prev[0] + t * (cur[0] - prev[0]), prev[1] + t * (cur[1] - prev[1])]);
    }
  }
  return out;
}

function triOverlapArea(t1: AuditedTri, t2: AuditedTri): number {
  const ax: 0 | 1 | 2 =
    Math.abs(t1.n[0]) >= Math.abs(t1.n[1]) && Math.abs(t1.n[0]) >= Math.abs(t1.n[2])
      ? 0
      : Math.abs(t1.n[1]) >= Math.abs(t1.n[2])
        ? 1
        : 2;
  let p1: [number, number][] = [project2D(t1.a, ax), project2D(t1.b, ax), project2D(t1.c, ax)];
  let p2: [number, number][] = [project2D(t2.a, ax), project2D(t2.b, ax), project2D(t2.c, ax)];
  if (cross2(p1[0]!, p1[1]!, p1[2]!) < 0) p1 = [p1[0]!, p1[2]!, p1[1]!];
  if (cross2(p2[0]!, p2[1]!, p2[2]!) < 0) p2 = [p2[0]!, p2[2]!, p2[1]!];
  let poly = p1;
  for (let i = 0; i < 3; i++) {
    poly = clipPoly(poly, p2[i]!, p2[(i + 1) % 3]!);
    if (poly.length < 3) return 0;
  }
  let area2 = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    area2 += a[0] * b[1] - b[0] * a[1];
  }
  return (Math.abs(area2) * 0.5) / Math.max(0.2, Math.abs(t1.n[ax]));
}

function measureSameNormalOverlapArea(
  trisA: readonly AuditedTri[],
  trisB: readonly AuditedTri[],
  maxGapM: number,
  skipSameTri = false,
): number {
  let totalArea = 0;
  for (let i = 0; i < trisA.length; i++) {
    const t1 = trisA[i]!;
    const jStart = skipSameTri ? i + 1 : 0;
    for (let j = jStart; j < trisB.length; j++) {
      const t2 = trisB[j]!;
      const dot = t1.n[0] * t2.n[0] + t1.n[1] * t2.n[1] + t1.n[2] * t2.n[2];
      if (dot < 0.992) continue;
      if (Math.abs(t2.d - t1.d) > maxGapM) continue;
      if (
        t1.maxX + maxGapM < t2.minX ||
        t2.maxX + maxGapM < t1.minX ||
        t1.maxY + maxGapM < t2.minY ||
        t2.maxY + maxGapM < t1.minY ||
        t1.maxZ + maxGapM < t2.minZ ||
        t2.maxZ + maxGapM < t1.minZ
      ) {
        continue;
      }
      totalArea += triOverlapArea(t1, t2);
    }
  }
  return totalArea;
}

describe('Mobile Anti-Flicker & Coplanar Z-Fighting Eliminations', () => {
  const custom2F = generateCustomBlueprint({
    foundationType: 'pile_grillage',
    floors: 2,
    targetAreaM2: 140,
    roomsCount: 4,
    includeSauna: true,
    includeSecondLight: true,
    includeTerrace: true,
    wallSystem: 'insulated_gutex_200',
    roofStyle: 'gable',
    roofMaterial: 'standing_seam',
    facadeColor: 'golden_honey',
    roofColor: 'ral_7024_graphite',
    trimColor: 'white_ral9003',
    plotSotkas: 12,
    snappedCatalogId: null,
  });

  const allCases: readonly { readonly label: string; readonly bp: HouseBlueprint; readonly cfg: HouseVisualConfig }[] = [
    ...CATALOG_BLUEPRINT_LIST.map((bp) => ({ label: `${bp.id}:timber`, bp, cfg: bp.defaultConfig })),
    ...CATALOG_BLUEPRINT_LIST.map((bp) => ({
      label: `${bp.id}:clt`,
      bp,
      cfg: { ...bp.defaultConfig, wallSystem: 'clt_thermo_220' as const },
    })),
    { label: 'custom2f:timber', bp: custom2F, cfg: custom2F.defaultConfig },
  ];

  it('eliminates Floor 2 slab-rim vs Floor 1 exterior wall and plinth vs Floor 1 slab mobile Z-fighting (<25mm)', () => {
    for (const { label, bp, cfg } of allCases) {
      const assembly = compileHouseGeometry(bp, cfg);
      assembly.root.updateMatrixWorld(true);
      const meshes = collectVisibleMeshes(assembly.root);
      const byName = new Map(meshes.map((m) => [m.name, m]));

      // 1. Foundation plinth vs Floor 1 structural slab rim must have 0m² overlap within 25mm
      const foundStone = byName.get('foundation_plinth_stone');
      const f1Stone = byName.get('floor1_plinth_stone');
      if (foundStone && f1Stone) {
        const area = measureSameNormalOverlapArea(
          extractTrisFromMesh(foundStone),
          extractTrisFromMesh(f1Stone),
          0.025,
        );
        expect(area, `${label}: foundation_plinth_stone <-> floor1_plinth_stone Z-fighting`).toBeLessThan(1e-4);
      }

      // 2. Foundation metal flashing must NEVER form an under-floor sheet overlapping Floor 1 oak floor (<25mm)
      const foundMetal = byName.get('foundation_gutter_metal');
      const f1Oak = byName.get('floor1_floor_oak');
      if (foundMetal && f1Oak) {
        const area = measureSameNormalOverlapArea(
          extractTrisFromMesh(foundMetal),
          extractTrisFromMesh(f1Oak),
          0.025,
        );
        expect(area, `${label}: foundation_gutter_metal <-> floor1_floor_oak Z-fighting`).toBeLessThan(1e-4);
      }

      // 3. Floor 1 exterior walls vs Floor 2 slab/exterior walls must have <1cm² vertical overlap within 25mm
      const f1Facade = byName.get('floor1_facade_timber');
      const f2Facade = byName.get('floor2_facade_timber');
      if (f1Facade && f2Facade) {
        const vertF1 = extractTrisFromMesh(f1Facade).filter((t) => Math.abs(t.n[1]) < 0.25);
        const vertF2 = extractTrisFromMesh(f2Facade).filter((t) => Math.abs(t.n[1]) < 0.25);
        const area = measureSameNormalOverlapArea(vertF1, vertF2, 0.025);
        expect(area, `${label}: floor1_facade_timber <-> floor2_facade_timber vertical Z-fighting`).toBeLessThan(1e-4);
      }

      // 4. Glass panes vs window frames/mullions must be separated >= 14mm (zero mobile Z-fighting!)
      for (const prefix of ['floor1', 'floor2']) {
        const glassMesh = byName.get(`${prefix}_glass`);
        const frameMesh = byName.get(`${prefix}_window_frame`);
        if (glassMesh && frameMesh) {
          const area = measureSameNormalOverlapArea(
            extractTrisFromMesh(glassMesh),
            extractTrisFromMesh(frameMesh),
            0.014,
          );
          expect(area, `${label}: ${prefix}_glass <-> ${prefix}_window_frame <14mm overlap`).toBeLessThan(1e-4);
        }
      }

      assembly.dispose();
    }
  });

  it('eliminates CLT 90-degree wall corner and gable ridge self-overlaps (<14mm)', () => {
    for (const bp of CATALOG_BLUEPRINT_LIST) {
      const assembly = compileHouseGeometry(bp, { ...bp.defaultConfig, wallSystem: 'clt_thermo_220' });
      assembly.root.updateMatrixWorld(true);
      const meshes = collectVisibleMeshes(assembly.root);

      for (const name of ['floor1_facade_timber', 'floor2_facade_timber', 'gable_upper_facade_timber']) {
        const mesh = meshes.find((m) => m.name === name);
        if (!mesh) continue;
        const vertTris = extractTrisFromMesh(mesh).filter((t) => Math.abs(t.n[1]) < 0.25);
        const area = measureSameNormalOverlapArea(vertTris, vertTris, 0.014, true);
        expect(area, `${bp.id}:clt ${name} vertical self-overlap`).toBeLessThan(1e-4);
      }

      assembly.dispose();
    }
  });

  it('eliminates roof-to-wall Z-fighting on Junko sauna wing and Acacia porch/loggia canopies', () => {
    const junko = compileHouseGeometry(JUNKO_BLUEPRINT, JUNKO_BLUEPRINT.defaultConfig);
    junko.root.updateMatrixWorld(true);
    const junkoMeshes = collectVisibleMeshes(junko.root);
    const junkoF2 = junkoMeshes.find((m) => m.name === 'floor2_facade_timber')!;
    const junkoSaunaRoof = junkoMeshes.find(
      (m) => m.name === 'roof_junko-roof-sauna-wing_roof_cladding',
    )!;
    const saunaWallOverlap = measureSameNormalOverlapArea(
      extractTrisFromMesh(junkoF2),
      extractTrisFromMesh(junkoSaunaRoof),
      0.014,
    );
    expect(saunaWallOverlap).toBeLessThan(1e-4);
    junko.dispose();

    const acacia = compileHouseGeometry(ACACIA_BLUEPRINT, ACACIA_BLUEPRINT.defaultConfig);
    acacia.root.updateMatrixWorld(true);
    const acaciaMeshes = collectVisibleMeshes(acacia.root);
    const acaciaF1 = acaciaMeshes.find((m) => m.name === 'floor1_facade_timber')!;
    for (const canopyName of [
      'roof_acacia-roof-canopy-loggia_soffit_wood',
      'roof_acacia-roof-canopy-porch_soffit_wood',
    ]) {
      const canopy = acaciaMeshes.find((m) => m.name === canopyName)!;
      const sideOverlap = measureSameNormalOverlapArea(
        extractTrisFromMesh(acaciaF1).filter((t) => Math.abs(t.n[0]) > 0.9),
        extractTrisFromMesh(canopy).filter((t) => Math.abs(t.n[0]) > 0.9),
        0.014,
      );
      expect(sideOverlap, `Acacia ${canopyName} vs bay wall side overlap`).toBeLessThan(1e-4);
    }
    acacia.dispose();
  });

  it('tucks pile_grillage screw piles strictly inside the stone plinth skirt (zero protruding black pegs)', () => {
    for (const bp of CATALOG_BLUEPRINT_LIST) {
      const assembly = compileHouseGeometry(bp, {
        ...bp.defaultConfig,
        foundationType: 'pile_grillage',
      });
      const foundMeshes = collectVisibleMeshes(assembly.foundation);
      const stoneMesh = foundMeshes.find((m) => m.userData.materialRole === 'plinth_stone')!;
      const pileMesh = foundMeshes.find((m) => m.userData.materialRole === 'furniture_metal')!;
      expect(stoneMesh).toBeDefined();
      expect(pileMesh).toBeDefined();

      stoneMesh.geometry.computeBoundingBox();
      pileMesh.geometry.computeBoundingBox();
      const sBox = stoneMesh.geometry.boundingBox!;
      const pBox = pileMesh.geometry.boundingBox!;

      expect(pBox.min.x).toBeGreaterThan(sBox.min.x);
      expect(pBox.max.x).toBeLessThan(sBox.max.x);
      expect(pBox.min.z).toBeGreaterThan(sBox.min.z);
      expect(pBox.max.z).toBeLessThan(sBox.max.z);
      assembly.dispose();
    }
  });
});

describe('1:1 Iskoni Facade Detailing (Windows, Doors, Pererub Caps, Stair Handrails & Roofs)', () => {
  it('emits DoubleSide single-sheet fallback glass material matching materialRegistry', () => {
    const provider = createDefaultHouseMaterialProvider();
    const glassMat = provider('glass', BEGONIA_BLUEPRINT.defaultConfig, BEGONIA_BLUEPRINT);
    expect(glassMat.side).toBe(THREE.DoubleSide);
    glassMat.dispose();
  });

  it('emits Begonia iconic central spine white pererub caps, dark eared downward jamb tails, and porch stair handrails', () => {
    const assembly = compileHouseGeometry(BEGONIA_BLUEPRINT, BEGONIA_BLUEPRINT.defaultConfig);
    const f1Meshes = collectVisibleMeshes(assembly.floor1);
    const whiteMesh = f1Meshes.find((m) => m.userData.materialRole === 'white_accent')!;
    const darkCasing = f1Meshes.find((m) => m.userData.materialRole === 'dark_eared_casing')!;
    expect(whiteMesh).toBeDefined();
    expect(darkCasing).toBeDefined();

    // 1. Central load-bearing spine wall (`begonia-f1-wall-spine` at z=0) gets white vertical pererub caps on both gables!
    const wPos = whiteMesh.geometry.getAttribute('position');
    let leftSpineCapVerts = 0;
    let rightSpineCapVerts = 0;
    let frontStairRailVerts = 0;
    let rearStairRailVerts = 0;
    for (let i = 0; i < wPos.count; i++) {
      const x = wPos.getX(i);
      const y = wPos.getY(i);
      const z = wPos.getZ(i);
      if (Math.abs(z) < 0.16 && y >= 0.58 && y <= 3.35) {
        if (x < -5.55) leftSpineCapVerts++;
        if (x > 5.55) rightSpineCapVerts++;
      }
      if (z > 5.75 && y > 0.5 && y < 1.8) frontStairRailVerts++;
      if (z < -5.75 && y > 0.5 && y < 1.8) rearStairRailVerts++;
    }
    expect(leftSpineCapVerts).toBeGreaterThan(8);
    expect(rightSpineCapVerts).toBeGreaterThan(8);
    expect(frontStairRailVerts).toBeGreaterThan(20);
    expect(rearStairRailVerts).toBeGreaterThan(20);

    // 2. Begonia dark eared casings include signature downward jamb ear drops below bottom apron
    // Front window sill is at y = 0.60 + 0.85 = 1.45m; apron reaches ~1.31m; downward ears drop to ~1.24m!
    const dPos = darkCasing.geometry.getAttribute('position');
    let lowerEarVerts = 0;
    for (let i = 0; i < dPos.count; i++) {
      const x = dPos.getX(i);
      const y = dPos.getY(i);
      const z = dPos.getZ(i);
      if (z > 3.85 && x < -2.4 && y < 1.29 && y > 1.2) {
        lowerEarVerts++;
      }
    }
    expect(lowerEarVerts).toBeGreaterThan(4);

    assembly.dispose();
  });

  it('emits Junko continuous gable white pererub caps, 3-lite entrance door, stair handrails, and gable peak ridge purlins', () => {
    const assembly = compileHouseGeometry(JUNKO_BLUEPRINT, JUNKO_BLUEPRINT.defaultConfig);

    // 1. Continuous white vertical pererub caps rise into gableUpperWalls above Floor 2 plate (`5.05m`)
    const gableWhite = collectVisibleMeshes(assembly.gableUpperWalls).find(
      (m) => m.userData.materialRole === 'white_accent',
    );
    expect(gableWhite, 'Junko gableUpperWalls should continue white pererub caps up to roof soffit').toBeDefined();
    gableWhite!.geometry.computeBoundingBox();
    expect(gableWhite!.geometry.boundingBox!.max.y).toBeGreaterThan(6.3);

    // 2. Covered front porch & right terrace steps emit white sloped stair handrails
    const f1White = collectVisibleMeshes(assembly.floor1).find(
      (m) => m.userData.materialRole === 'white_accent',
    )!;
    const wPos = f1White.geometry.getAttribute('position');
    let frontStepRailVerts = 0;
    let terraceStepRailVerts = 0;
    for (let i = 0; i < wPos.count; i++) {
      const x = wPos.getX(i);
      const y = wPos.getY(i);
      const z = wPos.getZ(i);
      if (z > 7.3 && y > 0.5 && y < 1.8) frontStepRailVerts++;
      if (x > 4.9 && z > 5.8 && y > 0.5 && y < 1.8) terraceStepRailVerts++;
    }
    expect(frontStepRailVerts).toBeGreaterThan(20);
    expect(terraceStepRailVerts).toBeGreaterThan(20);

    // 3. Central projecting gable ridge purlin (`коньковый прогон`) under Junko front gable peak
    // Dynamically reads ridge X & Y from blueprint so it adapts cleanly to blueprint refinements!
    const mainRightSpec = JUNKO_BLUEPRINT.roof.find((r) => r.id === 'junko-roof-main-right')!;
    const ridgeX = mainRightSpec.ridgeOrAnchorPoint[0];
    const ridgeY = mainRightSpec.ridgeOrAnchorPoint[1];
    const mainRightRoof = assembly.roof.getObjectByName('roof_plane_junko-roof-main-right')!;
    const roofWhite = collectVisibleMeshes(mainRightRoof).find(
      (m) => m.userData.materialRole === 'white_accent',
    )!;
    const rwPos = roofWhite.geometry.getAttribute('position');
    let frontRidgePurlinVerts = 0;
    for (let i = 0; i < rwPos.count; i++) {
      const x = rwPos.getX(i);
      const y = rwPos.getY(i);
      const z = rwPos.getZ(i);
      if (
        Math.abs(x - ridgeX) < 0.16 &&
        y > ridgeY - 0.5 &&
        y < ridgeY - 0.02 &&
        z > 5.7 &&
        z < 6.32
      ) {
        frontRidgePurlinVerts++;
      }
    }
    expect(frontRidgePurlinVerts).toBeGreaterThan(8);

    assembly.dispose();
  });

  it('emits Acacia full-height double French glazing, front porch stair handrails (not on open L-terrace), and stays within GPU budget', () => {
    const t0 = performance.now();
    const assembly = compileHouseGeometry(ACACIA_BLUEPRINT, ACACIA_BLUEPRINT.defaultConfig);
    const compileMs = performance.now() - t0;

    const f1Meshes = collectVisibleMeshes(assembly.floor1);
    const f1Glass = f1Meshes.find((m) => m.userData.materialRole === 'glass')!;
    const gPos = f1Glass.geometry.getAttribute('position');

    // Acacia front entry door (`x ∈ [2.50..4.05], z = 1.80`) must be full-height French glazing (glass reaches below y = 0.90m!)
    let minFrontDoorGlassY = Infinity;
    for (let i = 0; i < gPos.count; i++) {
      const x = gPos.getX(i);
      const y = gPos.getY(i);
      const z = gPos.getZ(i);
      if (x > 2.4 && x < 4.2 && Math.abs(z - 1.8) < 0.15) {
        if (y < minFrontDoorGlassY) minFrontDoorGlassY = y;
      }
    }
    expect(minFrontDoorGlassY).toBeLessThan(0.9);

    // Front porch steps (`roofed: true`, z > 3.55, x ∈ [1.8..5.0]) get dark trim stair handrails;
    // Open unroofed rear L-terrace steps (`roofed: false`, x < -0.35, z ∈ [-5.8..-3.4]) stay open!
    const f1Trim = f1Meshes.find((m) => m.userData.materialRole === 'trim')!;
    const tPos = f1Trim.geometry.getAttribute('position');
    let porchStairRailVerts = 0;
    let openTerraceStairRailVerts = 0;
    for (let i = 0; i < tPos.count; i++) {
      const x = tPos.getX(i);
      const y = tPos.getY(i);
      const z = tPos.getZ(i);
      if (x > 1.8 && x < 5.0 && z > 3.6 && y > 0.4 && y < 1.8) porchStairRailVerts++;
      // Open unroofed rear L-terrace steps sit strictly at x < -0.35, z ∈ (-5.8, -3.7) (clear of rear wall window sill!)
      if (x < -0.35 && z > -5.8 && z < -3.7 && y > 0.4 && y < 1.8) openTerraceStairRailVerts++;
    }
    expect(porchStairRailVerts).toBeGreaterThan(20);
    expect(openTerraceStairRailVerts).toBe(0);

    // GPU budget checks: compile fast, <= 60 visible meshes, <= 40k triangles
    const visibleMeshes = collectVisibleMeshes(assembly.root);
    let totalTris = 0;
    for (const m of visibleMeshes) {
      const idx = m.geometry.getIndex();
      totalTris += idx ? idx.count / 3 : (m.geometry.getAttribute('position')?.count ?? 0) / 3;
    }
    expect(compileMs).toBeLessThan(80);
    expect(visibleMeshes.length).toBeLessThanOrEqual(60);
    expect(totalTris).toBeLessThan(40_000);

    assembly.dispose();
  });
});
