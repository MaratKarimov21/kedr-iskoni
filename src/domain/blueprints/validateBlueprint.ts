import type {
  FloorSpec,
  HouseBlueprint,
  OpeningSpec,
  RoofPlaneSpec,
  RoomSpec,
  Vec2,
  WallSpec,
} from '../../contracts';
import {
  dist2D,
  isFiniteVec2,
  isFiniteVec3,
  polygonAreaXZ,
} from './geometryHelpers';

export interface BlueprintValidationIssue {
  readonly code: string;
  readonly path: string;
  readonly message: string;
}

export interface BlueprintValidationResult {
  readonly valid: boolean;
  readonly errors: readonly BlueprintValidationIssue[];
  readonly warnings: readonly BlueprintValidationIssue[];
}

const MIN_WALL_LENGTH_M = 0.1;
const MIN_POLYGON_AREA_M2 = 0.05;
const OPENING_BOUNDS_EPS = 1e-4;

function validatePolygon(
  polygon: readonly Vec2[],
  path: string,
  errors: BlueprintValidationIssue[],
  minArea = MIN_POLYGON_AREA_M2,
): void {
  if (polygon.length < 3) {
    errors.push({
      code: 'POLYGON_TOO_FEW_VERTICES',
      path,
      message: `Polygon must have at least 3 vertices, got ${polygon.length}.`,
    });
    return;
  }

  for (let i = 0; i < polygon.length; i += 1) {
    if (!isFiniteVec2(polygon[i])) {
      errors.push({
        code: 'NON_FINITE_COORDINATE',
        path: `${path}[${i}]`,
        message: `Polygon vertex contains non-finite coordinate.`,
      });
      return;
    }
    const next = polygon[(i + 1) % polygon.length];
    if (dist2D(polygon[i], next) < 1e-4) {
      errors.push({
        code: 'DEGENERATE_POLYGON_EDGE',
        path: `${path}[${i}]`,
        message: `Consecutive polygon vertices are coincident.`,
      });
    }
  }

  const area = polygonAreaXZ(polygon);
  if (!Number.isFinite(area) || area < minArea) {
    errors.push({
      code: 'DEGENERATE_POLYGON_AREA',
      path,
      message: `Polygon area ${area.toFixed(4)} m² is below minimum ${minArea} m².`,
    });
  }
}

