import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { motion } from 'motion/react';
import type { MilestoneStageIndex, WallSystemId } from '@/contracts';
import { getCatalogBlueprint } from '@/domain/blueprints';
import { WALL_SYSTEMS, WALL_SYSTEM_LIST } from '@/domain/materials';
import { compareWallTechnologies, estimateHouseCost } from '@/domain/pricing';
import { playDraftingTickSound, playWoodClickSound } from '@/engine/audio';
import { useSceneStore } from '@/store';
import { useScrollBottomFade } from '../hooks/useScrollBottomFade';
import { STAGE_TRACK_STEPS, captureWebglCanvasSnapshot } from '../utils/captureSnapshot';
import {
  formatDecimalRu,
  formatDimensionsNbsp,
  formatRubNbsp,
  formatShrinkageRu,
  formatSignedRub,
} from '../utils/formatters';
import {
  ColorFinishControls,
  FloorRoomExplication,
  MobileConstructionStages,
  WallSystemSelector,
} from './MaterialPaletteControls';

type MobileInspectorTab = 'materials' | 'plan' | 'estimate';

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

  // Mobile 2-State Bottom Sheet: false = Compact Peek, true = Expanded Tabbed Sheet
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobileInspectorTab>('materials');
  const touchStartYRef = useRef<number | null>(null);

  const houseId = selectedHouseId ?? 'acacia';
  const blueprint = getCatalogBlueprint(houseId);
  const config = houseConfigs[houseId];

  // Reset mobile bottom sheet to Compact Peek state whenever user switches houses
  useEffect(() => {
    setMobileExpanded(false);
    setMobileTab('materials');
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
    `${houseId}-${mode}-${Boolean(effectiveCompareTarget)}-${mobileExpanded}-${mobileTab}`,
  );

  const openMobileTab = useCallback(
    (tab: MobileInspectorTab) => {
      playDraftingTickSound();
      setMobileTab(tab);
      setMobileExpanded(true);
      requestAnimationFrame(() => {
        scrollRef.current?.scrollTo({ top: 0 });
      });
    },
    [scrollRef],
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
  const currentFloorLevel = blueprint.specs.floors === 1 ? 1 : activeFloorView;
  const activeFloorRoomCount =
    (blueprint.floors.find((f) => f.level === currentFloorLevel) ?? blueprint.floors[0])?.rooms
      .length ?? 0;

  return (
    <motion.aside
      data-print="hide"
      data-expanded={mobileExpanded ? 'true' : 'false'}
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 14 }}
      transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
      aria-label={`Архитектурный лист: ${blueprint.nameRu}`}
      className={`no-print arch-sheet arch-landscape-inspector pointer-events-auto fixed inset-x-2 bottom-2 z-30 flex flex-col overflow-hidden transition-[max-height] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] lg:inset-x-auto lg:bottom-4 lg:right-4 lg:top-[64px] lg:z-20 lg:w-[356px] ${
        mobileExpanded ? 'max-h-[56dvh] lg:max-h-none' : 'max-h-[252px] lg:max-h-none'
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
              : 'Развернуть настройку стен, планировки и сметы'
          }
          className="flex w-full items-center justify-center pb-1 pt-2"
        >
          <span className="h-1 w-9 rounded-full bg-white/24 transition-colors hover:bg-white/40" />
        </button>

        {!mobileExpanded ? (
          /* COMPACT PEEK STATE: clean hierarchy, dedicated floor bar in План, instant Смета */
          <div className="px-3 pb-2.5 pt-0.5 min-[360px]:px-3.5 min-[360px]:pb-3">
            {/* Row 1: House Title & Area + Comfortable 36px Фасад | План */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-baseline gap-2">
                <h2 className="display-title truncate text-[21px] min-[360px]:text-[23px]">
                  {blueprint.nameRu}
                </h2>
                <span className="metric-mono shrink-0 whitespace-nowrap text-[11.5px] text-[#8C939B] min-[360px]:text-[12px]">
                  {blueprint.specs.totalAreaM2}&nbsp;м²
                </span>
              </div>

              <div
                role="group"
                aria-label="Режим отображения"
                className="flex h-9 shrink-0 items-center rounded-md border border-white/[0.09] bg-white/[0.03] p-0.5 text-[11.5px]"
              >
                <button
                  type="button"
                  onClick={() => {
                    playDraftingTickSound();
                    selectShowcaseHouse(houseId);
                  }}
                  className={`flex h-full items-center rounded-[5px] px-2.5 transition-colors min-[360px]:px-3 ${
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
                  className={`flex h-full items-center rounded-[5px] px-2.5 transition-colors min-[360px]:px-3 ${
                    isFloorplan
                      ? 'bg-white/[0.12] font-medium text-[#EFECE6]'
                      : 'text-[#8C939B]'
                  }`}
                >
                  План
                </button>
              </div>
            </div>

            {/* Dedicated Floor Selector Bar when Dollhouse Floorplan is active (zero crowding!) */}
            {isFloorplan && (
              <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-white/[0.07] bg-white/[0.025] p-1 pl-2.5">
                {blueprint.specs.floors === 2 ? (
                  <div
                    role="group"
                    aria-label="Этаж планировки"
                    className="flex items-center gap-1"
                  >
                    {([1, 2] as const).map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => {
                          playDraftingTickSound();
                          setFloorLevel(lvl);
                        }}
                        className={`flex h-7.5 items-center whitespace-nowrap rounded-[5px] px-2.5 text-[11.5px] transition-colors ${
                          activeFloorView === lvl
                            ? 'bg-[#C4935F]/22 font-medium text-[#EFECE6] ring-1 ring-[#C4935F]/45'
                            : 'text-[#8C939B] active:bg-white/[0.06]'
                        }`}
                      >
                        {lvl}&nbsp;этаж
                      </button>
                    ))}
                  </div>
                ) : (
                  <span className="text-[11.5px] text-[#8C939B]">
                    План 1&nbsp;этажа&nbsp;·&nbsp;{activeFloorRoomCount}&nbsp;пом.
                  </span>
                )}

                <button
                  type="button"
                  onClick={() => openMobileTab('plan')}
                  className="flex h-7.5 shrink-0 items-center gap-1 rounded-[5px] px-2 text-[11.5px] font-medium text-[#C4935F] transition-colors active:bg-white/[0.06]"
                >
                  <span>Комнаты&nbsp;({activeFloorRoomCount})</span>
                  <ChevronUp strokeWidth={1.6} className="h-3 w-3" />
                </button>
              </div>
            )}

            {/* Row 2: Live Non-Breaking Price + Паспорт PDF (36px height) */}
            <div className="mt-2 flex items-center justify-between gap-2 border-t border-white/[0.07] pt-2">
              <div className="min-w-0">
                <div className="metric-mono whitespace-nowrap text-[16.5px] font-medium leading-none text-[#EFECE6] min-[360px]:text-[17.5px]">
                  {formatRubNbsp(pricing.activeStageTotalRub)}
                </div>
                <div className="metric-mono mt-1 truncate text-[10.5px] leading-none text-[#8C939B]">
                  {activeStageMeta.roman}&nbsp;{activeStageMeta.labelRu}&nbsp;·&nbsp;
                  {formatRubNbsp(pricing.pricePerM2Rub)}/м²
                </div>
              </div>

              <button
                type="button"
                onClick={handleOpenPassport}
                className="btn-primary-bronze flex h-9 shrink-0 items-center whitespace-nowrap px-3 text-[11.5px] min-[360px]:px-3.5"
              >
                Паспорт PDF
              </button>
            </div>

            {/* Row 3: Two Clear 36px Sheet Actions (Стены и отделка + Смета) */}
            <div className="mt-2 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => openMobileTab('materials')}
                className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-md border border-white/[0.09] bg-white/[0.04] px-2.5 text-[11.5px] font-medium text-[#EFECE6] transition-colors active:bg-white/[0.09]"
              >
                <span className="truncate">Стены и отделка</span>
                <ChevronUp strokeWidth={1.6} className="h-3.5 w-3.5 shrink-0 text-[#C4935F]" />
              </button>

              <button
                type="button"
                onClick={() => openMobileTab('estimate')}
                className="flex h-9 shrink-0 items-center justify-center gap-1 rounded-md border border-white/[0.09] bg-white/[0.03] px-3 text-[11.5px] text-[#EFECE6]/90 transition-colors active:bg-white/[0.09]"
              >
                <span>Смета</span>
                <ChevronUp strokeWidth={1.6} className="h-3.5 w-3.5 shrink-0 text-[#8C939B]" />
              </button>
            </div>
          </div>
        ) : (
          /* EXPANDED MOBILE HEADER + 3-TAB BAR (Материалы | Планировка | Смета) */
          <div>
            <div className="flex items-center justify-between gap-1.5 px-3 pb-2 pt-0.5 min-[380px]:px-3.5">
              <div className="flex min-w-0 items-baseline gap-1.5">
                <span className="truncate font-serif text-[18.5px] font-medium text-[#EFECE6] min-[380px]:text-[19px]">
                  {blueprint.nameRu}
                </span>
                <span className="metric-mono shrink-0 whitespace-nowrap text-[11px] text-[#8C939B]">
                  {blueprint.specs.totalAreaM2}&nbsp;м²
                </span>
              </div>

              <div className="flex shrink-0 items-center gap-1 min-[380px]:gap-1.5">
                <div
                  role="group"
                  aria-label="Режим отображения"
                  className="flex h-8.5 items-center rounded-md border border-white/[0.08] bg-white/[0.03] p-0.5 text-[11px]"
                >
                  <button
                    type="button"
                    onClick={() => {
                      playDraftingTickSound();
                      selectShowcaseHouse(houseId);
                    }}
                    className={`flex h-full items-center rounded-[4px] px-1.5 transition-colors min-[380px]:px-2 ${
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
                    className={`flex h-full items-center rounded-[4px] px-1.5 transition-colors min-[380px]:px-2 ${
                      isFloorplan
                        ? 'bg-white/[0.12] font-medium text-[#EFECE6]'
                        : 'text-[#8C939B]'
                    }`}
                  >
                    План
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    playDraftingTickSound();
                    setMobileExpanded(false);
                  }}
                  className="flex h-8.5 shrink-0 items-center gap-1 rounded-md border border-white/14 bg-white/[0.06] px-2 text-[11.5px] font-medium text-[#EFECE6] active:bg-white/[0.12] min-[380px]:px-2.5"
                >
                  <span>Свернуть</span>
                  <ChevronDown strokeWidth={1.6} className="h-3.5 w-3.5 text-[#C4935F]" />
                </button>
              </div>
            </div>

            {/* Mobile Section Switcher Tabs */}
            <div
              role="tablist"
              aria-label="Разделы проекта"
              className="grid grid-cols-3 border-y border-white/[0.08] bg-white/[0.015] px-2"
            >
              {(
                [
                  { id: 'materials', label: 'Материалы' },
                  { id: 'plan', label: 'Планировка' },
                  { id: 'estimate', label: 'Смета' },
                ] as const
              ).map((tab) => {
                const active = mobileTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => openMobileTab(tab.id)}
                    className={`relative flex h-9 items-center justify-center text-[12px] transition-colors ${
                      active ? 'font-medium text-[#EFECE6]' : 'text-[#8C939B]'
                    }`}
                  >
                    <span>{tab.label}</span>
                    {active && (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-2.5 bottom-0 h-[1.5px] bg-[#C4935F]"
                      />
                    )}
                  </button>
                );
              })}
            </div>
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
          <span className="whitespace-nowrap">
            {formatDimensionsNbsp(blueprint.specs.dimensionsLabelRu)}
          </span>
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
          className="scrollbar-architectural flex-1 space-y-5 overflow-y-auto p-3.5 pb-7 min-[360px]:p-4 lg:p-5 lg:pb-9"
        >
          <section className={mobileTab === 'plan' ? 'block' : 'hidden lg:block'}>
            <p className="section-label hidden lg:block">Ракурс и планировка</p>

            {/* Desktop view + floor switcher (mobile already has Фасад | План in sheet header) */}
            <div className="mt-2 hidden flex-wrap items-center gap-2 lg:flex">
              <div
                role="group"
                aria-label="Режим отображения"
                className="grid min-w-[160px] flex-1 grid-cols-2 gap-0.5 rounded-md border border-white/[0.08] bg-white/[0.03] p-0.5"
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

            {/* Mobile non-duplicated floor selector for 2-story houses */}
            {blueprint.specs.floors === 2 && (
              <div className="mb-1 flex items-center justify-between gap-2 lg:hidden">
                <span className="section-label">Этаж плана</span>
                <div
                  role="group"
                  aria-label="Этаж планировки"
                  className="grid grid-cols-2 gap-0.5 rounded-md border border-white/[0.08] bg-white/[0.03] p-0.5"
                >
                  {([1, 2] as const).map((lvl) => {
                    const active = activeFloorView === lvl;
                    return (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => {
                          playDraftingTickSound();
                          if (!isFloorplan) {
                            openFloorplan(houseId, lvl);
                          } else {
                            setFloorLevel(lvl);
                          }
                        }}
                        className={`min-h-[32px] whitespace-nowrap rounded-[5px] px-3 py-1 text-[11.5px] transition-colors ${
                          active
                            ? 'bg-[#C4935F]/22 font-medium text-[#EFECE6] ring-1 ring-[#C4935F]/45'
                            : 'text-[#8C939B]'
                        }`}
                      >
                        {lvl}&nbsp;этаж
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Room Explication: always available on mobile Планировка tab, and on desktop when in Floorplan */}
            <div className={isFloorplan ? 'block' : 'block lg:hidden'}>
              <FloorRoomExplication
                blueprint={blueprint}
                activeFloor={currentFloorLevel}
                hoveredRoom={hoveredRoom}
                onHoverRoom={setHoveredRoom}
              />
            </div>

            {/* Eye-Level Camera Viewpoints (1,65 м) */}
            {blueprint.povPortals.length > 0 && (
              <div className="mt-3">
                {/* Mobile touch-friendly pills */}
                <div className="lg:hidden">
                  <p className="mb-1.5 text-[11.5px] text-[#8C939B]">
                    Вид с высоты роста (1,65&nbsp;м)
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {blueprint.povPortals.map((portal) => (
                      <button
                        key={portal.id}
                        type="button"
                        onClick={() => {
                          playDraftingTickSound();
                          enterPovPortal(portal.id, portal.floor);
                        }}
                        className="min-h-[34px] whitespace-nowrap rounded-md border border-white/[0.09] bg-white/[0.03] px-2.5 py-1 text-[11.5px] text-[#EFECE6]/90 transition-colors active:bg-white/[0.09]"
                      >
                        {portal.labelRu}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Desktop understated editorial links */}
                <div className="hidden flex-wrap items-baseline gap-x-2 gap-y-1 text-[12px] lg:flex">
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
              </div>
            )}
          </section>

          {/* 2. 6-Wall System Selector + Thermal Section + Comparison Table */}
          <section className={mobileTab === 'materials' ? 'block' : 'hidden lg:block'}>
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

            {/* Two Understated Utility Actions Side-by-Side (Zero Orphan Wrap on °C) */}
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 text-[12px]">
              <button
                type="button"
                onClick={() => {
                  playDraftingTickSound();
                  toggleThermalXray();
                }}
                className="min-h-[34px] whitespace-nowrap py-1 text-[#8C939B] underline decoration-white/20 underline-offset-4 transition-colors hover:text-[#EFECE6] hover:decoration-[#EFECE6] lg:min-h-0 lg:py-0"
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
                className={`min-h-[34px] whitespace-nowrap py-1 underline underline-offset-4 transition-colors lg:min-h-0 lg:py-0 ${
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
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5 text-[11.5px]">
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
                        className={`min-h-[30px] whitespace-nowrap px-0.5 transition-colors lg:min-h-0 ${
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
                  <div className="flex items-baseline justify-between gap-2 py-1.5">
                    <span className="text-[#8C939B]">Сопротивление R</span>
                    <span className="metric-mono whitespace-nowrap text-[#EFECE6]">
                      {formatDecimalRu(baseWallSpec.thermalResistanceR, 1)}&nbsp;→&nbsp;
                      {formatDecimalRu(comparedWallSpec.thermalResistanceR, 1)}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2 py-1.5">
                    <span className="text-[#8C939B]">Расчётная усадка</span>
                    <span className="metric-mono whitespace-nowrap text-[#EFECE6]">
                      {formatShrinkageRu(baseWallSpec.shrinkagePercent)}&nbsp;→&nbsp;
                      {formatShrinkageRu(comparedWallSpec.shrinkagePercent)}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2 py-1.5">
                    <span className="text-[#8C939B]">Разница бюджета</span>
                    <span className="metric-mono whitespace-nowrap text-[#EFECE6]">
                      {formatSignedRub(comparisonDelta.priceDeltaRub)}
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2 py-1.5">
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
                    className="min-h-[32px] whitespace-nowrap text-[11.5px] text-[#C4935F] transition-colors hover:text-[#EFECE6] lg:min-h-0"
                  >
                    Выбрать {comparedWallSpec.shortLabelRu} →
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* 3. Finishes, Roof & Foundation */}
          <section className={mobileTab === 'materials' ? 'block' : 'hidden lg:block'}>
            <div className="mb-3 flex items-baseline justify-between">
              <p className="section-label">Отделка и кровля</p>
              <button
                type="button"
                onClick={() => {
                  playDraftingTickSound();
                  resetHouseConfig(houseId);
                }}
                className="min-h-[30px] text-[11.5px] text-[#8C939B] transition-colors hover:text-[#EFECE6] lg:min-h-0"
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

          {/* 4. Mobile Dedicated Estimate & Milestones Tab */}
          <div className={mobileTab === 'estimate' ? 'block lg:hidden' : 'hidden'}>
            <MobileConstructionStages
              pricing={pricing}
              activeMilestoneStage={activeMilestoneStage}
              onSelectStage={handleStageSelect}
              defaultBomOpen={true}
              standalone={true}
            />
          </div>
        </div>

        {/* Subtle Bottom Scroll-Fade Indicator so swatches never look sliced in half */}
        <div
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-0 bottom-0 h-8 bg-gradient-to-t from-[#0E1115] via-[#0E1115]/72 to-transparent transition-opacity duration-200 ${
            showBottomFade ? 'opacity-100' : 'opacity-0'
          }`}
        >
          <span className="absolute bottom-1.5 left-1/2 h-[1.5px] w-7 -translate-x-1/2 rounded-full bg-white/18" />
        </div>
      </div>

      {/* Expanded Mobile Sticky Price & Passport Footer (< 1024px) */}
      {mobileExpanded && (
        <div className="flex shrink-0 items-center justify-between gap-2.5 border-t border-white/[0.08] bg-[#0E1115]/94 px-3.5 py-2 lg:hidden">
          <div className="min-w-0">
            <div className="metric-mono whitespace-nowrap text-[16px] font-medium leading-none text-[#EFECE6]">
              {formatRubNbsp(pricing.activeStageTotalRub)}
            </div>
            <div className="metric-mono mt-1 truncate text-[10.5px] leading-none text-[#8C939B]">
              {activeStageMeta.roman}&nbsp;{activeStageMeta.labelRu}&nbsp;·&nbsp;от&nbsp;
              {formatRubNbsp(pricing.monthlyMortgageEstimateRub)}/мес
            </div>
          </div>

          <button
            type="button"
            onClick={handleOpenPassport}
            className="btn-primary-bronze flex h-9 shrink-0 items-center whitespace-nowrap px-3.5 text-[11.5px]"
          >
            Паспорт PDF
          </button>
        </div>
      )}
    </motion.aside>
  );
}
