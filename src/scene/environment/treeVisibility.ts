import { MathUtils, type Vector3 } from 'three';

type Point = Pick<Vector3, 'x' | 'y' | 'z'>;

/** Project the tree's footprint onto the whole view corridor, including the
 * edges of the facade. The current orbit pivot also follows pans and flights. */
export function treeOpacity(
  x: number, z: number, radius: number, height: number,
  eye: Point, pivot: Point, focusRadius: number,
): number {
  const dx = pivot.x - eye.x;
  const dz = pivot.z - eye.z;
  const distance = Math.hypot(dx, dz);
  if (distance < 0.5) return 1;
  const vx = x - eye.x;
  const vz = z - eye.z;
  const along = (vx * dx + vz * dz) / distance;
  if (along <= -radius || along >= distance) return 1;
  const t = Math.max(0, along / distance);
  const lateral = Math.abs(vx * dz - vz * dx) / distance;
  const edge = lateral - radius - t * focusRadius;
  const rayHeight = eye.y + (pivot.y - eye.y) * t;
  const covers = (1 - MathUtils.smoothstep(edge, 0, 3.2))
    * (1 - MathUtils.smoothstep(rayHeight - height, t * 3, t * 3 + 3.5))
    * MathUtils.smoothstep(distance - along, 0, Math.min(4, distance));
  return 1 - covers;
}
