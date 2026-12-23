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
    return paper ? '#F3EFE8' : 'rgba(196, 147, 95, 0.06)';
  }
  if (room.kind === 'sauna' || room.kind === 'washroom') {
    return paper ? '#EFE8DC' : 'rgba(196, 147, 95, 0.1)';
  }
  if (room.kind === 'bathroom' || room.kind === 'boiler') {
    return paper ? '#EFF2F3' : 'rgba(140, 147, 155, 0.08)';
  }
  return paper ? '#FAF8F5' : 'rgba(239, 236, 230, 0.03)';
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

  const extStart = wall.role === 'exterior' && wall.pererubStart ? 0.16 : 0;
  const extEnd = wall.role === 'exterior' && wall.pererubEnd ? 0.16 : 0;

  const x1 = wall.start[0] - ux * extStart;
  const z1 = wall.start[1] - uz * extStart;
  const x2 = wall.end[0] + ux * extEnd;
  const z2 = wall.end[1] + uz * extEnd;

  const wallColor = paper
    ? wall.role === 'partition'
      ? '#4E555C'
      : '#1A1E23'
    : wall.role === 'partition'
      ? '#8C939B'
      : '#EFECE6';

  const gapBgColor = paper ? '#FAF8F5' : '#0D1014';
  const windowAccent = paper ? '#8E6134' : '#C4935F';

  return (
    <g>
      <line
        x1={x1}
        y1={z1}
        x2={x2}
        y2={z2}
        stroke={wallColor}
        strokeWidth={thickness}
        strokeLinecap="square"
      />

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
            <line
              x1={sx}
              y1={sz}
              x2={ex}
              y2={ez}
              stroke={gapBgColor}
              strokeWidth={thickness + 0.04}
              strokeLinecap="butt"
            />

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
                <line
                  x1={sx}
                  y1={sz}
                  x2={sx + nx * Math.min(0.85, spanW * 0.85)}
                  y2={sz + nz * Math.min(0.85, spanW * 0.85)}
                  stroke={windowAccent}
                  strokeWidth={0.036}
                />
                <path
                  d={`M ${ex} ${ez} Q ${ex + nx * Math.min(0.7, spanW * 0.7)} ${
                    ez + nz * Math.min(0.7, spanW * 0.7)
                  } ${sx + nx * Math.min(0.85, spanW * 0.85)} ${
                    sz + nz * Math.min(0.85, spanW * 0.85)
                  }`}
                  fill="none"
                  stroke={windowAccent}
                  strokeWidth={0.022}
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
                strokeWidth={0.026}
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

  const axisColor = paper ? '#6C737A' : 'rgba(239, 236, 230, 0.4)';
  const dimTextColor = paper ? '#1A1E23' : '#C4935F';
  const roomTitleColor = paper ? '#181C20' : '#EFECE6';
  const roomAreaColor = paper ? '#785027' : '#C4935F';
  const haloColor = paper ? '#FAF8F5' : '#0D1014';

  const dimHorizY = bounds.minZ - 0.85;
  const dimVertX = bounds.minX - 0.9;

  return (
    <div
      className={`flex min-w-0 flex-col rounded-lg border p-3 sm:p-3.5 ${
        paper
          ? 'border-[#D8D3CA] bg-[#FAF8F5] text-[#181C20]'
          : 'border-white/[0.08] bg-[#0D1014] text-[#EFECE6]'
      }`}
    >
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 border-b border-current/10 pb-1.5">
        <span className="font-serif text-[14.5px] font-medium sm:text-[15px]">
          План {floor.level}&nbsp;этажа{' '}
          <span className="whitespace-nowrap">
            (отм.&nbsp;+{formatDecimalRu(floor.elevationY, 2)}&nbsp;м)
          </span>
        </span>
        <span className="metric-mono whitespace-nowrap text-[10.5px] opacity-70">
          высота стен&nbsp;{formatDecimalRu(floor.wallHeight, 2)}&nbsp;м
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
              stroke={paper ? 'rgba(120, 92, 56, 0.2)' : 'rgba(196, 147, 95, 0.16)'}
              strokeWidth="0.025"
            />
          </pattern>
        </defs>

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
                fill={paper ? '#EFECE5' : 'rgba(239, 236, 230, 0.06)'}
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

        {floor.railings.map((rail) => (
          <line
            key={rail.id}
            x1={rail.start[0]}
            y1={rail.start[1]}
            x2={rail.end[0]}
            y2={rail.end[1]}
            stroke={axisColor}
            strokeWidth={0.055}
            strokeDasharray={rail.isInterior ? '0.12 0.08' : undefined}
          />
        ))}

        {floor.walls.map((wall) => (
          <WallAndOpeningsSvg key={wall.id} wall={wall} paper={paper} />
        ))}

        {floor.columns.map((col) => (
          <rect
            key={col.id}
            x={col.position[0] - col.sectionSize * 0.5}
            y={col.position[1] - col.sectionSize * 0.5}
            width={col.sectionSize}
            height={col.sectionSize}
            fill={paper ? '#1A1E23' : '#C4935F'}
          />
        ))}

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
                fontSize="0.33"
                fontWeight="500"
                fontFamily="var(--font-sans)"
              >
                {room.nameRu}
              </text>
              {area > 0 && (
                <text
                  x={lx}
                  y={lz + 0.31}
                  textAnchor="middle"
                  fill={roomAreaColor}
                  stroke={haloColor}
                  strokeWidth={0.11}
                  paintOrder="stroke"
                  fontSize="0.31"
                  fontWeight="500"
                  fontFamily="var(--font-mono)"
                >
                  {formatDecimalRu(area, 1)} м²
                </text>
              )}
            </g>
          );
        })}

        {/* Horizontal CAD Dimension Line */}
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
          <line
            x1={bounds.minX - 0.12}
            y1={dimHorizY + 0.12}
            x2={bounds.minX + 0.12}
            y2={dimHorizY - 0.12}
            stroke={dimTextColor}
            strokeWidth={0.04}
          />
          <line
            x1={bounds.maxX - 0.12}
            y1={dimHorizY + 0.12}
            x2={bounds.maxX + 0.12}
            y2={dimHorizY - 0.12}
            stroke={dimTextColor}
            strokeWidth={0.04}
          />
          <text
            x={(bounds.minX + bounds.maxX) * 0.5}
            y={dimHorizY - 0.16}
            textAnchor="middle"
            fill={dimTextColor}
            fontSize="0.36"
            fontWeight="500"
            fontFamily="var(--font-mono)"
          >
            {formatDecimalRu(blueprint.specs.overallWidthM, 2)} м
          </text>
        </g>

        {/* Vertical CAD Dimension Line */}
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
            strokeWidth={0.04}
          />
          <line
            x1={dimVertX - 0.12}
            y1={bounds.maxZ + 0.12}
            x2={dimVertX + 0.12}
            y2={bounds.maxZ - 0.12}
            stroke={dimTextColor}
            strokeWidth={0.04}
          />
          <text
            x={dimVertX - 0.2}
            y={(bounds.minZ + bounds.maxZ) * 0.5}
            textAnchor="middle"
            fill={dimTextColor}
            fontSize="0.36"
            fontWeight="500"
            fontFamily="var(--font-mono)"
            transform={`rotate(-90 ${dimVertX - 0.2} ${(bounds.minZ + bounds.maxZ) * 0.5})`}
          >
            {formatDecimalRu(blueprint.specs.overallDepthM, 2)} м
          </text>
        </g>

        <text
          x={(bounds.minX + bounds.maxX) * 0.5}
          y={bounds.maxZ + 0.78}
          textAnchor="middle"
          fill={axisColor}
          fontSize="0.28"
          fontFamily="var(--font-sans)"
        >
          ↑ Главный фасад со стороны улицы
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
    <div className={`grid gap-3.5 ${colsClass}`}>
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
