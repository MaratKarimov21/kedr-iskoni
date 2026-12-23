import * as THREE from 'three';
import type {
  FloorLevel,
  HouseMaterialRole,
  RoofPlaneSpec,
  Vec2,
  Vec3,
  WallSystemId,
} from '@/contracts';

export const EPS = 1e-5;

export interface WallSystemGeometryMetrics {
  readonly constructionMode: 'timber_courses' | 'clt_panels';
  readonly thicknessM: number;
  readonly courseHeightM: number;
  readonly pererubLengthM: number;
  readonly chamferM: number;
}

const WALL_SYSTEM_METRICS_MAP: Readonly<Record<WallSystemId, WallSystemGeometryMetrics>> = {
  profiled_dry_140: {
    constructionMode: 'timber_courses',
    thicknessM: 0.14,
    courseHeightM: 0.19,
    pererubLengthM: 0.24,
    chamferM: 0.006,
  },
  glued_pine_200: {
    constructionMode: 'timber_courses',
    thicknessM: 0.2,
    courseHeightM: 0.18,
    pererubLengthM: 0.24,
    chamferM: 0.007,
  },
  insulated_gutex_200: {
    constructionMode: 'timber_courses',
    thicknessM: 0.2,
    courseHeightM: 0.18,
    pererubLengthM: 0.24,
    chamferM: 0.007,
  },
  glued_pine_240: {
    constructionMode: 'timber_courses',
    thicknessM: 0.24,
    courseHeightM: 0.18,
    pererubLengthM: 0.26,
    chamferM: 0.008,
  },
  siberian_cedar_200: {
    constructionMode: 'timber_courses',
    thicknessM: 0.2,
    courseHeightM: 0.18,
    pererubLengthM: 0.24,
    chamferM: 0.007,
  },
  clt_thermo_220: {
    constructionMode: 'clt_panels',
    thicknessM: 0.22,
    courseHeightM: 2.8,
    pererubLengthM: 0,
    chamferM: 0.003,
  },
};

export function getWallSystemMetrics(wallSystem: WallSystemId): WallSystemGeometryMetrics {
  return WALL_SYSTEM_METRICS_MAP[wallSystem];
}

/**
 * High-speed indexed geometry accumulator grouped by `HouseMaterialRole`.
 * Avoids intermediate Three.js geometry allocations so an entire 2-story house
 * compiles in < 5 ms with minimal draw calls.
 */
