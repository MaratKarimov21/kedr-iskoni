import { useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  CUSTOM_ROOF_STYLES,
  CUSTOM_ROOMS_COUNTS,
  PLOT_SOTKAS_PRESETS,
} from '@/contracts';
import type { CustomRoofStyle } from '@/contracts';
import { getCatalogBlueprint } from '@/domain/blueprints';
import {
  analyzePlotFit,
  generateCustomBlueprint,
  getBestCatalogMatch,
} from '@/domain/custom-generator';
import { playDraftingTickSound, playWoodClickSound } from '@/engine/audio';
import { MAX_ASSEMBLY_PROGRESS, useSceneStore } from '@/store';
import {
  ColorFinishControls,
  FloorRoomExplication,
  WallSystemSelector,
} from './MaterialPaletteControls';

const ROOF_STYLE_LABELS_RU: Readonly<Record<CustomRoofStyle, string>> = {
  gable: 'Двускатная',
  hip: 'Вальмовая',
  shed: 'Односкатная',
};

interface ArchitecturalSwitchRowProps {
  readonly label: string;
  readonly checked: boolean;
  readonly disabled?: boolean;
  readonly note?: string;
  readonly onToggle: () => void;
}

function ArchitecturalSwitchRow({
  label,
  checked,
  disabled = false,
  note,
  onToggle,
}: ArchitecturalSwitchRowProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={onToggle}
      className={`flex w-full items-center justify-between py-2 text-left text-[12.5px] transition-colors ${
        disabled
          ? 'cursor-not-allowed opacity-40'
          : 'hover:text-[#EFECE6]'
      }`}
    >
      <div>
        <span className={checked ? 'text-[#EFECE6]' : 'text-[#EFECE6]/85'}>{label}</span>
        {note && <span className="ml-2 text-[11px] text-[#8C939B]">{note}</span>}
      </div>

      <span
        aria-hidden="true"
        className={`relative inline-flex h-[16px] w-[28px] shrink-0 items-center rounded-full border transition-colors ${
          checked
            ? 'border-[#EFECE6] bg-[#EFECE6]'
            : 'border-white/18 bg-white/[0.06]'
        }`}
      >
        <span
          className={`inline-block h-[10px] w-[10px] rounded-full transition-transform ${
            checked
              ? 'translate-x-[14px] bg-[#0E1115]'
              : 'translate-x-[2px] bg-[#8C939B]'
          }`}
        />
      </span>
    </button>
  );
}

