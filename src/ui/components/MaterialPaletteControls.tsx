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
  formatWallPriceDeltaLabel,
} from '../utils/formatters';

interface WallSystemSelectorProps {
  readonly value: WallSystemId;
  readonly onChange: (next: WallSystemId) => void;
  readonly compact?: boolean;
}

/**
 * Clean vertical architectural wall specification list divided by 1px hairlines.
 * Selected row uses a 2px brushed-bronze (#C4935F) left indicator bar.
 */
export function WallSystemSelector({ value, onChange }: WallSystemSelectorProps) {
  return (
    <div
      role="radiogroup"
      aria-label="Конструкция стен"
      className="divide-y divide-white/[0.07] border-y border-white/[0.08]"
    >
      {WALL_SYSTEM_LIST.map((wall) => {
        const selected = wall.id === value;
        const deltaLabel = formatWallPriceDeltaLabel(wall.priceMultiplier);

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
            className={`group relative flex w-full items-center gap-3 py-2.5 pl-3 pr-1.5 text-left transition-colors ${
              selected ? 'bg-white/[0.04]' : 'hover:bg-white/[0.025]'
            }`}
          >
            {selected && (
              <span
                aria-hidden="true"
                className="absolute bottom-1.5 left-0 top-1.5 w-[2px] bg-[#C4935F]"
              />
            )}

            {/* 28×28px Realistic Endgrain / CLT Lamella Swatch */}
            <span
              aria-hidden="true"
              style={buildWallGrainSwatchStyle(wall.woodSpecies, wall.constructionMode)}
              className={`h-7 w-7 shrink-0 rounded-[4px] border transition-colors ${
                selected ? 'border-white/35' : 'border-white/14 group-hover:border-white/25'
              }`}
            />

            {/* Clean Name + 1-Line Plain Subtitle (Zero Badges) */}
            <div className="min-w-0 flex-1">
              <div
                className={`truncate text-[12.5px] leading-snug ${
                  selected
                    ? 'font-medium text-[#EFECE6]'
                    : 'text-[#EFECE6]/90 group-hover:text-[#EFECE6]'
                }`}
              >
                {wall.labelRu}
              </div>
              <div className="mt-0.5 truncate text-[11px] text-[#8C939B]">
                {wall.brandBadgeRu} · R {formatDecimalRu(wall.thermalResistanceR, 1)} · усадка{' '}
                {formatShrinkageRu(wall.shrinkagePercent)}
              </div>
            </div>

            {/* Tabular Price Delta or База */}
            <span
              className={`metric-mono shrink-0 text-[12px] ${
                selected ? 'font-medium text-[#EFECE6]' : 'text-[#8C939B]'
              }`}
            >
              {deltaLabel}
            </span>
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
    <div className="space-y-4">
      {/* Facade Stain Swatches */}
      <div>
        <div className="flex items-baseline justify-between gap-2 text-[12px]">
          <span className="text-[#8C939B]">Фасад</span>
          <span className="text-[#EFECE6]">{activeFacade?.labelRu}</span>
        </div>
        <div className="mt-2 flex items-center gap-2.5">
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
                title={`Фасад — ${swatch.labelRu}`}
                aria-label={`Фасад: ${swatch.labelRu}`}
                aria-pressed={active}
                style={buildColorSwatchStyle(swatch, 'wood')}
                className={`h-6 w-6 rounded-full border transition-all duration-150 ${
                  active
                    ? 'border-white/50 ring-1 ring-[#EFECE6] ring-offset-2 ring-offset-[#0E1115]'
                    : 'border-white/15 opacity-85 hover:opacity-100'
                }`}
              />
            );
          })}
        </div>
      </div>

      {/* Roof Color Swatches & Cladding Material */}
      <div>
        <div className="flex items-baseline justify-between gap-2 text-[12px]">
          <span className="text-[#8C939B]">Кровля</span>
          <span className="text-[#EFECE6]">
            {activeRoofColor?.labelRu}
            {activeRoofColor?.ralCode && (
              <span className="metric-mono ml-1.5 text-[11px] text-[#8C939B]">
                {activeRoofColor.ralCode}
              </span>
            )}
          </span>
        </div>

        <div className="mt-2 flex items-center gap-2.5">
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
                title={`${swatch.labelRu}${swatch.ralCode ? ` (${swatch.ralCode})` : ''}`}
                aria-label={`Цвет кровли: ${swatch.labelRu}`}
                aria-pressed={active}
                style={buildColorSwatchStyle(swatch, 'roof')}
                className={`h-6 w-6 rounded-full border transition-all duration-150 ${
                  active
                    ? 'border-white/50 ring-1 ring-[#EFECE6] ring-offset-2 ring-offset-[#0E1115]'
                    : 'border-white/15 opacity-85 hover:opacity-100'
                }`}
              />
            );
          })}
        </div>

        {/* Roof Cladding Segmented Control */}
        <div
          role="group"
          aria-label="Покрытие кровли"
          className="mt-3 grid grid-cols-3 gap-0.5 rounded-md border border-white/[0.08] bg-white/[0.03] p-0.5"
        >
          {ROOF_MATERIAL_LIST.map((mat) => {
            const active = mat.id === roofMaterial;
            const deltaText =
              mat.priceDeltaPerM2Rub === 0
                ? 'База'
                : `+${formatRub(mat.priceDeltaPerM2Rub)}/м²`;
            return (
              <button
                key={mat.id}
                type="button"
                onClick={() => {
                  playWoodClickSound();
                  onRoofMaterialChange(mat.id);
                }}
                title={`${mat.labelRu} (${deltaText})`}
                className={`rounded-[5px] px-1.5 py-1.5 text-center text-[11.5px] transition-colors ${
                  active
                    ? 'bg-white/[0.1] font-medium text-[#EFECE6]'
                    : 'text-[#8C939B] hover:text-[#EFECE6]'
                }`}
              >
                <span className="block truncate">{mat.shortLabelRu}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Window Casings & Trim Swatches */}
      <div>
        <div className="flex items-baseline justify-between gap-2 text-[12px]">
          <span className="text-[#8C939B]">Наличники и свесы</span>
          <span className="text-[#EFECE6]">{activeTrim?.labelRu}</span>
        </div>
        <div className="mt-2 flex items-center gap-2.5">
          {TRIM_COLOR_LIST.map((swatch) => {
            const active = swatch.id === trimColor;
            return (
              <button
                key={swatch.id}
                type="button"
                onClick={() => {
                  playDraftingTickSound();
                  onTrimColorChange(swatch.id);
                }}
                title={`Наличники — ${swatch.labelRu}`}
                aria-label={`Наличники: ${swatch.labelRu}`}
                aria-pressed={active}
                style={buildColorSwatchStyle(swatch, 'trim')}
                className={`h-6 w-6 rounded-full border transition-all duration-150 ${
                  active
                    ? 'border-white/50 ring-1 ring-[#EFECE6] ring-offset-2 ring-offset-[#0E1115]'
                    : 'border-white/18 opacity-85 hover:opacity-100'
                }`}
              />
            );
          })}
        </div>
      </div>

      {/* Optional Foundation Type Hairline List */}
      {foundationType && onFoundationTypeChange && (
        <div className="pt-1">
          <p className="section-label">Фундамент</p>
          <div className="mt-2 divide-y divide-white/[0.07] border-y border-white/[0.08]">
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
                  className={`relative flex w-full items-center justify-between py-2 pl-3 pr-1.5 text-left text-[12px] transition-colors ${
                    active
                      ? 'bg-white/[0.04] font-medium text-[#EFECE6]'
                      : 'text-[#8C939B] hover:bg-white/[0.025] hover:text-[#EFECE6]'
                  }`}
                >
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute bottom-1.5 left-0 top-1.5 w-[2px] bg-[#C4935F]"
                    />
                  )}
                  <span className="truncate pr-2">{fnd.labelRu}</span>
                  <span
                    className={`metric-mono shrink-0 text-[11.5px] ${
                      active ? 'text-[#EFECE6]' : 'text-[#8C939B]'
                    }`}
                  >
                    {fnd.priceDeltaPerM2Rub === 0
                      ? 'База'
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

/**
 * Clean 2-column architectural room specification table (`Гостиная — 28,2 м²`)
 * divided by 1px hairlines with subtle hover highlight.
 */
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
    <div className="mt-3">
      <div className="mb-1.5 flex items-baseline justify-between text-[11.5px] text-[#8C939B]">
        <span>Экспликация {floorSpec.level} этажа</span>
        <span className="metric-mono">{floorSpec.rooms.length} пом.</span>
      </div>

      <div className="divide-y divide-white/[0.06] border-y border-white/[0.08]">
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
              className={`relative flex w-full items-baseline justify-between gap-3 px-2 py-1.5 text-left text-[12px] transition-colors ${
                isHovered ? 'bg-white/[0.06] text-[#EFECE6]' : 'text-[#EFECE6]/85 hover:bg-white/[0.035]'
              }`}
            >
              {isHovered && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-1 left-0 top-1 w-[2px] bg-[#C4935F]"
                />
              )}
              <span className="truncate">{room.nameRu}</span>
              <span
                className={`metric-mono shrink-0 text-[11.5px] ${
                  isHovered ? 'font-medium text-[#EFECE6]' : 'text-[#8C939B]'
                }`}
              >
                {area > 0 ? `${formatDecimalRu(area, 1)} м²` : '—'}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