export class GeometryBucket {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];
  readonly stages: number[] = [];
  readonly buildOrders: number[] = [];
  readonly anchors: number[] = [];
  readonly indices: number[] = [];
  private readonly colors: number[] = [];

  /** Tint a batch of components without another material or draw call. */
  tintSince(start: number, tint: THREE.Color): void {
    while (this.colors.length < start * 3) this.colors.push(255);
    const r = Math.round(tint.r * 255);
    const g = Math.round(tint.g * 255);
    const b = Math.round(tint.b * 255);
    for (let i = start; i < this.vertexCount; i++) this.colors.push(r, g, b);
  }

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  get triangleCount(): number {
    return this.indices.length / 3;
  }

  pushVertex(
    px: number,
    py: number,
    pz: number,
    nx: number,
    ny: number,
    nz: number,
    u: number,
    v: number,
    stage: number,
    buildOrder: number,
    ax: number,
    ay: number,
    az: number,
  ): number {
    const idx = this.positions.length / 3;
    this.positions.push(px, py, pz);
    this.normals.push(nx, ny, nz);
    this.uvs.push(u, v);
    this.stages.push(stage);
    this.buildOrders.push(buildOrder);
    this.anchors.push(ax, ay, az);
    return idx;
  }

  addTriangle(
    p0: Vec3,
    p1: Vec3,
    p2: Vec3,
    uv0: Vec2,
    uv1: Vec2,
    uv2: Vec2,
    stage: number,
    buildOrder: number,
    anchor: Vec3,
    explicitNormal?: Vec3,
  ): void {
    let nx: number;
    let ny: number;
    let nz: number;
    if (explicitNormal) {
      nx = explicitNormal[0];
      ny = explicitNormal[1];
      nz = explicitNormal[2];
    } else {
      const e1x = p1[0] - p0[0];
      const e1y = p1[1] - p0[1];
      const e1z = p1[2] - p0[2];
      const e2x = p2[0] - p0[0];
      const e2y = p2[1] - p0[1];
      const e2z = p2[2] - p0[2];
      const cx = e1y * e2z - e1z * e2y;
      const cy = e1z * e2x - e1x * e2z;
      const cz = e1x * e2y - e1y * e2x;
      const len = Math.hypot(cx, cy, cz);
      if (len < 1e-10) {
        return;
      }
      nx = cx / len;
      ny = cy / len;
      nz = cz / len;
    }

    const ax = anchor[0];
    const ay = anchor[1];
    const az = anchor[2];

    const i0 = this.pushVertex(
      p0[0],
      p0[1],
      p0[2],
      nx,
      ny,
      nz,
      uv0[0],
      uv0[1],
      stage,
      buildOrder,
      ax,
      ay,
      az,
    );
    const i1 = this.pushVertex(
      p1[0],
      p1[1],
      p1[2],
      nx,
      ny,
      nz,
      uv1[0],
      uv1[1],
      stage,
      buildOrder,
      ax,
      ay,
      az,
    );
    const i2 = this.pushVertex(
      p2[0],
      p2[1],
      p2[2],
      nx,
      ny,
      nz,
      uv2[0],
      uv2[1],
      stage,
      buildOrder,
      ax,
      ay,
      az,
    );
    this.indices.push(i0, i1, i2);
  }

  /**
   * Adds a counter-clockwise quad (v0 -> v1 -> v2 -> v3) with a shared flat normal.
   */
  addQuad(
    p0: Vec3,
    p1: Vec3,
    p2: Vec3,
    p3: Vec3,
    uv0: Vec2,
    uv1: Vec2,
    uv2: Vec2,
    uv3: Vec2,
    stage: number,
    buildOrder: number,
    anchor: Vec3,
    explicitNormal?: Vec3,
  ): void {
    let nx: number;
    let ny: number;
    let nz: number;
    if (explicitNormal) {
      nx = explicitNormal[0];
      ny = explicitNormal[1];
      nz = explicitNormal[2];
    } else {
      const e1x = p1[0] - p0[0];
      const e1y = p1[1] - p0[1];
      const e1z = p1[2] - p0[2];
      const e2x = p3[0] - p0[0];
      const e2y = p3[1] - p0[1];
      const e2z = p3[2] - p0[2];
      let cx = e1y * e2z - e1z * e2y;
      let cy = e1z * e2x - e1x * e2z;
      let cz = e1x * e2y - e1y * e2x;
      let len = Math.hypot(cx, cy, cz);
      if (len < 1e-10) {
        const f1x = p2[0] - p1[0];
        const f1y = p2[1] - p1[1];
        const f1z = p2[2] - p1[2];
        const f2x = p3[0] - p1[0];
        const f2y = p3[1] - p1[1];
        const f2z = p3[2] - p1[2];
        cx = f1y * f2z - f1z * f2y;
        cy = f1z * f2x - f1x * f2z;
        cz = f1x * f2y - f1y * f2x;
        len = Math.hypot(cx, cy, cz);
        if (len < 1e-10) {
          return;
        }
      }
      nx = cx / len;
      ny = cy / len;
      nz = cz / len;
    }

    const ax = anchor[0];
    const ay = anchor[1];
    const az = anchor[2];

    const i0 = this.pushVertex(
      p0[0],
      p0[1],
      p0[2],
      nx,
      ny,
      nz,
      uv0[0],
      uv0[1],
      stage,
      buildOrder,
      ax,
      ay,
      az,
    );
    const i1 = this.pushVertex(
      p1[0],
      p1[1],
      p1[2],
      nx,
      ny,
      nz,
      uv1[0],
      uv1[1],
      stage,
      buildOrder,
      ax,
      ay,
      az,
    );
    const i2 = this.pushVertex(
      p2[0],
      p2[1],
      p2[2],
      nx,
      ny,
      nz,
      uv2[0],
      uv2[1],
      stage,
      buildOrder,
      ax,
      ay,
      az,
    );
    const i3 = this.pushVertex(
      p3[0],
      p3[1],
      p3[2],
      nx,
      ny,
      nz,
      uv3[0],
      uv3[1],
      stage,
      buildOrder,
      ax,
      ay,
      az,
    );
    this.indices.push(i0, i1, i2, i0, i2, i3);
  }

  /**
   * Adds an oriented right-handed box defined by center, orthonormal basis (axisX, axisY, axisZ),
   * and full dimensions `(sizeX, sizeY, sizeZ)`.
   */
  addOrientedBox(
    center: Vec3,
    axisX: Vec3,
    axisY: Vec3,
    axisZ: Vec3,
    sizeX: number,
    sizeY: number,
    sizeZ: number,
    stage: number,
    buildOrder: number,
    anchor?: Vec3,
    uvScale = 1,
  ): void {
    if (sizeX <= 1e-6 || sizeY <= 1e-6 || sizeZ <= 1e-6) {
      return;
    }
    const hx = sizeX * 0.5;
    const hy = sizeY * 0.5;
    const hz = sizeZ * 0.5;
    const cx = center[0];
    const cy = center[1];
    const cz = center[2];

    const pt = (sx: number, sy: number, sz: number): Vec3 => [
      cx + axisX[0] * sx + axisY[0] * sy + axisZ[0] * sz,
      cy + axisX[1] * sx + axisY[1] * sy + axisZ[1] * sz,
      cz + axisX[2] * sx + axisY[2] * sy + axisZ[2] * sz,
    ];

    const anc: Vec3 = anchor ?? [
      cx - axisY[0] * hy,
      cy - axisY[1] * hy,
      cz - axisY[2] * hy,
    ];

    const v000 = pt(-hx, -hy, -hz);
    const v100 = pt(hx, -hy, -hz);
    const v110 = pt(hx, hy, -hz);
    const v010 = pt(-hx, hy, -hz);
    const v001 = pt(-hx, -hy, hz);
    const v101 = pt(hx, -hy, hz);
    const v111 = pt(hx, hy, hz);
    const v011 = pt(-hx, hy, hz);

    const nPosX: Vec3 = axisX;
    const nNegX: Vec3 = [-axisX[0], -axisX[1], -axisX[2]];
    const nPosY: Vec3 = axisY;
    const nNegY: Vec3 = [-axisY[0], -axisY[1], -axisY[2]];
    const nPosZ: Vec3 = axisZ;
    const nNegZ: Vec3 = [-axisZ[0], -axisZ[1], -axisZ[2]];

    const ux = sizeX * uvScale;
    const uy = sizeY * uvScale;
    const uz = sizeZ * uvScale;

    // +Z front
    this.addQuad(v001, v101, v111, v011, [0, 0], [ux, 0], [ux, uy], [0, uy], stage, buildOrder, anc, nPosZ);
    // -Z back
    this.addQuad(v100, v000, v010, v110, [0, 0], [ux, 0], [ux, uy], [0, uy], stage, buildOrder, anc, nNegZ);
    // +X right
    this.addQuad(v101, v100, v110, v111, [0, 0], [uz, 0], [uz, uy], [0, uy], stage, buildOrder, anc, nPosX);
    // -X left
    this.addQuad(v000, v001, v011, v010, [0, 0], [uz, 0], [uz, uy], [0, uy], stage, buildOrder, anc, nNegX);
    // +Y top
    this.addQuad(v011, v111, v110, v010, [0, 0], [ux, 0], [ux, uz], [0, uz], stage, buildOrder, anc, nPosY);
    // -Y bottom
    this.addQuad(v000, v100, v101, v001, [0, 0], [ux, 0], [ux, uz], [0, uz], stage, buildOrder, anc, nNegY);
  }

  /**
   * Adds an axis-aligned or Y-rotated box centered at `center`.
   */
  addBox(
    center: Vec3,
    sizeX: number,
    sizeY: number,
    sizeZ: number,
    stage: number,
    buildOrder: number,
    rotationY = 0,
    anchor?: Vec3,
    uvScale = 1,
  ): void {
    const cosR = Math.cos(rotationY);
    const sinR = Math.sin(rotationY);
    // Standard Three.js Y-rotation basis: X' = (cos, 0, -sin), Y' = (0, 1, 0), Z' = (sin, 0, cos)
    this.addOrientedBox(
      center,
      [cosR, 0, -sinR],
      [0, 1, 0],
      [sinR, 0, cosR],
      sizeX,
      sizeY,
      sizeZ,
      stage,
      buildOrder,
      anchor,
      uvScale,
    );
  }

  /**
   * Adds a beam (rectangular prism) aligned along the 3D segment `from -> to` with
   * transverse width `width` and height `height` (in the plane containing world Y).
   */
  addBeam(
    from: Vec3,
    to: Vec3,
    width: number,
    height: number,
    stage: number,
    buildOrder: number,
    anchor?: Vec3,
  ): void {
    const dx = to[0] - from[0];
    const dy = to[1] - from[1];
    const dz = to[2] - from[2];
    const len = Math.hypot(dx, dy, dz);
    if (len < 1e-5) {
      return;
    }
    const ax: Vec3 = [dx / len, dy / len, dz / len];

    // Pick reference up vector not collinear with ax
    let upX = 0;
    let upY = 1;
    let upZ = 0;
    if (Math.abs(ax[1]) > 0.96) {
      upX = 1;
      upY = 0;
      upZ = 0;
    }

    // az = normalize(ax × up)
    let zx = ax[1] * upZ - ax[2] * upY;
    let zy = ax[2] * upX - ax[0] * upZ;
    let zz = ax[0] * upY - ax[1] * upX;
    const zLen = Math.hypot(zx, zy, zz);
    if (zLen < 1e-6) {
      return;
    }
    zx /= zLen;
    zy /= zLen;
    zz /= zLen;
    const az: Vec3 = [zx, zy, zz];

    // ay = az × ax (right-handed: ax × ay = az)
    const ay: Vec3 = [
      az[1] * ax[2] - az[2] * ax[1],
      az[2] * ax[0] - az[0] * ax[2],
      az[0] * ax[1] - az[1] * ax[0],
    ];

    const center: Vec3 = [
      (from[0] + to[0]) * 0.5,
      (from[1] + to[1]) * 0.5,
      (from[2] + to[2]) * 0.5,
    ];
    const anc: Vec3 = anchor ?? [center[0], Math.min(from[1], to[1]), center[2]];

    this.addOrientedBox(center, ax, ay, az, len, height, width, stage, buildOrder, anc);
  }

  /**
   * Adds a vertical cylinder / polygonal prism centered at `(cx, yBottom..yTop, cz)`.
   */
  addCylinder(
    cx: number,
    yBottom: number,
    yTop: number,
    cz: number,
    radiusBottom: number,
    radiusTop: number,
    segments: number,
    stage: number,
    buildOrder: number,
    anchor?: Vec3,
    capTop = true,
    capBottom = true,
  ): void {
    const h = yTop - yBottom;
    if (h <= 1e-5 || segments < 3) {
      return;
    }
    const anc: Vec3 = anchor ?? [cx, yBottom, cz];
    const step = (Math.PI * 2) / segments;
    const topCenter: Vec3 = [cx, yTop, cz];
    const botCenter: Vec3 = [cx, yBottom, cz];

    for (let i = 0; i < segments; i++) {
      const a0 = i * step;
      const a1 = (i + 1) * step;
      const c0 = Math.cos(a0);
      const s0 = Math.sin(a0);
      const c1 = Math.cos(a1);
      const s1 = Math.sin(a1);

      // Angles increase clockwise in XZ when going (cos, sin) -> negate sin for CCW outward normal
      const b0: Vec3 = [cx + radiusBottom * c0, yBottom, cz - radiusBottom * s0];
      const b1: Vec3 = [cx + radiusBottom * c1, yBottom, cz - radiusBottom * s1];
      const t1: Vec3 = [cx + radiusTop * c1, yTop, cz - radiusTop * s1];
      const t0: Vec3 = [cx + radiusTop * c0, yTop, cz - radiusTop * s0];

      const u0 = (i / segments) * (2 * Math.PI * Math.max(radiusBottom, radiusTop));
      const u1 = ((i + 1) / segments) * (2 * Math.PI * Math.max(radiusBottom, radiusTop));

      this.addQuad(b0, b1, t1, t0, [u0, 0], [u1, 0], [u1, h], [u0, h], stage, buildOrder, anc);

      if (capTop && radiusTop > 1e-5) {
        this.addTriangle(
          topCenter,
          t0,
          t1,
          [0.5, 0.5],
          [0.5 + 0.5 * c0, 0.5 + 0.5 * s0],
          [0.5 + 0.5 * c1, 0.5 + 0.5 * s1],
          stage,
          buildOrder,
          anc,
          [0, 1, 0],
        );
      }
      if (capBottom && radiusBottom > 1e-5) {
        this.addTriangle(
          botCenter,
          b1,
          b0,
          [0.5, 0.5],
          [0.5 + 0.5 * c1, 0.5 + 0.5 * s1],
          [0.5 + 0.5 * c0, 0.5 + 0.5 * s0],
          stage,
          buildOrder,
          anc,
          [0, -1, 0],
        );
      }
    }
  }

  /**
   * Adds a horizontal triangulated XZ polygon (optionally with holes) at elevation `y`.
   */
  addHorizontalPolygon(
    outerPolygon: readonly Vec2[],
    holes: readonly (readonly Vec2[])[],
    y: number,
    facingUp: boolean,
    stage: number,
    buildOrder: number,
    anchor?: Vec3,
    uvScale = 1,
  ): void {
    const tri = triangulatePolygonXZ(outerPolygon, holes);
    if (tri.triangles.length === 0) {
      return;
    }
    const anc: Vec3 = anchor ?? [tri.centroid[0], y, tri.centroid[1]];
    const normal: Vec3 = facingUp ? [0, 1, 0] : [0, -1, 0];

    for (const [ia, ib, ic] of tri.triangles) {
      const a = tri.points[ia]!;
      const b = tri.points[ib]!;
      const c = tri.points[ic]!;
      const pa: Vec3 = [a[0], y, a[1]];
      const pb: Vec3 = [b[0], y, b[1]];
      const pc: Vec3 = [c[0], y, c[1]];
      const uva: Vec2 = [a[0] * uvScale, a[1] * uvScale];
      const uvb: Vec2 = [b[0] * uvScale, b[1] * uvScale];
      const uvc: Vec2 = [c[0] * uvScale, c[1] * uvScale];
      if (facingUp) {
        this.addTriangle(pa, pb, pc, uva, uvb, uvc, stage, buildOrder, anc, normal);
      } else {
        this.addTriangle(pa, pc, pb, uva, uvc, uvb, stage, buildOrder, anc, normal);
      }
    }
  }

  /**
   * Extrudes an XZ polygon (optionally with holes) vertically from `yBottom` to `yTop`.
   */
  addExtrudedPolygon(
    outerPolygon: readonly Vec2[],
    holes: readonly (readonly Vec2[])[],
    yBottom: number,
    yTop: number,
    stage: number,
    buildOrder: number,
    sideBucket?: GeometryBucket,
    bottomBucket?: GeometryBucket,
    anchor?: Vec3,
    uvScale = 1,
  ): void {
    if (yTop - yBottom <= 1e-5) {
      return;
    }
    const tri = triangulatePolygonXZ(outerPolygon, holes);
    if (tri.triangles.length === 0) {
      return;
    }
    const anc: Vec3 = anchor ?? [tri.centroid[0], yBottom, tri.centroid[1]];

    // Top cap
    this.addHorizontalPolygon(outerPolygon, holes, yTop, true, stage, buildOrder, anc, uvScale);
    // Bottom cap
    (bottomBucket ?? this).addHorizontalPolygon(
      outerPolygon,
      holes,
      yBottom,
      false,
      stage,
      buildOrder,
      anc,
      uvScale,
    );

    const sides = sideBucket ?? this;
    const h = yTop - yBottom;

    // Outer perimeter side walls (CCW in (x, -z) -> outward normal)
    emitRingSideWalls(sides, tri.outerCCW, yBottom, yTop, h, stage, buildOrder, anc, uvScale);
    // Hole inner side walls (CW in (x, -z) -> inward into hole = outward from solid)
    for (const holeCW of tri.holesCW) {
      emitRingSideWalls(sides, holeCW, yBottom, yTop, h, stage, buildOrder, anc, uvScale);
    }
  }

  toBufferGeometry(): THREE.BufferGeometry | null {
    if (this.indices.length === 0 || this.positions.length === 0) {
      return null;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.normals, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uvs, 2));
    geo.setAttribute('aStage', new THREE.Float32BufferAttribute(this.stages, 1));
    geo.setAttribute('aBuildOrder', new THREE.Float32BufferAttribute(this.buildOrders, 1));
    geo.setAttribute('aAnchor', new THREE.Float32BufferAttribute(this.anchors, 3));
    if (this.colors.length) {
      while (this.colors.length < this.positions.length) this.colors.push(255);
      geo.setAttribute('color', new THREE.Uint8BufferAttribute(this.colors, 3, true));
    }
    geo.setIndex(this.indices);
    geo.computeBoundingBox();
    // Conservative culling sphere. Avoid traversing every vertex twice again.
    geo.boundingSphere = geo.boundingBox!.getBoundingSphere(new THREE.Sphere());
    return geo;
  }
}

