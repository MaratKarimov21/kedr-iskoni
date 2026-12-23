import type {
  FloorSpec,
  FurnitureKind,
  FurnitureSlotSpec,
  OpeningKind,
  RoomSpec,
  Vec2,
  WallRole,
} from '@/contracts';
import { pointInPolygonXZ } from './geometryUtils';

export interface WallWindowSpan {
  readonly id: string;
  readonly s0: number;
  readonly s1: number;
  readonly sillHeight: number;
  readonly topHeight: number;
}

export interface WallDoorSpan {
  readonly id: string;
  readonly kind: Extract<OpeningKind, 'door_exterior' | 'door_interior' | 'arch'>;
  readonly s0: number;
  readonly s1: number;
  readonly width: number;
  readonly center: Vec2;
  readonly swingDirection?: 'inward' | 'outward' | 'sliding';
}

export interface FloorWallSegment {
  readonly id: string;
  readonly role: WallRole;
  readonly start: Vec2;
  readonly end: Vec2;
  readonly length: number;
  /** Unit tangent along `start -> end`. */
  readonly tx: number;
  readonly tz: number;
  /** Unit normal `(-tz, tx)` in XZ plane. */
  readonly nx: number;
  readonly nz: number;
  /** Safe half-thickness covering all wall systems up to 240mm Arctic timber. */
  readonly clearHalfThickness: number;
  readonly nominalHalfThickness: number;
  readonly windows: readonly WallWindowSpan[];
  readonly doors: readonly WallDoorSpan[];
}

export interface DoorClearanceBox {
  readonly openingId: string;
  readonly kind: WallDoorSpan['kind'];
  readonly center: Vec2;
  readonly axisT: Vec2;
  readonly axisN: Vec2;
  readonly halfWidthT: number;
  /** Clearance depth extending on `-axisN` and `+axisN` sides of wall centerline. */
  readonly negClearN: number;
  readonly posClearN: number;
}

export interface FloorInteriorContext {
  readonly floor: FloorSpec;
  readonly walls: readonly FloorWallSegment[];
  readonly doorClearances: readonly DoorClearanceBox[];
}

export interface KitchenRunSpec {
  /** Start point along wall inner face in world XZ. */
  readonly start: Vec2;
  /** End point along wall inner face in world XZ. */
  readonly end: Vec2;
  readonly length: number;
  /** Unit vector from `start` to `end` along the counter run. */
  readonly dir: Vec2;
  /** Unit vector pointing away from the wall into the kitchen interior. */
  readonly inwardNormal: Vec2;
  /** Window intervals `[t0, t1]` in meters measured from `start` along `dir`. */
  readonly windows: readonly {
    readonly t0: number;
    readonly t1: number;
    readonly sillHeight: number;
  }[];
}

export interface ResolvedKitchenLayout {
  readonly counterDepth: number;
  readonly primaryRun: KitchenRunSpec;
  readonly secondaryRun: KitchenRunSpec | null;
  /** Which run hosts the tall refrigerator tower (`'primary' | 'secondary'`), and offset from `run.start`. */
  readonly fridgePlacement: {
    readonly run: 'primary' | 'secondary';
    readonly centerT: number;
    readonly width: number;
  } | null;
  readonly sinkPlacement: {
    readonly run: 'primary' | 'secondary';
    readonly centerT: number;
  };
  readonly cooktopPlacement: {
    readonly run: 'primary' | 'secondary';
    readonly centerT: number;
  };
}

export interface ResolvedShowerLayout {
  /** World rotation Y where `-Z_local` and `-X_local` hug the two solid corner walls, and `(+X, +Z)` faces into the room. */
  readonly cornerRotationY: number;
  readonly width: number;
  readonly depth: number;
  /** When true, chamfers the open `(+X_local, +Z_local)` corner into a neo-angle pentagon. */
  readonly neoAngleChamfer: boolean;
  /** Optional chamfer on `(+X_local, -Z_local)` when a doorway sits adjacent on the `-Z_local` wall (e.g. Acacia 2F bath). */
  readonly doorWallChamferX: number;
}

export interface ResolvedDiningChairs {
  readonly frontSide: boolean; // +Z_local
  readonly backSide: boolean; // -Z_local
  readonly leftEnd: boolean; // -X_local
  readonly rightEnd: boolean; // +X_local
}

export interface ResolvedBedNightstands {
  readonly leftWidth: number; // 0 if insufficient clearance
  readonly rightWidth: number; // 0 if insufficient clearance
}

export interface ResolvedFurnitureItem {
  readonly slot: FurnitureSlotSpec;
  readonly position: Vec2;
  readonly rotationY: number;
  readonly size: Vec2;
  readonly isInsideRoom: boolean;
  /** Lowest window sill height directly behind `-Z_local` within 0.45m, or `null` if solid wall. */
  readonly backWindowSillHeight: number | null;
  readonly kitchen?: ResolvedKitchenLayout;
  readonly shower?: ResolvedShowerLayout;
  readonly diningChairs?: ResolvedDiningChairs;
  readonly nightstands?: ResolvedBedNightstands;
}

const DEFAULT_FURNITURE_SIZES: Readonly<Record<FurnitureKind, Vec2>> = {
  sofa: [2.2, 0.94],
  armchair: [0.88, 0.86],
  coffee_table: [1.15, 0.65],
  tv_stand: [1.8, 0.44],
  dining_table: [1.8, 0.95],
  kitchen_L: [2.7, 1.85],
  bed_double: [1.8, 2.1],
  bed_single: [1.0, 2.02],
  wardrobe: [1.6, 0.6],
  desk: [1.35, 0.65],
  bath: [1.7, 0.78],
  shower: [0.95, 0.95],
  toilet: [0.42, 0.65],
  vanity: [0.85, 0.48],
  sauna_bench: [2.0, 0.95],
  sauna_stove: [0.62, 0.62],
  boiler_unit: [0.78, 0.58],
  fireplace: [1.0, 0.62],
  terrace_lounge: [2.1, 1.5],
};

export function getDefaultFurnitureSize(kind: FurnitureKind): Vec2 {
  return DEFAULT_FURNITURE_SIZES[kind];
}

const WALL_BACKED_KINDS = new Set<FurnitureKind>([
  'wardrobe',
  'tv_stand',
  'vanity',
  'toilet',
  'bath',
  'desk',
  'sofa',
  'bed_double',
  'bed_single',
  'boiler_unit',
  'fireplace',
  'sauna_bench',
]);

/**
 * Extracts wall segments, window sill spans, and doorway clearance boxes for a floor.
 */