function validateOpening(
  opening: OpeningSpec,
  wall: WallSpec,
  wallLength: number,
  floor: FloorSpec,
  path: string,
  errors: BlueprintValidationIssue[],
): void {
  const nums = [
    opening.offsetAlongWall,
    opening.width,
    opening.height,
    opening.sillHeight,
    opening.topRiseHeight ?? 0,
    opening.leftTopHeight ?? 0,
    opening.rightTopHeight ?? 0,
  ];
  if (!nums.every(Number.isFinite)) {
    errors.push({
      code: 'NON_FINITE_OPENING',
      path,
      message: `Opening "${opening.id}" contains non-finite numeric values.`,
    });
    return;
  }

  if (opening.width <= 0.05) {
    errors.push({
      code: 'OPENING_INVALID_WIDTH',
      path,
      message: `Opening "${opening.id}" width (${opening.width} m) must be > 0.05 m.`,
    });
  }
  if (opening.height <= 0.1) {
    errors.push({
      code: 'OPENING_INVALID_HEIGHT',
      path,
      message: `Opening "${opening.id}" height (${opening.height} m) must be > 0.1 m.`,
    });
  }
  if (opening.sillHeight < 0) {
    errors.push({
      code: 'OPENING_NEGATIVE_SILL',
      path,
      message: `Opening "${opening.id}" sillHeight (${opening.sillHeight} m) cannot be negative.`,
    });
  }
  if (opening.offsetAlongWall < -OPENING_BOUNDS_EPS) {
    errors.push({
      code: 'OPENING_OUT_OF_WALL_START',
      path,
      message: `Opening "${opening.id}" starts before wall start (${opening.offsetAlongWall} m).`,
    });
  }
  if (opening.offsetAlongWall + opening.width > wallLength + OPENING_BOUNDS_EPS) {
    errors.push({
      code: 'OPENING_OUT_OF_WALL_END',
      path,
      message: `Opening "${opening.id}" end (${(opening.offsetAlongWall + opening.width).toFixed(3)} m) exceeds wall "${wall.id}" length (${wallLength.toFixed(3)} m).`,
    });
  }

  if (opening.leftTopHeight !== undefined && opening.leftTopHeight <= 0.1) {
    errors.push({
      code: 'OPENING_INVALID_TRAPEZOID',
      path,
      message: `Opening "${opening.id}" leftTopHeight must be > 0.1 m.`,
    });
  }
  if (opening.rightTopHeight !== undefined && opening.rightTopHeight <= 0.1) {
    errors.push({
      code: 'OPENING_INVALID_TRAPEZOID',
      path,
      message: `Opening "${opening.id}" rightTopHeight must be > 0.1 m.`,
    });
  }

  const maxHead = Math.max(
    opening.height + (opening.topRiseHeight ?? 0),
    opening.leftTopHeight ?? 0,
    opening.rightTopHeight ?? 0,
  );
  if (!wall.extendsToRoof && opening.sillHeight + maxHead > floor.wallHeight + 0.05) {
    errors.push({
      code: 'OPENING_EXCEEDS_WALL_HEIGHT',
      path,
      message: `Opening "${opening.id}" top (${(opening.sillHeight + maxHead).toFixed(3)} m) exceeds floor ${floor.level} wallHeight (${floor.wallHeight} m).`,
    });
  }

  if (opening.mullions) {
    if (
      !Number.isInteger(opening.mullions.cols) ||
      opening.mullions.cols < 1 ||
      !Number.isInteger(opening.mullions.rows) ||
      opening.mullions.rows < 1
    ) {
      errors.push({
        code: 'OPENING_INVALID_MULLIONS',
        path,
        message: `Opening "${opening.id}" mullions must have positive integer cols and rows.`,
      });
    }
  }
}

function validateWall(
  wall: WallSpec,
  floor: FloorSpec,
  path: string,
  errors: BlueprintValidationIssue[],
): void {
  if (!isFiniteVec2(wall.start) || !isFiniteVec2(wall.end)) {
    errors.push({
      code: 'NON_FINITE_WALL',
      path,
      message: `Wall "${wall.id}" has non-finite endpoints.`,
    });
    return;
  }

  const length = dist2D(wall.start, wall.end);
  if (length <= MIN_WALL_LENGTH_M) {
    errors.push({
      code: 'WALL_TOO_SHORT',
      path,
      message: `Wall "${wall.id}" length (${length.toFixed(4)} m) must be > ${MIN_WALL_LENGTH_M} m.`,
    });
    return;
  }

  if (
    wall.thicknessOverride !== undefined &&
    (!Number.isFinite(wall.thicknessOverride) || wall.thicknessOverride <= 0.04)
  ) {
    errors.push({
      code: 'WALL_INVALID_THICKNESS',
      path,
      message: `Wall "${wall.id}" thicknessOverride must be a finite number > 0.04 m.`,
    });
  }

  const openingIds = new Set<string>();
  const sortedOpenings = [...wall.openings].sort(
    (a, b) => a.offsetAlongWall - b.offsetAlongWall,
  );

  for (let i = 0; i < wall.openings.length; i += 1) {
    const op = wall.openings[i];
    if (openingIds.has(op.id)) {
      errors.push({
        code: 'DUPLICATE_OPENING_ID',
        path: `${path}.openings[${i}]`,
        message: `Duplicate opening ID "${op.id}" on wall "${wall.id}".`,
      });
    }
    openingIds.add(op.id);
    validateOpening(op, wall, length, floor, `${path}.openings[${i}]`, errors);
  }

  for (let i = 1; i < sortedOpenings.length; i += 1) {
    const prev = sortedOpenings[i - 1];
    const curr = sortedOpenings[i];
    if (prev.offsetAlongWall + prev.width > curr.offsetAlongWall + OPENING_BOUNDS_EPS) {
      errors.push({
        code: 'OVERLAPPING_OPENINGS',
        path: `${path}.openings`,
        message: `Openings "${prev.id}" and "${curr.id}" overlap on wall "${wall.id}".`,
      });
    }
  }
}