export function CustomBuilderPanel() {
  const mode = useSceneStore((s) => s.mode);
  const customParams = useSceneStore((s) => s.customParams);
  const activeFloorView = useSceneStore((s) => s.activeFloorView);
  const hoveredRoom = useSceneStore((s) => s.hoveredRoom);
  const assemblyProgress = useSceneStore((s) => s.assemblyProgress);

  const enterStreetOverview = useSceneStore((s) => s.enterStreetOverview);
  const toggleCustomBuilderFloorplan = useSceneStore((s) => s.toggleCustomBuilderFloorplan);
  const setFloorLevel = useSceneStore((s) => s.setFloorLevel);
  const setHoveredRoom = useSceneStore((s) => s.setHoveredRoom);
  const updateCustomParams = useSceneStore((s) => s.updateCustomParams);
  const snapToCatalogProject = useSceneStore((s) => s.snapToCatalogProject);
  const replayAssembly = useSceneStore((s) => s.replayAssembly);
  const toggleThermalXray = useSceneStore((s) => s.toggleThermalXray);

  const [collapsedMobile, setCollapsedMobile] = useState(false);

  const blueprint = useMemo(() => generateCustomBlueprint(customParams), [customParams]);
  const plotFit = useMemo(
    () => analyzePlotFit(customParams, blueprint),
    [customParams, blueprint],
  );
  const bestMatch = useMemo(() => getBestCatalogMatch(customParams), [customParams]);
  const matchedCatalogBlueprint = useMemo(
    () => getCatalogBlueprint(bestMatch.projectId),
    [bestMatch.projectId],
  );
  const snappedBlueprint = customParams.snappedCatalogId
    ? getCatalogBlueprint(customParams.snappedCatalogId)
    : null;

  const isFloorplan =
    mode === 'CUSTOM_PLOT_FLOORPLAN_F1' || mode === 'CUSTOM_PLOT_FLOORPLAN_F2';
  const assemblyPercent = Math.min(
    100,
    Math.max(0, Math.round((assemblyProgress / MAX_ASSEMBLY_PROGRESS) * 100)),
  );

  return (
    <motion.aside
      data-print="hide"
      initial={{ opacity: 0, x: 18 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 18 }}
      transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
      aria-label="Индивидуальный проект · Участок №4"
      className="no-print arch-sheet pointer-events-auto fixed inset-x-3 bottom-[84px] z-20 flex max-h-[54vh] flex-col overflow-hidden lg:inset-x-auto lg:bottom-4 lg:right-4 lg:top-[64px] lg:max-h-none lg:w-[356px]"
    >
      {/* Header */}
      <div className="shrink-0 border-b border-white/[0.08] p-5 pb-4">
        <div className="flex items-center justify-between gap-2 text-[12px]">
          <button
            type="button"
            onClick={() => {
              playDraftingTickSound();
              enterStreetOverview();
            }}
            className="text-[#8C939B] transition-colors hover:text-[#EFECE6]"
          >
            ← К улице
          </button>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => {
                playWoodClickSound();
                replayAssembly(0);
              }}
              className="text-[11.5px] text-[#8C939B] transition-colors hover:text-[#EFECE6]"
              title="Повторить послойную сборку дома на участке"
            >
              Повторить сборку
            </button>

            <button
              type="button"
              onClick={() => setCollapsedMobile((prev) => !prev)}
              className="text-[11.5px] text-[#8C939B] hover:text-[#EFECE6] lg:hidden"
            >
              {collapsedMobile ? 'Развернуть' : 'Свернуть'}
            </button>
          </div>
        </div>

        <h2 className="display-title mt-2.5 text-[28px]">Индивидуальный проект</h2>

        <div className="mt-1.5 flex items-baseline justify-between text-[12px] text-[#8C939B]">
          <span>
            Участок №4
            <span className="mx-1.5 text-white/25">·</span>
            {blueprint.specs.dimensionsLabelRu}
          </span>
          <span className="metric-mono text-[11px] text-[#EFECE6]/85">
            сборка {assemblyPercent}%
          </span>
        </div>

        <div className="mt-2 h-[1.5px] w-full overflow-hidden bg-white/10">
          <div
            className="h-full bg-[#C4935F] transition-all duration-200"
            style={{ width: `${assemblyPercent}%` }}
          />
        </div>

        {/* View & Floorplan Switcher */}
        <div className="mt-3.5 flex items-center gap-2">
          <div
            role="group"
            aria-label="Режим отображения"
            className="grid flex-1 grid-cols-2 gap-0.5 rounded-md border border-white/[0.08] bg-white/[0.03] p-0.5"
          >
            <button
              type="button"
              onClick={() => {
                if (isFloorplan) {
                  playDraftingTickSound();
                  toggleCustomBuilderFloorplan();
                }
              }}
              className={`rounded-[5px] py-1.5 text-[12px] transition-colors ${
                !isFloorplan
                  ? 'bg-white/[0.11] font-medium text-[#EFECE6]'
                  : 'text-[#8C939B] hover:text-[#EFECE6]'
              }`}
            >
              Фасад
            </button>
            <button
              type="button"
              onClick={() => {
                if (!isFloorplan) {
                  playDraftingTickSound();
                  toggleCustomBuilderFloorplan();
                }
              }}
              className={`rounded-[5px] py-1.5 text-[12px] transition-colors ${
                isFloorplan
                  ? 'bg-white/[0.11] font-medium text-[#EFECE6]'
                  : 'text-[#8C939B] hover:text-[#EFECE6]'
              }`}
            >
              Планировка
            </button>
          </div>

          {isFloorplan && customParams.floors === 2 && (
            <div
              role="group"
              aria-label="Этаж планировки"
              className="grid shrink-0 grid-cols-2 gap-0.5 rounded-md border border-white/[0.08] bg-white/[0.03] p-0.5"
            >
              {([1, 2] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => {
                    playDraftingTickSound();
                    setFloorLevel(lvl);
                  }}
                  className={`rounded-[5px] px-2.5 py-1.5 text-[11.5px] transition-colors ${
                    activeFloorView === lvl
                      ? 'bg-white/[0.11] font-medium text-[#EFECE6]'
                      : 'text-[#8C939B] hover:text-[#EFECE6]'
                  }`}
                >
                  {lvl} этаж
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Scrollable Body */}
      <div
        className={`scrollbar-architectural flex-1 space-y-5 overflow-y-auto p-5 ${
          collapsedMobile ? 'hidden lg:block' : 'block'
        }`}
      >
        {isFloorplan && (
          <div className="-mt-2">
            <FloorRoomExplication
              blueprint={blueprint}
              activeFloor={customParams.floors === 1 ? 1 : activeFloorView}
              hoveredRoom={hoveredRoom}
              onHoverRoom={setHoveredRoom}
            />
          </div>
        )}

        {/* Dignified Ready-Project Match Note (Zero Sparkle / AI Slogans) */}
        <section className="border-l-2 border-[#C4935F] bg-white/[0.025] py-2.5 pl-3.5 pr-3">
          {snappedBlueprint ? (
            <div>
              <p className="text-[12.5px] leading-snug text-[#EFECE6]">
                На участке примерен готовый проект — «{snappedBlueprint.nameRu}» (
                {snappedBlueprint.specs.totalAreaM2} м²)
              </p>
              <p className="mt-0.5 text-[11.5px] text-[#8C939B]">
                Рабочая документация КД/КЖ готова к производству.
              </p>
              <button
                type="button"
                onClick={() => {
                  playDraftingTickSound();
                  snapToCatalogProject(null);
                }}
                className="mt-2 text-[12px] text-[#8C939B] underline decoration-white/20 underline-offset-4 transition-colors hover:text-[#EFECE6]"
              >
                ← Вернуться к индивидуальным параметрам
              </button>
            </div>
          ) : (
            <div>
              <p className="text-[12.5px] leading-snug text-[#EFECE6]">
                Близкий готовый проект — «{bestMatch.nameRu}» (
                {matchedCatalogBlueprint.specs.totalAreaM2} м², совпадение{' '}
                {bestMatch.similarityPercent}%)
              </p>
              <p className="mt-0.5 text-[11.5px] text-[#8C939B]">{bestMatch.reasonRu}</p>
              <button
                type="button"
                onClick={() => {
                  playWoodClickSound();
                  snapToCatalogProject(bestMatch.projectId);
                }}
                className="mt-2 text-[12px] font-medium text-[#C4935F] transition-colors hover:text-[#EFECE6]"
              >
                Примерить проект на участок →
              </button>
            </div>
          )}
        </section>

        {/* 1. Plot Size & Single-Line SNiP Compliance */}
        <section>
          <p className="section-label">Параметры участка</p>

          <div
            role="group"
            aria-label="Площадь участка в сотках"
            className="mt-2 grid grid-cols-4 gap-0.5 rounded-md border border-white/[0.08] bg-white/[0.03] p-0.5"
          >
            {PLOT_SOTKAS_PRESETS.map((sotkas) => {
              const active = customParams.plotSotkas === sotkas;
              return (
                <button
                  key={sotkas}
                  type="button"
                  onClick={() => {
                    playDraftingTickSound();
                    updateCustomParams({ plotSotkas: sotkas });
                  }}
                  className={`metric-mono rounded-[5px] py-1.5 text-[11.5px] transition-colors ${
                    active
                      ? 'bg-white/[0.11] font-medium text-[#EFECE6]'
                      : 'text-[#8C939B] hover:text-[#EFECE6]'
                  }`}
                >
                  {sotkas} сот.
                </button>
              );
            })}
          </div>

          <p className="mt-2 flex items-center gap-2 text-[11.5px] text-[#8C939B]">
            <span
              aria-hidden="true"
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                plotFit.fitsWithinSnipSetbacks ? 'bg-[#5E7562]' : 'bg-[#C4935F]'
              }`}
            />
            <span>
              {plotFit.lotWidthM} × {plotFit.lotDepthM} м ·{' '}
              {plotFit.fitsWithinSnipSetbacks
                ? 'СНиП соблюдён'
                : 'Требует согласования отступов'}{' '}
              · свободно {Math.round(plotFit.remainingFreeAreaM2)} м²
            </span>
          </p>
        </section>

        {/* 2. Parametric Architecture & Layout */}
        <section className="space-y-4">
          <p className="section-label">Архитектура и планировка</p>

          {/* 1 этаж / 2 этажа */}
          <div
            role="group"
            aria-label="Этажность"
            className="grid grid-cols-2 gap-0.5 rounded-md border border-white/[0.08] bg-white/[0.03] p-0.5"
          >
            {([1, 2] as const).map((fl) => {
              const active = customParams.floors === fl;
              return (
                <button
                  key={fl}
                  type="button"
                  onClick={() => {
                    playWoodClickSound();
                    updateCustomParams({ floors: fl });
                  }}
                  className={`rounded-[5px] py-1.5 text-[12px] transition-colors ${
                    active
                      ? 'bg-white/[0.11] font-medium text-[#EFECE6]'
                      : 'text-[#8C939B] hover:text-[#EFECE6]'
                  }`}
                >
                  {fl === 1 ? '1 этаж' : '2 этажа'}
                </button>
              );
            })}
          </div>

          {/* Target Area Range Slider */}
          <div>
            <div className="flex items-baseline justify-between text-[12px]">
              <span className="text-[#8C939B]">Площадь дома</span>
              <span className="metric-mono font-medium text-[#EFECE6]">
                {customParams.targetAreaM2} м²
              </span>
            </div>
            <input
              type="range"
              min={60}
              max={240}
              step={5}
              value={customParams.targetAreaM2}
              onChange={(e) => {
                playDraftingTickSound();
                updateCustomParams({ targetAreaM2: Number(e.target.value) });
              }}
              aria-label="Площадь дома в квадратных метрах"
              className="arch-slider mt-2.5"
            />
            <div className="metric-mono mt-1.5 flex justify-between text-[10px] text-[#8C939B]">
              <span>60 м²</span>
              <span>120 м²</span>
              <span>180 м²</span>
              <span>240 м²</span>
            </div>
          </div>

          {/* Bedrooms / Rooms Count */}
          <div>
            <div className="flex items-baseline justify-between text-[12px]">
              <span className="text-[#8C939B]">Жилые комнаты</span>
              <span className="metric-mono text-[#EFECE6]">{customParams.roomsCount}</span>
            </div>
            <div
              role="group"
              aria-label="Количество жилых комнат"
              className="mt-1.5 grid grid-cols-4 gap-0.5 rounded-md border border-white/[0.08] bg-white/[0.03] p-0.5"
            >
              {CUSTOM_ROOMS_COUNTS.map((cnt) => {
                const active = customParams.roomsCount === cnt;
                return (
                  <button
                    key={cnt}
                    type="button"
                    onClick={() => {
                      playWoodClickSound();
                      updateCustomParams({ roomsCount: cnt });
                    }}
                    className={`metric-mono rounded-[5px] py-1.5 text-[12px] transition-colors ${
                      active
                        ? 'bg-white/[0.11] font-medium text-[#EFECE6]'
                        : 'text-[#8C939B] hover:text-[#EFECE6]'
                    }`}
                  >
                    {cnt}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Minimal Architectural Switches: Терраса, Парная, Второй свет */}
          <div className="divide-y divide-white/[0.07] border-y border-white/[0.08]">
            <ArchitecturalSwitchRow
              label="Терраса"
              checked={customParams.includeTerrace}
              onToggle={() => {
                playWoodClickSound();
                updateCustomParams({ includeTerrace: !customParams.includeTerrace });
              }}
            />
            <ArchitecturalSwitchRow
              label="Парная"
              checked={customParams.includeSauna}
              onToggle={() => {
                playWoodClickSound();
                updateCustomParams({ includeSauna: !customParams.includeSauna });
              }}
            />
            <ArchitecturalSwitchRow
              label="Второй свет"
              checked={customParams.floors === 2 && customParams.includeSecondLight}
              disabled={customParams.floors === 1}
              note={customParams.floors === 1 ? 'для 2 этажей' : undefined}
              onToggle={() => {
                playWoodClickSound();
                updateCustomParams({
                  includeSecondLight: !customParams.includeSecondLight,
                });
              }}
            />
          </div>

          {/* Roof Silhouette */}
          <div>
            <p className="mb-1.5 text-[12px] text-[#8C939B]">Геометрия кровли</p>
            <div
              role="group"
              aria-label="Геометрия кровли"
              className="grid grid-cols-3 gap-0.5 rounded-md border border-white/[0.08] bg-white/[0.03] p-0.5"
            >
              {CUSTOM_ROOF_STYLES.map((style) => {
                const active = customParams.roofStyle === style;
                return (
                  <button
                    key={style}
                    type="button"
                    onClick={() => {
                      playWoodClickSound();
                      updateCustomParams({ roofStyle: style });
                    }}
                    className={`rounded-[5px] py-1.5 text-[11.5px] transition-colors ${
                      active
                        ? 'bg-white/[0.11] font-medium text-[#EFECE6]'
                        : 'text-[#8C939B] hover:text-[#EFECE6]'
                    }`}
                  >
                    {ROOF_STYLE_LABELS_RU[style]}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* 3. Wall System Selector + Thermal Section Link */}
        <section>
          <p className="section-label mb-2">Конструкция стен</p>

          <WallSystemSelector
            value={customParams.wallSystem}
            onChange={(wallSystem) => updateCustomParams({ wallSystem })}
          />

          <div className="mt-2.5">
            <button
              type="button"
              onClick={() => {
                playDraftingTickSound();
                toggleThermalXray();
              }}
              className="text-[12px] text-[#8C939B] underline decoration-white/20 underline-offset-4 transition-colors hover:text-[#EFECE6] hover:decoration-[#EFECE6]"
            >
              Тепловой разрез (−28 °C)
            </button>
          </div>
        </section>

        {/* 4. Finishes, Roof Cladding & Foundation */}
        <section>
          <p className="section-label mb-3">Отделка и кровля</p>
          <ColorFinishControls
            facadeColor={customParams.facadeColor}
            roofColor={customParams.roofColor}
            trimColor={customParams.trimColor}
            roofMaterial={customParams.roofMaterial}
            foundationType={customParams.foundationType}
            onFacadeColorChange={(facadeColor) => updateCustomParams({ facadeColor })}
            onRoofColorChange={(roofColor) => updateCustomParams({ roofColor })}
            onTrimColorChange={(trimColor) => updateCustomParams({ trimColor })}
            onRoofMaterialChange={(roofMaterial) => updateCustomParams({ roofMaterial })}
            onFoundationTypeChange={(foundationType) =>
              updateCustomParams({ foundationType })
            }
          />
        </section>
      </div>
    </motion.aside>
  );
}
