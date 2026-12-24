import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { HouseBlueprint, HouseVisualConfig, WallSystemId } from '@/contracts';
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
import {
  ensurePolygonCCW,
  evaluateSingleRoofPlaneY,
  getWallSystemMetrics,
  offsetPolygonXZ,
  pointInPolygonXZ,
} from '@/engine/geometry/geometryUtils';
import { getOpeningProfile } from '@/engine/geometry/wallMesher';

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

describe('1:1 Iskoni Stepped Timber Gable Releases, Junko Sauna Roof Clearance & Zero-Collision Downspouts', () => {
  const AUDIT_WALL_SYSTEMS: readonly WallSystemId[] = [
    'insulated_gutex_200',
    'siberian_cedar_200',
    'profiled_dry_140',
    'glued_pine_240',
    'clt_thermo_220',
  ];

  it('emits authentic stepped timber gable releases (no 45° diagonal braces) on Begonia, Junko, and Acacia across timber and CLT', () => {
    // Helper verifying ZERO 45-degree diagonal knee brace beams exist in any gable bracket mesh
    const assertNo45DegDiagonalBraces = (
      label: string,
      tris: readonly AuditedTri[],
      roofSlopeTanMax: number,
    ): void => {
      for (const tri of tris) {
        const ny = Math.abs(tri.n[1]);
        // Allowed normals:
        // - Vertical faces (ny < 0.04)
        // - Horizontal faces (ny > 0.96)
        // - Sloped roof-soffit top cuts matching roof pitch (ny ≈ cos(pitch) >= 0.78)
        // - Tiny 45° horizontal log bevel strips (vertical height <= 0.015m)
        const triH = tri.maxY - tri.minY;
        const isTinyBevel = triH <= 0.016;
        const isAllowedRoofCut = ny >= 1 / Math.hypot(1, roofSlopeTanMax) - 0.05;
        if (!isTinyBevel && ny >= 0.04 && ny <= 0.96 && !isAllowedRoofCut) {
          throw new Error(
            `${label}: unexpected 45° diagonal brace triangle in ${tri.meshName} (ny=${ny.toFixed(3)}, h=${triH.toFixed(3)}m)`,
          );
        }
      }
    };

    // 1. BEGONIA: stepped facade_timber courses + white_accent end caps on ±X gables at corner axes (Z=±3.795) and ridge (Z=0)
    {
      expect(BEGONIA_BLUEPRINT.architecturalStyle.hasGableBrackets).toBe(true);
      const begMainFront = BEGONIA_BLUEPRINT.roof.find((r) => r.id === 'begonia-roof-main-front')!;
      const begMainRear = BEGONIA_BLUEPRINT.roof.find((r) => r.id === 'begonia-roof-main-rear')!;
      expect(begMainFront.gableBrackets).toBe(true);
      expect(begMainRear.gableBrackets).toBe(true);

      const assembly = compileHouseGeometry(BEGONIA_BLUEPRINT, BEGONIA_BLUEPRINT.defaultConfig);
      assembly.root.updateMatrixWorld(true);
      const roofMeshes = collectVisibleMeshes(assembly.roof);
      const mainTimberMesh = roofMeshes.find(
        (m) => m.name === 'roof_begonia-roof-main-front_facade_timber',
      );
      expect(mainTimberMesh, 'Begonia main roof must emit facade_timber stepped releases').toBeDefined();

      const timberTris = extractTrisFromMesh(mainTimberMesh!);
      assertNo45DegDiagonalBraces('begonia', timberTris, Math.tan((26 * Math.PI) / 180));

      // Verify stepped timber courses exist at both gables (±X outside vertical corner planks |X| > 5.59)
      // on Z = -3.795, Z = 0 (ridge), and Z = +3.795, with >= 2 distinct cantilevered tip planes!
      const expectedZAxes = [-3.795, 0, 3.795];
      const whiteMeshes = roofMeshes.filter(
        (m) =>
          (m.name === 'roof_begonia-roof-main-front_white_accent' ||
            m.name === 'roof_begonia-roof-main-rear_white_accent'),
      );
      const whiteTris = whiteMeshes.flatMap((m) => extractTrisFromMesh(m));

      for (const sideSign of [-1, 1] as const) {
        for (const zAxis of expectedZAxes) {
          const axisTimber = timberTris.filter(
            (t) =>
              t.minX * sideSign > 5.4 &&
              t.maxX * sideSign < 5.99 &&
              Math.abs((t.minZ + t.maxZ) * 0.5 - zAxis) < 0.14,
          );
          expect(
            axisTimber.length,
            `Begonia missing facade_timber stepped release at X=${sideSign > 0 ? '+' : '-'} Z=${zAxis}`,
          ).toBeGreaterThan(8);

          // Must have >= 2 distinct vertical step end-cap X coordinates in white_accent
          const capXPlanes = new Set<string>();
          for (const wt of whiteTris) {
            if (
              Math.abs(wt.n[0]) > 0.95 &&
              wt.n[0] * sideSign > 0 &&
              Math.abs((wt.minZ + wt.maxZ) * 0.5 - zAxis) < 0.14 &&
              wt.minX * sideSign > 5.55 &&
              wt.maxX * sideSign < 5.985
            ) {
              capXPlanes.add((wt.maxX * sideSign).toFixed(2));
            }
          }
          expect(
            capXPlanes.size,
            `Begonia should have >=2 stepped white_accent end-caps at X=${sideSign > 0 ? '+' : '-'} Z=${zAxis}`,
          ).toBeGreaterThanOrEqual(2);
        }
      }

      // Every timber release vertex must sit strictly below the sloped roof soffit
      const pos = mainTimberMesh!.geometry.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        const x = pos.getX(i);
        const y = pos.getY(i);
        const z = pos.getZ(i);
        const slope = z >= 0 ? begMainFront : begMainRear;
        const ySoffit = evaluateSingleRoofPlaneY(slope, x, z) - 0.06;
        expect(y, `Begonia bracket vertex pokes roof soffit at (${x.toFixed(2)}, ${z.toFixed(2)})`).toBeLessThanOrEqual(
          ySoffit + 0.002,
        );
      }

      assembly.dispose();
    }

    // 2. JUNKO: stepped facade_timber courses + white_accent end-caps strictly on all 4 vertical white pererub axes
    //    (X = -4.735, -1.62, +0.65, +4.735) and ridge axis (X = -0.48) on BOTH front (+Z) & rear (-Z) gables!
    {
      const assembly = compileHouseGeometry(JUNKO_BLUEPRINT, JUNKO_BLUEPRINT.defaultConfig);
      assembly.root.updateMatrixWorld(true);
      const roofMeshes = collectVisibleMeshes(assembly.roof);
      const mainTimberMesh = roofMeshes.find(
        (m) => m.name === 'roof_junko-roof-main-left_facade_timber',
      );
      expect(mainTimberMesh, 'Junko main roof must emit facade_timber stepped releases').toBeDefined();

      const timberTris = extractTrisFromMesh(mainTimberMesh!);
      assertNo45DegDiagonalBraces('junko', timberTris, Math.tan((25 * Math.PI) / 180));

      const whiteTris = roofMeshes
        .filter(
          (m) =>
            m.name === 'roof_junko-roof-main-left_white_accent' ||
            m.name === 'roof_junko-roof-main-right_white_accent',
        )
        .flatMap((m) => extractTrisFromMesh(m));

      const expectedXAxes = [-4.735, -1.62, -0.48, 0.65, 4.735];
      for (const gable of [
        { name: 'front', zMin: 5.68, zMax: 6.34, sign: 1 as const },
        { name: 'rear', zMin: -3.62, zMax: -2.96, sign: -1 as const },
      ]) {
        for (const xAxis of expectedXAxes) {
          const axisTimber = timberTris.filter(
            (t) =>
              Math.abs((t.minX + t.maxX) * 0.5 - xAxis) < 0.14 &&
              t.minZ >= gable.zMin &&
              t.maxZ <= gable.zMax,
          );
          expect(
            axisTimber.length,
            `Junko ${gable.name} gable missing facade_timber stepped release at X=${xAxis}`,
          ).toBeGreaterThan(8);

          const capZPlanes = new Set<string>();
          for (const wt of whiteTris) {
            if (
              Math.abs(wt.n[2]) > 0.95 &&
              wt.n[2] * gable.sign > 0 &&
              Math.abs((wt.minX + wt.maxX) * 0.5 - xAxis) < 0.14 &&
              wt.minZ >= gable.zMin &&
              wt.maxZ <= gable.zMax
            ) {
              const outZ = gable.sign > 0 ? wt.maxZ : -wt.minZ;
              if (outZ < (gable.sign > 0 ? 6.34 : 3.62)) {
                capZPlanes.add(outZ.toFixed(2));
              }
            }
          }
          expect(
            capZPlanes.size,
            `Junko ${gable.name} gable should have >=2 stepped white_accent end-caps at X=${xAxis}`,
          ).toBeGreaterThanOrEqual(2);
        }
      }

      assembly.dispose();
    }

    // 3. ACACIA: facade_timber stepped courses + end_grain_timber end faces (3 steps on bay side walls X=±1.75
    //    strictly outside Z > 3.50 and clear of vitrazh glazing, plus main side gables ±X, zero ridge block over bay glass!)
    {
      const assembly = compileHouseGeometry(ACACIA_BLUEPRINT, ACACIA_BLUEPRINT.defaultConfig);
      assembly.root.updateMatrixWorld(true);
      const roofMeshes = collectVisibleMeshes(assembly.roof);
      const timberMesh = roofMeshes.find(
        (m) => m.name === 'roof_acacia-roof-main-front_facade_timber',
      );
      const endGrainMesh = roofMeshes.find(
        (m) => m.name === 'roof_acacia-roof-main-front_end_grain_timber',
      );
      expect(timberMesh, 'Acacia must emit facade_timber stepped releases').toBeDefined();
      expect(endGrainMesh, 'Acacia (exposed_timber) must emit end_grain_timber step end faces').toBeDefined();

      const timberTris = extractTrisFromMesh(timberMesh!);
      const endGrainTris = extractTrisFromMesh(endGrainMesh!);
      assertNo45DegDiagonalBraces('acacia', timberTris, Math.tan((35 * Math.PI) / 180));

      // Central double-height bay side walls X = ±1.75: exactly 3 stepped timber courses strictly outside Z >= 3.52
      for (const xBay of [-1.75, 1.75]) {
        const bayEndZPlanes = new Set<string>();
        for (const et of endGrainTris) {
          if (
            et.n[2] > 0.95 &&
            Math.abs((et.minX + et.maxX) * 0.5 - xBay) < 0.14 &&
            et.minZ > 3.5 &&
            et.maxZ < 3.95
          ) {
            bayEndZPlanes.add(et.maxZ.toFixed(2));
          }
        }
        expect(
          bayEndZPlanes.size,
          `Acacia central bay wall X=${xBay} should have 3 stepped end_grain_timber courses`,
        ).toBe(3);
      }

      // Zero stepped bracket or ridge beam triangles crossing bay glass (|X| < 1.55, Z > 3.35)
      for (const t of [...timberTris, ...endGrainTris]) {
        const cx = (t.minX + t.maxX) * 0.5;
        const cz = (t.minZ + t.maxZ) * 0.5;
        expect(
          Math.abs(cx) < 1.55 && cz > 3.35,
          `Acacia stepped bracket intrudes in front of bay vitrazh at (${cx.toFixed(2)}, ${cz.toFixed(2)})`,
        ).toBe(false);
      }

      // Main side gables (±X): stepped end_grain_timber faces on front/rear wall axes (Z = +1.80, -3.30) and ridge (Z = -0.75)
      for (const sideSign of [-1, 1] as const) {
        for (const zAxis of [-3.3, -0.75, 1.8]) {
          const sideEndXPlanes = new Set<string>();
          for (const et of endGrainTris) {
            if (
              et.n[0] * sideSign > 0.95 &&
              Math.abs((et.minZ + et.maxZ) * 0.5 - zAxis) < 0.14 &&
              et.minX * sideSign > 4.95
            ) {
              sideEndXPlanes.add((et.maxX * sideSign).toFixed(2));
            }
          }
          expect(
            sideEndXPlanes.size,
            `Acacia side gable X=${sideSign > 0 ? '+' : '-'} Z=${zAxis} missing stepped end_grain_timber faces`,
          ).toBeGreaterThanOrEqual(2);
        }
      }

      assembly.dispose();
    }

    // 4. CLT (`clt_thermo_220`): sleek modern planed purlins in facade_timber with ZERO end_grain_timber!
    for (const bp of CATALOG_BLUEPRINT_LIST) {
      const assembly = compileHouseGeometry(bp, { ...bp.defaultConfig, wallSystem: 'clt_thermo_220' });
      const roofMeshes = collectVisibleMeshes(assembly.roof);
      expect(
        roofMeshes.some((m) => m.userData.materialRole === 'end_grain_timber'),
        `${bp.id}:clt roof must not emit timber pererub end_grain_timber`,
      ).toBe(false);
      expect(
        roofMeshes.some((m) => m.userData.materialRole === 'facade_timber'),
        `${bp.id}:clt roof should emit planed facade_timber purlins`,
      ).toBe(true);
      assembly.dispose();
    }
  });

  it('keeps Junko rear sauna roof (including wall flashing) strictly below all three 2F rear windows and seals rear porch valley + right terrace pilaster', () => {
    const f2 = JUNKO_BLUEPRINT.floors[1]!;
    const f2RearWall = f2.walls.find((w) => w.id === 'junko-f2-wall-rear')!;
    const minF2RearSillY = Math.min(...f2RearWall.openings.map((o) => f2.elevationY + o.sillHeight));
    // Standard window casing apron drops ~0.098m below sill -> require roof top + flashing <= ySill - 0.22m (>= 12cm clear below casing!)
    expect(minF2RearSillY).toBeCloseTo(4.2, 3);

    for (const wallSystem of AUDIT_WALL_SYSTEMS) {
      const assembly = compileHouseGeometry(JUNKO_BLUEPRINT, {
        ...JUNKO_BLUEPRINT.defaultConfig,
        wallSystem,
      });
      assembly.root.updateMatrixWorld(true);
      const roofMeshes = collectVisibleMeshes(assembly.roof);

      // 1. Highest vertex of junko-roof-sauna-wing cladding & wall-abutment flashing <= ySill - 0.22m (<= 3.98m) and <= 3.92m!
      const saunaCladding = roofMeshes.find(
        (m) => m.name === 'roof_junko-roof-sauna-wing_roof_cladding',
      )!;
      expect(saunaCladding).toBeDefined();
      saunaCladding.geometry.computeBoundingBox();
      const maxSaunaRoofY = saunaCladding.geometry.boundingBox!.max.y;
      expect(
        maxSaunaRoofY,
        `Junko (${wallSystem}) sauna roof + flashing max Y (${maxSaunaRoofY.toFixed(3)}m) must sit <= ySill - 0.22m (${(minF2RearSillY - 0.22).toFixed(3)}m)`,
      ).toBeLessThanOrEqual(minF2RearSillY - 0.22);
      expect(maxSaunaRoofY).toBeLessThanOrEqual(3.92);

      // 2. Right terrace canopy (`junko-roof-terrace-right`) strictly clears the front-right corner pererub & white pilaster
      const metrics = getWallSystemMetrics(wallSystem);
      const halfT = metrics.thicknessM * 0.5;
      const pilasterMaxX =
        metrics.constructionMode === 'timber_courses' ? 4.735 + metrics.pererubLengthM + 0.029 : 4.735 + halfT;
      const pilasterMinZ = 5.59 - (halfT + 0.012);
      const terraceMeshes = roofMeshes.filter((m) => m.name.startsWith('roof_junko-roof-terrace-right_'));
      for (const m of terraceMeshes) {
        const pos = m.geometry.getAttribute('position');
        for (let i = 0; i < pos.count; i++) {
          const x = pos.getX(i);
          const z = pos.getZ(i);
          expect(
            x < pilasterMaxX && z > pilasterMinZ,
            `Junko (${wallSystem}) right terrace canopy ${m.name} cuts front-right corner pilaster at (${x.toFixed(3)}, ${z.toFixed(3)})`,
          ).toBe(false);
        }
      }

      assembly.dispose();
    }

    // 3. Analytical valley seam between junko-roof-sauna-wing and junko-roof-porch-rear-left/right matches to < 0.1mm
    const saunaPlane = JUNKO_BLUEPRINT.roof.find((r) => r.id === 'junko-roof-sauna-wing')!;
    const porchL = JUNKO_BLUEPRINT.roof.find((r) => r.id === 'junko-roof-porch-rear-left')!;
    const porchR = JUNKO_BLUEPRINT.roof.find((r) => r.id === 'junko-roof-porch-rear-right')!;
    const valleyApex: readonly [number, number] = [0.25, -3.6544];
    const valleyLeft: readonly [number, number] = [-1.7101, -6.25];
    const valleyRight: readonly [number, number] = [2.2101, -6.25];
    for (const t of [0, 0.25, 0.5, 0.75, 1]) {
      const lx = valleyApex[0] + (valleyLeft[0] - valleyApex[0]) * t;
      const lz = valleyApex[1] + (valleyLeft[1] - valleyApex[1]) * t;
      const rx = valleyApex[0] + (valleyRight[0] - valleyApex[0]) * t;
      const rz = valleyApex[1] + (valleyRight[1] - valleyApex[1]) * t;
      expect(
        Math.abs(evaluateSingleRoofPlaneY(saunaPlane, lx, lz) - evaluateSingleRoofPlaneY(porchL, lx, lz)),
      ).toBeLessThan(0.0001);
      expect(
        Math.abs(evaluateSingleRoofPlaneY(saunaPlane, rx, rz) - evaluateSingleRoofPlaneY(porchR, rx, rz)),
      ).toBeLessThan(0.0001);
    }

    // 4. Rear porch columns seat cleanly into the porch header beam without gap or overshoot above soffit
    const f1Elev = JUNKO_BLUEPRINT.floors[0]!.elevationY;
    for (const colId of ['junko-col-rear-left', 'junko-col-rear-right']) {
      const col = JUNKO_BLUEPRINT.floors[0]!.columns.find((c) => c.id === colId)!;
      const colTopY = f1Elev + col.height;
      const slope = col.position[0] < 0.25 ? porchL : porchR;
      const ySoffit = evaluateSingleRoofPlaneY(slope, col.position[0], col.position[1]) - 0.06;
      expect(colTopY).toBeLessThan(ySoffit - 0.08);
      expect(colTopY).toBeGreaterThan(ySoffit - 0.22);
    }
  });

  it('guarantees zero intersection of gutters and downspouts with walls, pererubs, white corner caps, openings, and stone plinth across all 3 catalog houses and wall systems', () => {
    interface AuditRect {
      readonly label: string;
      readonly cx: number;
      readonly cz: number;
      readonly ux: number;
      readonly uz: number;
      readonly halfU: number;
      readonly halfV: number;
      readonly yMin: number;
      readonly yMax: number;
    }

    const pointInsideRect = (x: number, y: number, z: number, r: AuditRect, eps = 0.002): boolean => {
      if (y <= r.yMin + eps || y >= r.yMax - eps) return false;
      const dx = x - r.cx;
      const dz = z - r.cz;
      const u = dx * r.ux + dz * r.uz;
      const v = dx * -r.uz + dz * r.ux;
      return Math.abs(u) < r.halfU - eps && Math.abs(v) < r.halfV - eps;
    };

    const minExpectedDownspouts: Readonly<Record<string, number>> = {
      begonia: 8,
      acacia: 3,
      junko: 8,
    };

    for (const bp of CATALOG_BLUEPRINT_LIST) {
      for (const wallSystem of AUDIT_WALL_SYSTEMS) {
        const cfg: HouseVisualConfig = { ...bp.defaultConfig, wallSystem };
        const metrics = getWallSystemMetrics(wallSystem);
        const isClt = metrics.constructionMode === 'clt_panels';
        const pererubExt = isClt ? 0 : metrics.pererubLengthM;
        const usesWhitePlank = !isClt && bp.architecturalStyle.cornerCapMode === 'white_plank';

        const assembly = compileHouseGeometry(bp, cfg);
        assembly.root.updateMatrixWorld(true);

        // Build exact solid obstacle set: walls + pererubs + white corner caps + openings + columns + steps
        const solidRects: AuditRect[] = [];
        for (const floor of bp.floors) {
          const plateY = floor.elevationY + floor.wallHeight;
          const hasSlab = floor.slabPolygon.length >= 3;
          for (const wall of floor.walls) {
            if (wall.role !== 'exterior' && wall.role !== 'load_bearing') continue;
            const dx = wall.end[0] - wall.start[0];
            const dz = wall.end[1] - wall.start[1];
            const len = Math.hypot(dx, dz);
            if (len < 1e-4) continue;
            const tx = dx / len;
            const tz = dz / len;
            const halfT = (wall.thicknessOverride ?? metrics.thicknessM) * 0.5;
            const topY = wall.extendsToRoof ? plateY + 3.0 : plateY;

            solidRects.push({
              label: `wall:${wall.id}`,
              cx: (wall.start[0] + wall.end[0]) * 0.5,
              cz: (wall.start[1] + wall.end[1]) * 0.5,
              ux: tx,
              uz: tz,
              halfU: len * 0.5,
              halfV: halfT,
              yMin: floor.elevationY,
              yMax: topY,
            });

            if (!isClt && pererubExt > 0) {
              const startTailOut =
                Boolean(wall.pererubStart) &&
                (!hasSlab ||
                  !pointInPolygonXZ(
                    wall.start[0] - tx * 0.14,
                    wall.start[1] - tz * 0.14,
                    floor.slabPolygon,
                    0.02,
                  ));
              const endTailOut =
                Boolean(wall.pererubEnd) &&
                (!hasSlab ||
                  !pointInPolygonXZ(
                    wall.end[0] + tx * 0.14,
                    wall.end[1] + tz * 0.14,
                    floor.slabPolygon,
                    0.02,
                  ));

              if (startTailOut) {
                solidRects.push({
                  label: `pererub:${wall.id}:start`,
                  cx: wall.start[0] - tx * (pererubExt * 0.5),
                  cz: wall.start[1] - tz * (pererubExt * 0.5),
                  ux: tx,
                  uz: tz,
                  halfU: pererubExt * 0.5,
                  halfV: halfT,
                  yMin: floor.elevationY,
                  yMax: topY,
                });
                if (usesWhitePlank) {
                  solidRects.push({
                    label: `white_cap:${wall.id}:start`,
                    cx: wall.start[0] - tx * (pererubExt + 0.015),
                    cz: wall.start[1] - tz * (pererubExt + 0.015),
                    ux: tx,
                    uz: tz,
                    halfU: 0.014,
                    halfV: halfT + 0.012,
                    yMin: floor.elevationY,
                    yMax: topY,
                  });
                }
              }
              if (endTailOut) {
                solidRects.push({
                  label: `pererub:${wall.id}:end`,
                  cx: wall.end[0] + tx * (pererubExt * 0.5),
                  cz: wall.end[1] + tz * (pererubExt * 0.5),
                  ux: tx,
                  uz: tz,
                  halfU: pererubExt * 0.5,
                  halfV: halfT,
                  yMin: floor.elevationY,
                  yMax: topY,
                });
                if (usesWhitePlank) {
                  solidRects.push({
                    label: `white_cap:${wall.id}:end`,
                    cx: wall.end[0] + tx * (pererubExt + 0.015),
                    cz: wall.end[1] + tz * (pererubExt + 0.015),
                    ux: tx,
                    uz: tz,
                    halfU: 0.014,
                    halfV: halfT + 0.012,
                    yMin: floor.elevationY,
                    yMax: topY,
                  });
                }
              }
            }

            if (wall.role === 'exterior') {
              for (const op of wall.openings) {
                const prof = getOpeningProfile(op, floor.elevationY);
                const sMid = (prof.s0 + prof.s1) * 0.5;
                solidRects.push({
                  label: `opening:${op.id}`,
                  cx: wall.start[0] + tx * sMid,
                  cz: wall.start[1] + tz * sMid,
                  ux: tx,
                  uz: tz,
                  halfU: (prof.s1 - prof.s0) * 0.5 + 0.06,
                  halfV: halfT + 0.055,
                  yMin: prof.yBot - 0.08,
                  yMax: prof.maxTopY + 0.08,
                });
              }
            }
          }

          for (const col of floor.columns) {
            solidRects.push({
              label: `col:${col.id}`,
              cx: col.position[0],
              cz: col.position[1],
              ux: 1,
              uz: 0,
              halfU: col.sectionSize * 0.5,
              halfV: col.sectionSize * 0.5,
              yMin: floor.elevationY + (col.baseY ?? 0),
              yMax: floor.elevationY + col.height,
            });
          }
        }

        // Exact stone plinth polygon (matching foundationMesher.ts)
        const mainCCW = ensurePolygonCCW(bp.foundation.mainFootprint);
        const fh = bp.foundation.heightAboveGround;
        const plinthPoly = offsetPolygonXZ(mainCCW, 0.022);
        const plinthTopY = fh - 0.064;
        const terracePlinths = bp.foundation.terraceFootprints.map((tf) => ({
          id: tf.id,
          socle: offsetPolygonXZ(ensurePolygonCCW(tf.polygon), -0.026),
          deck: ensurePolygonCCW(tf.polygon),
          topY: tf.deckElevationY - 0.002,
        }));

        // Audit every compiled roof_*_gutter_metal mesh (excluding chimney flashing & Acacia shade membrane at Z < -1.5)
        const roofGutterMeshes = collectVisibleMeshes(assembly.roof).filter(
          (m) => m.userData.materialRole === 'gutter_metal' && !m.name.startsWith('roof_chimney'),
        );
        expect(roofGutterMeshes.length).toBeGreaterThan(0);

        const detectedDownspoutCenters: [number, number][] = [];
        for (const mesh of roofGutterMeshes) {
          const tris = extractTrisFromMesh(mesh);
          const isAcaciaPorchWithAwning =
            bp.id === 'acacia' && mesh.name === 'roof_acacia-roof-canopy-porch_gutter_metal';

          for (const tri of tris) {
            const cx = (tri.a[0] + tri.b[0] + tri.c[0]) / 3;
            const cy = (tri.a[1] + tri.b[1] + tri.c[1]) / 3;
            const cz = (tri.a[2] + tri.b[2] + tri.c[2]) / 3;
            // Skip Acacia's separate curved terrace shade awning (terraceAwning.ts, Z < -1.5)
            if (isAcaciaPorchWithAwning && cz < -1.5) {
              continue;
            }

            // Record unique vertical downspout shafts (lower vertical cylinder faces)
            if (Math.abs(tri.n[1]) < 0.05 && cy > 0.7 && cy < 1.8) {
              if (!detectedDownspoutCenters.some(([px, pz]) => Math.hypot(px - cx, pz - cz) < 0.35)) {
                detectedDownspoutCenters.push([cx, cz]);
              }
            }

            // Check triangle vertices AND centroid against every wall/pererub/white-cap/opening/column/plinth
            // (direct throw inside inner loop keeps full-matrix verification < 80ms!)
            const pts: readonly (readonly [number, number, number])[] = [tri.a, tri.b, tri.c, [cx, cy, cz]];
            for (const [px, py, pz] of pts) {
              for (const rect of solidRects) {
                if (pointInsideRect(px, py, pz, rect, 0.001)) {
                  throw new Error(
                    `${bp.id}:${wallSystem} ${mesh.name} intersects ${rect.label} at (${px.toFixed(3)}, ${py.toFixed(3)}, ${pz.toFixed(3)})`,
                  );
                }
              }
              if (py < plinthTopY - 0.002 && py > -0.1) {
                if (pointInPolygonXZ(px, pz, plinthPoly, -0.002)) {
                  throw new Error(
                    `${bp.id}:${wallSystem} ${mesh.name} intersects foundation_plinth_stone at (${px.toFixed(3)}, ${py.toFixed(3)}, ${pz.toFixed(3)})`,
                  );
                }
              }
              for (const tp of terracePlinths) {
                if (py < tp.topY - 0.002 && py > -0.1) {
                  if (
                    pointInPolygonXZ(px, pz, tp.socle, -0.002) ||
                    pointInPolygonXZ(px, pz, tp.deck, -0.002)
                  ) {
                    throw new Error(
                      `${bp.id}:${wallSystem} ${mesh.name} intersects terrace ${tp.id} at (${px.toFixed(3)}, ${py.toFixed(3)}, ${pz.toFixed(3)})`,
                    );
                  }
                }
              }
            }

            // Verify swan-neck elbows never skew diagonally in BOTH X and Z simultaneously!
            const nyAbs = Math.abs(tri.n[1]);
            if (nyAbs > 0.25 && nyAbs < 0.92 && cy > 1.0) {
              const spanX = tri.maxX - tri.minX;
              const spanZ = tri.maxZ - tri.minZ;
              if (spanX > 0.14 && spanZ > 0.14) {
                throw new Error(
                  `${bp.id}:${wallSystem} ${mesh.name} non-orthogonal diagonal swan-neck detected (spanX=${spanX.toFixed(3)}, spanZ=${spanZ.toFixed(3)}) at (${cx.toFixed(2)}, ${cy.toFixed(2)}, ${cz.toFixed(2)})`,
                );
              }
            }
          }
        }

        expect(
          detectedDownspoutCenters.length,
          `${bp.id}:${wallSystem} should emit >= ${minExpectedDownspouts[bp.id]} anchored downspouts`,
        ).toBeGreaterThanOrEqual(minExpectedDownspouts[bp.id]!);

        assembly.dispose();
      }
    }
  });
});