export function buildFloorInteriorContext(floor: FloorSpec): FloorInteriorContext {
  const walls: FloorWallSegment[] = [];
  const doorClearances: DoorClearanceBox[] = [];

  for (const wall of floor.walls) {
    const dx = wall.end[0] - wall.start[0];
    const dz = wall.end[1] - wall.start[1];
    const length = Math.hypot(dx, dz);
    if (length < 1e-4) {
      continue;
    }
    const tx = dx / length;
    const tz = dz / length;
    const nx = -tz;
    const nz = tx;

    const nominalHalf = wall.thicknessOverride ? wall.thicknessOverride * 0.5 : 0.1;
    // Reserve 0.125m on timber walls so even 240mm Arctic glued pine logs never clip interior items
    const clearHalf =
      wall.thicknessOverride !== undefined
        ? wall.thicknessOverride * 0.5 + 0.015
        : wall.role === 'partition'
          ? 0.095
          : 0.125;

    const windows: WallWindowSpan[] = [];
    const doors: WallDoorSpan[] = [];

    for (const op of wall.openings) {
      const s0 = op.offsetAlongWall;
      const s1 = op.offsetAlongWall + op.width;
      if (op.kind === 'window' || op.kind === 'panoramic') {
        const maxH = Math.max(
          op.height + (op.topRiseHeight ?? 0),
          op.leftTopHeight ?? 0,
          op.rightTopHeight ?? 0,
        );
        windows.push({
          id: op.id,
          s0,
          s1,
          sillHeight: op.sillHeight,
          topHeight: op.sillHeight + maxH,
        });
      } else {
        const sMid = (s0 + s1) * 0.5;
        const center: Vec2 = [wall.start[0] + tx * sMid, wall.start[1] + tz * sMid];
        doors.push({
          id: op.id,
          kind: op.kind,
          s0,
          s1,
          width: op.width,
          center,
          swingDirection: op.swingDirection,
        });

        // Doorway threshold entry box extending 0.62m into interior rooms
        const clearDepth = clearHalf + 0.56;
        doorClearances.push({
          openingId: op.id,
          kind: op.kind,
          center,
          axisT: [tx, tz],
          axisN: [nx, nz],
          halfWidthT: Math.max(0.28, op.width * 0.5 - 0.03),
          negClearN: clearDepth,
          posClearN: clearDepth,
        });
      }
    }

    walls.push({
      id: wall.id,
      role: wall.role,
      start: wall.start,
      end: wall.end,
      length,
      tx,
      tz,
      nx,
      nz,
      clearHalfThickness: clearHalf,
      nominalHalfThickness: nominalHalf,
      windows,
      doors,
    });
  }

  return { floor, walls, doorClearances };
}

/** Signed and perpendicular distance from point `(px, pz)` to wall segment, plus projection `s`. */
export function projectPointToWall(
  px: number,
  pz: number,
  wall: FloorWallSegment,
): { readonly s: number; readonly signedN: number; readonly distToSegment: number } {
  const rx = px - wall.start[0];
  const rz = pz - wall.start[1];
  const s = rx * wall.tx + rz * wall.tz;
  const signedN = rx * wall.nx + rz * wall.nz;
  const clampedS = Math.max(0, Math.min(wall.length, s));
  const cx = wall.start[0] + wall.tx * clampedS;
  const cz = wall.start[1] + wall.tz * clampedS;
  return {
    s,
    signedN,
    distToSegment: Math.hypot(px - cx, pz - cz),
  };
}

function computeRoomInnerBounds(
  room: RoomSpec,
  ctx: FloorInteriorContext,
): { minX: number; maxX: number; minZ: number; maxZ: number; isAxisAlignedRect: boolean } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of room.polygon) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  const polyArea = Math.abs(
    room.polygon.reduce((acc, p, i) => {
      const q = room.polygon[(i + 1) % room.polygon.length]!;
      return acc + (p[0] * q[1] - q[0] * p[1]);
    }, 0) * 0.5,
  );
  const boxArea = Math.max(1e-4, (maxX - minX) * (maxZ - minZ));
  const isAxisAlignedRect = room.polygon.length === 4 && Math.abs(polyArea - boxArea) / boxArea < 0.03;

  if (!room.isExterior) {
    // Tighten bounds by clearHalfThickness of perimeter walls bordering this room
    const midX = (minX + maxX) * 0.5;
    const midZ = (minZ + maxZ) * 0.5;
    for (const w of ctx.walls) {
      // Horizontal wall (along X)
      if (Math.abs(w.tz) < 0.05) {
        const wallZ = (w.start[1] + w.end[1]) * 0.5;
        const wMinX = Math.min(w.start[0], w.end[0]);
        const wMaxX = Math.max(w.start[0], w.end[0]);
        if (wMaxX > minX + 0.25 && wMinX < maxX - 0.25) {
          if (Math.abs(wallZ - minZ) < 0.22 && wallZ < midZ) {
            minZ = Math.max(minZ, wallZ + w.clearHalfThickness);
          } else if (Math.abs(wallZ - maxZ) < 0.22 && wallZ > midZ) {
            maxZ = Math.min(maxZ, wallZ - w.clearHalfThickness);
          }
        }
      }
      // Vertical wall (along Z)
      if (Math.abs(w.tx) < 0.05) {
        const wallX = (w.start[0] + w.end[0]) * 0.5;
        const wMinZ = Math.min(w.start[1], w.end[1]);
        const wMaxZ = Math.max(w.start[1], w.end[1]);
        if (wMaxZ > minZ + 0.25 && wMinZ < maxZ - 0.25) {
          if (Math.abs(wallX - minX) < 0.22 && wallX < midX) {
            minX = Math.max(minX, wallX + w.clearHalfThickness);
          } else if (Math.abs(wallX - maxX) < 0.22 && wallX > midX) {
            maxX = Math.min(maxX, wallX - w.clearHalfThickness);
          }
        }
      }
    }
  }

  return { minX, maxX, minZ, maxZ, isAxisAlignedRect };
}

/** Checks minimum distance from a 2D point `(px, pz)` along direction `(dx, dz)` to the nearest wall inner face. */
function measureRayClearanceToWalls(
  px: number,
  pz: number,
  dx: number,
  dz: number,
  ctx: FloorInteriorContext,
  maxDist = 3.5,
): number {
  let best = maxDist;
  for (const w of ctx.walls) {
    // Ray P(t) = (px, pz) + t*(dx, dz), t > 0; Segment Q(u) = start + u*(tx, tz)*length, u in [0, 1]
    const ex = w.end[0] - w.start[0];
    const ez = w.end[1] - w.start[1];
    const denom = dx * ez - dz * ex;
    if (Math.abs(denom) < 1e-6) {
      continue;
    }
    const rx = w.start[0] - px;
    const rz = w.start[1] - pz;
    const t = (rx * ez - rz * ex) / denom;
    const u = (rx * dz - rz * dx) / denom;
    if (t > 0.01 && u >= -0.02 && u <= 1.02) {
      const clearDist = Math.max(0, t - w.clearHalfThickness);
      if (clearDist < best) {
        best = clearDist;
      }
    }
  }
  return best;
}

/** Checks if an oriented 2D box overlaps a doorway threshold clearance box. */
export function overlapsAnyDoorway(
  cx: number,
  cz: number,
  ry: number,
  w: number,
  d: number,
  ctx: FloorInteriorContext,
  shrinkDepth = 0,
): DoorClearanceBox | null {
  const cosR = Math.cos(ry);
  const sinR = Math.sin(ry);
  const hx = Math.max(0.05, w * 0.5);
  const hz = Math.max(0.05, d * 0.5);

  // Sample 9 points (corners + edge midpoints + center) in doorway local frames
  const samples: Vec2[] = [
    [0, 0],
    [-hx, -hz],
    [hx, -hz],
    [hx, hz],
    [-hx, hz],
    [0, -hz],
    [0, hz],
    [-hx, 0],
    [hx, 0],
  ];

  for (const door of ctx.doorClearances) {
    const clearN = Math.max(0.18, door.posClearN - shrinkDepth);
    for (const [lx, lz] of samples) {
      const wx = cx + cosR * lx + sinR * lz;
      const wz = cz - sinR * lx + cosR * lz;
      const dx = wx - door.center[0];
      const dz = wz - door.center[1];
      const projT = Math.abs(dx * door.axisT[0] + dz * door.axisT[1]);
      const projN = Math.abs(dx * door.axisN[0] + dz * door.axisN[1]);
      if (projT < door.halfWidthT && projN < clearN) {
        return door;
      }
    }
  }
  return null;
}