function validateRoom(
  room: RoomSpec,
  path: string,
  errors: BlueprintValidationIssue[],
  warnings: BlueprintValidationIssue[],
): void {
  validatePolygon(room.polygon, `${path}.polygon`, errors);
  if (!isFiniteVec2(room.labelPosition)) {
    errors.push({
      code: 'NON_FINITE_LABEL_POSITION',
      path: `${path}.labelPosition`,
      message: `Room "${room.id}" labelPosition is not finite.`,
    });
  }
  if (!Number.isFinite(room.declaredAreaM2)) {
    errors.push({
      code: 'NON_FINITE_AREA',
      path: `${path}.declaredAreaM2`,
      message: `Room "${room.id}" declaredAreaM2 is not finite.`,
    });
  } else if (room.kind !== 'second_light' && room.declaredAreaM2 <= 0) {
    errors.push({
      code: 'INVALID_ROOM_AREA',
      path: `${path}.declaredAreaM2`,
      message: `Room "${room.id}" must have positive declaredAreaM2.`,
    });
  } else if (room.declaredAreaM2 < 0) {
    errors.push({
      code: 'NEGATIVE_ROOM_AREA',
      path: `${path}.declaredAreaM2`,
      message: `Room "${room.id}" cannot have negative declaredAreaM2.`,
    });
  }

  const geomArea = polygonAreaXZ(room.polygon);
  const referenceArea = room.displayAreaM2 ?? room.declaredAreaM2;
  if (room.kind !== 'second_light' && referenceArea > 0 && geomArea > 0) {
    const relDiff = Math.abs(geomArea - referenceArea) / referenceArea;
    if (relDiff > 0.45) {
      warnings.push({
        code: 'ROOM_AREA_DIVERGENCE',
        path,
        message: `Room "${room.id}" geometric area (${geomArea.toFixed(2)} m²) differs from declared (${referenceArea.toFixed(2)} m²).`,
      });
    }
  }

  for (let i = 0; i < room.furniture.length; i += 1) {
    const item = room.furniture[i];
    if (!isFiniteVec2(item.position) || !Number.isFinite(item.rotationY)) {
      errors.push({
        code: 'NON_FINITE_FURNITURE',
        path: `${path}.furniture[${i}]`,
        message: `Furniture item in room "${room.id}" has non-finite transform.`,
      });
    }
    if (item.size && (!isFiniteVec2(item.size) || item.size[0] <= 0 || item.size[1] <= 0)) {
      errors.push({
        code: 'INVALID_FURNITURE_SIZE',
        path: `${path}.furniture[${i}].size`,
        message: `Furniture size in room "${room.id}" must be positive finite numbers.`,
      });
    }
  }
}

function validateRoofPlane(
  plane: RoofPlaneSpec,
  path: string,
  errors: BlueprintValidationIssue[],
): void {
  validatePolygon(plane.footprintPolygon, `${path}.footprintPolygon`, errors, 0.1);
  if (!isFiniteVec3(plane.ridgeOrAnchorPoint)) {
    errors.push({
      code: 'NON_FINITE_ROOF_ANCHOR',
      path: `${path}.ridgeOrAnchorPoint`,
      message: `Roof plane "${plane.id}" ridgeOrAnchorPoint is non-finite.`,
    });
  }
  if (!isFiniteVec2(plane.slopeDirection)) {
    errors.push({
      code: 'NON_FINITE_ROOF_SLOPE',
      path: `${path}.slopeDirection`,
      message: `Roof plane "${plane.id}" slopeDirection is non-finite.`,
    });
  } else if (Math.hypot(plane.slopeDirection[0], plane.slopeDirection[1]) < 1e-4) {
    errors.push({
      code: 'ZERO_ROOF_SLOPE_DIRECTION',
      path: `${path}.slopeDirection`,
      message: `Roof plane "${plane.id}" slopeDirection cannot be zero vector.`,
    });
  }
  if (!Number.isFinite(plane.pitchDeg) || plane.pitchDeg <= 0 || plane.pitchDeg >= 75) {
    errors.push({
      code: 'INVALID_ROOF_PITCH',
      path: `${path}.pitchDeg`,
      message: `Roof plane "${plane.id}" pitchDeg (${plane.pitchDeg}) must be within (0, 75).`,
    });
  }
}

