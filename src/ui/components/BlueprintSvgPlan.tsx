import type { FloorSpec, HouseBlueprint, RoomSpec, Vec2, WallSpec } from '@/contracts';
import { formatDecimalRu } from '../utils/formatters';

interface BlueprintSvgPlanProps {
  readonly blueprint: HouseBlueprint;
  readonly theme?: 'dark' | 'paper';
}

interface PlanBounds {
  readonly minX: number;
  readonly maxX: number;
  readonly minZ: number;
  readonly maxZ: number;
}

function pointsToSvgPolygon(points: readonly Vec2[]): string {
  return points.map(([x, z]) => `${x.toFixed(3)},${z.toFixed(3)}`).join(' ');
}

function computeBlueprintBounds(blueprint: HouseBlueprint): PlanBounds {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  const visit = (pts: readonly Vec2[]) => {
    for (const [x, z] of pts) {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
  };

  visit(blueprint.foundation.mainFootprint);
  for (const terrace of blueprint.foundation.terraceFootprints) {
    visit(terrace.polygon);
  }
  for (const floor of blueprint.floors) {
    visit(floor.slabPolygon);
    for (const room of floor.rooms) {
      visit(room.polygon);
    }
    for (const wall of floor.walls) {
      visit([wall.start, wall.end]);
    }
  }

  if (!Number.isFinite(minX)) {
    return { minX: -6, maxX: 6, minZ: -5, maxZ: 5 };
  }

  return { minX, maxX, minZ, maxZ };
}

function getRoomFillColor(room: RoomSpec, paper: boolean): string {
  if (room.kind === 'second_light') {
    return 'transparent';
  }
  if (room.isExterior || room.kind === 'terrace' || room.kind === 'porch' || room.kind === 'loggia') {
    return paper ? '#F3ECE0' : 'rgba(217, 138, 60, 0.08)';
  }
  if (room.kind === 'sauna' || room.kind === 'washroom') {
    return paper ? '#EDE0CE' : 'rgba(217, 138, 60, 0.14)';
  }
  if (room.kind === 'bathroom' || room.kind === 'boiler') {
    return paper ? '#EDF1F3' : 'rgba(154, 165, 174, 0.09)';
  }
  return paper ? '#FAF7F2' : 'rgba(242, 236, 225, 0.04)';
}

function WallAndOpeningsSvg({
  wall,
  paper,
}: {
  readonly wall: WallSpec;
  readonly paper: boolean;
}) {
  const dx = wall.end[0] - wall.start[0];
  const dz = wall.end[1] - wall.start[1];
  const len = Math.hypot(dx, dz);
  if (len < 0.01) {
    return null;
  }

  const ux = dx / len;
  const uz = dz / len;
  const nx = -uz;
  const nz = ux;

  const thickness =
    wall.thicknessOverride ?? (wall.role === 'partition' ? 0.12 : 0.21);
  const halfT = thickness * 0.5;

  // Pererub projection for exterior timber corners
  const extStart = wall.role === 'exterior' && wall.pererubStart ? 0.16 : 0;
  const extEnd = wall.role === 'exterior' && wall.pererubEnd ? 0.16 : 0;

  const x1 = wall.start[0] - ux * extStart;
  const z1 = wall.start[1] - uz * extStart;
  const x2 = wall.end[0] + ux * extEnd;
  const z2 = wall.end[1] + uz * extEnd;

  const wallColor = paper
    ? wall.role === 'partition'
      ? '#4A5158'
      : '#1B2026'
    : wall.role === 'partition'
      ? '#9AA5AE'
      : '#F2ECE1';

  const gapBgColor = paper ? '#FAF7F2' : '#0F151A';
  const windowAccent = paper ? '#B86A22' : '#EDA958';

  return (
    <g>
      {/* Solid Structural Wall Stroke */}
      <line
        x1={x1}
        y1={z1}
        x2={x2}
        y2={z2}
        stroke={wallColor}
        strokeWidth={thickness}
        strokeLinecap="square"
      />

      {/* Analytical Openings Cutouts & Architectural Symbols */}
      {wall.openings.map((op) => {
        const opStart = Math.max(0, op.offsetAlongWall);
        const opEnd = Math.min(len, op.offsetAlongWall + op.width);
        if (opEnd <= opStart + 0.05) {
          return null;
        }

        const sx = wall.start[0] + ux * opStart;
        const sz = wall.start[1] + uz * opStart;
        const ex = wall.start[0] + ux * opEnd;
        const ez = wall.start[1] + uz * opEnd;
        const spanW = opEnd - opStart;

        const isGlazed = op.kind === 'window' || op.kind === 'panoramic';
        const isDoor = op.kind === 'door_exterior' || op.kind === 'door_interior';

        return (
          <g key={op.id}>
            {/* Opening Clear Cutout */}
            <line
              x1={sx}
              y1={sz}
              x2={ex}
              y2={ez}
              stroke={gapBgColor}
              strokeWidth={thickness + 0.04}
              strokeLinecap="butt"
            />

            {/* Jamb End Ticks */}
            <line
              x1={sx - nx * halfT}
              y1={sz - nz * halfT}
              x2={sx + nx * halfT}
              y2={sz + nz * halfT}
              stroke={wallColor}
              strokeWidth={0.035}
            />
            <line
              x1={ex - nx * halfT}
              y1={ez - nz * halfT}
              x2={ex + nx * halfT}
              y2={ez + nz * halfT}
              stroke={wallColor}
              strokeWidth={0.035}
            />

            {isGlazed && (
              <>
                <line
                  x1={sx - nx * 0.045}
                  y1={sz - nz * 0.045}
                  x2={ex - nx * 0.045}
                  y2={ez - nz * 0.045}
                  stroke={windowAccent}
                  strokeWidth={0.032}
                />
                <line
                  x1={sx + nx * 0.045}
                  y1={sz + nz * 0.045}
                  x2={ex + nx * 0.045}
                  y2={ez + nz * 0.045}
                  stroke={windowAccent}
                  strokeWidth={0.032}
                />
              </>
            )}

            {isDoor && (
              <>
                {/* Door Leaf & Quarter-Circle Swing Arc */}
                <line
                  x1={sx}
                  y1={sz}
                  x2={sx + nx * Math.min(0.85, spanW * 0.85)}
                  y2={sz + nz * Math.min(0.85, spanW * 0.85)}
                  stroke={windowAccent}
                  strokeWidth={0.038}
                />
                <path
                  d={`M ${ex} ${ez} Q ${ex + nx * Math.min(0.7, spanW * 0.7)} ${
                    ez + nz * Math.min(0.7, spanW * 0.7)
                  } ${sx + nx * Math.min(0.85, spanW * 0.85)} ${
                    sz + nz * Math.min(0.85, spanW * 0.85)
                  }`}
                  fill="none"
                  stroke={windowAccent}
                  strokeWidth={0.024}
                  strokeDasharray="0.1 0.08"
                />
              </>
            )}

            {op.kind === 'arch' && (
              <line
                x1={sx}
                y1={sz}
                x2={ex}
                y2={ez}
                stroke={wallColor}
                strokeWidth={0.028}
                strokeDasharray="0.14 0.12"
              />
            )}
          </g>
        );
      })}
    </g>
  );
}

function SingleFloorCadSvg({
  blueprint,
  floor,
  bounds,
  paper,
}: {
  readonly blueprint: HouseBlueprint;
  readonly floor: FloorSpec;
  readonly bounds: PlanBounds;
  readonly paper: boolean;
}) {
  const padLeft = 1.65;
  const padRight = 0.95;
  const padTop = 1.55;
  const padBottom = 1.15;

  const vbX = bounds.minX - padLeft;
  const vbY = bounds.minZ - padTop;
  const vbW = bounds.maxX - bounds.minX + padLeft + padRight;
  const vbH = bounds.maxZ - bounds.minZ + padTop + padBottom;

  const axisColor = paper ? '#646E78' : 'rgba(242, 236, 225, 0.45)';
  const dimTextColor = paper ? '#1C2228' : '#EDA958';
  const roomTitleColor = paper ? '#161B20' : '#F2ECE1';
  const roomAreaColor = paper ? '#9A5414' : '#EDA958';
  const haloColor = paper ? '#FAF7F2' : '#0D1318';

  const dimHorizY = bounds.minZ - 0.85;
  const dimVertX = bounds.minX - 0.9;

  return (
    <div
      className={`flex flex-col rounded-xl border p-3 ${
        paper
          ? 'border-[#D5CFC2] bg-[#FAF7F2] text-[#181D22]'
          : 'border-timber-cream/12 bg-[#0D1318] text-timber-cream'
      }`}
    >
      <div className="mb-2 flex items-center justify-between border-b border-current/10 pb-1.5">
        <span className="font-serif text-sm font-semibold">
          План {floor.level}-го этажа (отм. +{formatDecimalRu(floor.elevationY, 2)} м)
        </span>
        <span className="metric-mono text-[10px] opacity-75">
          H стен {formatDecimalRu(floor.wallHeight, 2)} м
        </span>
      </div>

      <svg
        viewBox={`${vbX} ${vbY} ${vbW} ${vbH}`}
        className="h-auto max-h-[320px] w-full"
        role="img"
        aria-label={`${blueprint.nameRu} — чертёж ${floor.level} этажа`}
      >
        <defs>
          <pattern
            id={`deck-hatch-${blueprint.id}-${floor.level}`}
            width="0.35"
            height="0.35"
            patternUnits="userSpaceOnUse"
          >
            <line
              x1="0"
              y1="0.17"
              x2="0.35"
              y2="0.17"
              stroke={paper ? 'rgba(130, 95, 52, 0.24)' : 'rgba(237, 169, 88, 0.16)'}
              strokeWidth="0.025"
            />
          </pattern>
        </defs>

        {/* Floor 1 Terrace Decks OR Floor 2 Reference Lower Footprint */}
        {floor.level === 1 ? (
          blueprint.foundation.terraceFootprints.map((terrace) => (
            <g key={terrace.id}>
              <polygon
                points={pointsToSvgPolygon(terrace.polygon)}
                fill={`url(#deck-hatch-${blueprint.id}-${floor.level})`}
                stroke={axisColor}
                strokeWidth={0.04}
              />
            </g>
          ))
        ) : (
          <polygon
            points={pointsToSvgPolygon(blueprint.foundation.mainFootprint)}
            fill="none"
            stroke={axisColor}
            strokeWidth={0.035}
            strokeDasharray="0.2 0.16"
          />
        )}

        {/* Room Polygons */}
        {floor.rooms.map((room) => (
          <g key={room.id}>
            <polygon
              points={pointsToSvgPolygon(room.polygon)}
              fill={getRoomFillColor(room, paper)}
              stroke={axisColor}
              strokeWidth={0.025}
            />
            {room.kind === 'second_light' && room.polygon.length >= 4 && (
              <>
                <line
                  x1={room.polygon[0]![0]}
                  y1={room.polygon[0]![1]}
                  x2={room.polygon[2]![0]}
                  y2={room.polygon[2]![1]}
                  stroke={axisColor}
                  strokeWidth={0.03}
                  strokeDasharray="0.18 0.14"
                />
                <line
                  x1={room.polygon[1]![0]}
                  y1={room.polygon[1]![1]}
                  x2={room.polygon[3]![0]}
                  y2={room.polygon[3]![1]}
                  stroke={axisColor}
                  strokeWidth={0.03}
                  strokeDasharray="0.18 0.14"
                />
              </>
            )}
          </g>
        ))}

        {/* Staircases with Step Treads */}
        {floor.stairs.map((stair) => {
          const treads = Array.from({ length: Math.min(14, stair.stepsCount) });
          return (
            <g
              key={stair.id}
              transform={`translate(${stair.origin[0]} ${stair.origin[1]}) rotate(${
                (stair.rotationY * 180) / Math.PI
              })`}
            >
              <rect
                x={-stair.totalWidth * 0.5}
                y={0}
                width={stair.totalWidth}
                height={stair.totalDepth}
                fill={paper ? '#EFEAE0' : 'rgba(242, 236, 225, 0.08)'}
                stroke={axisColor}
                strokeWidth={0.035}
              />
              {treads.map((_, idx) => {
                const ty = ((idx + 1) / (treads.length + 1)) * stair.totalDepth;
                return (
                  <line
                    key={idx}
                    x1={-stair.totalWidth * 0.5}
                    y1={ty}
                    x2={stair.totalWidth * 0.5}
                    y2={ty}
                    stroke={axisColor}
                    strokeWidth={0.025}
                  />
                );
              })}
            </g>
          );
        })}

        {/* Guardrails / Balustrades */}
        {floor.railings.map((rail) => (
          <line
            key={rail.id}
            x1={rail.start[0]}
            y1={rail.start[1]}
            x2={rail.end[0]}
            y2={rail.end[1]}
            stroke={axisColor}
            strokeWidth={0.06}
            strokeDasharray={rail.isInterior ? '0.12 0.08' : undefined}
          />
        ))}

        {/* Structural Walls & Window/Door Ticks */}
        {floor.walls.map((wall) => (
          <WallAndOpeningsSvg key={wall.id} wall={wall} paper={paper} />
        ))}

        {/* Porch & Terrace Timber Columns */}
        {floor.columns.map((col) => (
          <rect
            key={col.id}
            x={col.position[0] - col.sectionSize * 0.5}
            y={col.position[1] - col.sectionSize * 0.5}
            width={col.sectionSize}
            height={col.sectionSize}
            fill={paper ? '#1B2026' : '#EDA958'}
          />
        ))}

        {/* Room Names & m² Area Labels */}
        {floor.rooms.map((room) => {
          const area = room.displayAreaM2 ?? room.declaredAreaM2;
          const [lx, lz] = room.labelPosition;
          return (
            <g key={`lbl-${room.id}`}>
              <text
                x={lx}
                y={area > 0 ? lz - 0.12 : lz + 0.08}
                textAnchor="middle"
                fill={roomTitleColor}
                stroke={haloColor}
                strokeWidth={0.11}
                paintOrder="stroke"
                fontSize="0.34"
                fontWeight="600"
                fontFamily="var(--font-sans)"
              >
                {room.nameRu}
              </text>
              {area > 0 && (
                <text
                  x={lx}
                  y={lz + 0.32}
                  textAnchor="middle"
                  fill={roomAreaColor}
                  stroke={haloColor}
                  strokeWidth={0.11}
                  paintOrder="stroke"
                  fontSize="0.32"
                  fontWeight="600"
                  fontFamily="var(--font-mono)"
                >
                  {formatDecimalRu(area, 1)} м²
                </text>
              )}
            </g>
          );
        })}

        {/* Outer Horizontal CAD Dimension Line (overallWidthM) */}
        <g>
          <line
            x1={bounds.minX}
            y1={bounds.minZ - 0.25}
            x2={bounds.minX}
            y2={dimHorizY - 0.18}
            stroke={axisColor}
            strokeWidth={0.025}
          />
          <line
            x1={bounds.maxX}
            y1={bounds.minZ - 0.25}
            x2={bounds.maxX}
            y2={dimHorizY - 0.18}
            stroke={axisColor}
            strokeWidth={0.025}
          />
          <line
            x1={bounds.minX - 0.15}
            y1={dimHorizY}
            x2={bounds.maxX + 0.15}
            y2={dimHorizY}
            stroke={axisColor}
            strokeWidth={0.03}
          />
          {/* 45° Architectural CAD Serif Ticks */}
          <line
            x1={bounds.minX - 0.12}
            y1={dimHorizY + 0.12}
            x2={bounds.minX + 0.12}
            y2={dimHorizY - 0.12}
            stroke={dimTextColor}
            strokeWidth={0.045}
          />
          <line
            x1={bounds.maxX - 0.12}
            y1={dimHorizY + 0.12}
            x2={bounds.maxX + 0.12}
            y2={dimHorizY - 0.12}
            stroke={dimTextColor}
            strokeWidth={0.045}
          />
          <text
            x={(bounds.minX + bounds.maxX) * 0.5}
            y={dimHorizY - 0.16}
            textAnchor="middle"
            fill={dimTextColor}
            fontSize="0.38"
            fontWeight="600"
            fontFamily="var(--font-mono)"
          >
            {formatDecimalRu(blueprint.specs.overallWidthM, 2)} м
          </text>
        </g>

        {/* Outer Vertical CAD Dimension Line (overallDepthM) */}
        <g>
          <line
            x1={bounds.minX - 0.25}
            y1={bounds.minZ}
            x2={dimVertX - 0.18}
            y2={bounds.minZ}
            stroke={axisColor}
            strokeWidth={0.025}
          />
          <line
            x1={bounds.minX - 0.25}
            y1={bounds.maxZ}
            x2={dimVertX - 0.18}
            y2={bounds.maxZ}
            stroke={axisColor}
            strokeWidth={0.025}
          />
          <line
            x1={dimVertX}
            y1={bounds.minZ - 0.15}
            x2={dimVertX}
            y2={bounds.maxZ + 0.15}
            stroke={axisColor}
            strokeWidth={0.03}
          />
          <line
            x1={dimVertX - 0.12}
            y1={bounds.minZ + 0.12}
            x2={dimVertX + 0.12}
            y2={bounds.minZ - 0.12}
            stroke={dimTextColor}
            strokeWidth={0.045}
          />
          <line
            x1={dimVertX - 0.12}
            y1={bounds.maxZ + 0.12}
            x2={dimVertX + 0.12}
            y2={bounds.maxZ - 0.12}
            stroke={dimTextColor}
            strokeWidth={0.045}
          />
          <text
            x={dimVertX - 0.2}
            y={(bounds.minZ + bounds.maxZ) * 0.5}
            textAnchor="middle"
            fill={dimTextColor}
            fontSize="0.38"
            fontWeight="600"
            fontFamily="var(--font-mono)"
            transform={`rotate(-90 ${dimVertX - 0.2} ${(bounds.minZ + bounds.maxZ) * 0.5})`}
          >
            {formatDecimalRu(blueprint.specs.overallDepthM, 2)} м
          </text>
        </g>

        {/* Street Orientation Footer Note */}
        <text
          x={(bounds.minX + bounds.maxX) * 0.5}
          y={bounds.maxZ + 0.78}
          textAnchor="middle"
          fill={axisColor}
          fontSize="0.3"
          fontFamily="var(--font-mono)"
        >
          ▲ ГЛАВНЫЙ ВХОД СО СТОРОНЫ УЛИЦЫ
        </text>
      </svg>
    </div>
  );
}

export function BlueprintSvgPlan({ blueprint, theme = 'dark' }: BlueprintSvgPlanProps) {
  const paper = theme === 'paper';
  const bounds = computeBlueprintBounds(blueprint);
  const colsClass = blueprint.floors.length > 1 ? 'grid-cols-1 md:grid-cols-2' : 'grid-cols-1';

  return (
    <div className={`grid gap-3 ${colsClass}`}>
      {blueprint.floors.map((floor) => (
        <SingleFloorCadSvg
          key={floor.level}
          blueprint={blueprint}
          floor={floor}
          bounds={bounds}
          paper={paper}
        />
      ))}
    </div>
  );
}
