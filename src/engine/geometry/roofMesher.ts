import * as THREE from 'three';
import type {
  HouseBlueprint,
  HouseMaterialRole,
  HouseVisualConfig,
  RoofPlaneSpec,
  Vec2,
  Vec3,
} from '@/contracts';
import { ASSEMBLY_STAGES } from './assemblyShaderHook';
import {
  clipLineToPolygonXZ,
  evaluateRoofHeightAt,
  evaluateSingleRoofPlaneY,
  MeshBatcher,
  polygonCentroid,
  triangulatePolygonXZ,
} from './geometryUtils';

export interface BuildRoofContext {
  readonly blueprint: HouseBlueprint;
  readonly config: HouseVisualConfig;
  readonly roofGroup: THREE.Group;
  readonly getMaterial: (role: HouseMaterialRole) => THREE.Material;
  readonly depthMaterial: THREE.MeshDepthMaterial;
  readonly ownedGeometries: THREE.BufferGeometry[];
}

/**
 * Compiles every `RoofPlaneSpec` into its own tagged sub-group (`userData.belongsToFloorLayer`)
 * with sloped cladding, material-specific ribs/seams, fascia, soffits, exposed 50×200mm rafters,
 * ridge caps, eave gutters & downspouts, gable purlin brackets, and optional chimney.
 */
export function buildRoofAssembly(ctx: BuildRoofContext): void {
  const { blueprint, config, roofGroup, getMaterial, depthMaterial, ownedGeometries } = ctx;

  const soffitRole: HouseMaterialRole = blueprint.architecturalStyle.hasWhiteSoffits
    ? 'white_accent'
    : 'soffit_wood';
  const fasciaRole: HouseMaterialRole =
    blueprint.architecturalStyle.hasWhiteSoffits &&
    (config.trimColor === 'white_ral9003' || config.trimColor === 'chocolate_ears')
      ? 'white_accent'
      : blueprint.architecturalStyle.hasWhiteSoffits
        ? 'trim'
        : 'soffit_wood';

  const planeCount = Math.max(1, blueprint.roof.length);

  blueprint.roof.forEach((plane, planeIdx) => {
    const subGroup = new THREE.Group();
    subGroup.name = `roof_plane_${plane.id}`;
    subGroup.userData.belongsToFloorLayer = plane.belongsToFloorLayer ?? 2;
    subGroup.userData.roofPlaneId = plane.id;

    const batcher = new MeshBatcher();
    compileSingleRoofPlane(
      batcher,
      plane,
      blueprint,
      config,
      soffitRole,
      fasciaRole,
      planeIdx / planeCount,
    );

    const geos = batcher.flushToGroup(
      subGroup,
      getMaterial,
      depthMaterial,
      `roof_${plane.id}`,
      true,
      true,
    );
    ownedGeometries.push(...geos);
    roofGroup.add(subGroup);
  });

  // Optional chimney stack (e.g. Acacia fireplace / Junko sauna flue)
  if (blueprint.architecturalStyle.hasChimney) {
    const chimneyGroup = new THREE.Group();
    chimneyGroup.name = 'roof_chimney';
    chimneyGroup.userData.belongsToFloorLayer = 2;

    const chimneyBatcher = new MeshBatcher();
    emitChimney(chimneyBatcher, blueprint);

    const geos = chimneyBatcher.flushToGroup(
      chimneyGroup,
      getMaterial,
      depthMaterial,
      'roof_chimney',
      true,
      true,
    );
    ownedGeometries.push(...geos);
    roofGroup.add(chimneyGroup);
  }
}