function emitRingSideWalls(
  bucket: GeometryBucket,
  ring: readonly Vec2[],
  yBottom: number,
  yTop: number,
  height: number,
  stage: number,
  buildOrder: number,
  anchor: Vec3,
  uvScale: number,
): void {
  const n = ring.length;
  let uCursor = 0;
  for (let i = 0; i < n; i++) {
    const p0 = ring[i]!;
    const p1 = ring[(i + 1) % n]!;
    const segLen = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
    if (segLen < 1e-5) {
      continue;
    }
    const uNext = uCursor + segLen * uvScale;
    bucket.addQuad(
      [p0[0], yBottom, p0[1]],
      [p1[0], yBottom, p1[1]],
      [p1[0], yTop, p1[1]],
      [p0[0], yTop, p0[1]],
      [uCursor, 0],
      [uNext, 0],
      [uNext, height * uvScale],
      [uCursor, height * uvScale],
      stage,
      buildOrder,
      anchor,
    );
    uCursor = uNext;
  }
}

/**
 * Multi-material geometry batcher producing at most one merged `THREE.Mesh`
 * per `HouseMaterialRole` inside a target `THREE.Group`.
 */
export class MeshBatcher {
  private readonly buckets = new Map<HouseMaterialRole, GeometryBucket>();

