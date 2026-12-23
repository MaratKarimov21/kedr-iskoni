import type { Vec2, Vec3 } from '@/contracts';
import { ASSEMBLY_STAGES } from './assemblyShaderHook';
import type { MeshBatcher } from './geometryUtils';

/**
 * Curved shade shown on Akatsiya elevations 01–03. It is not part of the
 * permanent roof area. The two strips meet on one mitre across the corner.
 * Coordinates are local to the rear-right corner of the house.
 */
export function addTerraceAwning(batcher: MeshBatcher) {
  const metal = batcher.bucket('gutter_metal');
  const stage = ASSEMBLY_STAGES.ROOF;
  const origin: Vec3 = [4.9, 3.86, -3.4];
  const rimY = 2.94;
  const span = 2.67;
  const sections = 12;

  // One continuous section from the rear stair, round the corner, to the side stair.
  function section(i: number): [Vec3, Vec3, Vec3] {
    const t = i / sections;
    const d = t * span;
    const y = rimY + (origin[1] - rimY) * (1 - t) ** 2.5;
    return [[-0.21, y, origin[2] - d], [origin[0] + d, y, origin[2] - d], [origin[0] + d, y, -1.68]];
  }

  const uv = (p: Vec3): Vec2 => [p[0], p[2]];
  function panel(a: Vec3, b: Vec3, c: Vec3, d: Vec3) {
    // Both sides of the thin membrane must be visible from the terrace.
    metal.addQuad(a, b, c, d, uv(a), uv(b), uv(c), uv(d), stage, 0.88, origin);
    metal.addQuad(d, c, b, a, uv(d), uv(c), uv(b), uv(a), stage, 0.88, origin);
  }
  for (let i = 0; i < sections; i++) {
    const [a, b, c] = section(i);
    const [d, e, f] = section(i + 1);
    panel(a, b, e, d);
    panel(b, c, f, e);
    metal.addBeam(a, d, 0.036, 0.036, stage, 0.86, origin);
    metal.addBeam(b, e, 0.04, 0.04, stage, 0.86, origin);
    metal.addBeam(c, f, 0.036, 0.036, stage, 0.86, origin);
  }
  const [a, b, c] = section(sections);
  metal.addBeam(a, b, 0.05, 0.064, stage, 0.86, origin);
  metal.addBeam(b, c, 0.05, 0.064, stage, 0.86, origin);
  // Set posts back from stair landings and in line with the railings.
  const posts = batcher.bucket('trim');
  for (const [x, z] of [[-0.08, -5.68], [3.55, -5.68], [7.18, -5.68], [7.18, -1.82]]) {
    posts.addBeam([x, 0.6, z], [x, rimY + 0.012, z], 0.062, 0.062, stage, 0.82, origin);
  }
}