/**
 * Validates architectural and geometric invariants of a `HouseBlueprint`:
 * finite coordinates, non-degenerate polygons, wall lengths > 0.1 m,
 * openings strictly inside wall bounds without overlaps, floor stack consistency,
 * valid roof planes, and area/specs sanity.
 */
export function validateBlueprint(blueprint: HouseBlueprint): BlueprintValidationResult {
  const errors: BlueprintValidationIssue[] = [];
  const warnings: BlueprintValidationIssue[] = [];

  // Specs & pricing sanity
  const { specs } = blueprint;
  if (!Number.isFinite(blueprint.baseWarmContourRub) || blueprint.baseWarmContourRub <= 0) {
    errors.push({
      code: 'INVALID_BASE_PRICE',
      path: 'baseWarmContourRub',
      message: `baseWarmContourRub must be a positive finite number.`,
    });
  }
  if (!Number.isFinite(specs.totalAreaM2) || specs.totalAreaM2 <= 10) {
    errors.push({
      code: 'INVALID_TOTAL_AREA',
      path: 'specs.totalAreaM2',
      message: `specs.totalAreaM2 (${specs.totalAreaM2}) must be > 10 m².`,
    });
  }
  if (
    !Number.isFinite(specs.footprintWidthM) ||
    !Number.isFinite(specs.footprintDepthM) ||
    specs.footprintWidthM <= 1 ||
    specs.footprintDepthM <= 1
  ) {
    errors.push({
      code: 'INVALID_FOOTPRINT_SPECS',
      path: 'specs',
      message: `Main footprint dimensions must be > 1 m.`,
    });
  }
  if (
    !Number.isFinite(specs.overallWidthM) ||
    !Number.isFinite(specs.overallDepthM) ||
    specs.overallWidthM < specs.footprintWidthM - 1e-3 ||
    specs.overallDepthM < specs.footprintDepthM - 1e-3
  ) {
    errors.push({
      code: 'INVALID_OVERALL_SPECS',
      path: 'specs',
      message: `Overall bounding dimensions must be >= main footprint dimensions.`,
    });
  }

  // Foundation
  if (
    !Number.isFinite(blueprint.foundation.heightAboveGround) ||
    blueprint.foundation.heightAboveGround <= 0
  ) {
    errors.push({
      code: 'INVALID_FOUNDATION_HEIGHT',
      path: 'foundation.heightAboveGround',
      message: `foundation.heightAboveGround must be positive.`,
    });
  }
  validatePolygon(blueprint.foundation.mainFootprint, 'foundation.mainFootprint', errors, 1.0);
  blueprint.foundation.terraceFootprints.forEach((tf, idx) => {
    validatePolygon(tf.polygon, `foundation.terraceFootprints[${idx}].polygon`, errors, 0.25);
    if (!Number.isFinite(tf.deckElevationY) || tf.deckElevationY < 0) {
      errors.push({
        code: 'INVALID_TERRACE_ELEVATION',
        path: `foundation.terraceFootprints[${idx}].deckElevationY`,
        message: `Terrace "${tf.id}" deckElevationY must be non-negative finite.`,
      });
    }
  });
  blueprint.foundation.entrySteps.forEach((steps, idx) => {
    if (
      !isFiniteVec2(steps.origin) ||
      !Number.isFinite(steps.width) ||
      !Number.isFinite(steps.depth) ||
      !Number.isFinite(steps.rotationY) ||
      steps.width <= 0.4 ||
      steps.depth <= 0.2 ||
      steps.stepsCount < 1
    ) {
      errors.push({
        code: 'INVALID_ENTRY_STEPS',
        path: `foundation.entrySteps[${idx}]`,
        message: `Entry steps "${steps.id}" contain invalid dimensions.`,
      });
    }
  });

  // Floor count & vertical stack consistency
  if (blueprint.floors.length !== specs.floors) {
    errors.push({
      code: 'FLOOR_COUNT_MISMATCH',
      path: 'floors',
      message: `floors.length (${blueprint.floors.length}) does not match specs.floors (${specs.floors}).`,
    });
  }

  const allRoomIds = new Set<string>();
  let prevElevation = -Infinity;

  blueprint.floors.forEach((floor, fIdx) => {
    const fPath = `floors[${fIdx}]`;
    const expectedLevel = fIdx + 1;
    if (floor.level !== expectedLevel) {
      errors.push({
        code: 'FLOOR_LEVEL_ORDER',
        path: `${fPath}.level`,
        message: `Expected floor level ${expectedLevel}, got ${floor.level}.`,
      });
    }
    if (!Number.isFinite(floor.elevationY) || floor.elevationY <= prevElevation) {
      errors.push({
        code: 'FLOOR_ELEVATION_ORDER',
        path: `${fPath}.elevationY`,
        message: `Floor ${floor.level} elevationY (${floor.elevationY}) must strictly increase.`,
      });
    }
    prevElevation = floor.elevationY;

    if (!Number.isFinite(floor.wallHeight) || floor.wallHeight <= 0.8) {
      errors.push({
        code: 'INVALID_FLOOR_WALL_HEIGHT',
        path: `${fPath}.wallHeight`,
        message: `Floor ${floor.level} wallHeight (${floor.wallHeight}) must be > 0.8 m.`,
      });
    }
    if (!Number.isFinite(floor.slabThickness) || floor.slabThickness <= 0.05) {
      errors.push({
        code: 'INVALID_SLAB_THICKNESS',
        path: `${fPath}.slabThickness`,
        message: `Floor ${floor.level} slabThickness must be > 0.05 m.`,
      });
    }

    validatePolygon(floor.slabPolygon, `${fPath}.slabPolygon`, errors, 1.0);
    floor.voidCutouts?.forEach((cutout, cIdx) => {
      validatePolygon(cutout, `${fPath}.voidCutouts[${cIdx}]`, errors, 0.2);
    });

    if (floor.walls.length < 4) {
      errors.push({
        code: 'TOO_FEW_WALLS',
        path: `${fPath}.walls`,
        message: `Floor ${floor.level} must have at least 4 perimeter walls.`,
      });
    }

    const wallIds = new Set<string>();
    floor.walls.forEach((wall, wIdx) => {
      if (wallIds.has(wall.id)) {
        errors.push({
          code: 'DUPLICATE_WALL_ID',
          path: `${fPath}.walls[${wIdx}]`,
          message: `Duplicate wall ID "${wall.id}" on floor ${floor.level}.`,
        });
      }
      wallIds.add(wall.id);
      validateWall(wall, floor, `${fPath}.walls[${wIdx}]`, errors);
    });

    if (floor.rooms.length === 0) {
      errors.push({
        code: 'NO_ROOMS',
        path: `${fPath}.rooms`,
        message: `Floor ${floor.level} must define at least one room.`,
      });
    }

    floor.rooms.forEach((room, rIdx) => {
      if (allRoomIds.has(room.id)) {
        errors.push({
          code: 'DUPLICATE_ROOM_ID',
          path: `${fPath}.rooms[${rIdx}]`,
          message: `Duplicate room ID "${room.id}".`,
        });
      }
      allRoomIds.add(room.id);
      validateRoom(room, `${fPath}.rooms[${rIdx}]`, errors, warnings);
    });

    floor.columns.forEach((col, cIdx) => {
      if (
        !isFiniteVec2(col.position) ||
        !Number.isFinite(col.height) ||
        !Number.isFinite(col.sectionSize) ||
        col.height <= 0.5 ||
        col.sectionSize <= 0.04
      ) {
        errors.push({
          code: 'INVALID_COLUMN',
          path: `${fPath}.columns[${cIdx}]`,
          message: `Column "${col.id}" has invalid geometry.`,
        });
      }
    });

    floor.railings.forEach((rail, rIdx) => {
      if (
        !isFiniteVec2(rail.start) ||
        !isFiniteVec2(rail.end) ||
        dist2D(rail.start, rail.end) < 0.1 ||
        !Number.isFinite(rail.height) ||
        rail.height <= 0.3
      ) {
        errors.push({
          code: 'INVALID_RAILING',
          path: `${fPath}.railings[${rIdx}]`,
          message: `Railing "${rail.id}" has invalid endpoints or height.`,
        });
      }
    });

    floor.stairs.forEach((stair, sIdx) => {
      if (
        !isFiniteVec2(stair.origin) ||
        !Number.isFinite(stair.totalWidth) ||
        !Number.isFinite(stair.totalDepth) ||
        !Number.isFinite(stair.flightWidth) ||
        !Number.isFinite(stair.riseHeight) ||
        stair.totalWidth <= 0.5 ||
        stair.totalDepth <= 0.5 ||
        stair.flightWidth <= 0.4 ||
        stair.riseHeight <= 0.5 ||
        stair.stepsCount < 4
      ) {
        errors.push({
          code: 'INVALID_STAIR',
          path: `${fPath}.stairs[${sIdx}]`,
          message: `Stair "${stair.id}" has invalid dimensions.`,
        });
      }
    });
  });

  // Roof planes
  if (blueprint.roof.length === 0) {
    errors.push({
      code: 'NO_ROOF_PLANES',
      path: 'roof',
      message: `Blueprint must define at least one roof plane.`,
    });
  }
  const roofIds = new Set<string>();
  blueprint.roof.forEach((plane, idx) => {
    if (roofIds.has(plane.id)) {
      errors.push({
        code: 'DUPLICATE_ROOF_ID',
        path: `roof[${idx}]`,
        message: `Duplicate roof plane ID "${plane.id}".`,
      });
    }
    roofIds.add(plane.id);
    validateRoofPlane(plane, `roof[${idx}]`, errors);
  });

  // POV Portals
  if (blueprint.povPortals.length === 0) {
    warnings.push({
      code: 'NO_POV_PORTALS',
      path: 'povPortals',
      message: `Blueprint has no curated POV portals.`,
    });
  }
  blueprint.povPortals.forEach((portal, idx) => {
    if (!isFiniteVec3(portal.cameraPos) || !isFiniteVec3(portal.lookAt)) {
      errors.push({
        code: 'NON_FINITE_POV_PORTAL',
        path: `povPortals[${idx}]`,
        message: `POV portal "${portal.id}" contains non-finite coordinates.`,
      });
    }
    if (portal.floor > specs.floors) {
      errors.push({
        code: 'INVALID_POV_FLOOR',
        path: `povPortals[${idx}].floor`,
        message: `POV portal "${portal.id}" floor (${portal.floor}) exceeds house floors (${specs.floors}).`,
      });
    }
  });

  if (blueprint.architecturalStyle.hasChimney && blueprint.architecturalStyle.chimneyPosition) {
    if (!isFiniteVec2(blueprint.architecturalStyle.chimneyPosition)) {
      errors.push({
        code: 'NON_FINITE_CHIMNEY',
        path: 'architecturalStyle.chimneyPosition',
        message: `chimneyPosition contains non-finite coordinates.`,
      });
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}