  bucket(role: HouseMaterialRole): GeometryBucket {
    let b = this.buckets.get(role);
    if (!b) {
      b = new GeometryBucket();
      this.buckets.set(role, b);
    }
    return b;
  }

  flushToGroup(
    targetGroup: THREE.Group,
    getMaterial: (role: HouseMaterialRole) => THREE.Material,
    depthMaterial: THREE.MeshDepthMaterial,
    namePrefix: string,
    castShadow = true,
    receiveShadow = true,
  ): THREE.BufferGeometry[] {
    const createdGeometries: THREE.BufferGeometry[] = [];
    for (const [role, b] of this.buckets.entries()) {
      const geo = b.toBufferGeometry();
      if (!geo) {
        continue;
      }
      createdGeometries.push(geo);
      const mat = getMaterial(role);
      if (geo.hasAttribute('color')) mat.vertexColors = true;
      const mesh = new THREE.Mesh(geo, mat);
      mesh.name = `${namePrefix}_${role}`;
      mesh.userData.materialRole = role;

      const isGlass = role === 'glass';
      const isSectionCap = role === 'section_cap';
      mesh.castShadow = castShadow && !isGlass && !isSectionCap;
      mesh.receiveShadow = receiveShadow && !isGlass;
      if (mesh.castShadow) {
        mesh.customDepthMaterial = depthMaterial;
      }

      targetGroup.add(mesh);
    }
    return createdGeometries;
  }
}

