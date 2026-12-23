import { useCallback, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, RotateCcw } from 'lucide-react';
import { motion } from 'motion/react';
import {
  CUSTOM_ROOF_STYLES,
  CUSTOM_ROOMS_COUNTS,
  PLOT_SOTKAS_PRESETS,
} from '@/contracts';
import type { CustomRoofStyle, HouseVisualConfig, MilestoneStageIndex } from '@/contracts';
import { getCatalogBlueprint } from '@/domain/blueprints';
import {
  analyzePlotFit,
  generateCustomBlueprint,
  getBestCatalogMatch,
} from '@/domain/custom-generator';
import { estimateHouseCost } from '@/domain/pricing';
import { playDraftingTickSound, playWoodClickSound } from '@/engine/audio';
import { MAX_ASSEMBLY_PROGRESS, useSceneStore } from '@/store';
import { useScrollBottomFade } from '../hooks/useScrollBottomFade';
import { STAGE_TRACK_STEPS, captureWebglCanvasSnapshot } from '../utils/captureSnapshot';
import { formatDimensionsNbsp, formatRubNbsp } from '../utils/formatters';
import {
  ColorFinishControls,
  FloorRoomExplication,
  MobileConstructionStages,
  WallSystemSelector,
} from './MaterialPaletteControls';

