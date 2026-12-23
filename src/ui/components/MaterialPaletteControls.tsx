import { useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import type {
  FacadeColorId,
  FloorLevel,
  FoundationTypeId,
  HouseBlueprint,
  HoveredRoomInfo,
  MilestoneStageIndex,
  PricingResult,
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
import { playDraftingTickSound, playWoodClickSound } from '@/engine/audio';
import { STAGE_TRACK_STEPS } from '../utils/captureSnapshot';
import {
  buildColorSwatchStyle,
  buildWallGrainSwatchStyle,
  formatDecimalRu,
  formatRubNbsp,
  formatShrinkageRu,
  formatWallPriceDeltaLabel,
  toNbsp,
} from '../utils/formatters';

/**
 * Concise, complete architectural names calibrated for 356px desktop drawers
 * and 375px mobile bottom sheets so ZERO wall names are ever truncated with `...`.
 */
export const CONCISE_WALL_TITLE_RU: Readonly<Record<WallSystemId, string>> = {
  profiled_dry_140: 'Профилированный брус 140×190',
  glued_pine_200: 'Клееный брус Сосна/Ель 200×180',
  insulated_gutex_200: 'Утеплённый брус 200×180 + GUTEX',
  glued_pine_240: 'Клееный брус Северная Сосна 240',
  siberian_cedar_200: 'Сибирский кедр Премиум 200×180',
  clt_thermo_220: 'Панели CLT-TERMO 220 + GUTEX',
};

interface WallSystemSelectorProps {
  readonly value: WallSystemId;
  readonly onChange: (next: WallSystemId) => void;
  readonly compact?: boolean;
}

/**
 * Clean vertical architectural wall specification list divided by 1px hairlines.
 * Selected row uses a 2px brushed-bronze (#C4935F) left indicator bar.
 * Zero ellipsis truncation — every wall specification reads in full.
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
        const displayTitle = CONCISE_WALL_TITLE_RU[wall.id] ?? wall.labelRu;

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

            {/* Complete Architectural Name + Plain Subtitle (Zero Truncation) */}
            <div className="min-w-0 flex-1">
              <div
                className={`text-[12.5px] leading-[1.32] ${
                  selected
                    ? 'font-medium text-[#EFECE6]'
                    : 'text-[#EFECE6]/90 group-hover:text-[#EFECE6]'
                }`}
              >
                {displayTitle}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] leading-snug text-[#8C939B]">
                <span className="whitespace-nowrap">{wall.brandBadgeRu}</span>
                <span aria-hidden="true" className="text-white/25">
                  ·
                </span>
                <span className="whitespace-nowrap">
                  R&nbsp;{formatDecimalRu(wall.thermalResistanceR, 1)}
                </span>
                <span aria-hidden="true" className="text-white/25">
                  ·
                </span>
                <span className="whitespace-nowrap">
                  усадка&nbsp;{formatShrinkageRu(wall.shrinkagePercent)}
                </span>
              </div>
            </div>

            {/* Tabular Price Delta or База */}
            <span
              className={`metric-mono shrink-0 whitespace-nowrap text-[12px] ${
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
          <span className="shrink-0 text-[#8C939B]">Фасад</span>
          <span className="text-right text-[#EFECE6]">{activeFacade?.labelRu}</span>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-3 lg:gap-2.5">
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
                className={`h-8 w-8 rounded-full border transition-all duration-150 lg:h-6 lg:w-6 ${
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
          <span className="shrink-0 text-[#8C939B]">Кровля</span>
          <span className="text-right text-[#EFECE6]">
            {activeRoofColor?.labelRu}
            {activeRoofColor?.ralCode && (
              <span className="metric-mono ml-1.5 whitespace-nowrap text-[11px] text-[#8C939B]">
                {toNbsp(activeRoofColor.ralCode)}
              </span>
            )}
          </span>
        </div>

        <div className="mt-2 flex flex-wrap items-center gap-3 lg:gap-2.5">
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
                className={`h-8 w-8 rounded-full border transition-all duration-150 lg:h-6 lg:w-6 ${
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
                : `+${formatRubNbsp(mat.priceDeltaPerM2Rub)}/м²`;
            return (
              <button
                key={mat.id}
                type="button"
                onClick={() => {
                  playWoodClickSound();
                  onRoofMaterialChange(mat.id);
                }}
                title={`${mat.labelRu} (${deltaText})`}
                className={`min-h-[36px] rounded-[5px] px-1.5 py-2 text-center text-[11.5px] transition-colors lg:min-h-0 lg:py-1.5 ${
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
          <span className="shrink-0 text-[#8C939B]">Наличники и свесы</span>
          <span className="text-right text-[#EFECE6]">{activeTrim?.labelRu}</span>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-3 lg:gap-2.5">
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
                className={`h-8 w-8 rounded-full border transition-all duration-150 lg:h-6 lg:w-6 ${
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
                  className={`relative flex min-h-[40px] w-full items-center justify-between gap-3 py-2.5 pl-3 pr-1.5 text-left text-[12px] transition-colors lg:min-h-0 lg:py-2 ${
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
                  <span className="leading-snug">{fnd.labelRu}</span>
                  <span
                    className={`metric-mono shrink-0 whitespace-nowrap text-[11.5px] ${
                      active ? 'text-[#EFECE6]' : 'text-[#8C939B]'
                    }`}
                  >
                    {fnd.priceDeltaPerM2Rub === 0
                      ? 'База'
                      : `+${formatRubNbsp(fnd.priceDeltaPerM2Rub)}/м²`}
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
        <span>Экспликация {floorSpec.level}&nbsp;этажа</span>
        <span className="metric-mono whitespace-nowrap">{floorSpec.rooms.length}&nbsp;пом.</span>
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
              className={`relative flex min-h-[38px] w-full items-center justify-between gap-3 px-2 py-2 text-left text-[12px] transition-colors lg:min-h-0 lg:items-baseline lg:py-1.5 ${
                isHovered
                  ? 'bg-white/[0.06] text-[#EFECE6]'
                  : 'text-[#EFECE6]/85 hover:bg-white/[0.035]'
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
                className={`metric-mono shrink-0 whitespace-nowrap text-[11.5px] ${
                  isHovered ? 'font-medium text-[#EFECE6]' : 'text-[#8C939B]'
                }`}
              >
                {area > 0 ? `${formatDecimalRu(area, 1)}\u00A0м²` : '—'}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

interface MobileConstructionStagesProps {
  readonly pricing: PricingResult;
  readonly activeMilestoneStage: MilestoneStageIndex;
  readonly onSelectStage: (stage: MilestoneStageIndex) => void;
  readonly defaultBomOpen?: boolean;
  readonly standalone?: boolean;
}

/**
 * Integrated Construction Milestones & Expandable BOM Schedule rendered inside
 * the Expanded Mobile Bottom Sheet (< 1024px) when desktop `BottomPriceBar` is hidden.
 */
export function MobileConstructionStages({
  pricing,
  activeMilestoneStage,
  onSelectStage,
  defaultBomOpen = false,
  standalone = false,
}: MobileConstructionStagesProps) {
  const [bomOpen, setBomOpen] = useState(defaultBomOpen);

  return (
    <section
      className={`lg:hidden ${
        standalone ? '' : 'border-t border-white/[0.08] pt-4'
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <p className="section-label whitespace-nowrap">Поэтапная оплата</p>
        <button
          type="button"
          onClick={() => {
            playDraftingTickSound();
            setBomOpen((prev) => !prev);
          }}
          aria-expanded={bomOpen}
          className="flex min-h-[30px] shrink-0 items-center gap-1 whitespace-nowrap rounded px-1 text-[11.5px] text-[#8C939B] transition-colors hover:text-[#EFECE6]"
        >
          <span>{bomOpen ? 'Ведомость' : 'Ведомость сметы'}</span>
          {bomOpen ? (
            <ChevronUp strokeWidth={1.5} className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown strokeWidth={1.5} className="h-3.5 w-3.5" />
          )}
        </button>
      </div>

      <div
        role="group"
        aria-label="Этапы строительства"
        className="mt-2 grid grid-cols-2 gap-1.5"
      >
        {pricing.milestones.map((m) => {
          const isSelected = m.stageIndex === activeMilestoneStage;
          const isReached = m.stageIndex <= activeMilestoneStage;
          const step = STAGE_TRACK_STEPS[m.stageIndex];

          return (
            <button
              key={m.id}
              type="button"
              onClick={() => onSelectStage(m.stageIndex)}
              className={`flex min-h-[54px] flex-col justify-between rounded-md border px-2.5 py-2 text-left transition-colors ${
                isSelected
                  ? 'border-[#C4935F]/55 bg-white/[0.07] text-[#EFECE6]'
                  : isReached
                    ? 'border-white/12 bg-white/[0.03] text-[#EFECE6]/85'
                    : 'border-white/[0.07] bg-white/[0.015] text-[#8C939B]'
              }`}
            >
              <div className="flex items-baseline justify-between gap-1 text-[11.5px]">
                <span className="truncate font-medium">
                  <span className="metric-mono mr-1 text-[10.5px] text-[#C4935F]">
                    {step.roman}
                  </span>
                  {step.labelRu}
                </span>
                <span className="metric-mono shrink-0 text-[10px] text-[#8C939B]">
                  {step.share}
                </span>
              </div>
              <div className="metric-mono mt-1 flex items-baseline justify-between gap-1 text-[10.5px] min-[360px]:text-[11px]">
                <span className="whitespace-nowrap text-[#EFECE6]/90">
                  {formatRubNbsp(m.amountRub)}
                </span>
                <span className=" hidden whitespace-nowrap text-[10px] text-[#8C939B] min-[380px]:inline">
                  {m.durationDays}&nbsp;дн.
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {bomOpen && (
        <div className="mt-3 rounded-md border border-white/[0.08] bg-white/[0.02] p-3 text-[11.5px]">
          <dl className="metric-mono mb-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5 border-b border-white/[0.07] pb-2.5 text-[11px]">
            <div className="flex items-baseline justify-between gap-1.5">
              <dt className="font-sans text-[10.5px] text-[#8C939B]">Древесина</dt>
              <dd className="whitespace-nowrap text-[#EFECE6]">
                {formatDecimalRu(pricing.bom.wallVolumeM3, 1)}&nbsp;м³
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-1.5">
              <dt className="font-sans text-[10.5px] text-[#8C939B]">Кровля</dt>
              <dd className="whitespace-nowrap text-[#EFECE6]">
                {formatDecimalRu(pricing.bom.roofAreaM2, 1)}&nbsp;м²
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-1.5">
              <dt className="font-sans text-[10.5px] text-[#8C939B]">Остекление</dt>
              <dd className="whitespace-nowrap text-[#EFECE6]">
                {formatDecimalRu(pricing.bom.glazingAreaM2, 1)}&nbsp;м²
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-1.5">
              <dt className="font-sans text-[10.5px] text-[#8C939B]">Утепление</dt>
              <dd className="whitespace-nowrap text-[#EFECE6]">
                {formatDecimalRu(pricing.bom.insulationVolumeM3, 1)}&nbsp;м³
              </dd>
            </div>
          </dl>

          <div className="divide-y divide-white/[0.06]">
            {pricing.items.map((item) => (
              <div
                key={item.id}
                className="flex items-baseline justify-between gap-2.5 py-2"
              >
                <div className="min-w-0 flex-1">
                  <div className="leading-snug text-[#EFECE6]/92">{item.labelRu}</div>
                  <div className="metric-mono mt-0.5 text-[10.5px] text-[#8C939B]">
                    {toNbsp(item.quantityLabelRu)}
                  </div>
                </div>
                <span className="metric-mono shrink-0 whitespace-nowrap font-medium text-[#EFECE6]">
                  {formatRubNbsp(item.amountRub)}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