/* -------------------------------------------------------------------------- */
/*  2D Polygon & Roof Plane Analytical Geometry Utilities                     */
/* -------------------------------------------------------------------------- */

/** Removes duplicate consecutive vertices and closing duplicate vertex. */
export function cleanPolygonRing(polygon: readonly Vec2[]): Vec2[] {
  const cleaned: Vec2[] = [];
  for (const pt of polygon) {
    if (!Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) {
      continue;
    }
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.hypot(pt[0] - prev[0], pt[1] - prev[1]) > 1e-5) {
      cleaned.push([pt[0], pt[1]]);
    }
  }
  while (cleaned.length > 1) {
    const first = cleaned[0]!;
    const last = cleaned[cleaned.length - 1]!;
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-5) {
      cleaned.pop();
    } else {
      break;
    }
  }
  return cleaned;
}

/**
 * Signed area of an XZ polygon mapped into Three.js 2D `(u = x, v = -z)` coordinates.
 * Positive area means CCW in `(x, -z)` (upward `+Y` normal).
 */
export function polygonSignedAreaUV(ring: readonly Vec2[]): number {
  let area2 = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    // u = x, v = -z
    area2 += a[0] * -b[1] - b[0] * -a[1];
  }
  return area2 * 0.5;
}

/** Ensures a polygon ring is CCW in `(x, -z)` space (`+Y` outward normal). */
export function ensurePolygonCCW(polygon: readonly Vec2[]): Vec2[] {
  const ring = cleanPolygonRing(polygon);
  if (ring.length < 3) {
    return ring;
  }
  if (polygonSignedAreaUV(ring) < 0) {
    ring.reverse();
  }
  return ring;
}