type MobileBuilderTab = 'project' | 'materials' | 'estimate';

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
      className={`flex min-h-[42px] w-full items-center justify-between gap-3 py-2.5 text-left text-[12.5px] transition-colors lg:min-h-0 lg:py-2 ${
        disabled ? 'cursor-not-allowed opacity-40' : 'hover:text-[#EFECE6]'
      }`}
    >
      <div>
        <span className={checked ? 'text-[#EFECE6]' : 'text-[#EFECE6]/85'}>{label}</span>
        {note && <span className="ml-2 text-[11px] text-[#8C939B]">{note}</span>}
      </div>

      <span
        aria-hidden="true"
        className={`relative inline-flex h-[18px] w-[32px] shrink-0 items-center rounded-full border transition-colors lg:h-[16px] lg:w-[28px] ${
          checked
            ? 'border-[#EFECE6] bg-[#EFECE6]'
            : 'border-white/18 bg-white/[0.06]'
        }`}
      >
        <span
          className={`inline-block h-[12px] w-[12px] rounded-full transition-transform lg:h-[10px] lg:w-[10px] ${
            checked
              ? 'translate-x-[16px] bg-[#0E1115] lg:translate-x-[14px]'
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
  const activeMilestoneStage = useSceneStore((s) => s.activeMilestoneStage);

  const enterStreetOverview = useSceneStore((s) => s.enterStreetOverview);
  const toggleCustomBuilderFloorplan = useSceneStore((s) => s.toggleCustomBuilderFloorplan);
  const setFloorLevel = useSceneStore((s) => s.setFloorLevel);
  const setHoveredRoom = useSceneStore((s) => s.setHoveredRoom);
  const updateCustomParams = useSceneStore((s) => s.updateCustomParams);
  const snapToCatalogProject = useSceneStore((s) => s.snapToCatalogProject);
  const replayAssembly = useSceneStore((s) => s.replayAssembly);
  const scrubAssemblyToMilestone = useSceneStore((s) => s.scrubAssemblyToMilestone);
  const toggleThermalXray = useSceneStore((s) => s.toggleThermalXray);
  const setCapturedSnapshotDataUrl = useSceneStore((s) => s.setCapturedSnapshotDataUrl);
  const setPassportModalOpen = useSceneStore((s) => s.setPassportModalOpen);

  // Mobile 2-State Bottom Sheet: false = Compact Peek, true = Expanded Tabbed Sheet
  const [mobileExpanded, setMobileExpanded] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobileBuilderTab>('project');
  const touchStartYRef = useRef<number | null>(null);

  const blueprint = useMemo(() => generateCustomBlueprint(customParams), [customParams]);
  const visualConfig = useMemo<HouseVisualConfig>(
    () => ({
      wallSystem: customParams.wallSystem,
      facadeColor: customParams.facadeColor,
      roofColor: customParams.roofColor,
      trimColor: customParams.trimColor,
      roofMaterial: customParams.roofMaterial,
      foundationType: customParams.foundationType,
    }),
    [customParams],
  );
  const pricing = useMemo(
    () => estimateHouseCost(blueprint, visualConfig, activeMilestoneStage),
    [blueprint, visualConfig, activeMilestoneStage],
  );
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

  const { scrollRef, showBottomFade } = useScrollBottomFade<HTMLDivElement>(
    `${mode}-${customParams.floors}-${Boolean(snappedBlueprint)}-${mobileExpanded}-${mobileTab}`,
  );

  const openMobileTab = useCallback(
    (tab: MobileBuilderTab) => {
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
      scrubAssemblyToMilestone(stage);
    },
    [scrubAssemblyToMilestone],
  );

  const activeStageMeta = STAGE_TRACK_STEPS[activeMilestoneStage];
  const currentFloorLevel = customParams.floors === 1 ? 1 : activeFloorView;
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
      aria-label="Индивидуальный проект · Участок №4"
      className={`no-print arch-sheet arch-landscape-inspector pointer-events-auto fixed inset-x-2 bottom-2 z-30 flex flex-col overflow-hidden transition-[max-height] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] lg:inset-x-auto lg:bottom-4 lg:right-4 lg:top-[64px] lg:z-20 lg:w-[356px] ${
        mobileExpanded ? 'max-h-[58dvh] lg:max-h-none' : 'max-h-[256px] lg:max-h-none'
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
              ? 'Свернуть конфигуратор к 3D-дому'
              : 'Развернуть параметры дома, стены и смету'
          }
          className="flex w-full items-center justify-center pb-1 pt-2"
        >
          <span className="h-1 w-9 rounded-full bg-white/24 transition-colors hover:bg-white/40" />
        </button>

        {!mobileExpanded ? (
          /* COMPACT PEEK STATE: full unobstructed title, dedicated floor bar in План, instant Смета + Replay */
          <div className="px-3 pb-2.5 pt-0.5 min-[360px]:px-3.5 min-[360px]:pb-3">
            {/* Row 1: Full Title & Area + 36px Фасад | План (zero truncation even on 320px!) */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-baseline gap-1.5 min-[360px]:gap-2">
                <h2 className="display-title truncate text-[20px] min-[360px]:text-[22px]">
                  {snappedBlueprint ? snappedBlueprint.nameRu : 'Свой проект'}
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
                    if (isFloorplan) {
                      playDraftingTickSound();
                      toggleCustomBuilderFloorplan();
                    }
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
                    if (!isFloorplan) {
                      playDraftingTickSound();
                      toggleCustomBuilderFloorplan();
                    }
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

            {/* Dedicated Floor Selector Bar when Dollhouse Floorplan is active */}
            {isFloorplan && (
              <div className="mt-2 flex items-center justify-between gap-2 rounded-md border border-white/[0.07] bg-white/[0.025] p-1 pl-2.5">
                {customParams.floors === 2 ? (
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
                  onClick={() => openMobileTab('project')}
                  className="flex h-7.5 shrink-0 items-center gap-1 rounded-[5px] px-2 text-[11.5px] font-medium text-[#C4935F] transition-colors active:bg-white/[0.06]"
                >
                  <span>Комнаты&nbsp;({activeFloorRoomCount})</span>
                  <ChevronUp strokeWidth={1.6} className="h-3 w-3" />
                </button>
              </div>
            )}

            {/* Row 2: Live Non-Breaking Price + Паспорт PDF */}
            <div className="mt-2 flex items-center justify-between gap-2 border-t border-white/[0.07] pt-2">
              <div className="min-w-0">
                <div className="metric-mono whitespace-nowrap text-[16.5px] font-medium leading-none text-[#EFECE6] min-[360px]:text-[17.5px]">
                  {formatRubNbsp(pricing.activeStageTotalRub)}
                </div>
                <div className="metric-mono mt-1 truncate text-[10.5px] leading-none text-[#8C939B]">
                  Уч.&nbsp;№4&nbsp;·&nbsp;сборка&nbsp;{assemblyPercent}%&nbsp;·&nbsp;
                  {activeStageMeta.roman}&nbsp;{activeStageMeta.labelRu}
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

            {/* Row 3: Clear 36px Sheet Actions (Параметры и стены + Смета + Повтор сборки) */}
            <div className="mt-2 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => openMobileTab('project')}
                className="flex h-9 flex-1 items-center justify-center gap-1.5 rounded-md border border-white/[0.09] bg-white/[0.04] px-2.5 text-[11.5px] font-medium text-[#EFECE6] transition-colors active:bg-white/[0.09]"
              >
                <span className="truncate">Параметры и стены</span>
                <ChevronUp strokeWidth={1.6} className="h-3.5 w-3.5 shrink-0 text-[#C4935F]" />
              </button>

              <button
                type="button"
                onClick={() => openMobileTab('estimate')}
                className="flex h-9 shrink-0 items-center justify-center gap-1 rounded-md border border-white/[0.09] bg-white/[0.03] px-2.5 text-[11.5px] text-[#EFECE6]/90 transition-colors active:bg-white/[0.09]"
              >
                <span>Смета</span>
                <ChevronUp strokeWidth={1.6} className="h-3.5 w-3.5 shrink-0 text-[#8C939B]" />
              </button>

              <button
                type="button"
                onClick={() => {
                  playWoodClickSound();
                  replayAssembly(0);
                }}
                title="Повторить сборку"
                aria-label="Повторить сборку"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-white/[0.09] bg-white/[0.03] text-[#8C939B] transition-colors active:bg-white/[0.09]"
              >
                <RotateCcw strokeWidth={1.6} className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        ) : (
          /* EXPANDED MOBILE HEADER + CLEAN VIEW/FLOOR BAR + 3-TAB BAR */
          <div>
            <div className="px-3.5 pb-2 pt-0.5">
              {/* Uncrowded Title Row: Full Свой проект · 120 м² on left, Replay + Свернуть on right */}
              <div className="flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-baseline gap-2">
                  <span className="truncate font-serif text-[19px] font-medium text-[#EFECE6]">
                    {snappedBlueprint ? snappedBlueprint.nameRu : 'Свой проект'}
                  </span>
                  <span className="metric-mono shrink-0 whitespace-nowrap text-[11px] text-[#8C939B]">
                    {blueprint.specs.totalAreaM2}&nbsp;м²
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      playWoodClickSound();
                      replayAssembly(0);
                    }}
                    title="Повторить сборку"
                    aria-label="Повторить сборку"
                    className="flex h-8.5 w-8.5 items-center justify-center rounded-md border border-white/[0.09] bg-white/[0.03] text-[#8C939B] active:bg-white/[0.1]"
                  >
                    <RotateCcw strokeWidth={1.6} className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      playDraftingTickSound();
                      setMobileExpanded(false);
                    }}
                    className="flex h-8.5 shrink-0 items-center gap-1 rounded-md border border-white/14 bg-white/[0.06] px-2.5 text-[11.5px] font-medium text-[#EFECE6] active:bg-white/[0.12]"
                  >
                    <span>Свернуть</span>
                    <ChevronDown strokeWidth={1.6} className="h-3.5 w-3.5 text-[#C4935F]" />
                  </button>
                </div>
              </div>

              {/* Clean Full-Width View & Floor Switcher Bar */}
              <div className="mt-2 flex items-center gap-1.5">
                <div
                  role="group"
                  aria-label="Режим отображения"
                  className="grid h-8.5 flex-1 grid-cols-2 gap-0.5 rounded-md border border-white/[0.08] bg-white/[0.03] p-0.5 text-[11.5px]"
                >
                  <button
                    type="button"
                    onClick={() => {
                      if (isFloorplan) {
                        playDraftingTickSound();
                        toggleCustomBuilderFloorplan();
                      }
                    }}
                    className={`rounded-[4px] transition-colors ${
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
                      if (!isFloorplan) {
                        playDraftingTickSound();
                        toggleCustomBuilderFloorplan();
                      }
                    }}
                    className={`rounded-[4px] transition-colors ${
                      isFloorplan
                        ? 'bg-white/[0.12] font-medium text-[#EFECE6]'
                        : 'text-[#8C939B]'
                    }`}
                  >
                    План
                  </button>
                </div>

                {isFloorplan && customParams.floors === 2 && (
                  <div
                    role="group"
                    aria-label="Этаж планировки"
                    className="grid h-8.5 shrink-0 grid-cols-2 gap-0.5 rounded-md border border-white/[0.08] bg-white/[0.03] p-0.5 text-[11.5px]"
                  >
                    {([1, 2] as const).map((lvl) => (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => {
                          playDraftingTickSound();
                          setFloorLevel(lvl);
                        }}
                        className={`whitespace-nowrap rounded-[4px] px-2.5 transition-colors ${
                          activeFloorView === lvl
                            ? 'bg-[#C4935F]/22 font-medium text-[#EFECE6] ring-1 ring-[#C4935F]/45'
                            : 'text-[#8C939B]'
                        }`}
                      >
                        {lvl}&nbsp;эт.
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Mobile Section Switcher Tabs */}
            <div
              role="tablist"
              aria-label="Разделы конструктора"
              className="grid grid-cols-3 border-y border-white/[0.08] bg-white/[0.015] px-2"
            >
              {(
                [
                  { id: 'project', label: 'Параметры' },
                  { id: 'materials', label: 'Материалы' },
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
          DESKTOP (>= 1024px): Architectural Header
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

          <button
            type="button"
            onClick={() => {
              playWoodClickSound();
              replayAssembly(0);
            }}
            className="whitespace-nowrap text-[11.5px] text-[#8C939B] transition-colors hover:text-[#EFECE6]"
            title="Повторить послойную сборку дома на участке"
          >
            Повторить сборку
          </button>
        </div>

        <h2 className="display-title mt-2.5 text-[28px]">Индивидуальный проект</h2>

        <div className="mt-1.5 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[12px] text-[#8C939B]">
          <span className="flex flex-wrap items-center gap-x-1.5">
            <span className="whitespace-nowrap">Участок №4</span>
            <span aria-hidden="true" className="text-white/25">
              ·
            </span>
            <span className="whitespace-nowrap">
              {formatDimensionsNbsp(blueprint.specs.dimensionsLabelRu)}
            </span>
          </span>
          <span className="metric-mono whitespace-nowrap text-[11px] text-[#EFECE6]/85">
            сборка&nbsp;{assemblyPercent}%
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
                  className={`whitespace-nowrap rounded-[5px] px-2.5 py-1.5 text-[11.5px] transition-colors ${
                    activeFloorView === lvl
                      ? 'bg-white/[0.11] font-medium text-[#EFECE6]'
                      : 'text-[#8C939B] hover:text-[#EFECE6]'
                  }`}
                >
                  {lvl}&nbsp;этаж
                </button>
              ))}
            </div>
          )}
        </div>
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
          {/* TAB 1 (Mobile Параметры) / Top of Desktop Drawer */}
          <div className={mobileTab === 'project' ? 'space-y-5' : 'hidden lg:block lg:space-y-5'}>
            {isFloorplan && (
              <div className="-mt-2">
                <FloorRoomExplication
                  blueprint={blueprint}
                  activeFloor={currentFloorLevel}
                  hoveredRoom={hoveredRoom}
                  onHoverRoom={setHoveredRoom}
                />
              </div>
            )}

            {/* Dignified Ready-Project Match Note (Zero Orphans) */}
            <section className="border-l-2 border-[#C4935F] bg-white/[0.025] py-2.5 pl-3.5 pr-3">
              {snappedBlueprint ? (
                <div>
                  <p className="text-[12.5px] leading-snug text-[#EFECE6]">
                    На участке примерен готовый проект —{' '}
                    <span className="whitespace-nowrap">«{snappedBlueprint.nameRu}»</span>{' '}
                    <span className="whitespace-nowrap">
                      ({snappedBlueprint.specs.totalAreaM2}&nbsp;м²)
                    </span>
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
                    className="mt-1.5 min-h-[32px] text-[12px] text-[#8C939B] underline decoration-white/20 underline-offset-4 transition-colors hover:text-[#EFECE6] lg:mt-2 lg:min-h-0"
                  >
                    ← Вернуться к индивидуальным параметрам
                  </button>
                </div>
              ) : (
                <div>
                  <p className="text-[12.5px] leading-snug text-[#EFECE6]">
                    Близкий готовый проект —{' '}
                    <span className="whitespace-nowrap">«{bestMatch.nameRu}»</span> (
                    <span className="whitespace-nowrap">
                      {matchedCatalogBlueprint.specs.totalAreaM2}&nbsp;м²
                    </span>
                    ,{' '}
                    <span className="whitespace-nowrap">
                      совпадение&nbsp;{bestMatch.similarityPercent}%
                    </span>
                    )
                  </p>
                  <p className="mt-0.5 text-[11.5px] text-[#8C939B]">{bestMatch.reasonRu}</p>
                  <button
                    type="button"
                    onClick={() => {
                      playWoodClickSound();
                      snapToCatalogProject(bestMatch.projectId);
                    }}
                    className="mt-1.5 min-h-[32px] text-[12px] font-medium text-[#C4935F] transition-colors hover:text-[#EFECE6] lg:mt-2 lg:min-h-0"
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
                      className={`metric-mono min-h-[36px] whitespace-nowrap rounded-[5px] py-1.5 text-[11.5px] transition-colors lg:min-h-0 ${
                        active
                          ? 'bg-white/[0.11] font-medium text-[#EFECE6]'
                          : 'text-[#8C939B] hover:text-[#EFECE6]'
                      }`}
                    >
                      {sotkas}&nbsp;сот.
                    </button>
                  );
                })}
              </div>

              <p className="mt-2 flex items-start gap-2 text-[11.5px] text-[#8C939B]">
                <span
                  aria-hidden="true"
                  className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${
                    plotFit.fitsWithinSnipSetbacks ? 'bg-[#5E7562]' : 'bg-[#C4935F]'
                  }`}
                />
                <span className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                  <span className="whitespace-nowrap">
                    {plotFit.lotWidthM}&nbsp;×&nbsp;{plotFit.lotDepthM}&nbsp;м
                  </span>
                  <span aria-hidden="true" className="text-white/25">
                    ·
                  </span>
                  <span className="whitespace-nowrap">
                    {plotFit.fitsWithinSnipSetbacks
                      ? 'СНиП соблюдён'
                      : 'Требует согласования отступов'}
                  </span>
                  <span aria-hidden="true" className="text-white/25">
                    ·
                  </span>
                  <span className="whitespace-nowrap">
                    свободно {Math.round(plotFit.remainingFreeAreaM2)}&nbsp;м²
                  </span>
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
                      className={`min-h-[36px] whitespace-nowrap rounded-[5px] py-1.5 text-[12px] transition-colors lg:min-h-0 ${
                        active
                          ? 'bg-white/[0.11] font-medium text-[#EFECE6]'
                          : 'text-[#8C939B] hover:text-[#EFECE6]'
                      }`}
                    >
                      {fl === 1 ? '1\u00A0этаж' : '2\u00A0этажа'}
                    </button>
                  );
                })}
              </div>

              {/* Target Area Range Slider */}
              <div>
                <div className="flex items-baseline justify-between text-[12px]">
                  <span className="text-[#8C939B]">Площадь дома</span>
                  <span className="metric-mono whitespace-nowrap font-medium text-[#EFECE6]">
                    {customParams.targetAreaM2}&nbsp;м²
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
                  className="arch-slider mt-1.5 lg:mt-2.5"
                />
                <div className="metric-mono mt-1 flex justify-between text-[10px] text-[#8C939B] lg:mt-1.5">
                  <span>60&nbsp;м²</span>
                  <span>120&nbsp;м²</span>
                  <span>180&nbsp;м²</span>
                  <span>240&nbsp;м²</span>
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
                        className={`metric-mono min-h-[36px] rounded-[5px] py-1.5 text-[12px] transition-colors lg:min-h-0 ${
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
                  note={customParams.floors === 1 ? 'для 2\u00A0этажей' : undefined}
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
                        className={`min-h-[36px] rounded-[5px] px-1 py-1.5 text-[11.5px] transition-colors lg:min-h-0 ${
                          active
                            ? 'bg-white/[0.11] font-medium text-[#EFECE6]'
                            : 'text-[#8C939B] hover:text-[#EFECE6]'
                        }`}
                      >
                        <span className="block truncate">{ROOF_STYLE_LABELS_RU[style]}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>
          </div>

          {/* TAB 2 (Mobile Материалы) / Continuation of Desktop Drawer */}
          <div
            className={mobileTab === 'materials' ? 'space-y-5' : 'hidden lg:block lg:space-y-5'}
          >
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
                  className="min-h-[34px] whitespace-nowrap py-1 text-[12px] text-[#8C939B] underline decoration-white/20 underline-offset-4 transition-colors hover:text-[#EFECE6] hover:decoration-[#EFECE6] lg:min-h-0 lg:py-0"
                >
                  <span>Тепловой разрез (−28&nbsp;°C)</span>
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

          {/* TAB 3 (Mobile Dedicated Смета & Assembly Milestones) */}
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