function compileSingleRoofPlane(
  batcher: MeshBatcher,
  plane: RoofPlaneSpec,
  blueprint: HouseBlueprint,
  config: HouseVisualConfig,
  soffitRole: HouseMaterialRole,
  fasciaRole: HouseMaterialRole,
  planeOrderOffset: number,
): void {
  const stage = ASSEMBLY_STAGES.ROOF;
  const tri = triangulatePolygonXZ(plane.footprintPolygon);
  if (tri.triangles.length === 0) {
    return;
  }

  const dirLen = Math.hypot(plane.slopeDirection[0], plane.slopeDirection[1]) || 1;
  const dx = plane.slopeDirection[0] / dirLen;
  const dz = plane.slopeDirection[1] / dirLen;
  // Horizontal ridge axis R perpendicular to downhill direction D:
  // Choosing R = (dz, 0, -dx) guarantees right-handed basis (axisR × normalUp = +axisD)!
  const rx = dz;
  const rz = -dx;

  const pitchRad = (plane.pitchDeg * Math.PI) / 180;
  const cosP = Math.cos(pitchRad);
  const sinP = Math.sin(pitchRad);

  // Exact unit normal of sloped roof plane pointing upward/outward
  const normalUp: Vec3 = [dx * sinP, cosP, dz * sinP];
  const normalDown: Vec3 = [-normalUp[0], -normalUp[1], -normalUp[2]];

  // Right-handed 3D orthonormal frame aligned with slope surface:
  // axisR = horizontal along ridge, normalUp = outward surface normal, axisD = downhill along slope
  const axisR: Vec3 = [rx, 0, rz];
  const axisD: Vec3 = [dx * cosP, -sinP, dz * cosP];

  const thickness = plane.thickness ?? 0.24;
  // Birdsmouth rafter seating: soffit sits 6cm below plane equation, cladding sits at +thickness - 6cm
  const seatOffset = 0.06;
  const yBotAt = (x: number, z: number) => evaluateSingleRoofPlaneY(plane, x, z) - seatOffset;
  const yTopAt = (x: number, z: number) =>
    evaluateSingleRoofPlaneY(plane, x, z) + thickness - seatOffset;

  const centroid = tri.centroid;
  const deckAnchor: Vec3 = [centroid[0], yBotAt(centroid[0], centroid[1]), centroid[1]];

  // Project polygon vertices onto (R, D) basis to identify ridge, eaves, gables, and rib bounds
  let rMin = Infinity;
  let rMax = -Infinity;
  let dMin = Infinity;
  let dMax = -Infinity;
  for (const pt of tri.outerCCW) {
    const r = pt[0] * rx + pt[1] * rz;
    const d = pt[0] * dx + pt[1] * dz;
    if (r < rMin) rMin = r;
    if (r > rMax) rMax = r;
    if (d < dMin) dMin = d;
    if (d > dMax) dMax = d;
  }

  const deckOrder = Math.min(0.82, 0.52 + planeOrderOffset * 0.25);
  const soffitOrder = Math.min(0.5, 0.28 + planeOrderOffset * 0.2);

  // 1. Top Roof Deck (`roof_cladding`) & Underside Soffit (`soffitRole`)
  const claddingBucket = batcher.bucket('roof_cladding');
  const soffitBucket = batcher.bucket(soffitRole);

  for (const [ia, ib, ic] of tri.triangles) {
    const a = tri.points[ia]!;
    const b = tri.points[ib]!;
    const c = tri.points[ic]!;

    const uvA: Vec2 = [a[0] * rx + a[1] * rz, (a[0] * dx + a[1] * dz) / Math.max(0.2, cosP)];
    const uvB: Vec2 = [b[0] * rx + b[1] * rz, (b[0] * dx + b[1] * dz) / Math.max(0.2, cosP)];
    const uvC: Vec2 = [c[0] * rx + c[1] * rz, (c[0] * dx + c[1] * dz) / Math.max(0.2, cosP)];

    // Top surface (CCW in (x, -z) -> +normalUp)
    claddingBucket.addTriangle(
      [a[0], yTopAt(a[0], a[1]), a[1]],
      [b[0], yTopAt(b[0], b[1]), b[1]],
      [c[0], yTopAt(c[0], c[1]), c[1]],
      uvA,
      uvB,
      uvC,
      stage,
      deckOrder,
      deckAnchor,
      normalUp,
    );

    // Underside soffit surface (reversed winding -> -normalUp)
    soffitBucket.addTriangle(
      [a[0], yBotAt(a[0], a[1]), a[1]],
      [c[0], yBotAt(c[0], c[1]), c[1]],
      [b[0], yBotAt(b[0], b[1]), b[1]],
      uvA,
      uvC,
      uvB,
      stage,
      soffitOrder,
      deckAnchor,
      normalDown,
    );
  }

  // 2. Perimeter Fascia Boards + Ridge Cap + Eave Gutters/Downspouts + Gable Brackets
  const ring = tri.outerCCW;
  const ringN = ring.length;
  const fasciaBucket = batcher.bucket(fasciaRole);
  const gutterBucket = batcher.bucket('gutter_metal');
  const emitBrackets = Boolean(
    plane.gableBrackets ?? blueprint.architecturalStyle.hasGableBrackets,
  );

  for (let i = 0; i < ringN; i++) {
    const p0 = ring[i]!;
    const p1 = ring[(i + 1) % ringN]!;
    const ex = p1[0] - p0[0];
    const ez = p1[1] - p0[1];
    const edgeLen = Math.hypot(ex, ez);
    if (edgeLen < 1e-4) {
      continue;
    }

    const ux = ex / edgeLen;
    const uz = ez / edgeLen;
    // Outward horizontal normal of CCW ring in (x, -z) is (-uz, ux)
    const outX = -uz;
    const outZ = ux;

    const yB0 = yBotAt(p0[0], p0[1]) - 0.012;
    const yT0 = yTopAt(p0[0], p0[1]) + 0.016;
    const yB1 = yBotAt(p1[0], p1[1]) - 0.012;
    const yT1 = yTopAt(p1[0], p1[1]) + 0.016;
    const edgeAnchor: Vec3 = [(p0[0] + p1[0]) * 0.5, (yB0 + yB1) * 0.5, (p0[1] + p1[1]) * 0.5];

    // Fascia side closure
    fasciaBucket.addQuad(
      [p0[0], yB0, p0[1]],
      [p1[0], yB1, p1[1]],
      [p1[0], yT1, p1[1]],
      [p0[0], yT0, p0[1]],
      [0, 0],
      [edgeLen, 0],
      [edgeLen, thickness],
      [0, thickness],
      stage,
      soffitOrder + 0.08,
      edgeAnchor,
      [outX, 0, outZ],
    );

    const alignWithSlope = Math.abs(ux * dx + uz * dz);
    const midD = ((p0[0] + p1[0]) * 0.5) * dx + ((p0[1] + p1[1]) * 0.5) * dz;

    // Ridge edge: perpendicular to slope and near dMin
    if (alignWithSlope < 0.25 && midD <= dMin + 0.2) {
      const rMidX = (p0[0] + p1[0]) * 0.5;
      const rMidZ = (p0[1] + p1[1]) * 0.5;
      const rMidY = yTopAt(rMidX, rMidZ) + 0.025;
      claddingBucket.addOrientedBox(
        [rMidX, rMidY, rMidZ],
        [ux, 0, uz],
        [0, 1, 0],
        [outX, 0, outZ],
        edgeLen + 0.04,
        0.048,
        0.22,
        stage,
        0.84,
        [rMidX, rMidY, rMidZ],
      );
    }

    // Eave edge: perpendicular to slope and near dMax -> Gutters & Downspouts
    if (plane.hasGutter && alignWithSlope < 0.25 && midD >= dMax - 0.25) {
      const gOff = 0.085;
      const gMidX = (p0[0] + p1[0]) * 0.5 + outX * gOff;
      const gMidZ = (p0[1] + p1[1]) * 0.5 + outZ * gOff;
      const gY = (yB0 + yB1) * 0.5 + 0.04;

      // Eave trough gutter
      gutterBucket.addOrientedBox(
        [gMidX, gY, gMidZ],
        [ux, 0, uz],
        [0, 1, 0],
        [outX, 0, outZ],
        edgeLen + 0.06,
        0.095,
        0.115,
        stage,
        0.9,
        [gMidX, gY, gMidZ],
      );

      // Corner vertical downspouts (on main eaves >= 2.5m, place at both ends; short eaves -> 1 end)
      const downspoutAnchors: Vec2[] =
        edgeLen >= 3.5
          ? [
              [p0[0] + ux * 0.22, p0[1] + uz * 0.22],
              [p1[0] - ux * 0.22, p1[1] - uz * 0.22],
            ]
          : [[p0[0] + ux * 0.22, p0[1] + uz * 0.22]];

      for (const da of downspoutAnchors) {
        const topPipeY = yBotAt(da[0], da[1]) + 0.02;
        if (topPipeY > 1.2) {
          const wallInset = 0.28;
          const pipeX = da[0] - outX * wallInset;
          const pipeZ = da[1] - outZ * wallInset;
          const elbowY = topPipeY - 0.34;
          // Angled swan-neck elbow from gutter back toward wall corner
          gutterBucket.addBeam(
            [da[0] + outX * gOff, topPipeY, da[1] + outZ * gOff],
            [pipeX, elbowY, pipeZ],
            0.075,
            0.075,
            stage,
            0.94,
            [pipeX, elbowY, pipeZ],
          );
          // Vertical downspout pipe down to splash-block height
          gutterBucket.addCylinder(
            pipeX,
            0.16,
            elbowY,
            pipeZ,
            0.04,
            0.04,
            6,
            stage,
            0.95,
            [pipeX, 0.16, pipeZ],
          );
          // Bottom kickout elbow
          gutterBucket.addBeam(
            [pipeX, 0.2, pipeZ],
            [pipeX + outX * 0.18, 0.1, pipeZ + outZ * 0.18],
            0.075,
            0.075,
            stage,
            0.96,
            [pipeX, 0.12, pipeZ],
          );
        }
      }
    }

    // Gable rake edges: mostly aligned with slope -> projecting purlin consoles + diagonal brackets!
    if (emitBrackets && alignWithSlope > 0.65 && edgeLen >= 1.8) {
      const bracketRole: HouseMaterialRole = fasciaRole;
      const bracketBucket = batcher.bucket(bracketRole);
      const purlinPositions = [0.16, 0.56];
      const insetFromEdge = 0.52;
      const projOut = 0.48;

      for (const frac of purlinPositions) {
        const px = p0[0] + ex * frac;
        const pz = p0[1] + ez * frac;
        const yUnder = yBotAt(px, pz) - 0.08;
        if (yUnder < 2.2) {
          continue;
        }
        // Horizontal projecting purlin cantilever along outward gable normal
        const inPt: Vec3 = [px - outX * insetFromEdge, yUnder, pz - outZ * insetFromEdge];
        const outPt: Vec3 = [px + outX * (projOut - 0.08), yUnder, pz + outZ * (projOut - 0.08)];
        bracketBucket.addBeam(inPt, outPt, 0.13, 0.16, stage, 0.24, inPt);

        // 45° diagonal knee brace supporting the cantilever from the gable wall below
        const braceWallPt: Vec3 = [
          px - outX * (insetFromEdge + 0.02),
          yUnder - 0.48,
          pz - outZ * (insetFromEdge + 0.02),
        ];
        const braceTipPt: Vec3 = [
          px + outX * (projOut * 0.35),
          yUnder - 0.03,
          pz + outZ * (projOut * 0.35),
        ];
        bracketBucket.addBeam(braceWallPt, braceTipPt, 0.1, 0.11, stage, 0.26, braceWallPt);
      }
    }
  }

  // 3. Exposed 50×200mm Rafters Spaced at `plane.rafterSpacing` Along R
  const rafterSpacing = Math.max(0.35, plane.rafterSpacing ?? 0.6);
  const rafterRole: HouseMaterialRole = soffitRole;
  const rafterBucket = batcher.bucket(rafterRole);
  const rafterSpanR = Math.max(0.01, rMax - rMin);
  const rafterCount = Math.max(2, Math.floor(rafterSpanR / rafterSpacing) + 1);

  for (let i = 0; i < rafterCount; i++) {
    const rVal = rMin + 0.12 + ((rafterSpanR - 0.24) * i) / Math.max(1, rafterCount - 1);
    const lineOrigin: Vec2 = [rx * rVal, rz * rVal];
    const intervals = clipLineToPolygonXZ(lineOrigin, [dx, dz], tri.outerCCW);
    const rafterOrder = 0.02 + (i / Math.max(1, rafterCount - 1)) * 0.24;

    for (const [d0, d1] of intervals) {
      const slopeLen = (d1 - d0) / Math.max(0.2, cosP);
      if (slopeLen < 0.15) {
        continue;
      }
      const dMid = (d0 + d1) * 0.5;
      const mx = rx * rVal + dx * dMid;
      const mz = rz * rVal + dz * dMid;
      const my = yBotAt(mx, mz) + 0.06;
      rafterBucket.addOrientedBox(
        [mx, my, mz],
        axisR,
        normalUp,
        axisD,
        0.05,
        0.19,
        slopeLen,
        stage,
        rafterOrder,
        [mx, my - 0.1, mz],
      );
    }
  }

  // 4. Material-Specific Cladding Relief Ribs (`metal_tile`, `standing_seam`, `soft_shingle`)
  emitRoofCladdingRelief(
    batcher,
    config.roofMaterial,
    tri.outerCCW,
    rx,
    rz,
    dx,
    dz,
    rMin,
    rMax,
    dMin,
    dMax,
    cosP,
    axisR,
    normalUp,
    axisD,
    yTopAt,
    stage,
    Math.min(0.86, deckOrder + 0.06),
  );
}

