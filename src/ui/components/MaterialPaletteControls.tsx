import { Check } from 'lucide-react';
import type {
  FacadeColorId,
  FloorLevel,
  FoundationTypeId,
  HouseBlueprint,
  HoveredRoomInfo,
  RoofColorId,
  RoofMaterialId,
  TrimColorId,
  WallSystemId,
} from '@/contracts';
import {
  FACADE_COLOR_LIST,
  FOUNDATION_TYPE_LIST,
  ROOF_COLOR_LIST,
  ROOF_MATERIAL_LIST,
  TRIM_COLOR_LIST,
  WALL_SYSTEM_LIST,
} from '@/domain/materials';
import { formatRub } from '@/domain/pricing';
import { playDraftingTickSound, playWoodClickSound } from '@/engine/audio';
import {
  buildColorSwatchStyle,
  buildWallGrainSwatchStyle,
  formatDecimalRu,
  formatShrinkageRu,
  getBrandBadgeClasses,
} from '../utils/formatters';

interface WallSystemSelectorProps {
  readonly value: WallSystemId;
  readonly onChange: (next: WallSystemId) => void;
  readonly compact?: boolean;
}

export function WallSystemSelector({ value, onChange, compact = false }: WallSystemSelectorProps) {
  return (
    <div className="flex flex-col gap-1.5" role="radiogroup" aria-label="Стеновая технология">
      {WALL_SYSTEM_LIST.map((wall) => {
        const selected = wall.id === value;
        const multLabel =
          Math.abs(wall.priceMultiplier - 1) < 0.001
            ? '1,00× База'
            : `${wall.priceMultiplier.toFixed(2).replace('.', ',')}×`;

        return (
          <button
            key={wall.id}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => {
              playWoodClickSound();
              onChange(wall.id);
            }}
            className={`group flex items-stretch gap-2.5 rounded-xl border p-2 text-left transition-all duration-200 ${
              selected
                ? 'border-cedar-amber/65 bg-cedar-amber/14 shadow-[inset_0_1px_0_rgba(237,169,88,0.18)]'
                : 'border-timber-cream/10 bg-smoked-bark/55 hover:border-timber-cream/25 hover:bg-smoked-bark/85'
            }`}
          >
            {/* Procedural Wood-Grain / CLT Swatch */}
            <div
              aria-hidden="true"
              style={buildWallGrainSwatchStyle(wall.woodSpecies, wall.constructionMode)}
              className={`relative flex w-10 shrink-0 flex-col justify-between overflow-hidden rounded-lg border ${
                selected ? 'border-cedar-amber-bright/70' : 'border-black/35'
              } ${compact ? 'min-h-[44px]' : 'min-h-[50px]'}`}
            >
              <span className="metric-mono bg-black/45 px-1 py-0.5 text-center text-[8px] font-semibold tracking-wider text-timber-cream">
                {Math.round(wall.thicknessM * 1000)}
              </span>
              {selected && (
                <span className="m-auto flex h-4 w-4 items-center justify-center rounded-full bg-taiga-twilight/80 text-cedar-amber-bright">
                  <Check strokeWidth={2} className="h-2.5 w-2.5" />
                </span>
              )}
            </div>

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span
                  className={`rounded-full border px-1.5 py-0.2 text-[9px] font-medium tracking-[0.04em] ${getBrandBadgeClasses(
                    wall.brandBadgeRu,
                  )}`}
                >
                  {wall.brandBadgeRu}
                </span>
                <span
                  className={`metric-mono text-[10px] font-medium ${
                    selected ? 'text-cedar-amber-bright' : 'text-frost-mist'
                  }`}
                >
                  {multLabel}
                </span>
              </div>

              <div className="mt-1 text-xs font-medium leading-snug text-timber-cream">
                {wall.labelRu}
              </div>

              <div className="metric-mono mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[10px] text-frost-mist">
                <span className="text-timber-cream/90">
                  R = {formatDecimalRu(wall.thermalResistanceR, 1)}
                </span>
                <span>усадка {formatShrinkageRu(wall.shrinkagePercent)}</span>
                <span>
                  {wall.constructionMode === 'clt_panels' ? 'угол CLT' : 'перерубы'}
                </span>
              </div>
            </div>
          </button>
        );
      })}
    </div>
  );
}

interface ColorFinishControlsProps {
  readonly facadeColor: FacadeColorId;
  readonly roofColor: RoofColorId;
  readonly trimColor: TrimColorId;
  readonly roofMaterial: RoofMaterialId;
  readonly foundationType?: FoundationTypeId;
  readonly onFacadeColorChange: (id: FacadeColorId) => void;
  readonly onRoofColorChange: (id: RoofColorId) => void;
  readonly onTrimColorChange: (id: TrimColorId) => void;
  readonly onRoofMaterialChange: (id: RoofMaterialId) => void;
  readonly onFoundationTypeChange?: (id: FoundationTypeId) => void;
}