/** Ensures a hole polygon ring is CW in `(x, -z)` space. */
export function ensurePolygonCW(polygon: readonly Vec2[]): Vec2[] {
  const ring = cleanPolygonRing(polygon);
  if (ring.length < 3) {
    return ring;
  }
  if (polygonSignedAreaUV(ring) > 0) {
    ring.reverse();
  }
  return ring;
}

export function polygonCentroid(polygon: readonly Vec2[]): Vec2 {
  const ring = cleanPolygonRing(polygon);
  if (ring.length === 0) {
    return [0, 0];
  }
  if (ring.length < 3) {
    let sx = 0;
    let sz = 0;
    for (const p of ring) {
      sx += p[0];
      sz += p[1];
    }
    return [sx / ring.length, sz / ring.length];
  }

  let twiceArea = 0;
  let cx = 0;
  let cz = 0;
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const p0 = ring[i]!;
    const p1 = ring[(i + 1) % n]!;
    const cross = p0[0] * p1[1] - p1[0] * p0[1];
    twiceArea += cross;
    cx += (p0[0] + p1[0]) * cross;
    cz += (p0[1] + p1[1]) * cross;
  }
  if (Math.abs(twiceArea) < 1e-6) {
    let sx = 0;
    let sz = 0;
    for (const p of ring) {
      sx += p[0];
      sz += p[1];
    }
    return [sx / n, sz / n];
  }
  return [cx / (3 * twiceArea), cz / (3 * twiceArea)];
}