function emitRoofCladdingRelief(
  batcher: MeshBatcher,
  roofMaterial: HouseVisualConfig['roofMaterial'],
  polygon: readonly Vec2[],
  rx: number,
  rz: number,
  dx: number,
  dz: number,
  rMin: number,
  rMax: number,
  dMin: number,
  dMax: number,
  cosP: number,
  axisR: Vec3,
  normalUp: Vec3,
  axisD: Vec3,
  yTopAt: (x: number, z: number) => number,
  stage: number,
  buildOrder: number,
): void {
  const claddingBucket = batcher.bucket('roof_cladding');

  if (roofMaterial === 'standing_seam') {
    const seamSpacing = 0.55;
    for (let r = rMin + seamSpacing * 0.5; r < rMax - 0.1; r += seamSpacing) {
      const intervals = clipLineToPolygonXZ([rx * r, rz * r], [dx, dz], polygon);
      for (const [d0, d1] of intervals) {
        const slopeLen = (d1 - d0) / Math.max(0.2, cosP);
        if (slopeLen < 0.2) continue;
        const dMid = (d0 + d1) * 0.5;
        const mx = rx * r + dx * dMid;
        const mz = rz * r + dz * dMid;
        const my = yTopAt(mx, mz) + 0.016;
        claddingBucket.addOrientedBox(
          [mx, my, mz],
          axisR,
          normalUp,
          axisD,
          0.024,
          0.032,
          slopeLen,
          stage,
          buildOrder,
          [mx, my, mz],
        );
      }
    }
    return;
  }

  if (roofMaterial === 'metal_tile') {
    // Longitudinal wave ridges along the slope
    const waveSpacing = 0.42;
    for (let r = rMin + waveSpacing * 0.5; r < rMax - 0.1; r += waveSpacing) {
      const intervals = clipLineToPolygonXZ([rx * r, rz * r], [dx, dz], polygon);
      for (const [d0, d1] of intervals) {
        const slopeLen = (d1 - d0) / Math.max(0.2, cosP);
        if (slopeLen < 0.2) continue;
        const dMid = (d0 + d1) * 0.5;
        const mx = rx * r + dx * dMid;
        const mz = rz * r + dz * dMid;
        const my = yTopAt(mx, mz) + 0.011;
        claddingBucket.addOrientedBox(
          [mx, my, mz],
          axisR,
          normalUp,
          axisD,
          0.065,
          0.022,
          slopeLen,
          stage,
          buildOrder,
          [mx, my, mz],
        );
      }
    }

    // Horizontal stepped tile shadow ledges across the slope
    const stepSpacing = 0.55;
    for (let d = dMin + stepSpacing; d < dMax - 0.15; d += stepSpacing) {
      const intervals = clipLineToPolygonXZ([dx * d, dz * d], [rx, rz], polygon);
      for (const [r0, r1] of intervals) {
        const stepLen = r1 - r0;
        if (stepLen < 0.2) continue;
        const rMid = (r0 + r1) * 0.5;
        const mx = rx * rMid + dx * d;
        const mz = rz * rMid + dz * d;
        const my = yTopAt(mx, mz) + 0.014;
        claddingBucket.addOrientedBox(
          [mx, my, mz],
          axisR,
          normalUp,
          axisD,
          stepLen,
          0.02,
          0.045,
          stage,
          buildOrder,
          [mx, my, mz],
        );
      }
    }
    return;
  }

  // soft_shingle: subtle horizontal architectural shingle courses
  const shingleStep = 0.5;
  for (let d = dMin + shingleStep; d < dMax - 0.12; d += shingleStep) {
    const intervals = clipLineToPolygonXZ([dx * d, dz * d], [rx, rz], polygon);
    for (const [r0, r1] of intervals) {
      const len = r1 - r0;
      if (len < 0.2) continue;
      const rMid = (r0 + r1) * 0.5;
      const mx = rx * rMid + dx * d;
      const mz = rz * rMid + dz * d;
      const my = yTopAt(mx, mz) + 0.005;
      claddingBucket.addOrientedBox(
        [mx, my, mz],
        axisR,
        normalUp,
        axisD,
        len,
        0.01,
        0.03,
        stage,
        buildOrder,
        [mx, my, mz],
      );
    }
  }
}

