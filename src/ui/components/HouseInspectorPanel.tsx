import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ChevronDown, ChevronUp } from 'lucide-react';
import { motion } from 'motion/react';
import type { MilestoneStageIndex, WallSystemId } from '@/contracts';
import { getCatalogBlueprint } from '@/domain/blueprints';
import { WALL_SYSTEMS, WALL_SYSTEM_LIST } from '@/domain/materials';
import { compareWallTechnologies, estimateHouseCost, formatRub } from '@/domain/pricing';
import { playDraftingTickSound, playWoodClickSound } from '@/engine/audio';
import { useSceneStore } from '@/store';
import { useScrollBottomFade } from '../hooks/useScrollBottomFade';
import { STAGE_TRACK_STEPS, captureWebglCanvasSnapshot } from '../utils/captureSnapshot';
import {
  formatDecimalRu,
  formatShrinkageRu,
  formatSignedRub,
} from '../utils/formatters';
import {
  ColorFinishControls,
  FloorRoomExplication,
  MobileConstructionStages,
  WallSystemSelector,
} from './MaterialPaletteControls';

function pickDefaultComparisonTarget(current: WallSystemId): WallSystemId {
  if (current !== 'siberian_cedar_200') {
    return 'siberian_cedar_200';
  }
  return 'clt_thermo_220';
}

function formatBedroomsRu(count: number): string {
  if (count === 1) return '1\u00A0спальня';
  if (count >= 2 && count <= 4) return `${count}\u00A0спальни`;
  return `${count}\u00A0спален`;
}