export function ColorFinishControls({
  facadeColor,
  roofColor,
  trimColor,
  roofMaterial,
  foundationType,
  onFacadeColorChange,
  onRoofColorChange,
  onTrimColorChange,
  onRoofMaterialChange,
  onFoundationTypeChange,
}: ColorFinishControlsProps) {
  const activeFacade = FACADE_COLOR_LIST.find((c) => c.id === facadeColor);
  const activeRoofColor = ROOF_COLOR_LIST.find((c) => c.id === roofColor);
  const activeTrim = TRIM_COLOR_LIST.find((c) => c.id === trimColor);

  return (
    <div className="flex flex-col gap-3.5">
      {/* Facade Timber Stain */}
      <div>
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-frost-mist">Лессирующее масло фасада</span>
          <span className="font-medium text-timber-cream">{activeFacade?.labelRu}</span>
        </div>
        <div className="mt-1.5 grid grid-cols-5 gap-1.5">
          {FACADE_COLOR_LIST.map((swatch) => {
            const active = swatch.id === facadeColor;
            return (
              <button
                key={swatch.id}
                type="button"
                onClick={() => {
                  playWoodClickSound();
                  onFacadeColorChange(swatch.id);
                }}
                title={swatch.labelRu}
                aria-label={`Фасад: ${swatch.labelRu}`}
                aria-pressed={active}
                style={buildColorSwatchStyle(swatch, 'wood')}
                className={`relative h-8 rounded-lg border transition-transform duration-150 ${
                  active
                    ? 'scale-[1.04] border-cedar-amber-bright ring-2 ring-cedar-amber/40'
                    : 'border-timber-cream/18 hover:scale-[1.02] hover:border-timber-cream/40'
                }`}
              >
                {active && (
                  <span className="absolute inset-0 flex items-center justify-center bg-black/25 text-timber-cream">
                    <Check strokeWidth={2} className="h-3.5 w-3.5" />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Roof Color & Cladding */}
      <div>
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-frost-mist">Кровля и оттенок RAL</span>
          <span className="font-medium text-timber-cream">
            {activeRoofColor?.labelRu}{' '}
            {activeRoofColor?.ralCode && (
              <span className="metric-mono text-[10px] text-frost-mist">
                ({activeRoofColor.ralCode})
              </span>
            )}
          </span>
        </div>

        <div className="mt-1.5 grid grid-cols-4 gap-1.5">
          {ROOF_COLOR_LIST.map((swatch) => {
            const active = swatch.id === roofColor;
            return (
              <button
                key={swatch.id}
                type="button"
                onClick={() => {
                  playDraftingTickSound();
                  onRoofColorChange(swatch.id);
                }}
                title={`${swatch.labelRu} ${swatch.ralCode ?? ''}`}
                aria-label={`Цвет кровли: ${swatch.labelRu}`}
                aria-pressed={active}
                style={buildColorSwatchStyle(swatch, 'roof')}
                className={`relative flex h-8 items-end justify-between overflow-hidden rounded-lg border px-1.5 pb-1 transition-transform duration-150 ${
                  active
                    ? 'border-cedar-amber-bright ring-2 ring-cedar-amber/40'
                    : 'border-timber-cream/18 hover:border-timber-cream/40'
                }`}
              >
                <span className="metric-mono text-[8px] tracking-tight text-timber-cream/85 drop-shadow">
                  {swatch.ralCode?.replace('RAL ', '')}
                </span>
                {active && <Check strokeWidth={2} className="h-3 w-3 text-cedar-amber-bright" />}
              </button>
            );
          })}
        </div>

        <div className="mt-2 grid grid-cols-3 gap-1">
          {ROOF_MATERIAL_LIST.map((mat) => {
            const active = mat.id === roofMaterial;
            return (
              <button
                key={mat.id}
                type="button"
                onClick={() => {
                  playWoodClickSound();
                  onRoofMaterialChange(mat.id);
                }}
                className={`rounded-lg border px-2 py-1.5 text-center transition-all ${
                  active
                    ? 'border-cedar-amber/55 bg-cedar-amber/16 text-timber-cream'
                    : 'border-timber-cream/10 bg-smoked-bark/55 text-frost-mist hover:border-timber-cream/25 hover:text-timber-cream'
                }`}
              >
                <div className="text-[11px] font-medium leading-tight">{mat.shortLabelRu}</div>
                <div className="metric-mono mt-0.5 text-[9px] text-frost-mist">
                  {mat.priceDeltaPerM2Rub === 0
                    ? 'В базе'
                    : `+${formatRub(mat.priceDeltaPerM2Rub)}/м²`}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Window Casings & Trim */}
      <div>
        <div className="flex items-center justify-between text-[11px]">
          <span className="text-frost-mist">Наличники, свесы и доборы</span>
          <span className="font-medium text-timber-cream">{activeTrim?.labelRu}</span>
        </div>
        <div className="mt-1.5 grid grid-cols-4 gap-1.5">
          {TRIM_COLOR_LIST.map((swatch) => {
            const active = swatch.id === trimColor;
            const isLight = swatch.id === 'white_ral9003';
            return (
              <button
                key={swatch.id}
                type="button"
                onClick={() => {
                  playDraftingTickSound();
                  onTrimColorChange(swatch.id);
                }}
                title={swatch.labelRu}
                aria-label={`Наличники: ${swatch.labelRu}`}
                aria-pressed={active}
                style={buildColorSwatchStyle(swatch, 'trim')}
                className={`relative h-7 rounded-lg border transition-transform duration-150 ${
                  active
                    ? 'border-cedar-amber-bright ring-2 ring-cedar-amber/40'
                    : 'border-timber-cream/20 hover:border-timber-cream/40'
                }`}
              >
                {active && (
                  <span
                    className={`absolute inset-0 flex items-center justify-center ${
                      isLight ? 'text-taiga-twilight' : 'text-timber-cream'
                    }`}
                  >
                    <Check strokeWidth={2.2} className="h-3.5 w-3.5" />
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Optional Foundation Type */}
      {foundationType && onFoundationTypeChange && (
        <div>
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-frost-mist">Инженерный фундамент</span>
          </div>
          <div className="mt-1.5 flex flex-col gap-1">
            {FOUNDATION_TYPE_LIST.map((fnd) => {
              const active = fnd.id === foundationType;
              return (
                <button
                  key={fnd.id}
                  type="button"
                  onClick={() => {
                    playWoodClickSound();
                    onFoundationTypeChange(fnd.id);
                  }}
                  className={`flex items-center justify-between rounded-lg border px-2.5 py-1.5 text-left transition-all ${
                    active
                      ? 'border-cedar-amber/55 bg-cedar-amber/15 text-timber-cream'
                      : 'border-timber-cream/10 bg-smoked-bark/55 text-frost-mist hover:border-timber-cream/25 hover:text-timber-cream'
                  }`}
                >
                  <span className="text-[11px] font-medium">{fnd.labelRu}</span>
                  <span className="metric-mono shrink-0 pl-2 text-[10px] text-cedar-amber-bright">
                    {fnd.priceDeltaPerM2Rub === 0
                      ? 'В базе'
                      : `+${formatRub(fnd.priceDeltaPerM2Rub)}/м²`}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

interface FloorRoomExplicationProps {
  readonly blueprint: HouseBlueprint;
  readonly activeFloor: FloorLevel;
  readonly hoveredRoom: HoveredRoomInfo | null;
  readonly onHoverRoom: (room: HoveredRoomInfo | null) => void;
}

export function FloorRoomExplication({
  blueprint,
  activeFloor,
  hoveredRoom,
  onHoverRoom,
}: FloorRoomExplicationProps) {
  const floorSpec =
    blueprint.floors.find((f) => f.level === activeFloor) ?? blueprint.floors[0];
  if (!floorSpec) {
    return null;
  }

  return (
    <div className="mt-2.5 rounded-xl border border-timber-cream/10 bg-smoked-bark/65 p-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="eyebrow text-[9px]">
          Экспликация · {floorSpec.level} этаж ({floorSpec.rooms.length} зон)
        </span>
        {hoveredRoom && hoveredRoom.floor === floorSpec.level ? (
          <span className="metric-mono text-[10px] font-medium text-cedar-amber-bright">
            {hoveredRoom.nameRu}
            {hoveredRoom.areaM2 > 0 ? ` · ${formatDecimalRu(hoveredRoom.areaM2, 1)} м²` : ''}
          </span>
        ) : (
          <span className="text-[10px] text-frost-mist">Наведите на комнату</span>
        )}
      </div>

      <div className="mt-2 flex flex-wrap gap-1">
        {floorSpec.rooms.map((room) => {
          const area = room.displayAreaM2 ?? room.declaredAreaM2;
          const isHovered = hoveredRoom?.roomId === room.id;
          return (
            <button
              key={room.id}
              type="button"
              onMouseEnter={() =>
                onHoverRoom({
                  houseId: blueprint.id,
                  roomId: room.id,
                  nameRu: room.nameRu,
                  areaM2: area,
                  floor: floorSpec.level,
                })
              }
              onMouseLeave={() => onHoverRoom(null)}
              onClick={() => {
                playDraftingTickSound();
                onHoverRoom(
                  isHovered
                    ? null
                    : {
                        houseId: blueprint.id,
                        roomId: room.id,
                        nameRu: room.nameRu,
                        areaM2: area,
                        floor: floorSpec.level,
                      },
                );
              }}
              className={`flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] transition-colors ${
                isHovered
                  ? 'border-cedar-amber/60 bg-cedar-amber/20 text-timber-cream'
                  : 'border-timber-cream/10 bg-taiga-twilight/55 text-timber-cream/85 hover:border-timber-cream/25'
              }`}
            >
              <span>{room.nameRu}</span>
              {area > 0 && (
                <span className="metric-mono text-cedar-amber-bright">
                  {formatDecimalRu(area, 1)} м²
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