function findBackWindowSillHeight(
  cx: number,
  cz: number,
  ry: number,
  w: number,
  d: number,
  ctx: FloorInteriorContext,
): number | null {
  const sinR = Math.sin(ry);
  const cosR = Math.cos(ry);
  // Back center at lz = -d * 0.5
  const bx = cx - sinR * (d * 0.5);
  const bz = cz - cosR * (d * 0.5);

  let lowestSill: number | null = null;
  for (const wall of ctx.walls) {
    if (wall.windows.length === 0) continue;
    const proj = projectPointToWall(bx, bz, wall);
    if (Math.abs(proj.signedN) > wall.clearHalfThickness + 0.35) continue;
    const span0 = proj.s - w * 0.46;
    const span1 = proj.s + w * 0.46;
    for (const win of wall.windows) {
      if (span1 > win.s0 + 0.04 && span0 < win.s1 - 0.04) {
        if (lowestSill === null || win.sillHeight < lowestSill) {
          lowestSill = win.sillHeight;
        }
      }
    }
  }
  return lowestSill;
}

/**
 * Solves wall-aligned L-kitchen runs, window-free upper cabinets, refrigerator placement,
 * sink (preferring window view), and induction cooktop + range hood (preferring solid wall).
 */
function resolveKitchenLayout(
  cx: number,
  cz: number,
  ry: number,
  w: number,
  d: number,
  room: RoomSpec,
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
  ctx: FloorInteriorContext,
  siblingPositions: readonly Vec2[],
): ResolvedKitchenLayout {
  const counterDepth = 0.6;
  const cosR = Math.cos(ry);
  const sinR = Math.sin(ry);
  const halfExtX = Math.abs(cosR) * (w * 0.5) + Math.abs(sinR) * (d * 0.5);
  const halfExtZ = Math.abs(sinR) * (w * 0.5) + Math.abs(cosR) * (d * 0.5);

  const slotMinX = Math.max(bounds.minX, cx - halfExtX);
  const slotMaxX = Math.min(bounds.maxX, cx + halfExtX);
  const slotMinZ = Math.max(bounds.minZ, cz - halfExtZ);
  const slotMaxZ = Math.min(bounds.maxZ, cz + halfExtZ);

  type SideId = 'north' | 'south' | 'west' | 'east';
  interface CandidateWallSide {
    readonly side: SideId;
    readonly distToSlot: number;
    readonly hasWall: boolean;
    readonly doorCount: number;
    readonly availableSpan: number;
  }

  const inspectSide = (side: SideId): CandidateWallSide => {
    let hasWall = false;
    let doorCount = 0;
    for (const wall of ctx.walls) {
      if ((side === 'north' || side === 'south') && Math.abs(wall.tz) < 0.05) {
        const wz = (wall.start[1] + wall.end[1]) * 0.5;
        const targetZ = side === 'north' ? bounds.minZ : bounds.maxZ;
        const wMinX = Math.min(wall.start[0], wall.end[0]);
        const wMaxX = Math.max(wall.start[0], wall.end[0]);
        const overlap = Math.min(wMaxX, bounds.maxX) - Math.max(wMinX, bounds.minX);
        if (Math.abs(wz - targetZ) < 0.25 && overlap > 0.9) {
          hasWall = true;
          for (const door of wall.doors) {
            const dx0 = wall.start[0] + wall.tx * door.s0;
            const dx1 = wall.start[0] + wall.tx * door.s1;
            const dMin = Math.min(dx0, dx1);
            const dMax = Math.max(dx0, dx1);
            if (Math.min(dMax, bounds.maxX) - Math.max(dMin, bounds.minX) > 0.1) {
              doorCount++;
            }
          }
        }
      }
      if ((side === 'west' || side === 'east') && Math.abs(wall.tx) < 0.05) {
        const wx = (wall.start[0] + wall.end[0]) * 0.5;
        const targetX = side === 'west' ? bounds.minX : bounds.maxX;
        const wMinZ = Math.min(wall.start[1], wall.end[1]);
        const wMaxZ = Math.max(wall.start[1], wall.end[1]);
        const overlap = Math.min(wMaxZ, bounds.maxZ) - Math.max(wMinZ, bounds.minZ);
        if (Math.abs(wx - targetX) < 0.25 && overlap > 0.9) {
          hasWall = true;
          for (const door of wall.doors) {
            const dz0 = wall.start[1] + wall.tz * door.s0;
            const dz1 = wall.start[1] + wall.tz * door.s1;
            const dMin = Math.min(dz0, dz1);
            const dMax = Math.max(dz0, dz1);
            if (Math.min(dMax, bounds.maxZ) - Math.max(dMin, bounds.minZ) > 0.1) {
              doorCount++;
            }
          }
        }
      }
    }

    const distToSlot =
      side === 'north'
        ? Math.abs(slotMinZ - bounds.minZ)
        : side === 'south'
          ? Math.abs(bounds.maxZ - slotMaxZ)
          : side === 'west'
            ? Math.abs(slotMinX - bounds.minX)
            : Math.abs(bounds.maxX - slotMaxX);

    const availableSpan =
      side === 'north' || side === 'south'
        ? bounds.maxX - bounds.minX
        : bounds.maxZ - bounds.minZ;

    return { side, distToSlot, hasWall, doorCount, availableSpan };
  };

  const sides: Record<SideId, CandidateWallSide> = {
    north: inspectSide('north'),
    south: inspectSide('south'),
    west: inspectSide('west'),
    east: inspectSide('east'),
  };

  // Pick primary wall side: must have a real wall, zero doors, and closest to slot footprint
  const validPrimaries = (Object.values(sides) as CandidateWallSide[])
    .filter((s) => s.hasWall && s.doorCount === 0 && s.distToSlot < 0.45)
    .sort((a, b) => a.distToSlot - b.distToSlot || b.availableSpan - a.availableSpan);

  if (validPrimaries.length === 0) {
    // Fallback to local slot coordinates (`-Z` primary, `-X` secondary)
    const ax: Vec2 = [cosR, -sinR];
    const az: Vec2 = [sinR, cosR];
    const pStart: Vec2 = [
      cx - ax[0] * (w * 0.5) - az[0] * (d * 0.5),
      cz - ax[1] * (w * 0.5) - az[1] * (d * 0.5),
    ];
    const pEnd: Vec2 = [pStart[0] + ax[0] * w, pStart[1] + ax[1] * w];
    const wingLen = Math.max(0, d - counterDepth);
    const sStart: Vec2 = [pStart[0] + az[0] * counterDepth, pStart[1] + az[1] * counterDepth];
    const sEnd: Vec2 = [sStart[0] + az[0] * wingLen, sStart[1] + az[1] * wingLen];

    return {
      counterDepth,
      primaryRun: {
        start: pStart,
        end: pEnd,
        length: w,
        dir: ax,
        inwardNormal: az,
        windows: [],
      },
      secondaryRun:
        wingLen >= 0.45
          ? {
              start: sStart,
              end: sEnd,
              length: wingLen,
              dir: az,
              inwardNormal: ax,
              windows: [],
            }
          : null,
      fridgePlacement: w >= 1.8 ? { run: 'primary', centerT: w - 0.33, width: 0.64 } : null,
      sinkPlacement: { run: 'primary', centerT: Math.min(w * 0.35, 0.85) },
      cooktopPlacement: { run: 'primary', centerT: Math.max(0.55, w * 0.58) },
    };
  }

  const primarySide = validPrimaries[0]!.side;
  const perpCandidates: SideId[] =
    primarySide === 'north' || primarySide === 'south' ? ['west', 'east'] : ['north', 'south'];

  // Score perpendicular corner walls for the L-return wing: must have a wall, zero doors,
  // prefer closer to slot edge and farther from sibling dining_table
  let bestSecondarySide: SideId | null = null;
  let bestSecondaryScore = -Infinity;

  for (const cand of perpCandidates) {
    const info = sides[cand];
    if (!info.hasWall || info.doorCount > 0 || info.distToSlot > 0.65) {
      continue;
    }
    let siblingPenalty = 0;
    for (const sib of siblingPositions) {
      const dist =
        cand === 'west'
          ? Math.abs(sib[0] - bounds.minX)
          : cand === 'east'
            ? Math.abs(bounds.maxX - sib[0])
            : cand === 'north'
              ? Math.abs(sib[1] - bounds.minZ)
              : Math.abs(bounds.maxZ - sib[1]);
      if (dist < 1.35) {
        siblingPenalty += (1.35 - dist) * 2.0;
      }
    }
    const score = -info.distToSlot * 3.0 - siblingPenalty;
    if (score > bestSecondaryScore) {
      bestSecondaryScore = score;
      bestSecondarySide = cand;
    }
  }

  const extractWindowsAlongRun = (start: Vec2, dir: Vec2, len: number, normal: Vec2) => {
    const out: { t0: number; t1: number; sillHeight: number }[] = [];
    const mid: Vec2 = [start[0] + dir[0] * (len * 0.5), start[1] + dir[1] * (len * 0.5)];
    for (const wall of ctx.walls) {
      if (wall.windows.length === 0) continue;
      const projMid = projectPointToWall(mid[0], mid[1], wall);
      if (Math.abs(projMid.signedN) > wall.clearHalfThickness + 0.28) continue;
      // Ensure wall runs parallel to `dir`
      if (Math.abs(wall.tx * normal[0] + wall.tz * normal[1]) > 0.2) continue;

      for (const win of wall.windows) {
        const wx0 = wall.start[0] + wall.tx * win.s0;
        const wz0 = wall.start[1] + wall.tz * win.s0;
        const wx1 = wall.start[0] + wall.tx * win.s1;
        const wz1 = wall.start[1] + wall.tz * win.s1;
        const tA = (wx0 - start[0]) * dir[0] + (wz0 - start[1]) * dir[1];
        const tB = (wx1 - start[0]) * dir[0] + (wz1 - start[1]) * dir[1];
        const t0 = Math.max(0, Math.min(tA, tB));
        const t1 = Math.min(len, Math.max(tA, tB));
        if (t1 - t0 > 0.08) {
          out.push({ t0, t1, sillHeight: win.sillHeight });
        }
      }
    }
    out.sort((a, b) => a.t0 - b.t0);
    return out;
  };

  // Build exact primaryRun starting from the L-corner (if secondary exists) toward the free outer end!
  const buildSideSpan = (
    side: SideId,
    cornerSide: SideId | null,
    isPrimary: boolean,
  ): { start: Vec2; end: Vec2; dir: Vec2; inwardNormal: Vec2 } => {
    const margin = 0.02;
    if (side === 'north' || side === 'south') {
      const z = side === 'north' ? bounds.minZ + margin : bounds.maxZ - margin;
      const inwardNormal: Vec2 = side === 'north' ? [0, 1] : [0, -1];
      let minRunX = isPrimary ? Math.max(bounds.minX + margin, slotMinX - 0.52) : slotMinX;
      let maxRunX = isPrimary ? Math.min(bounds.maxX - margin, slotMaxX + 0.52) : slotMaxX;

      if (cornerSide === 'west') {
        minRunX = bounds.minX + margin;
        if (!isPrimary) {
          maxRunX = Math.min(
            bounds.maxX - 0.55,
            Math.max(minRunX + 1.15, slotMinX + Math.min(w, d) + 0.35),
          );
        }
        return {
          start: [minRunX, z],
          end: [maxRunX, z],
          dir: [1, 0],
          inwardNormal,
        };
      }
      if (cornerSide === 'east') {
        maxRunX = bounds.maxX - margin;
        if (!isPrimary) {
          minRunX = Math.max(
            bounds.minX + 0.25,
            Math.min(maxRunX - 1.15, slotMinX - 0.48),
          );
        }
        return {
          start: [maxRunX, z],
          end: [minRunX, z],
          dir: [-1, 0],
          inwardNormal,
        };
      }
      return {
        start: [minRunX, z],
        end: [maxRunX, z],
        dir: [1, 0],
        inwardNormal,
      };
    } else {
      const x = side === 'west' ? bounds.minX + margin : bounds.maxX - margin;
      const inwardNormal: Vec2 = side === 'west' ? [1, 0] : [-1, 0];
      let minRunZ = isPrimary ? Math.max(bounds.minZ + margin, slotMinZ - 0.32) : slotMinZ;
      let maxRunZ = isPrimary ? Math.min(bounds.maxZ - margin, slotMaxZ + 0.32) : slotMaxZ;

      if (cornerSide === 'north') {
        minRunZ = bounds.minZ + margin;
        if (!isPrimary) {
          maxRunZ = Math.min(
            bounds.maxZ - 0.35,
            Math.max(minRunZ + 1.35, slotMaxZ + 0.15),
          );
        }
        return {
          start: [x, minRunZ],
          end: [x, maxRunZ],
          dir: [0, 1],
          inwardNormal,
        };
      }
      if (cornerSide === 'south') {
        maxRunZ = bounds.maxZ - margin;
        if (!isPrimary) {
          minRunZ = Math.max(
            bounds.minZ + 0.45,
            Math.min(maxRunZ - 1.45, maxRunZ - Math.max(1.65, Math.min(w, d) + 0.65)),
          );
        }
        return {
          start: [x, maxRunZ],
          end: [x, minRunZ],
          dir: [0, -1],
          inwardNormal,
        };
      }
      return {
        start: [x, minRunZ],
        end: [x, maxRunZ],
        dir: [0, 1],
        inwardNormal,
      };
    }
  };

  const pGeom = buildSideSpan(primarySide, bestSecondarySide, true);
  // Trim outer end of primaryRun if it encroaches on any doorway
  let pLen = Math.hypot(pGeom.end[0] - pGeom.start[0], pGeom.end[1] - pGeom.start[1]);
  while (pLen > 1.2) {
    const endTip: Vec2 = [
      pGeom.start[0] + pGeom.dir[0] * (pLen - 0.15) + pGeom.inwardNormal[0] * (counterDepth * 0.5),
      pGeom.start[1] + pGeom.dir[1] * (pLen - 0.15) + pGeom.inwardNormal[1] * (counterDepth * 0.5),
    ];
    if (!overlapsAnyDoorway(endTip[0], endTip[1], 0, 0.35, 0.35, ctx, 0.08)) {
      break;
    }
    pLen -= 0.12;
  }
  const pEndTrimmed: Vec2 = [
    pGeom.start[0] + pGeom.dir[0] * pLen,
    pGeom.start[1] + pGeom.dir[1] * pLen,
  ];
  const primaryRun: KitchenRunSpec = {
    start: pGeom.start,
    end: pEndTrimmed,
    length: pLen,
    dir: pGeom.dir,
    inwardNormal: pGeom.inwardNormal,
    windows: extractWindowsAlongRun(pGeom.start, pGeom.dir, pLen, pGeom.inwardNormal),
  };

  let secondaryRun: KitchenRunSpec | null = null;
  if (bestSecondarySide !== null) {
    const sGeom = buildSideSpan(bestSecondarySide, primarySide, false);
    // Offset secondaryRun start by `counterDepth` away from primary wall so the L-corner never double-overlaps!
    const fullSLen = Math.hypot(sGeom.end[0] - sGeom.start[0], sGeom.end[1] - sGeom.start[1]);
    let sLen = Math.max(0, fullSLen - counterDepth);
    const sStart: Vec2 = [
      sGeom.start[0] + sGeom.dir[0] * counterDepth,
      sGeom.start[1] + sGeom.dir[1] * counterDepth,
    ];
    while (sLen > 0.55) {
      const tip: Vec2 = [
        sStart[0] + sGeom.dir[0] * (sLen - 0.15) + sGeom.inwardNormal[0] * (counterDepth * 0.5),
        sStart[1] + sGeom.dir[1] * (sLen - 0.15) + sGeom.inwardNormal[1] * (counterDepth * 0.5),
      ];
      if (!overlapsAnyDoorway(tip[0], tip[1], 0, 0.35, 0.35, ctx, 0.08)) {
        break;
      }
      sLen -= 0.12;
    }
    if (sLen >= 0.48) {
      const sEnd: Vec2 = [sStart[0] + sGeom.dir[0] * sLen, sStart[1] + sGeom.dir[1] * sLen];
      secondaryRun = {
        start: sStart,
        end: sEnd,
        length: sLen,
        dir: sGeom.dir,
        inwardNormal: sGeom.inwardNormal,
        windows: extractWindowsAlongRun(sStart, sGeom.dir, sLen, sGeom.inwardNormal),
      };
    }
  }

  const isWindowFree = (run: KitchenRunSpec, tCenter: number, halfSpan: number): boolean => {
    const a = tCenter - halfSpan;
    const b = tCenter + halfSpan;
    if (a < -0.02 || b > run.length + 0.02) return false;
    return !run.windows.some((win) => b > win.t0 - 0.04 && a < win.t1 + 0.04);
  };

  // 1. Place tall refrigerator (0.64m wide) at a window-free outer end:
  //    if secondaryRun has a window (like Begonia's rear window wall) and a window-free outer end, prefer placing
  //    the fridge past the window just like iskoni.ru plans; otherwise prefer primaryRun outer end, then secondaryRun!
  const fridgeW = 0.64;
  let fridgePlacement: ResolvedKitchenLayout['fridgePlacement'] = null;
  const secCanFitFridge =
    secondaryRun !== null &&
    secondaryRun.length >= 1.15 &&
    isWindowFree(secondaryRun, secondaryRun.length - fridgeW * 0.5, fridgeW * 0.5);
  const priCanFitFridge =
    primaryRun.length >= 2.0 &&
    isWindowFree(primaryRun, primaryRun.length - fridgeW * 0.5, fridgeW * 0.5);

  if (secCanFitFridge && (secondaryRun!.windows.length > 0 || !priCanFitFridge)) {
    fridgePlacement = {
      run: 'secondary',
      centerT: secondaryRun!.length - fridgeW * 0.5,
      width: fridgeW,
    };
  } else if (priCanFitFridge) {
    fridgePlacement = {
      run: 'primary',
      centerT: primaryRun.length - fridgeW * 0.5,
      width: fridgeW,
    };
  } else if (secCanFitFridge) {
    fridgePlacement = {
      run: 'secondary',
      centerT: secondaryRun!.length - fridgeW * 0.5,
      width: fridgeW,
    };
  }

  // 2. Sink placement: prefer centered under any detected window on primaryRun or secondaryRun!
  let sinkPlacement: ResolvedKitchenLayout['sinkPlacement'] = {
    run: 'primary',
    centerT: Math.min(primaryRun.length - 0.5, Math.max(0.95, primaryRun.length * 0.42)),
  };
  if (primaryRun.windows.length > 0) {
    const w0 = primaryRun.windows[0]!;
    const winMid = (w0.t0 + w0.t1) * 0.5;
    if (winMid > 0.65 && winMid < primaryRun.length - 0.35) {
      sinkPlacement = { run: 'primary', centerT: winMid };
    }
  } else if (secondaryRun && secondaryRun.windows.length > 0) {
    const w0 = secondaryRun.windows[0]!;
    const winMid = (w0.t0 + w0.t1) * 0.5;
    if (winMid > 0.35 && winMid < secondaryRun.length - 0.35) {
      sinkPlacement = { run: 'secondary', centerT: winMid };
    }
  }

  // 3. Cooktop + range hood placement: prefer a window-free solid wall span >= 0.75m away from fridge & sink!
  let cooktopPlacement: ResolvedKitchenLayout['cooktopPlacement'] = {
    run: 'primary',
    centerT: Math.max(0.95, Math.min(primaryRun.length - 0.55, primaryRun.length * 0.68)),
  };

  const tryFindCooktopOnRun = (runId: 'primary' | 'secondary', run: KitchenRunSpec): number | null => {
    const startT = runId === 'primary' ? 0.95 : 0.42;
    const maxT =
      fridgePlacement?.run === runId
        ? fridgePlacement.centerT - fridgePlacement.width * 0.5 - 0.42
        : run.length - 0.42;
    for (let t = (startT + maxT) * 0.5, step = 0; step <= 8; step++) {
      const cand = step === 0 ? t : t + (step % 2 === 1 ? 1 : -1) * Math.ceil(step / 2) * 0.22;
      if (cand < startT || cand > maxT) continue;
      if (
        runId === sinkPlacement.run &&
        Math.abs(cand - sinkPlacement.centerT) < 0.74
      ) {
        continue;
      }
      if (isWindowFree(run, cand, 0.34)) {
        return cand;
      }
    }
    return null;
  };

  const primaryCooktopT = tryFindCooktopOnRun('primary', primaryRun);
  if (primaryCooktopT !== null) {
    cooktopPlacement = { run: 'primary', centerT: primaryCooktopT };
  } else if (secondaryRun) {
    const secCooktopT = tryFindCooktopOnRun('secondary', secondaryRun);
    if (secCooktopT !== null) {
      cooktopPlacement = { run: 'secondary', centerT: secCooktopT };
    }
  }

  // Unused room parameter guard
  void room;

  return {
    counterDepth,
    primaryRun,
    secondaryRun,
    fridgePlacement,
    sinkPlacement,
    cooktopPlacement,
  };
}