function emitChimney(batcher: MeshBatcher, blueprint: HouseBlueprint): void {
  const stage = ASSEMBLY_STAGES.ROOF;
  const fallbackPos = polygonCentroid(blueprint.foundation.mainFootprint);
  const pos: Vec2 = blueprint.architecturalStyle.chimneyPosition ?? [
    fallbackPos[0] + 0.8,
    fallbackPos[1] - 0.4,
  ];
  const cx = pos[0];
  const cz = pos[1];

  const roofY = evaluateRoofHeightAt(cx, cz, blueprint.roof, undefined, 0.5);
  const baseRoofY =
    roofY ??
    blueprint.foundation.heightAboveGround +
      blueprint.floors.reduce((acc, f) => acc + f.wallHeight, 0) +
      1.2;

  const yBottom = baseRoofY - 0.45;
  const yShaftTop = baseRoofY + 1.08;
  const shaftH = yShaftTop - yBottom;
  const anchor: Vec3 = [cx, yBottom, cz];

  const stoneBucket = batcher.bucket('plinth_stone');
  const metalBucket = batcher.bucket('gutter_metal');

  // Stone chimney shaft
  stoneBucket.addBox([cx, yBottom + shaftH * 0.5, cz], 0.62, shaftH, 0.52, stage, 0.88, 0, anchor);
  // Stepped concrete crown
  stoneBucket.addBox([cx, yShaftTop + 0.045, cz], 0.74, 0.09, 0.64, stage, 0.91, 0, anchor);

  // Corner metal hood supports
  const posts: readonly [number, number][] = [
    [-0.28, -0.22],
    [0.28, -0.22],
    [-0.28, 0.22],
    [0.28, 0.22],
  ];
  for (const [ox, oz] of posts) {
    metalBucket.addBox([cx + ox, yShaftTop + 0.19, cz + oz], 0.03, 0.22, 0.03, stage, 0.94, 0, anchor);
  }

  // Dark metal weather cap
  metalBucket.addBox([cx, yShaftTop + 0.31, cz], 0.78, 0.04, 0.68, stage, 0.96, 0, anchor);
  metalBucket.addBox([cx, yShaftTop + 0.35, cz], 0.52, 0.05, 0.44, stage, 0.97, 0, anchor);
}
