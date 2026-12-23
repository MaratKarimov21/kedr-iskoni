import { Fragment, useState } from 'react';
import { motion } from 'motion/react';
import type { WallSystemId } from '@/contracts';
import { getCatalogBlueprint } from '@/domain/blueprints';
import { WALL_SYSTEMS, WALL_SYSTEM_LIST } from '@/domain/materials';
import { compareWallTechnologies } from '@/domain/pricing';
import { playDraftingTickSound, playWoodClickSound } from '@/engine/audio';
import { useSceneStore } from '@/store';
import {
  formatDecimalRu,
  formatShrinkageRu,
  formatSignedRub,
} from '../utils/formatters';
import {
  ColorFinishControls,
  FloorRoomExplication,
  WallSystemSelector,
} from './MaterialPaletteControls';

function pickDefaultComparisonTarget(current: WallSystemId): WallSystemId {
  if (current !== 'siberian_cedar_200') {
    return 'siberian_cedar_200';
  }
  return 'clt_thermo_220';
}

function formatBedroomsRu(count: number): string {
  if (count === 1) return '1 спальня';
  if (count >= 2 && count <= 4) return `${count} спальни`;
  return `${count} спален`;
}

export function HouseInspectorPanel() {
  const mode = useSceneStore((s) => s.mode);
  const selectedHouseId = useSceneStore((s) => s.selectedHouseId);
  const activeFloorView = useSceneStore((s) => s.activeFloorView);
  const hoveredRoom = useSceneStore((s) => s.hoveredRoom);
  const houseConfigs = useSceneStore((s) => s.houseConfigs);
  const compareWallSystem = useSceneStore((s) => s.compareWallSystem);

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

  const [collapsedMobile, setCollapsedMobile] = useState(false);

  const houseId = selectedHouseId ?? 'acacia';
  const blueprint = getCatalogBlueprint(houseId);
  const config = houseConfigs[houseId];

  const isFloorplan = mode === 'HOUSE_FLOORPLAN_F1' || mode === 'HOUSE_FLOORPLAN_F2';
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

  return (
    <motion.aside
      data-print="hide"
      initial={{ opacity: 0, x: 18 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 18 }}
      transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
      aria-label={`Архитектурный лист: ${blueprint.nameRu}`}
      className="no-print arch-sheet pointer-events-auto fixed inset-x-3 bottom-[84px] z-20 flex max-h-[54vh] flex-col overflow-hidden lg:inset-x-auto lg:bottom-4 lg:right-4 lg:top-[64px] lg:max-h-none lg:w-[356px]"
    >
      {/* Project Header */}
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
            <button
              type="button"
              onClick={() => setCollapsedMobile((prev) => !prev)}
              className="text-[11.5px] text-[#8C939B] hover:text-[#EFECE6] lg:hidden"
            >
              {collapsedMobile ? 'Развернуть' : 'Свернуть'}
            </button>
          </div>
        </div>

        <h2 className="display-title mt-2.5 text-[30px]">{blueprint.nameRu}</h2>

        {/* Single Clean Inline Meta Line (Zero Boxes) */}
        <p className="mt-1.5 text-[12px] text-[#8C939B]">
          {blueprint.specs.totalAreaM2} м²
          <span className="mx-1.5 text-white/25">·</span>
          {blueprint.specs.dimensionsLabelRu}
          <span className="mx-1.5 text-white/25">·</span>
          {blueprint.specs.floors} {blueprint.specs.floors === 1 ? 'этаж' : 'этажа'}
          <span className="mx-1.5 text-white/25">·</span>
          {formatBedroomsRu(blueprint.specs.bedrooms)}
        </p>
      </div>

      {/* Scrollable Architectural Body */}
      <div
        className={`scrollbar-architectural flex-1 space-y-5 overflow-y-auto p-5 ${
          collapsedMobile ? 'hidden lg:block' : 'block'
        }`}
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
                      className={`rounded-[5px] px-2.5 py-1.5 text-[11.5px] transition-colors ${
                        active
                          ? 'bg-white/[0.11] font-medium text-[#EFECE6]'
                          : 'text-[#8C939B] hover:text-[#EFECE6]'
                      }`}
                    >
                      {lvl} этаж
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
                    className="text-[#EFECE6]/85 underline decoration-white/20 underline-offset-4 transition-colors hover:text-[#EFECE6] hover:decoration-[#EFECE6]"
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

          {/* Two Understated Utility Links Side-by-Side */}
          <div className="mt-2.5 flex items-center justify-between gap-3 text-[12px]">
            <button
              type="button"
              onClick={() => {
                playDraftingTickSound();
                toggleThermalXray();
              }}
              className="text-[#8C939B] underline decoration-white/20 underline-offset-4 transition-colors hover:text-[#EFECE6] hover:decoration-[#EFECE6]"
            >
              Тепловой разрез (−28 °C)
            </button>

            <button
              type="button"
              onClick={() => {
                playDraftingTickSound();
                setCompareWallSystem(
                  effectiveCompareTarget ? null : pickDefaultComparisonTarget(config.wallSystem),
                );
              }}
              aria-pressed={Boolean(effectiveCompareTarget)}
              className={`underline underline-offset-4 transition-colors ${
                effectiveCompareTarget
                  ? 'font-medium text-[#EFECE6] decoration-[#C4935F]'
                  : 'text-[#8C939B] decoration-white/20 hover:text-[#EFECE6] hover:decoration-[#EFECE6]'
              }`}
            >
              Сравнить с другой стеной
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
                      className={`transition-colors ${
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
                  <span className="metric-mono text-[#EFECE6]">
                    {formatDecimalRu(baseWallSpec.thermalResistanceR, 1)} →{' '}
                    {formatDecimalRu(comparedWallSpec.thermalResistanceR, 1)}
                  </span>
                </div>
                <div className="flex items-baseline justify-between py-1.5">
                  <span className="text-[#8C939B]">Расчётная усадка</span>
                  <span className="metric-mono text-[#EFECE6]">
                    {formatShrinkageRu(baseWallSpec.shrinkagePercent)} →{' '}
                    {formatShrinkageRu(comparedWallSpec.shrinkagePercent)}
                  </span>
                </div>
                <div className="flex items-baseline justify-between py-1.5">
                  <span className="text-[#8C939B]">Разница бюджета</span>
                  <span className="metric-mono text-[#EFECE6]">
                    {formatSignedRub(comparisonDelta.priceDeltaRub)}
                  </span>
                </div>
                <div className="flex items-baseline justify-between py-1.5">
                  <span className="text-[#8C939B]">Платёж по ипотеке 6%</span>
                  <span className="metric-mono text-[#EFECE6]">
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
                  className="text-[11.5px] text-[#C4935F] transition-colors hover:text-[#EFECE6]"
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
      </div>
    </motion.aside>
  );
}