/** Offsets a simple polygon outward (`delta > 0`) or inward (`delta < 0`) via mitered edge offset. */
export function offsetPolygonXZ(polygon: readonly Vec2[], delta: number): Vec2[] {
  const ring = ensurePolygonCCW(polygon);
  const n = ring.length;
  if (n < 3 || Math.abs(delta) < 1e-6) {
    return ring;
  }

  const out: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const prev = ring[(i - 1 + n) % n]!;
    const curr = ring[i]!;
    const next = ring[(i + 1) % n]!;

    const e1x = curr[0] - prev[0];
    const e1z = curr[1] - prev[1];
    const l1 = Math.hypot(e1x, e1z) || 1;
    // In (x, -z) CCW, right-hand outward normal of edge (ex, ez) is (-ez, ex) in XZ?
    // Check: edge (0,0) -> (1,0), interior is z < 0, outward is +z = (0, +1).
    // (ex, ez) = (1, 0) -> (-ez, ex) = (0, +1)! Verified!
    const n1x = -e1z / l1;
    const n1z = e1x / l1;

    const e2x = next[0] - curr[0];
    const e2z = next[1] - curr[1];
    const l2 = Math.hypot(e2x, e2z) || 1;
    const n2x = -e2z / l2;
    const n2z = e2x / l2;

    let bx = n1x + n2x;
    let bz = n1z + n2z;
    const bLen = Math.hypot(bx, bz);
    if (bLen < 1e-4) {
      out.push([curr[0] + n1x * delta, curr[1] + n1z * delta]);
    } else {
      bx /= bLen;
      bz /= bLen;
      const denom = Math.max(0.35, bx * n1x + bz * n1z);
      const miter = delta / denom;
      out.push([curr[0] + bx * miter, curr[1] + bz * miter]);
    }
  }
  return out;
}

export interface TriangulatedPolygonXZ {
  readonly outerCCW: readonly Vec2[];
  readonly holesCW: readonly (readonly Vec2[])[];
  readonly points: readonly Vec2[];
  readonly triangles: readonly (readonly [number, number, number])[];
  readonly centroid: Vec2;
}

/**
 * Triangulates an arbitrary (convex or concave) XZ polygon with optional holes using
 * `THREE.ShapeUtils.triangulateShape` in `(u = x, v = -z)` space.
 */
export function triangulatePolygonXZ(
  outerPolygon: readonly Vec2[],
  holes: readonly (readonly Vec2[])[] = [],
): TriangulatedPolygonXZ {
  const outerCCW = ensurePolygonCCW(outerPolygon);
  if (outerCCW.length < 3) {
    return { outerCCW, holesCW: [], points: [], triangles: [], centroid: [0, 0] };
  }

  const holesCW: Vec2[][] = [];
  for (const h of holes) {
    const cw = ensurePolygonCW(h);
    if (cw.length >= 3) {
      holesCW.push(cw);
    }
  }

  const contourVec2 = outerCCW.map((p) => new THREE.Vector2(p[0], -p[1]));
  const holeVec2s = holesCW.map((ring) => ring.map((p) => new THREE.Vector2(p[0], -p[1])));

  const faces = THREE.ShapeUtils.triangulateShape(contourVec2, holeVec2s);
  const points: Vec2[] = [...outerCCW];
  for (const hole of holesCW) {
    for (const p of hole) {
      points.push(p);
    }
  }

  const triangles: [number, number, number][] = faces.map((f) => [f[0]!, f[1]!, f[2]!]);
  return {
    outerCCW,
    holesCW,
    points,
    triangles,
    centroid: polygonCentroid(outerCCW),
  };
}

/** Distance from point `(px, pz)` to segment `(ax, az)-(bx, bz)`. */
function pointToSegmentDistance(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number,
): number {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const lenSq = vx * vx + vz * vz;
  const t = lenSq > 1e-10 ? Math.max(0, Math.min(1, (wx * vx + wz * vz) / lenSq)) : 0;
  return Math.hypot(px - (ax + t * vx), pz - (az + t * vz));
}

/**
 * Ray-casting point-in-polygon check in XZ plane with an optional edge-inclusion tolerance.
 */
export function pointInPolygonXZ(
  px: number,
  pz: number,
  polygon: readonly Vec2[],
  tolerance = 0.005,
): boolean {
  const n = polygon.length;
  if (n < 3) {
    return false;
  }

  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = polygon[i]![0];
    const zi = polygon[i]![1];
    const xj = polygon[j]![0];
    const zj = polygon[j]![1];

    if (tolerance > 0 && pointToSegmentDistance(px, pz, xi, zi, xj, zj) <= tolerance) {
      return true;
    }

    const intersect =
      zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-18) + xi;
    if (intersect) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Clips a 2D infinite line `P(t) = origin + t * dir` against a (convex or concave) polygon,
 * returning sorted intervals `[tStart, tEnd]` where the line lies inside the polygon.
 */
