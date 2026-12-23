import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Box,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Flame,
  Layers,
  Play,
  ShieldAlert,
  Sparkles,
  Undo2,
} from 'lucide-react';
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
import { FOUNDATION_TYPE_LIST } from '@/domain/materials';
import { formatRub } from '@/domain/pricing';
import { playDraftingTickSound, playWoodClickSound } from '@/engine/audio';
import { MAX_ASSEMBLY_PROGRESS, useSceneStore } from '@/store';
import { formatDecimalRu } from '../utils/formatters';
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
      initial={{ opacity: 0, x: 24 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 24 }}
      transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
      aria-label="Участок №4 · Конструктор вашего дома"
      className="no-print glass-panel pointer-events-auto fixed right-3 top-[66px] z-20 flex max-h-[calc(100vh-172px)] w-[calc(100vw-1.5rem)] max-w-[380px] flex-col overflow-hidden sm:right-4"
    >
      {/* Header */}
      <div className="shrink-0 border-b border-timber-cream/10 px-4 pb-3 pt-3.5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              playDraftingTickSound();
              enterStreetOverview();
            }}
            className="flex items-center gap-1.5 text-xs text-frost-mist transition-colors hover:text-cedar-amber-bright"
          >
            <ArrowLeft strokeWidth={1.5} className="h-3.5 w-3.5" />
            <span>В квартал</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                playWoodClickSound();
                replayAssembly(0);
              }}
              className="flex items-center gap-1 rounded-lg border border-cedar-amber/40 bg-cedar-amber/14 px-2.5 py-1 text-[10px] font-medium text-cedar-amber-bright transition-colors hover:border-cedar-amber-bright hover:bg-cedar-amber/24"
              title="Повторить послойное возведение дома от свай до конька"
            >
              <Play strokeWidth={1.6} className="h-3 w-3" />
              <span>Повторить сборку</span>
            </button>

            <button
              type="button"
              onClick={() => setCollapsedMobile((prev) => !prev)}
              className="flex h-6 w-6 items-center justify-center rounded-lg border border-timber-cream/12 text-frost-mist hover:text-timber-cream sm:hidden"
              aria-label={collapsedMobile ? 'Развернуть конструктор' : 'Свернуть конструктор'}
            >
              {collapsedMobile ? (
                <ChevronDown strokeWidth={1.5} className="h-3.5 w-3.5" />
              ) : (
                <ChevronUp strokeWidth={1.5} className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        <h2 className="display-title mt-2 text-2xl">
          Участок №4 · Конструктор вашего дома
        </h2>

        {/* Live 3D Assembly Progress Bar */}
        <div className="mt-2">
          <div className="metric-mono flex items-center justify-between text-[10px]">
            <span className="text-frost-mist">
              Готовность 3D-сборки · {blueprint.specs.dimensionsLabelRu}
            </span>
            <span className="text-cedar-amber-bright">{assemblyPercent}%</span>
          </div>
          <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-timber-cream/10">
            <div
              className="h-full rounded-full bg-gradient-to-r from-cedar-amber to-cedar-amber-bright transition-all duration-200"
              style={{ width: `${assemblyPercent}%` }}
            />
          </div>
        </div>

        {/* View Toggle: 3D Сборка <-> Планировка сверху */}
        <div className="mt-2.5 flex items-center gap-1.5">
          <div className="grid flex-1 grid-cols-2 gap-1 rounded-xl border border-timber-cream/10 bg-taiga-twilight/60 p-1">
            <button
              type="button"
              onClick={() => {
                if (isFloorplan) {
                  playDraftingTickSound();
                  toggleCustomBuilderFloorplan();
                }
              }}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-1 text-xs transition-all ${
                !isFloorplan
                  ? 'bg-cedar-amber/22 font-medium text-timber-cream'
                  : 'text-frost-mist hover:text-timber-cream'
              }`}
            >
              <Box strokeWidth={1.5} className="h-3.5 w-3.5 text-cedar-amber-bright" />
              <span>3D Сборка</span>
            </button>
            <button
              type="button"
              onClick={() => {
                if (!isFloorplan) {
                  playDraftingTickSound();
                  toggleCustomBuilderFloorplan();
                }
              }}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-1 text-xs transition-all ${
                isFloorplan
                  ? 'bg-cedar-amber/22 font-medium text-timber-cream'
                  : 'text-frost-mist hover:text-timber-cream'
              }`}
            >
              <Layers strokeWidth={1.5} className="h-3.5 w-3.5 text-cedar-amber-bright" />
              <span>Планировка сверху</span>
            </button>
          </div>

          {isFloorplan && customParams.floors === 2 && (
            <div className="flex shrink-0 gap-1 rounded-xl border border-timber-cream/10 bg-taiga-twilight/60 p-1">
              {([2, 1] as const).map((lvl) => (
                <button
                  key={lvl}
                  type="button"
                  onClick={() => {
                    playDraftingTickSound();
                    setFloorLevel(lvl);
                  }}
                  className={`metric-mono rounded-lg px-2 py-1 text-[11px] transition-colors ${
                    activeFloorView === lvl
                      ? 'bg-cedar-amber/25 font-semibold text-cedar-amber-bright'
                      : 'text-frost-mist hover:text-timber-cream'
                  }`}
                >
                  {lvl} эт
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Scrollable Body */}
      <div
        className={`scrollbar-architectural flex-1 overflow-y-auto px-4 py-3.5 ${
          collapsedMobile ? 'hidden sm:block' : 'block'
        }`}
      >
        {isFloorplan && (
          <div className="mb-3.5">
            <FloorRoomExplication
              blueprint={blueprint}
              activeFloor={customParams.floors === 1 ? 1 : activeFloorView}
              hoveredRoom={hoveredRoom}
              onHoverRoom={setHoveredRoom}
            />
          </div>
        )}

        {/* 1. Client Land Plot & SNiP Setback Compliance (6 / 10 / 12 / 15 sotkas) */}
        <section>
          <div className="flex items-center justify-between">
            <p className="eyebrow text-[10px]">Участок и контроль СНиП</p>
            <span className="metric-mono text-[11px] text-timber-cream">
              {plotFit.lotWidthM}×{plotFit.lotDepthM} м
            </span>
          </div>

          <div className="mt-2 grid grid-cols-4 gap-1.5">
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
                  className={`metric-mono rounded-xl border py-1.5 text-xs transition-all ${
                    active
                      ? 'border-cedar-amber/60 bg-cedar-amber/18 font-medium text-cedar-amber-bright'
                      : 'border-timber-cream/10 bg-smoked-bark/55 text-frost-mist hover:border-timber-cream/25 hover:text-timber-cream'
                  }`}
                >
                  {sotkas} сот.
                </button>
              );
            })}
          </div>

          <div
            className={`mt-2 flex items-start justify-between gap-2.5 rounded-xl border p-2.5 text-[11px] ${
              plotFit.fitsWithinSnipSetbacks
                ? 'border-siberian-lichen/55 bg-siberian-lichen/14'
                : 'border-cedar-amber/55 bg-cedar-amber/14'
            }`}
          >
            <div className="flex items-start gap-2">
              {plotFit.fitsWithinSnipSetbacks ? (
                <CheckCircle2
                  strokeWidth={1.6}
                  className="mt-0.5 h-4 w-4 shrink-0 text-[#B8D2BC]"
                />
              ) : (
                <ShieldAlert
                  strokeWidth={1.6}
                  className="mt-0.5 h-4 w-4 shrink-0 text-cedar-amber-bright"
                />
              )}
              <div>
                <div className="font-medium text-timber-cream">
                  {plotFit.fitsWithinSnipSetbacks
                    ? `СНиП соблюдён (отступы ${plotFit.setbackStreetM} м / ${plotFit.setbackSideM} м)`
                    : 'Пятно дома требует согласования отступов'}
                </div>
                <div className="metric-mono mt-0.5 text-[10px] text-frost-mist">
                  Свободно двора:{' '}
                  <span className="text-timber-cream">
                    {Math.round(plotFit.remainingFreeAreaM2)} м²
                  </span>{' '}
                  под баню и сад
                </div>
              </div>
            </div>
          </div>
        </section>

        <div className="glass-divider my-3.5" />

        {/* 2. Live Smart-Match («Умный двойник из каталога Искони») */}
        <section className="rounded-xl border border-cedar-amber/45 bg-gradient-to-br from-cedar-amber/18 via-smoked-bark/85 to-taiga-twilight/90 p-3">
          {snappedBlueprint ? (
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-[11px] font-medium text-cedar-amber-bright">
                  <Sparkles strokeWidth={1.5} className="h-3.5 w-3.5" />
                  <span>На участке примерен точный проект Искони</span>
                </span>
                <span className="metric-mono rounded-full bg-cedar-amber/25 px-2 py-0.5 text-[10px] font-semibold text-cedar-amber-bright">
                  1:1 КД/КЖ
                </span>
              </div>
              <p className="mt-1 font-serif text-lg font-medium text-timber-cream">
                «{snappedBlueprint.nameRu}» · {snappedBlueprint.specs.totalAreaM2} м²
              </p>
              <p className="mt-0.5 text-[11px] text-frost-mist">
                {snappedBlueprint.taglineRu}
              </p>
              <button
                type="button"
                onClick={() => {
                  playDraftingTickSound();
                  snapToCatalogProject(null);
                }}
                className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-lg border border-timber-cream/20 bg-taiga-twilight/70 px-3 py-1.5 text-xs font-medium text-timber-cream transition-colors hover:border-cedar-amber/50 hover:text-cedar-amber-bright"
              >
                <Undo2 strokeWidth={1.5} className="h-3.5 w-3.5" />
                <span>Вернуться к свободному макету</span>
              </button>
            </div>
          ) : (
            <div>
              <div className="flex items-center justify-between gap-2">
                <span className="eyebrow flex items-center gap-1 text-[9px] text-cedar-amber-bright">
                  <Sparkles strokeWidth={1.5} className="h-3 w-3" />
                  <span>Умный двойник Искони</span>
                </span>
                <span className="metric-mono rounded-full border border-cedar-amber/45 bg-cedar-amber/20 px-2 py-0.5 text-[10px] font-semibold text-cedar-amber-bright">
                  {bestMatch.similarityPercent}% совпадение
                </span>
              </div>
              <div className="mt-1 flex items-baseline justify-between">
                <span className="font-serif text-lg font-medium text-timber-cream">
                  Проект «{bestMatch.nameRu}»
                </span>
                <span className="metric-mono text-[10px] text-frost-mist">
                  КД/КЖ готовы
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-timber-cream/85">{bestMatch.reasonRu}</p>
              <button
                type="button"
                onClick={() => {
                  playWoodClickSound();
                  snapToCatalogProject(bestMatch.projectId);
                }}
                className="mt-2.5 w-full rounded-lg border border-cedar-amber/60 bg-cedar-amber px-3 py-1.5 text-xs font-medium text-taiga-twilight transition-colors hover:bg-cedar-amber-bright"
              >
                Примерить готовый проект «{bestMatch.nameRu}» на участок
              </button>
            </div>
          )}
        </section>

        <div className="glass-divider my-3.5" />

        {/* 3. Parametric Architecture Controls */}
        <section className="flex flex-col gap-3">
          <p className="eyebrow text-[10px]">Архитектура и габариты</p>

          {/* Floors + Target Area Slider */}
          <div className="grid grid-cols-2 gap-1.5">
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
                  className={`rounded-xl border py-1.5 text-xs font-medium transition-all ${
                    active
                      ? 'border-cedar-amber/60 bg-cedar-amber/18 text-timber-cream'
                      : 'border-timber-cream/10 bg-smoked-bark/55 text-frost-mist hover:text-timber-cream'
                  }`}
                >
                  {fl === 1 ? '1 этаж' : '2 этажа'}
                </button>
              );
            })}
          </div>

          <div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-frost-mist">Целевая площадь дома</span>
              <span className="metric-mono text-sm font-semibold text-cedar-amber-bright">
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
              className="mt-1.5 h-1.5 w-full cursor-pointer appearance-none rounded-full bg-timber-cream/15 accent-cedar-amber-bright"
            />
            <div className="metric-mono mt-1 flex justify-between text-[9px] text-frost-mist">
              <span>60 м²</span>
              <span>120 м²</span>
              <span>180 м²</span>
              <span>240 м²</span>
            </div>
          </div>

          {/* Bedrooms / Rooms Count */}
          <div>
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-frost-mist">Спальни / жилые комнаты</span>
              <span className="metric-mono text-timber-cream">{customParams.roomsCount} комн.</span>
            </div>
            <div className="mt-1.5 grid grid-cols-4 gap-1.5">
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
                    className={`metric-mono rounded-lg border py-1.5 text-xs transition-all ${
                      active
                        ? 'border-cedar-amber/60 bg-cedar-amber/18 font-semibold text-cedar-amber-bright'
                        : 'border-timber-cream/10 bg-smoked-bark/55 text-frost-mist hover:text-timber-cream'
                    }`}
                  >
                    {cnt}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Signature Architectural Toggles */}
          <div>
            <span className="text-[11px] text-frost-mist">Знаковые опции планировки</span>
            <div className="mt-1.5 grid grid-cols-3 gap-1.5">
              <button
                type="button"
                aria-pressed={customParams.includeTerrace}
                onClick={() => {
                  playWoodClickSound();
                  updateCustomParams({ includeTerrace: !customParams.includeTerrace });
                }}
                className={`rounded-xl border px-2 py-2 text-center text-[11px] transition-all ${
                  customParams.includeTerrace
                    ? 'border-cedar-amber/60 bg-cedar-amber/18 font-medium text-timber-cream'
                    : 'border-timber-cream/10 bg-smoked-bark/55 text-frost-mist hover:text-timber-cream'
                }`}
              >
                Терраса
              </button>

              <button
                type="button"
                aria-pressed={customParams.includeSauna}
                onClick={() => {
                  playWoodClickSound();
                  updateCustomParams({ includeSauna: !customParams.includeSauna });
                }}
                className={`rounded-xl border px-2 py-2 text-center text-[11px] transition-all ${
                  customParams.includeSauna
                    ? 'border-siberian-lichen/65 bg-siberian-lichen/22 font-medium text-[#C8E4CC]'
                    : 'border-timber-cream/10 bg-smoked-bark/55 text-frost-mist hover:text-timber-cream'
                }`}
              >
                Встроенная парная
              </button>

              <button
                type="button"
                disabled={customParams.floors === 1}
                aria-pressed={customParams.floors === 2 && customParams.includeSecondLight}
                onClick={() => {
                  playWoodClickSound();
                  updateCustomParams({
                    includeSecondLight: !customParams.includeSecondLight,
                  });
                }}
                title={
                  customParams.floors === 1
                    ? 'Доступно для двухэтажных домов'
                    : 'Двухсветный витражный зал'
                }
                className={`rounded-xl border px-2 py-2 text-center text-[11px] transition-all ${
                  customParams.floors === 1
                    ? 'cursor-not-allowed border-timber-cream/6 bg-smoked-bark/30 text-frost-mist/40'
                    : customParams.includeSecondLight
                      ? 'border-cedar-amber/60 bg-cedar-amber/18 font-medium text-timber-cream'
                      : 'border-timber-cream/10 bg-smoked-bark/55 text-frost-mist hover:text-timber-cream'
                }`}
              >
                Второй свет
              </button>
            </div>
          </div>

          {/* Foundation */}
          <div>
            <span className="text-[11px] text-frost-mist">Фундамент дома</span>
            <div className="mt-1.5 grid grid-cols-3 gap-1">
              {FOUNDATION_TYPE_LIST.map((fnd) => {
                const active = customParams.foundationType === fnd.id;
                return (
                  <button
                    key={fnd.id}
                    type="button"
                    onClick={() => {
                      playWoodClickSound();
                      updateCustomParams({ foundationType: fnd.id });
                    }}
                    className={`rounded-lg border px-2 py-1.5 text-center transition-all ${
                      active
                        ? 'border-cedar-amber/55 bg-cedar-amber/16 text-timber-cream'
                        : 'border-timber-cream/10 bg-smoked-bark/55 text-frost-mist hover:text-timber-cream'
                    }`}
                  >
                    <div className="text-[11px] font-medium leading-tight">{fnd.shortLabelRu}</div>
                    <div className="metric-mono mt-0.5 text-[9px] text-frost-mist">
                      {fnd.priceDeltaPerM2Rub === 0
                        ? 'В базе'
                        : `+${formatRub(fnd.priceDeltaPerM2Rub)}/м²`}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Roof Style */}
          <div>
            <span className="text-[11px] text-frost-mist">Силуэт крыши</span>
            <div className="mt-1.5 grid grid-cols-3 gap-1">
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
                    className={`rounded-lg border py-1.5 text-[11px] font-medium transition-all ${
                      active
                        ? 'border-cedar-amber/55 bg-cedar-amber/16 text-timber-cream'
                        : 'border-timber-cream/10 bg-smoked-bark/55 text-frost-mist hover:text-timber-cream'
                    }`}
                  >
                    {ROOF_STYLE_LABELS_RU[style]}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        <div className="glass-divider my-4" />

        {/* 4. Wall System Technology + Thermal X-Ray */}
        <section>
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="eyebrow text-[10px]">Стеновая система (6 вариантов)</p>
            <span className="metric-mono text-[10px] text-frost-mist">
              {formatDecimalRu(blueprint.specs.warmAreaM2 ?? blueprint.specs.totalAreaM2, 0)} м²
            </span>
          </div>

          <WallSystemSelector
            compact
            value={customParams.wallSystem}
            onChange={(wallSystem) => updateCustomParams({ wallSystem })}
          />

          <button
            type="button"
            onClick={() => {
              playDraftingTickSound();
              toggleThermalXray();
            }}
            className="mt-2.5 flex w-full items-center justify-center gap-1.5 rounded-xl border border-cedar-amber/45 bg-cedar-amber/14 px-3 py-2 text-xs font-medium text-cedar-amber-bright transition-colors hover:border-cedar-amber-bright hover:bg-cedar-amber/22"
          >
            <Flame strokeWidth={1.5} className="h-3.5 w-3.5" />
            <span>Тепловизор -28°C / +23°C · Разрез стены</span>
          </button>
        </section>

        <div className="glass-divider my-4" />

        {/* 5. Colorways & Roof Cladding */}
        <section>
          <p className="eyebrow mb-2.5 text-[10px]">Палитра фасада, кровли и доборов</p>
          <ColorFinishControls
            facadeColor={customParams.facadeColor}
            roofColor={customParams.roofColor}
            trimColor={customParams.trimColor}
            roofMaterial={customParams.roofMaterial}
            onFacadeColorChange={(facadeColor) => updateCustomParams({ facadeColor })}
            onRoofColorChange={(roofColor) => updateCustomParams({ roofColor })}
            onTrimColorChange={(trimColor) => updateCustomParams({ trimColor })}
            onRoofMaterialChange={(roofMaterial) => updateCustomParams({ roofMaterial })}
          />
        </section>
      </div>
    </motion.aside>
  );
}
