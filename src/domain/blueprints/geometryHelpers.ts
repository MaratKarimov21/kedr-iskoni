import type { Vec2, Vec3 } from '../../contracts';

/**
 * Creates a counter-clockwise rectangular XZ polygon (viewed from +Y, with +X right and +Z down/front).
 * Ordering: bottom-left -> bottom-right -> top-right -> top-left.
 */
export function rectPolygon(minX: number, maxX: number, minZ: number, maxZ: number): readonly Vec2[] {
  return [
    [roundM(minX), roundM(maxZ)],
    [roundM(maxX), roundM(maxZ)],
    [roundM(maxX), roundM(minZ)],
    [roundM(minX), roundM(minZ)],
  ];
}

/** Rounds a coordinate or dimension in meters to 4 decimal places (0.1 mm precision). */
export function roundM(value: number): number {
  return Math.round(value * 10000) / 10000;
}

/** Computes Euclidean distance between two 2D XZ points. */
export function dist2D(a: Vec2, b: Vec2): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}

/**
 * Computes signed area of an XZ polygon in right-handed Y-up space (viewed from +Y).
 * Positive values correspond to counter-clockwise winding (+Y upward normal).
 */
export function polygonSignedAreaXZ(polygon: readonly Vec2[]): number {
  if (polygon.length < 3) {
    return 0;
  }
  let sum = 0;
  for (let i = 0; i < polygon.length; i += 1) {
    const [x1, z1] = polygon[i];
    const [x2, z2] = polygon[(i + 1) % polygon.length];
    sum += x2 * z1 - x1 * z2;
  }
  return sum * 0.5;
}

/** Computes unsigned planar area of an XZ polygon in square meters. */
export function polygonAreaXZ(polygon: readonly Vec2[]): number {
  return Math.abs(polygonSignedAreaXZ(polygon));
}

/** Computes the perimeter length of a closed XZ polygon in meters. */
export function polygonPerimeterXZ(polygon: readonly Vec2[]): number {
  if (polygon.length < 2) {
    return 0;
  }
  let total = 0;
  for (let i = 0; i < polygon.length; i += 1) {
    total += dist2D(polygon[i], polygon[(i + 1) % polygon.length]);
  }
  return total;
}

/** Returns true if both components of a 2D vector are finite numbers. */
export function isFiniteVec2(v: Vec2): boolean {
  return Number.isFinite(v[0]) && Number.isFinite(v[1]);
}

/** Returns true if all three components of a 3D vector are finite numbers. */
export function isFiniteVec3(v: Vec3): boolean {
  return Number.isFinite(v[0]) && Number.isFinite(v[1]) && Number.isFinite(v[2]);
}

/** Evaluates a roof plane's surface elevation Y at any XZ coordinate. */
export function evaluateRoofPlaneY(
  ridgeOrAnchorPoint: Vec3,
  slopeDirection: Vec2,
  pitchDeg: number,
  x: number,
  z: number,
): number {
  const len = Math.hypot(slopeDirection[0], slopeDirection[1]);
  if (len <= 1e-8) {
    return ridgeOrAnchorPoint[1];
  }
  const nx = slopeDirection[0] / len;
  const nz = slopeDirection[1] / len;
  const distDownhill = (x - ridgeOrAnchorPoint[0]) * nx + (z - ridgeOrAnchorPoint[2]) * nz;
  return ridgeOrAnchorPoint[1] - distDownhill * Math.tan((pitchDeg * Math.PI) / 180);
}

/** Formats a Russian meter dimension pair such as `10,86 × 7,79 м`. */
export function formatDimensionsRu(widthM: number, depthM: number): string {
  const fmt = (n: number): string => n.toFixed(2).replace('.', ',');
  return `${fmt(widthM)} × ${fmt(depthM)} м`;
}