export function clipLineToPolygonXZ(
  origin: Vec2,
  dir: Vec2,
  polygon: readonly Vec2[],
): [number, number][] {
  const ring = cleanPolygonRing(polygon);
  const n = ring.length;
  if (n < 3) {
    return [];
  }

  const hits: number[] = [];
  const ox = origin[0];
  const oz = origin[1];
  const dx = dir[0];
  const dz = dir[1];

  for (let i = 0; i < n; i++) {
    const a = ring[i]!;
    const b = ring[(i + 1) % n]!;
    const ex = b[0] - a[0];
    const ez = b[1] - a[1];

    // Solve ox + t*dx = a[0] + u*ex, oz + t*dz = a[1] + u*ez
    const denom = dx * ez - dz * ex;
    if (Math.abs(denom) < 1e-9) {
      continue;
    }
    const rx = a[0] - ox;
    const rz = a[1] - oz;
    const t = (rx * ez - rz * ex) / denom;
    const u = (rx * dz - rz * dx) / denom;
    if (u >= -1e-6 && u <= 1 + 1e-6) {
      hits.push(t);
    }
  }

  if (hits.length < 2) {
    return [];
  }
  hits.sort((a, b) => a - b);

  // Deduplicate vertex hits and keep intervals whose midpoint is inside the polygon
  const uniqueHits: number[] = [hits[0]!];
  for (let i = 1; i < hits.length; i++) {
    if (hits[i]! - uniqueHits[uniqueHits.length - 1]! > 1e-5) {
      uniqueHits.push(hits[i]!);
    }
  }

  const intervals: [number, number][] = [];
  for (let i = 0; i + 1 < uniqueHits.length; i++) {
    const t0 = uniqueHits[i]!;
    const t1 = uniqueHits[i + 1]!;
    const tMid = (t0 + t1) * 0.5;
    if (pointInPolygonXZ(ox + dx * tMid, oz + dz * tMid, ring, 0)) {
      const prev = intervals[intervals.length - 1];
      if (prev && Math.abs(t0 - prev[1]) < 1e-4) {
        prev[1] = t1;
      } else {
        intervals.push([t0, t1]);
      }
    }
  }
  return intervals;
}

/** Evaluates a single `RoofPlaneSpec` analytical plane equation at `(x, z)`. */
export function evaluateSingleRoofPlaneY(plane: RoofPlaneSpec, x: number, z: number): number {
  const dirLen = Math.hypot(plane.slopeDirection[0], plane.slopeDirection[1]);
  if (dirLen < 1e-6) {
    return plane.ridgeOrAnchorPoint[1];
  }
  const dx = plane.slopeDirection[0] / dirLen;
  const dz = plane.slopeDirection[1] / dirLen;
  const distDownhill =
    (x - plane.ridgeOrAnchorPoint[0]) * dx + (z - plane.ridgeOrAnchorPoint[2]) * dz;
  const tanPitch = Math.tan((plane.pitchDeg * Math.PI) / 180);
  return plane.ridgeOrAnchorPoint[1] - distDownhill * tanPitch;
}

/**
 * Evaluates the governing roof surface height `y(x, z)` across all `RoofPlaneSpec`s
 * whose footprint covers `(x, z)`. Returns `null` if no roof plane covers `(x, z)`.
 */
export function evaluateRoofHeightAt(
  x: number,
  z: number,
  roofPlanes: readonly RoofPlaneSpec[],
  minFloorLayer?: FloorLevel,
  tolerance = 0.08,
): number | null {
  let bestY: number | null = null;

  for (const plane of roofPlanes) {
    if (minFloorLayer !== undefined && (plane.belongsToFloorLayer ?? 2) < minFloorLayer) {
      continue;
    }
    if (pointInPolygonXZ(x, z, plane.footprintPolygon, tolerance)) {
      const y = evaluateSingleRoofPlaneY(plane, x, z);
      if (bestY === null || y > bestY) {
        bestY = y;
      }
    }
  }

  if (bestY === null && minFloorLayer !== undefined) {
    // Fallback without floor layer filter
    for (const plane of roofPlanes) {
      if (pointInPolygonXZ(x, z, plane.footprintPolygon, tolerance)) {
        const y = evaluateSingleRoofPlaneY(plane, x, z);
        if (bestY === null || y > bestY) {
          bestY = y;
        }
      }
    }
  }

  return bestY;
}