/**
 * Resolves all furniture items in `room` with wall-backed orientation verification,
 * inner-wall & window clamping, doorway clearance preservation, and sibling collision resolution.
 */
export function resolveRoomFurnitureLayout(
  room: RoomSpec,
  ctx: FloorInteriorContext,
): readonly ResolvedFurnitureItem[] {
  if (room.furniture.length === 0) {
    return [];
  }

  const bounds = computeRoomInnerBounds(room, ctx);
  const siblingPositions = room.furniture.map((f) => f.position);

  interface MutableItem {
    slot: FurnitureSlotSpec;
    cx: number;
    cz: number;
    ry: number;
    w: number;
    d: number;
    isInsideRoom: boolean;
  }

  const items: MutableItem[] = room.furniture.map((slot) => {
    const def = DEFAULT_FURNITURE_SIZES[slot.kind];
    const w = slot.size?.[0] ?? def[0];
    const d = slot.size?.[1] ?? def[1];
    const isInsideRoom =
      room.polygon.length >= 3 &&
      pointInPolygonXZ(slot.position[0], slot.position[1], room.polygon, 0.35);

    return {
      slot,
      cx: slot.position[0],
      cz: slot.position[1],
      ry: slot.rotationY,
      w,
      d,
      isInsideRoom,
    };
  });

  // Pass 1: Wall orientation & room bounds clamping
  for (const it of items) {
    if (!it.isInsideRoom || room.isExterior) {
      continue;
    }

    // 1a. Verify back-to-wall orientation (`-Z_local` should be close to wall, `+Z_local` open to room)
    if (WALL_BACKED_KINDS.has(it.slot.kind)) {
      const sinR = Math.sin(it.ry);
      const cosR = Math.cos(it.ry);
      const backClear = measureRayClearanceToWalls(it.cx, it.cz, -sinR, -cosR, ctx);
      const frontClear = measureRayClearanceToWalls(it.cx, it.cz, sinR, cosR, ctx);
      if (frontClear < 0.42 && backClear > frontClear + 0.45) {
        it.ry += Math.PI;
      }
    }

    // Slim vestibule coat wardrobes slightly so straight-through doorway corridors stay wide open
    if (room.kind === 'vestibule' && it.slot.kind === 'wardrobe' && it.d > 0.38) {
      it.d = 0.38;
    }

    // 1b. Clamp item center inside inner wall bounds for rectangular rooms (or clamp against nearby walls)
    const cosR = Math.cos(it.ry);
    const sinR = Math.sin(it.ry);
    const halfExtX = Math.abs(cosR) * (it.w * 0.5) + Math.abs(sinR) * (it.d * 0.5);
    const halfExtZ = Math.abs(sinR) * (it.w * 0.5) + Math.abs(cosR) * (it.d * 0.5);

    if (bounds.isAxisAlignedRect) {
      if (bounds.maxX - bounds.minX >= halfExtX * 2) {
        it.cx = Math.max(bounds.minX + halfExtX, Math.min(bounds.maxX - halfExtX, it.cx));
      }
      if (bounds.maxZ - bounds.minZ >= halfExtZ * 2) {
        it.cz = Math.max(bounds.minZ + halfExtZ, Math.min(bounds.maxZ - halfExtZ, it.cz));
      }
    } else {
      // Non-rectangular room (e.g. Acacia living bay or Junko L-master): push out of any encroached wall face
      for (const wall of ctx.walls) {
        const proj = projectPointToWall(it.cx, it.cz, wall);
        if (proj.s < -0.1 || proj.s > wall.length + 0.1) continue;
        const extentAlongN =
          Math.abs(cosR * wall.nx - sinR * wall.nz) * (it.w * 0.5) +
          Math.abs(sinR * wall.nx + cosR * wall.nz) * (it.d * 0.5);
        const minCenterDist = wall.clearHalfThickness + extentAlongN;
        if (Math.abs(proj.signedN) < minCenterDist && Math.abs(proj.signedN) > 1e-4) {
          const push = minCenterDist - Math.abs(proj.signedN);
          const sign = proj.signedN >= 0 ? 1 : -1;
          it.cx += wall.nx * sign * push;
          it.cz += wall.nz * sign * push;
        }
      }
    }

    // 1c. Tall wardrobes must never overlap adjacent window spans or doorway thresholds!
    if (it.slot.kind === 'wardrobe') {
      const ax: Vec2 = [Math.cos(it.ry), -Math.sin(it.ry)];
      const az: Vec2 = [Math.sin(it.ry), Math.cos(it.ry)];
      const bx = it.cx - az[0] * (it.d * 0.5);
      const bz = it.cz - az[1] * (it.d * 0.5);

      for (const wall of ctx.walls) {
        if (wall.windows.length === 0) continue;
        const proj = projectPointToWall(bx, bz, wall);
        if (Math.abs(proj.signedN) > wall.clearHalfThickness + 0.3) continue;
        if (Math.abs(wall.tx * az[0] + wall.tz * az[1]) > 0.25) continue;

        const dirSign = wall.tx * ax[0] + wall.tz * ax[1] >= 0 ? 1 : -1;
        let sLeft = proj.s - it.w * 0.5;
        let sRight = proj.s + it.w * 0.5;
        for (const win of wall.windows) {
          if (sRight > win.s0 - 0.04 && sLeft < win.s1 + 0.04) {
            // Trim whichever end intrudes slightly into the window
            const overlapLeft = win.s1 + 0.05 - sLeft;
            const overlapRight = sRight - (win.s0 - 0.05);
            if (overlapLeft < overlapRight && overlapLeft < it.w * 0.45) {
              sLeft += overlapLeft;
            } else if (overlapRight < it.w * 0.45) {
              sRight -= overlapRight;
            }
          }
        }
        const newW = sRight - sLeft;
        if (newW >= 0.85 && newW < it.w - 0.01) {
          const deltaS = (sLeft + sRight) * 0.5 - proj.s;
          it.w = newW;
          it.cx += ax[0] * (deltaS * dirSign);
          it.cz += ax[1] * (deltaS * dirSign);
        }
      }

      // Trim wardrobe width if either end encroaches on an interior doorway threshold
      for (let step = 0; step < 6; step++) {
        const hit = overlapsAnyDoorway(it.cx, it.cz, it.ry, it.w, it.d, ctx, 0.12);
        if (!hit || it.w <= 0.95) break;
        const axW: Vec2 = [Math.cos(it.ry), -Math.sin(it.ry)];
        const toDoor =
          (hit.center[0] - it.cx) * axW[0] + (hit.center[1] - it.cz) * axW[1];
        const trim = 0.12;
        it.w -= trim;
        const shiftSign = toDoor >= 0 ? -1 : 1;
        it.cx += axW[0] * shiftSign * (trim * 0.5);
        it.cz += axW[1] * shiftSign * (trim * 0.5);
      }
    }

    // 1e. Keep wall-backed bathroom & room items (vanity, toilet, tv_stand, desk) clear of doorway entry thresholds!
    if (
      it.slot.kind === 'vanity' ||
      it.slot.kind === 'toilet' ||
      it.slot.kind === 'tv_stand' ||
      it.slot.kind === 'desk'
    ) {
      const hit0 = overlapsAnyDoorway(it.cx, it.cz, it.ry, it.w, it.d, ctx, 0.06);
      if (hit0) {
        if (it.slot.kind === 'vanity') {
          if (it.d > 0.38) {
            const trimD = it.d - 0.38;
            it.d = 0.38;
            it.cx -= Math.sin(it.ry) * (trimD * 0.5);
            it.cz -= Math.cos(it.ry) * (trimD * 0.5);
          }
          if (it.w > 0.58) {
            it.w = Math.max(0.58, it.w - 0.08);
          }
        }
        const axItem: Vec2 = [Math.cos(it.ry), -Math.sin(it.ry)];
        for (let step = 0; step < 8; step++) {
          const hit = overlapsAnyDoorway(it.cx, it.cz, it.ry, it.w, it.d, ctx, 0.06);
          if (!hit) break;
          const toDoor =
            (hit.center[0] - it.cx) * axItem[0] + (hit.center[1] - it.cz) * axItem[1];
          const slideSign = toDoor >= 0 ? -1 : 1;
          const nx = it.cx + axItem[0] * slideSign * 0.08;
          const nz = it.cz + axItem[1] * slideSign * 0.08;
          const hx = Math.abs(Math.cos(it.ry)) * (it.w * 0.5) + Math.abs(Math.sin(it.ry)) * (it.d * 0.5);
          const hz = Math.abs(Math.sin(it.ry)) * (it.w * 0.5) + Math.abs(Math.cos(it.ry)) * (it.d * 0.5);
          if (
            bounds.isAxisAlignedRect &&
            (nx - hx < bounds.minX - 0.01 ||
              nx + hx > bounds.maxX + 0.01 ||
              nz - hz < bounds.minZ - 0.01 ||
              nz + hz > bounds.maxZ + 0.01)
          ) {
            break;
          }
          it.cx = nx;
          it.cz = nz;
        }
      }
    }
    // 1d. Sauna stove must stay strictly clear of sauna doorway entry zone AND sibling sauna benches!
    if (it.slot.kind === 'sauna_stove') {
      const hit = overlapsAnyDoorway(it.cx, it.cz, it.ry, it.w + 0.12, it.d + 0.12, ctx, 0.04);
      if (hit && bounds.isAxisAlignedRect) {
        const collidesWithSibling = (nx: number, nz: number): boolean =>
          items.some((other) => {
            if (other === it || !other.isInsideRoom) return false;
            const oc = Math.abs(Math.cos(other.ry));
            const os = Math.abs(Math.sin(other.ry));
            const ohx = oc * (other.w * 0.5) + os * (other.d * 0.5);
            const ohz = os * (other.w * 0.5) + oc * (other.d * 0.5);
            return (
              Math.abs(nx - other.cx) < ohx + it.w * 0.5 + 0.08 &&
              Math.abs(nz - other.cz) < ohz + it.d * 0.5 + 0.08
            );
          });

        const candPositions: Vec2[] = [
          [it.cx - 0.48, bounds.maxZ - it.d * 0.5 - 0.06],
          [it.cx - 0.56, it.cz + 0.16],
          [it.cx + 0.48, bounds.maxZ - it.d * 0.5 - 0.06],
          [bounds.maxX - it.w * 0.5 - 0.08, bounds.maxZ - it.d * 0.5 - 0.08],
          [bounds.minX + it.w * 0.5 + 0.08, bounds.maxZ - it.d * 0.5 - 0.08],
        ];
        for (const [nx, nz] of candPositions) {
          if (
            nx - it.w * 0.5 >= bounds.minX &&
            nx + it.w * 0.5 <= bounds.maxX &&
            nz - it.d * 0.5 >= bounds.minZ &&
            nz + it.d * 0.5 <= bounds.maxZ &&
            !collidesWithSibling(nx, nz) &&
            !overlapsAnyDoorway(nx, nz, it.ry, it.w, it.d, ctx, 0.06)
          ) {
            it.cx = nx;
            it.cz = nz;
            break;
          }
        }
      }
    }
  }

  // Pass 2: Resolve sibling AABB collisions inside the same room (e.g. Acacia fireplace vs TV,
  //         Junko L-corner walk-in wardrobes, Junko L-corner sauna benches)
  for (let i = 0; i < items.length; i++) {
    const a = items[i]!;
    if (!a.isInsideRoom) continue;
    for (let j = i + 1; j < items.length; j++) {
      const b = items[j]!;
      if (!b.isInsideRoom) continue;

      const boxOf = (m: MutableItem) => {
        const c = Math.abs(Math.cos(m.ry));
        const s = Math.abs(Math.sin(m.ry));
        const hx = c * (m.w * 0.5) + s * (m.d * 0.5);
        const hz = s * (m.w * 0.5) + c * (m.d * 0.5);
        return { minX: m.cx - hx, maxX: m.cx + hx, minZ: m.cz - hz, maxZ: m.cz + hz, hx, hz };
      };

      const ba = boxOf(a);
      const bb = boxOf(b);
      const overlapX = Math.min(ba.maxX, bb.maxX) - Math.max(ba.minX, bb.minX);
      const overlapZ = Math.min(ba.maxZ, bb.maxZ) - Math.max(ba.minZ, bb.minZ);
      const minGap = 0.03;

      if (overlapX > -minGap && overlapZ > -minGap) {
        // Case A: Perpendicular L-corner junction between two wardrobes or two sauna benches -> trim one run cleanly!
        const isPerpPair =
          (a.slot.kind === b.slot.kind &&
            (a.slot.kind === 'wardrobe' || a.slot.kind === 'sauna_bench')) &&
          Math.abs(Math.abs(Math.cos(a.ry - b.ry))) < 0.25;

        if (isPerpPair) {
          // Trim `a` or `b` along its long `w` axis so it butts cleanly against the side of the other
          const target = a.w >= b.w ? a : b;
          const otherBox = target === a ? bb : ba;
          const axT: Vec2 = [Math.cos(target.ry), -Math.sin(target.ry)];
          if (Math.abs(axT[0]) > 0.8) {
            // Target runs along X
            let left = target.cx - target.w * 0.5;
            let right = target.cx + target.w * 0.5;
            if (otherBox.minX <= left + 0.35) {
              left = Math.max(left, otherBox.maxX + minGap);
            } else {
              right = Math.min(right, otherBox.minX - minGap);
            }
            if (right - left >= 0.7) {
              target.w = right - left;
              target.cx = (left + right) * 0.5;
            }
          } else {
            // Target runs along Z
            let top = target.cz - target.w * 0.5;
            let bot = target.cz + target.w * 0.5;
            if (otherBox.minZ <= top + 0.35) {
              top = Math.max(top, otherBox.maxZ + minGap);
            } else {
              bot = Math.min(bot, otherBox.minZ - minGap);
            }
            if (bot - top >= 0.7) {
              target.w = bot - top;
              target.cz = (top + bot) * 0.5;
            }
          }
          continue;
        }

        // Case B: Collinear / adjacent items along a wall (e.g. Acacia fireplace & TV stand) -> separate along smaller overlap axis
        if (overlapX + minGap < overlapZ + minGap) {
          const need = (overlapX + minGap) * 0.5;
          const sign = a.cx <= b.cx ? -1 : 1;
          a.cx += sign * need;
          b.cx -= sign * need;
        } else {
          const need = (overlapZ + minGap) * 0.5;
          const sign = a.cz <= b.cz ? -1 : 1;
          if (a.w > 0.75 && b.w > 0.75) {
            a.w = Math.max(0.7, a.w - need);
            b.w = Math.max(0.7, b.w - need);
          }
          a.cz += sign * (need * 0.5);
          b.cz -= sign * (need * 0.5);
        }
      }
    }
  }

  // Pass 3: Build per-kind specialized metadata (`kitchen`, `shower`, `diningChairs`, `nightstands`)
  return items.map((it): ResolvedFurnitureItem => {
    const backWindowSillHeight = it.isInsideRoom
      ? findBackWindowSillHeight(it.cx, it.cz, it.ry, it.w, it.d, ctx)
      : null;

    let kitchen: ResolvedKitchenLayout | undefined;
    if (it.slot.kind === 'kitchen_L') {
      kitchen = it.isInsideRoom
        ? resolveKitchenLayout(
            it.cx,
            it.cz,
            it.ry,
            it.w,
            it.d,
            room,
            bounds,
            ctx,
            siblingPositions,
          )
        : resolveKitchenLayout(
            it.cx,
            it.cz,
            it.ry,
            it.w,
            it.d,
            room,
            {
              minX: it.cx - 5,
              maxX: it.cx + 5,
              minZ: it.cz - 5,
              maxZ: it.cz + 5,
            },
            { floor: ctx.floor, walls: [], doorClearances: [] },
            [],
          );
    }

    let shower: ResolvedShowerLayout | undefined;
    if (it.slot.kind === 'shower') {
      if (it.isInsideRoom) {
        // Detect which walls are closest among (-X, +X) and (-Z, +Z) so (-X_local, -Z_local) mount onto real walls!
        const distWest = measureRayClearanceToWalls(it.cx, it.cz, -1, 0, ctx);
        const distEast = measureRayClearanceToWalls(it.cx, it.cz, 1, 0, ctx);
        const distNorth = measureRayClearanceToWalls(it.cx, it.cz, 0, -1, ctx);
        const distSouth = measureRayClearanceToWalls(it.cx, it.cz, 0, 1, ctx);

        const wallIsEast = distEast < distWest;
        const wallIsSouth = distSouth < distNorth;

        // Recall local basis at rotationY = ry:
        // ax = (cosR, -sinR), az = (sinR, cosR). We want -ax and -az pointing to the two corner walls!
        // ry = 0      -> -ax = (-1, 0) [West],  -az = (0, -1) [North]
        // ry = -PI/2  -> -ax = (0, -1) [North], -az = (1, 0)  [East]
        // ry = PI     -> -ax = (1, 0)  [East],  -az = (0, 1)  [South]
        // ry = +PI/2  -> -ax = (0, 1)  [South], -az = (-1, 0) [West]
        let cornerRotationY = 0;
        let sw = it.w;
        let sd = it.d;
        if (!wallIsEast && !wallIsSouth) {
          cornerRotationY = 0;
        } else if (wallIsEast && !wallIsSouth) {
          cornerRotationY = -Math.PI / 2;
          sw = it.d;
          sd = it.w;
        } else if (wallIsEast && wallIsSouth) {
          cornerRotationY = Math.PI;
        } else {
          cornerRotationY = Math.PI / 2;
          sw = it.d;
          sd = it.w;
        }

        // Snap shower snug into the detected room corner (`2cm` off inner wall faces)
        if (bounds.isAxisAlignedRect) {
          const halfWorldX = Math.abs(Math.cos(cornerRotationY)) * (sw * 0.5) + Math.abs(Math.sin(cornerRotationY)) * (sd * 0.5);
          const halfWorldZ = Math.abs(Math.sin(cornerRotationY)) * (sw * 0.5) + Math.abs(Math.cos(cornerRotationY)) * (sd * 0.5);
          it.cx = wallIsEast ? bounds.maxX - halfWorldX - 0.01 : bounds.minX + halfWorldX + 0.01;
          it.cz = wallIsSouth ? bounds.maxZ - halfWorldZ - 0.01 : bounds.minZ + halfWorldZ + 0.01;
        }

        const hitDoor = overlapsAnyDoorway(
          it.cx,
          it.cz,
          cornerRotationY,
          sw + 0.12,
          sd + 0.12,
          ctx,
          0.02,
        );
        let doorWallChamferX = 0;
        if (hitDoor) {
          // Project doorway closest jamb along shower +X_local axis to trim `(hw, -hd)` cleanly outside threshold
          const saxX = Math.cos(cornerRotationY);
          const saxZ = -Math.sin(cornerRotationY);
          const dx = hitDoor.center[0] - it.cx;
          const dz = hitDoor.center[1] - it.cz;
          const doorCenterLocalX = dx * saxX + dz * saxZ;
          const doorNearJambLocalX = doorCenterLocalX - hitDoor.halfWidthT - 0.04;
          if (doorNearJambLocalX < sw * 0.5 && doorNearJambLocalX > -sw * 0.25) {
            doorWallChamferX = Math.min(sw * 0.52, sw * 0.5 - doorNearJambLocalX);
          }
        }
        shower = {
          cornerRotationY,
          width: sw,
          depth: sd,
          neoAngleChamfer: hitDoor !== null,
          doorWallChamferX,
        };
      } else {
        shower = {
          cornerRotationY: it.ry,
          width: it.w,
          depth: it.d,
          neoAngleChamfer: false,
          doorWallChamferX: 0,
        };
      }
    }

    let diningChairs: ResolvedDiningChairs | undefined;
    if (it.slot.kind === 'dining_table') {
      if (it.isInsideRoom) {
        const ax: Vec2 = [Math.cos(it.ry), -Math.sin(it.ry)];
        const az: Vec2 = [Math.sin(it.ry), Math.cos(it.ry)];
        const canPlaceSide = (dirX: number, dirZ: number, halfSpan: number): boolean => {
          const clear = measureRayClearanceToWalls(it.cx, it.cz, dirX, dirZ, ctx);
          if (clear < halfSpan + 0.36) return false;
          const chairX = it.cx + dirX * (halfSpan + 0.18);
          const chairZ = it.cz + dirZ * (halfSpan + 0.18);
          return !overlapsAnyDoorway(chairX, chairZ, 0, 0.38, 0.38, ctx, 0.18);
        };
        const frontSide = canPlaceSide(az[0], az[1], it.d * 0.5);
        const backSide = canPlaceSide(-az[0], -az[1], it.d * 0.5);
        const allowEnds = it.w >= 1.5 || !frontSide || !backSide;
        diningChairs = {
          frontSide,
          backSide,
          leftEnd: allowEnds && canPlaceSide(-ax[0], -ax[1], it.w * 0.5),
          rightEnd: allowEnds && canPlaceSide(ax[0], ax[1], it.w * 0.5),
        };
      } else {
        diningChairs = { frontSide: true, backSide: true, leftEnd: false, rightEnd: false };
      }
    }

    let nightstands: ResolvedBedNightstands | undefined;
    if (it.slot.kind === 'bed_double' || it.slot.kind === 'bed_single') {
      if (it.isInsideRoom) {
        const ax: Vec2 = [Math.cos(it.ry), -Math.sin(it.ry)];
        const az: Vec2 = [Math.sin(it.ry), Math.cos(it.ry)];
        const headCenterX = it.cx - az[0] * (it.d * 0.5 - 0.24);
        const headCenterZ = it.cz - az[1] * (it.d * 0.5 - 0.24);

        const fitSideWidth = (sign: -1 | 1): number => {
          const avail =
            measureRayClearanceToWalls(
              headCenterX,
              headCenterZ,
              ax[0] * sign,
              ax[1] * sign,
              ctx,
            ) -
            it.w * 0.5 -
            0.04;
          if (avail < 0.28) return 0;
          const standW = Math.min(0.42, avail - 0.02);
          const sx = headCenterX + ax[0] * sign * (it.w * 0.5 + standW * 0.5 + 0.03);
          const sz = headCenterZ + ax[1] * sign * (it.w * 0.5 + standW * 0.5 + 0.03);
          if (overlapsAnyDoorway(sx, sz, it.ry, standW, 0.4, ctx, 0.08)) {
            return 0;
          }
          return standW;
        };

        nightstands = {
          leftWidth: fitSideWidth(-1),
          rightWidth: it.slot.kind === 'bed_double' ? fitSideWidth(1) : fitSideWidth(1),
        };
        if (it.slot.kind === 'bed_single' && nightstands.leftWidth > 0 && nightstands.rightWidth > 0) {
          // Single bed keeps 1 nightstand on the roomier side
          nightstands =
            nightstands.rightWidth >= nightstands.leftWidth
              ? { leftWidth: 0, rightWidth: nightstands.rightWidth }
              : { leftWidth: nightstands.leftWidth, rightWidth: 0 };
        }
      } else {
        nightstands = {
          leftWidth: it.slot.kind === 'bed_double' ? 0.42 : 0,
          rightWidth: 0.42,
        };
      }
    }

    return {
      slot: it.slot,
      position: [it.cx, it.cz],
      rotationY: it.ry,
      size: [it.w, it.d],
      isInsideRoom: it.isInsideRoom,
      backWindowSillHeight,
      kitchen,
      shower,
      diningChairs,
      nightstands,
    };
  });
}