export function HouseInspectorPanel() {
  const mode = useSceneStore((s) => s.mode);
  const selectedHouseId = useSceneStore((s) => s.selectedHouseId);
  const activeFloorView = useSceneStore((s) => s.activeFloorView);
  const hoveredRoom = useSceneStore((s) => s.hoveredRoom);
  const houseConfigs = useSceneStore((s) => s.houseConfigs);
  const compareWallSystem = useSceneStore((s) => s.compareWallSystem);
  const activeMilestoneStage = useSceneStore((s) => s.activeMilestoneStage);

  const enterStreetOverview = useSceneStore((s) => s.enterStreetOverview);
  const selectShowcaseHouse = useSceneStore((s) => s.selectShowcaseHouse);
  const openFloorplan = useSceneStore((s) => s.openFloorplan);
  const setFloorLevel = useSceneStore((s) => s.setFloorLevel);
  const enterPovPortal = useSceneStore((s) => s.enterPovPortal);
  const setHoveredRoom = useSceneStore((s) => s.setHoveredRoom);

  const setHouseWallSystem = useSceneStore((s) => s.setHouseWallSystem);
  const setHouseFacadeColor = useSceneStore((s) => s.setHouseFacadeColor);
  const setHouseRoofColor = useSceneStore((s) => s.setHouseRoofColor);
  const setHouseTrimColor = useSceneStore((s) => s.setHouseTrimColor);
  const setHouseRoofMaterial = useSceneStore((s) => s.setHouseRoofMaterial);
  const setHouseFoundationType = useSceneStore((s) => s.setHouseFoundationType);
  const resetHouseConfig = useSceneStore((s) => s.resetHouseConfig);

  const toggleThermalXray = useSceneStore((s) => s.toggleThermalXray);
  const setCompareWallSystem = useSceneStore((s) => s.setCompareWallSystem);
  const setActiveMilestoneStage = useSceneStore((s) => s.setActiveMilestoneStage);
  const setCapturedSnapshotDataUrl = useSceneStore((s) => s.setCapturedSnapshotDataUrl);
  const setPassportModalOpen = useSceneStore((s) => s.setPassportModalOpen);

  // Mobile 2-State Bottom Sheet: false = Compact Peek (~164px), true = Expanded (max-h-[60vh])
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const touchStartYRef = useRef<number | null>(null);

  const houseId = selectedHouseId ?? 'acacia';
  const blueprint = getCatalogBlueprint(houseId);
  const config = houseConfigs[houseId];

  // Reset mobile bottom sheet to Compact Peek state whenever user switches houses
  useEffect(() => {
    setMobileExpanded(false);
  }, [houseId]);

  const isFloorplan = mode === 'HOUSE_FLOORPLAN_F1' || mode === 'HOUSE_FLOORPLAN_F2';

  const pricing = useMemo(
    () => estimateHouseCost(blueprint, config, activeMilestoneStage),
    [blueprint, config, activeMilestoneStage],
  );

  const effectiveCompareTarget =
    compareWallSystem && compareWallSystem !== config.wallSystem
      ? compareWallSystem
      : compareWallSystem
        ? pickDefaultComparisonTarget(config.wallSystem)
        : null;

  const comparisonDelta = effectiveCompareTarget
    ? compareWallTechnologies(blueprint, config, effectiveCompareTarget)
    : null;

  const baseWallSpec = WALL_SYSTEMS[config.wallSystem];
  const comparedWallSpec = effectiveCompareTarget ? WALL_SYSTEMS[effectiveCompareTarget] : null;

  const { scrollRef, showBottomFade } = useScrollBottomFade<HTMLDivElement>(
    `${houseId}-${mode}-${Boolean(effectiveCompareTarget)}-${mobileExpanded}`,
  );

  const handleOpenPassport = useCallback(() => {
    playWoodClickSound();
    const snapshot = captureWebglCanvasSnapshot();
    setCapturedSnapshotDataUrl(snapshot);
    setPassportModalOpen(true);
  }, [setCapturedSnapshotDataUrl, setPassportModalOpen]);

  const handleStageSelect = useCallback(
    (stage: MilestoneStageIndex) => {
      playWoodClickSound();
      setActiveMilestoneStage(stage);
    },
    [setActiveMilestoneStage],
  );

  const activeStageMeta = STAGE_TRACK_STEPS[activeMilestoneStage];

  return (
    <motion.aside
      data-print="hide"
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 14 }}
      transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
      aria-label={`Архитектурный лист: ${blueprint.nameRu}`}
      className={`no-print arch-sheet pointer-events-auto fixed inset-x-2.5 bottom-2.5 z-30 flex flex-col overflow-hidden transition-[max-height] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] lg:inset-x-auto lg:bottom-4 lg:right-4 lg:top-[64px] lg:z-20 lg:w-[356px] ${
        mobileExpanded ? 'max-h-[60vh] lg:max-h-none' : 'max-h-[210px] lg:max-h-none'
      }`}
    >
      {/* =====================================================================
          MOBILE & TABLET (< 1024px): 2-State Bottom Sheet Header & Peek Card
         ===================================================================== */}
      <div
        className="shrink-0 lg:hidden"
        onTouchStart={(e) => {
          touchStartYRef.current = e.touches[0]?.clientY ?? null;
        }}
        onTouchEnd={(e) => {
          const startY = touchStartYRef.current;
          const endY = e.changedTouches[0]?.clientY;
          touchStartYRef.current = null;
          if (startY === null || endY === undefined) {
            return;
          }
          const dy = endY - startY;
          if (dy < -24 && !mobileExpanded) {
            playDraftingTickSound();
            setMobileExpanded(true);
          } else if (dy > 24 && mobileExpanded) {
            playDraftingTickSound();
            setMobileExpanded(false);
          }
        }}
      >
        {/* Drag Handle Pill */}
        <button
          type="button"
          onClick={() => {
            playDraftingTickSound();
            setMobileExpanded((prev) => !prev);
          }}
          aria-expanded={mobileExpanded}
          aria-label={
            mobileExpanded
              ? 'Свернуть панель настроек к 3D-дому'
              : 'Развернуть настройку стен и отделки'
          }
          className="flex w-full items-center justify-center pb-1 pt-2"
        >
          <span className="h-1 w-9 rounded-full bg-white/24 transition-colors hover:bg-white/40" />
        </button>

        {!mobileExpanded ? (
          /* COMPACT PEEK STATE (~164px total): leaves top 68%–72% of screen open for 3D */
          <div className="px-3.5 pb-3 pt-0.5">
            {/* Row 1: Back + House Title & Area + Inline Фасад | Планировка (1/2 эт) */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-baseline gap-2">
                <button
                  type="button"
                  onClick={() => {
                    playDraftingTickSound();
                    enterStreetOverview();
                  }}
                  aria-label="Вернуться к улице"
                  className="flex h-6 w-6 shrink-0 items-center justify-center self-center rounded border border-white/10 bg-white/[0.03] text-[#8C939B] active:bg-white/[0.08]"
                >
                  <ArrowLeft strokeWidth={1.6} className="h-3.5 w-3.5" />
                </button>
                <h2 className="display-title truncate text-[22px]">{blueprint.nameRu}</h2>
                <span className="metric-mono shrink-0 whitespace-nowrap text-[12px] text-[#8C939B]">
                  {blueprint.specs.totalAreaM2}&nbsp;м²
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <div
                  role="group"
                  aria-label="Режим отображения"
                  className="flex items-center rounded-md border border-white/[0.08] bg-white/[0.03] p-0.5 text-[11px]"
                >
                  <button
                    type="button"
                    onClick={() => {
                      playDraftingTickSound();
                      selectShowcaseHouse(houseId);
                    }}
                    className={`rounded-[4px] px-2 py-1 transition-colors ${
                      !isFloorplan
                        ? 'bg-white/[0.12] font-medium text-[#EFECE6]'
                        : 'text-[#8C939B]'
                    }`}
                  >
                    Фасад
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      playDraftingTickSound();
                      openFloorplan(houseId);
                    }}
                    className={`rounded-[4px] px-2 py-1 transition-colors ${
                      isFloorplan
                        ? 'bg-white/[0.12] font-medium text-[#EFECE6]'
                        : 'text-[#8C939B]'
                    }`}
                  >
                    План
                  </button>
                </div>

                {isFloorplan && blueprint.specs.floors === 2 && (
                  <div
                    role="group"
                    aria-label="Этаж планировки"
                    className="flex items-center rounded-md border border-white/[0.08] bg-white/[0.03] p-0.5 text-[10.5px]"
                  >
                    {([1, 2] as const).map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => {
                          playDraftingTickSound();
                          setFloorLevel(lvl);
                        }}
                        className={`metric-mono rounded-[4px] px-1.5 py-1 transition-colors ${
                          activeFloorView === lvl
                            ? 'bg-[#C4935F]/25 font-medium text-[#EFECE6]'
                            : 'text-[#8C939B]'
                        }`}
                      >
                        {lvl}эт
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Row 2: Live Price + Паспорт PDF */}
            <div className="mt-2.5 flex items-center justify-between gap-2 border-t border-white/[0.07] pt-2">
              <div className="min-w-0">
                <div className="metric-mono text-[17px] font-medium leading-none text-[#EFECE6]">
                  {formatRub(pricing.activeStageTotalRub)}
                </div>
                <div className="metric-mono mt-1 truncate text-[10.5px] leading-none text-[#8C939B]">
                  {activeStageMeta.roman}&nbsp;{activeStageMeta.labelRu} ·{' '}
                  {formatRub(pricing.pricePerM2Rub)}/м²
                </div>
              </div>

              <button
                type="button"
                onClick={handleOpenPassport}
                className="btn-primary-bronze shrink-0 whitespace-nowrap px-3 py-1.5 text-[11.5px]"
              >
                Паспорт PDF
              </button>
            </div>

            {/* Row 3: Expand Configurator Action */}
            <button
              type="button"
              onClick={() => {
                playDraftingTickSound();
                setMobileExpanded(true);
              }}
              className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-md border border-white/[0.09] bg-white/[0.04] py-1.5 text-[11.5px] font-medium text-[#EFECE6] transition-colors active:bg-white/[0.09]"
            >
              <span>Настроить стены и отделку</span>
              <ChevronUp strokeWidth={1.6} className="h-3.5 w-3.5 text-[#C4935F]" />
            </button>
          </div>
        ) : (
          /* EXPANDED MOBILE HEADER: Clear Свернуть к 3D-дому ↓ button */
          <div className="flex items-center justify-between gap-2 border-b border-white/[0.08] px-4 pb-2.5 pt-0.5">
            <div className="flex min-w-0 items-baseline gap-2">
              <button
                type="button"
                onClick={() => {
                  playDraftingTickSound();
                  enterStreetOverview();
                }}
                className="shrink-0 text-[11.5px] text-[#8C939B] hover:text-[#EFECE6]"
              >
                ← К улице
              </button>
              <span aria-hidden="true" className="text-white/20">
                ·
              </span>
              <span className="font-serif truncate text-[19px] font-medium text-[#EFECE6]">
                {blueprint.nameRu}
              </span>
              <span className="metric-mono shrink-0 text-[11px] text-[#8C939B]">
                {blueprint.specs.totalAreaM2}&nbsp;м²
              </span>
            </div>

            <button
              type="button"
              onClick={() => {
                playDraftingTickSound();
                setMobileExpanded(false);
              }}
              className="flex shrink-0 items-center gap-1 rounded-md border border-white/14 bg-white/[0.06] px-2.5 py-1 text-[11.5px] font-medium text-[#EFECE6] active:bg-white/[0.12]"
            >
              <span>Свернуть к 3D-дому</span>
              <ChevronDown strokeWidth={1.6} className="h-3.5 w-3.5 text-[#C4935F]" />
            </button>
          </div>
        )}
      </div>

      {/* =====================================================================
          DESKTOP (>= 1024px): Architectural Project Masthead
         ===================================================================== */}
      <div className="hidden shrink-0 border-b border-white/[0.08] p-5 pb-4 lg:block">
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

          {blueprint.sourceUrl && (
            <a
              href={blueprint.sourceUrl}
              target="_blank"
              rel="noreferrer"
              className="text-[11.5px] text-[#8C939B] transition-colors hover:text-[#EFECE6]"
              title="Страница проекта в каталоге iskoni.ru"
            >
              iskoni.ru ↗
            </a>
          )}
        </div>

        <h2 className="display-title mt-2.5 text-[30px]">{blueprint.nameRu}</h2>

        {/* Single Clean Inline Meta Line with Non-Breaking Metric Units (Zero Orphans) */}
        <p className="mt-1.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12px] text-[#8C939B]">
          <span className="whitespace-nowrap">{blueprint.specs.totalAreaM2}&nbsp;м²</span>
          <span aria-hidden="true" className="text-white/25">
            ·
          </span>
          <span className="whitespace-nowrap">{blueprint.specs.dimensionsLabelRu}</span>
          <span aria-hidden="true" className="text-white/25">
            ·
          </span>
          <span className="whitespace-nowrap">
            {blueprint.specs.floors}&nbsp;{blueprint.specs.floors === 1 ? 'этаж' : 'этажа'}
          </span>
          <span aria-hidden="true" className="text-white/25">
            ·
          </span>
          <span className="whitespace-nowrap">{formatBedroomsRu(blueprint.specs.bedrooms)}</span>
        </p>
      </div>

      {/* =====================================================================
          SCROLLABLE ARCHITECTURAL BODY (Desktop always + Mobile when Expanded)
         ===================================================================== */}
      <div
        className={`relative min-h-0 flex-1 flex-col ${
          mobileExpanded ? 'flex' : 'hidden lg:flex'
        }`}
      >
        <div
          ref={scrollRef}
          className="scrollbar-architectural flex-1 space-y-5 overflow-y-auto p-4 pb-8 lg:p-5 lg:pb-9"
        >
          {/* 1. View, Floorplan & Eye-Level Viewpoints */}
          <section>
            <p className="section-label">Ракурс и планировка</p>

            <div className="mt-2 flex items-center gap-2">
              {/* Crisp 2-Tab Segmented Control: Фасад | Планировка */}
              <div
                role="group"
                aria-label="Режим отображения"
                className="grid flex-1 grid-cols-2 gap-0.5 rounded-md border border-white/[0.08] bg-white/[0.03] p-0.5"
              >
                <button
                  type="button"
                  onClick={() => {
                    playDraftingTickSound();
                    selectShowcaseHouse(houseId);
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
                    playDraftingTickSound();
                    openFloorplan(houseId);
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

              {/* Inline 1 этаж / 2 этаж Toggle right beside View Switcher on 2-Story Houses */}
              {isFloorplan && blueprint.specs.floors === 2 && (
                <div
                  role="group"
                  aria-label="Этаж планировки"
                  className="grid shrink-0 grid-cols-2 gap-0.5 rounded-md border border-white/[0.08] bg-white/[0.03] p-0.5"
                >
                  {([1, 2] as const).map((lvl) => {
                    const active = activeFloorView === lvl;
                    return (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => {
                          playDraftingTickSound();
                          setFloorLevel(lvl);
                        }}
                        className={`whitespace-nowrap rounded-[5px] px-2.5 py-1.5 text-[11.5px] transition-colors ${
                          active
                            ? 'bg-white/[0.11] font-medium text-[#EFECE6]'
                            : 'text-[#8C939B] hover:text-[#EFECE6]'
                        }`}
                      >
                        {lvl}&nbsp;этаж
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {isFloorplan && (
              <FloorRoomExplication
                blueprint={blueprint}
                activeFloor={blueprint.specs.floors === 1 ? 1 : activeFloorView}
                hoveredRoom={hoveredRoom}
                onHoverRoom={setHoveredRoom}
              />
            )}

            {/* Discreet Horizontal Camera Viewpoints Row (1,65 м) */}
            {blueprint.povPortals.length > 0 && (
              <div className="mt-3 flex flex-wrap items-baseline gap-x-2 gap-y-1 text-[12px]">
                <span className="text-[#8C939B]">Вид:</span>
                {blueprint.povPortals.map((portal, index) => (
                  <Fragment key={portal.id}>
                    {index > 0 && <span className="text-white/25">·</span>}
                    <button
                      type="button"
                      onClick={() => {
                        playDraftingTickSound();
                        enterPovPortal(portal.id, portal.floor);
                      }}
                      title={`${portal.subtitleRu} (уровень взгляда 1,65 м)`}
                      className="whitespace-nowrap text-[#EFECE6]/85 underline decoration-white/20 underline-offset-4 transition-colors hover:text-[#EFECE6] hover:decoration-[#EFECE6]"
                    >
                      {portal.labelRu}
                    </button>
                  </Fragment>
                ))}
              </div>
            )}
          </section>

          {/* 2. 6-Wall System Selector + Thermal Section + Comparison Table */}
          <section>
            <p className="section-label mb-2">Конструкция стен</p>

            <WallSystemSelector
              value={config.wallSystem}
              onChange={(wallId) => {
                setHouseWallSystem(houseId, wallId);
                if (compareWallSystem === wallId) {
                  setCompareWallSystem(pickDefaultComparisonTarget(wallId));
                }
              }}
            />

            {/* Two Understated Utility Links Side-by-Side (Zero Orphan Wrap on °C) */}
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-[12px]">
              <button
                type="button"
                onClick={() => {
                  playDraftingTickSound();
                  toggleThermalXray();
                }}
                className="whitespace-nowrap text-[#8C939B] underline decoration-white/20 underline-offset-4 transition-colors hover:text-[#EFECE6] hover:decoration-[#EFECE6]"
              >
                <span>Тепловой разрез (−28&nbsp;°C)</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  playDraftingTickSound();
                  setCompareWallSystem(
                    effectiveCompareTarget
                      ? null
                      : pickDefaultComparisonTarget(config.wallSystem),
                  );
                }}
                aria-pressed={Boolean(effectiveCompareTarget)}
                className={`whitespace-nowrap underline underline-offset-4 transition-colors ${
                  effectiveCompareTarget
                    ? 'font-medium text-[#EFECE6] decoration-[#C4935F]'
                    : 'text-[#8C939B] decoration-white/20 hover:text-[#EFECE6] hover:decoration-[#EFECE6]'
                }`}
              >
                <span>Сравнить со стеной</span>
              </button>
            </div>

            {/* Clean Compact Hairline Comparison Table */}
            {comparisonDelta && comparedWallSpec && effectiveCompareTarget && (
              <div className="mt-3.5 border-t border-white/[0.08] pt-3">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px]">
                  <span className="text-[#8C939B]">Сравнить с:</span>
                  {WALL_SYSTEM_LIST.filter((w) => w.id !== config.wallSystem).map((candidate) => {
                    const isTarget = candidate.id === effectiveCompareTarget;
                    return (
                      <button
                        key={candidate.id}
                        type="button"
                        onClick={() => {
                          playDraftingTickSound();
                          setCompareWallSystem(candidate.id);
                        }}
                        className={`whitespace-nowrap transition-colors ${
                          isTarget
                            ? 'font-medium text-[#EFECE6] underline decoration-[#C4935F] underline-offset-4'
                            : 'text-[#8C939B] hover:text-[#EFECE6]'
                        }`}
                      >
                        {candidate.shortLabelRu}
                      </button>
                    );
                  })}
                </div>

                <div className="mt-2.5 divide-y divide-white/[0.06] border-y border-white/[0.08] text-[11.5px]">
                  <div className="flex items-baseline justify-between py-1.5">
                    <span className="text-[#8C939B]">Сопротивление R</span>
                    <span className="metric-mono whitespace-nowrap text-[#EFECE6]">
                      {formatDecimalRu(baseWallSpec.thermalResistanceR, 1)} →{' '}
                      {formatDecimalRu(comparedWallSpec.thermalResistanceR, 1)}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between py-1.5">
                    <span className="text-[#8C939B]">Расчётная усадка</span>
                    <span className="metric-mono whitespace-nowrap text-[#EFECE6]">
                      {formatShrinkageRu(baseWallSpec.shrinkagePercent)} →{' '}
                      {formatShrinkageRu(comparedWallSpec.shrinkagePercent)}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between py-1.5">
                    <span className="text-[#8C939B]">Разница бюджета</span>
                    <span className="metric-mono whitespace-nowrap text-[#EFECE6]">
                      {formatSignedRub(comparisonDelta.priceDeltaRub)}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between py-1.5">
                    <span className="text-[#8C939B]">Платёж по ипотеке 6%</span>
                    <span className="metric-mono whitespace-nowrap text-[#EFECE6]">
                      {formatSignedRub(comparisonDelta.monthlyMortgageDeltaRub)}/мес
                    </span>
                  </div>
                </div>

                <div className="mt-2 flex justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      playWoodClickSound();
                      setHouseWallSystem(houseId, effectiveCompareTarget);
                      setCompareWallSystem(baseWallSpec.id);
                    }}
                    className="whitespace-nowrap text-[11.5px] text-[#C4935F] transition-colors hover:text-[#EFECE6]"
                  >
                    Выбрать {comparedWallSpec.shortLabelRu} →
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* 3. Finishes, Roof & Foundation */}
          <section>
            <div className="mb-3 flex items-baseline justify-between">
              <p className="section-label">Отделка и кровля</p>
              <button
                type="button"
                onClick={() => {
                  playDraftingTickSound();
                  resetHouseConfig(houseId);
                }}
                className="text-[11.5px] text-[#8C939B] transition-colors hover:text-[#EFECE6]"
              >
                Сбросить
              </button>
            </div>

            <ColorFinishControls
              facadeColor={config.facadeColor}
              roofColor={config.roofColor}
              trimColor={config.trimColor}
              roofMaterial={config.roofMaterial}
              foundationType={config.foundationType}
              onFacadeColorChange={(id) => setHouseFacadeColor(houseId, id)}
              onRoofColorChange={(id) => setHouseRoofColor(houseId, id)}
              onTrimColorChange={(id) => setHouseTrimColor(houseId, id)}
              onRoofMaterialChange={(id) => setHouseRoofMaterial(houseId, id)}
              onFoundationTypeChange={(id) => setHouseFoundationType(houseId, id)}
            />
          </section>

          {/* 4. Mobile-only Construction Milestones & BOM Schedule */}
          <MobileConstructionStages
            pricing={pricing}
            activeMilestoneStage={activeMilestoneStage}
            onSelectStage={handleStageSelect}
          />
        </div>

        {/* Subtle Bottom Scroll-Fade Indicator so swatches never look sliced in half */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-0 bottom-0 h-9 bg-gradient-to-t from-[#0E1115] via-[#0E1115]/72 to-transparent transition-opacity duration-200 ${
            showBottomFade ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <span className="absolute bottom-1.5 left-1/2 h-[1.5px] w-7 -translate-x-1/2 rounded-full bg-white/18" />
        </div>
      </div>

      {/* Expanded Mobile Sticky Price & Passport Footer (< 1024px) */}
      {mobileExpanded && (
        <div className="flex shrink-0 items-center justify-between gap-3 border-t border-white/[0.08] bg-[#0E1115]/92 px-4 py-2.5 lg:hidden">
          <div>
            <div className="metric-mono text-[16px] font-medium leading-none text-[#EFECE6]">
              {formatRub(pricing.activeStageTotalRub)}
            </div>
            <div className="metric-mono mt-1 text-[10.5px] leading-none text-[#8C939B]">
              {activeStageMeta.roman}&nbsp;{activeStageMeta.labelRu} · от{' '}
              {formatRub(pricing.monthlyMortgageEstimateRub)}/мес
            </div>
          </div>

          <button
            type="button"
            onClick={handleOpenPassport}
            className="btn-primary-bronze shrink-0 whitespace-nowrap px-3.5 py-2 text-[11.5px]"
          >
            Паспорт PDF
          </button>
        </div>
      )}
    </motion.aside>
  );
}
