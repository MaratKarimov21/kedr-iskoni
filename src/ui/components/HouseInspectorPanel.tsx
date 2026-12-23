import { useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  Box,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Eye,
  Flame,
  Layers,
  RotateCcw,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { WallSystemId } from '@/contracts';
import { getCatalogBlueprint } from '@/domain/blueprints';
import { WALL_SYSTEMS, WALL_SYSTEM_LIST } from '@/domain/materials';
import { compareWallTechnologies } from '@/domain/pricing';
import { playDraftingTickSound, playWoodClickSound } from '@/engine/audio';
import { useSceneStore } from '@/store';
import {
  formatDecimalRu,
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
      initial={{ opacity: 0, x: 24 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 24 }}
      transition={{ duration: 0.3, ease: [0.22, 1, 0.36, 1] }}
      aria-label={`Инспектор дома ${blueprint.nameRu}`}
      className="no-print glass-panel pointer-events-auto fixed right-3 top-[66px] z-20 flex max-h-[calc(100vh-172px)] w-[calc(100vw-1.5rem)] max-w-[360px] flex-col overflow-hidden sm:right-4"
    >
      {/* Fixed Editorial Header */}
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
            <span>На улицу</span>
          </button>

          <div className="flex items-center gap-2">
            {blueprint.sourceUrl && (
              <a
                href={blueprint.sourceUrl}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1 rounded-lg border border-timber-cream/12 bg-smoked-bark/60 px-2 py-0.5 text-[10px] text-frost-mist transition-colors hover:border-cedar-amber/40 hover:text-timber-cream"
                title="Открыть эталонную страницу проекта на iskoni.ru"
              >
                <span>iskoni.ru</span>
                <ExternalLink strokeWidth={1.5} className="h-2.5 w-2.5" />
              </a>
            )}
            <button
              type="button"
              onClick={() => setCollapsedMobile((prev) => !prev)}
              className="flex h-6 w-6 items-center justify-center rounded-lg border border-timber-cream/12 text-frost-mist hover:text-timber-cream sm:hidden"
              aria-label={collapsedMobile ? 'Развернуть панель' : 'Свернуть панель'}
            >
              {collapsedMobile ? (
                <ChevronDown strokeWidth={1.5} className="h-3.5 w-3.5" />
              ) : (
                <ChevronUp strokeWidth={1.5} className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        <div className="mt-2 flex items-baseline justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="display-title text-3xl">{blueprint.nameRu}</h2>
            {blueprint.badgeRu && (
              <span className="metric-mono rounded-full border border-cedar-amber/45 bg-cedar-amber/20 px-2 py-0.5 text-[9px] font-semibold tracking-[0.12em] text-cedar-amber-bright">
                {blueprint.badgeRu}
              </span>
            )}
          </div>
          <span className="metric-mono text-sm font-medium text-cedar-amber-bright">
            {blueprint.specs.totalAreaM2} м²
          </span>
        </div>

        <p className="mt-1 text-[11px] leading-snug text-frost-mist">{blueprint.taglineRu}</p>

        {/* Architectural Specs Strip */}
        <div className="metric-mono mt-2.5 flex flex-wrap items-center gap-1.5 text-[10px]">
          <span className="rounded-md border border-timber-cream/12 bg-smoked-bark/75 px-2 py-0.5 text-timber-cream/90">
            {blueprint.specs.dimensionsLabelRu}
          </span>
          <span className="rounded-md border border-timber-cream/10 bg-smoked-bark/60 px-2 py-0.5 text-frost-mist">
            {blueprint.specs.floors} {blueprint.specs.floors === 1 ? 'этаж' : 'этажа'}
          </span>
          <span className="rounded-md border border-timber-cream/10 bg-smoked-bark/60 px-2 py-0.5 text-frost-mist">
            {blueprint.specs.bedrooms} сп. · {blueprint.specs.bathrooms} с/у
          </span>
          {blueprint.specs.hasSecondLight && (
            <span className="rounded-md border border-cedar-amber/35 bg-cedar-amber/12 px-2 py-0.5 text-cedar-amber-bright">
              Второй свет
            </span>
          )}
          {blueprint.specs.hasSauna && (
            <span className="rounded-md border border-siberian-lichen/55 bg-siberian-lichen/20 px-2 py-0.5 text-[#C3DEC7]">
              Кедровая баня
            </span>
          )}
        </div>
      </div>

      {/* Scrollable Body */}
      <div
        className={`scrollbar-architectural flex-1 overflow-y-auto px-4 py-3.5 ${
          collapsedMobile ? 'hidden sm:block' : 'block'
        }`}
      >
        {/* 1. 3D View & Roof Disassembly Controls */}
        <section>
          <p className="eyebrow text-[10px]">Режим макета и разрез крыши</p>
          <div className="mt-2 grid grid-cols-2 gap-1 rounded-xl border border-timber-cream/10 bg-taiga-twilight/60 p-1">
            <button
              type="button"
              onClick={() => {
                playDraftingTickSound();
                selectShowcaseHouse(houseId);
              }}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs transition-all ${
                !isFloorplan
                  ? 'bg-cedar-amber/22 font-medium text-timber-cream shadow-inner'
                  : 'text-frost-mist hover:text-timber-cream'
              }`}
            >
              <Box strokeWidth={1.5} className="h-3.5 w-3.5 text-cedar-amber-bright" />
              <span>Экстерьер 360°</span>
            </button>
            <button
              type="button"
              onClick={() => {
                playDraftingTickSound();
                openFloorplan(houseId);
              }}
              className={`flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs transition-all ${
                isFloorplan
                  ? 'bg-cedar-amber/22 font-medium text-timber-cream shadow-inner'
                  : 'text-frost-mist hover:text-timber-cream'
              }`}
            >
              <Layers strokeWidth={1.5} className="h-3.5 w-3.5 text-cedar-amber-bright" />
              <span>Планировка (Снять крышу)</span>
            </button>
          </div>

          {/* Floor Switcher & Interactive Room Explication when Roof is Disassembled */}
          {isFloorplan && (
            <div className="mt-2">
              {blueprint.specs.floors === 2 && (
                <div className="grid grid-cols-2 gap-1.5">
                  {([2, 1] as const).map((lvl) => {
                    const active = activeFloorView === lvl;
                    return (
                      <button
                        key={lvl}
                        type="button"
                        onClick={() => {
                          playDraftingTickSound();
                          setFloorLevel(lvl);
                        }}
                        className={`metric-mono rounded-lg border py-1.5 text-xs transition-all ${
                          active
                            ? 'border-cedar-amber/55 bg-cedar-amber/18 font-medium text-cedar-amber-bright'
                            : 'border-timber-cream/10 bg-smoked-bark/55 text-frost-mist hover:text-timber-cream'
                        }`}
                      >
                        {lvl} этаж
                      </button>
                    );
                  })}
                </div>
              )}

              <FloorRoomExplication
                blueprint={blueprint}
                activeFloor={blueprint.specs.floors === 1 ? 1 : activeFloorView}
                hoveredRoom={hoveredRoom}
                onHoverRoom={setHoveredRoom}
              />
            </div>
          )}

          {/* First-Person 1.65 m Eye-Level Portals */}
          {blueprint.povPortals.length > 0 && (
            <div className="mt-3">
              <p className="eyebrow text-[9px]">Взгляд от первого лица (1.65 м)</p>
              <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                {blueprint.povPortals.map((portal) => (
                  <button
                    key={portal.id}
                    type="button"
                    onClick={() => {
                      playDraftingTickSound();
                      enterPovPortal(portal.id, portal.floor);
                    }}
                    className="group flex items-center gap-1.5 rounded-xl border border-timber-cream/12 bg-smoked-bark/60 px-2.5 py-1.5 text-left transition-all hover:border-cedar-amber/45 hover:bg-smoked-bark/90"
                    title={portal.subtitleRu}
                  >
                    <Eye
                      strokeWidth={1.5}
                      className="h-3.5 w-3.5 shrink-0 text-cedar-amber-bright transition-transform group-hover:scale-110"
                    />
                    <span className="truncate text-[11px] text-timber-cream/90">
                      {portal.labelRu}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        <div className="glass-divider my-4" />

        {/* 2. Wall System Selector (6 Variants) + Thermal X-Ray + Split-Screen Compare */}
        <section>
          <div className="flex items-center justify-between">
            <p className="eyebrow text-[10px]">Технология стен · Кедр × Искони</p>
            <span className="metric-mono text-[10px] text-frost-mist">6 систем</span>
          </div>

          <div className="mt-2">
            <WallSystemSelector
              value={config.wallSystem}
              onChange={(wallId) => {
                setHouseWallSystem(houseId, wallId);
                if (compareWallSystem === wallId) {
                  setCompareWallSystem(pickDefaultComparisonTarget(wallId));
                }
              }}
            />
          </div>

          {/* Action Row: Thermal X-Ray & Compare 2 Walls */}
          <div className="mt-2.5 grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => {
                playDraftingTickSound();
                toggleThermalXray();
              }}
              className="flex items-center justify-center gap-1.5 rounded-xl border border-cedar-amber/45 bg-cedar-amber/14 px-2.5 py-2 text-[11px] font-medium text-cedar-amber-bright transition-colors hover:border-cedar-amber-bright hover:bg-cedar-amber/22"
            >
              <Flame strokeWidth={1.5} className="h-3.5 w-3.5 shrink-0" />
              <span>Тепловизор -28°C / +23°C</span>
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
              className={`flex items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-[11px] font-medium transition-colors ${
                effectiveCompareTarget
                  ? 'border-timber-cream/40 bg-timber-cream/15 text-timber-cream'
                  : 'border-timber-cream/14 bg-smoked-bark/70 text-timber-cream/85 hover:border-timber-cream/30'
              }`}
            >
              <ArrowLeftRight strokeWidth={1.5} className="h-3.5 w-3.5 shrink-0" />
              <span>Сравнить 2 стены</span>
            </button>
          </div>

          {/* Inline Split-Screen / Technology Delta Card */}
          {comparisonDelta && comparedWallSpec && effectiveCompareTarget && (
            <div className="mt-2.5 rounded-xl border border-cedar-amber/40 bg-gradient-to-b from-smoked-bark/95 to-taiga-twilight/95 p-3">
              <div className="flex items-center justify-between gap-2">
                <span className="eyebrow text-[9px] text-cedar-amber-bright">
                  Split-Screen · Дельта технологий
                </span>
                <button
                  type="button"
                  onClick={() => {
                    playWoodClickSound();
                    setHouseWallSystem(houseId, effectiveCompareTarget);
                    setCompareWallSystem(baseWallSpec.id);
                  }}
                  className="text-[10px] font-medium text-cedar-amber-bright underline decoration-cedar-amber/50 underline-offset-2 hover:text-timber-cream"
                >
                  Применить {comparedWallSpec.shortLabelRu} →
                </button>
              </div>

              {/* Target Wall Quick Pills */}
              <div className="mt-2 flex flex-wrap gap-1">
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
                      className={`rounded-md border px-2 py-0.5 text-[10px] transition-colors ${
                        isTarget
                          ? 'border-cedar-amber/60 bg-cedar-amber/22 font-medium text-timber-cream'
                          : 'border-timber-cream/10 bg-timber-cream/[0.04] text-frost-mist hover:text-timber-cream'
                      }`}
                    >
                      {candidate.shortLabelRu}
                    </button>
                  );
                })}
              </div>

              {/* Split Columns: Current vs Compared */}
              <div className="mt-2.5 grid grid-cols-2 gap-2 rounded-lg border border-timber-cream/10 bg-black/25 p-2 text-[10px]">
                <div>
                  <div className="text-frost-mist">Сейчас выбрано</div>
                  <div className="mt-0.5 font-medium text-timber-cream">
                    {baseWallSpec.shortLabelRu}
                  </div>
                  <div className="metric-mono mt-0.5 text-frost-mist">
                    R = {formatDecimalRu(baseWallSpec.thermalResistanceR, 1)}
                  </div>
                </div>
                <div className="border-l border-timber-cream/10 pl-2">
                  <div className="text-cedar-amber-bright">В сравнении</div>
                  <div className="mt-0.5 font-medium text-timber-cream">
                    {comparedWallSpec.shortLabelRu}
                  </div>
                  <div className="metric-mono mt-0.5 text-cedar-amber-bright">
                    R = {formatDecimalRu(comparedWallSpec.thermalResistanceR, 1)}
                  </div>
                </div>
              </div>

              {/* Computed Engineering & Financial Deltas */}
              <dl className="metric-mono mt-2.5 grid grid-cols-2 gap-1.5 text-[10px]">
                <div className="rounded-lg bg-timber-cream/[0.04] px-2 py-1.5">
                  <dt className="text-[9px] text-frost-mist">Разница бюджета</dt>
                  <dd className="mt-0.5 font-medium text-timber-cream">
                    {formatSignedRub(comparisonDelta.priceDeltaRub)}
                  </dd>
                </div>
                <div className="rounded-lg bg-timber-cream/[0.04] px-2 py-1.5">
                  <dt className="text-[9px] text-frost-mist">Ипотека 6%</dt>
                  <dd className="mt-0.5 font-medium text-timber-cream">
                    {formatSignedRub(comparisonDelta.monthlyMortgageDeltaRub)}/мес
                  </dd>
                </div>
                <div className="rounded-lg bg-timber-cream/[0.04] px-2 py-1.5">
                  <dt className="text-[9px] text-frost-mist">Теплосбережение</dt>
                  <dd
                    className={`mt-0.5 font-medium ${
                      comparisonDelta.thermalGainPercent >= 0
                        ? 'text-[#B8D2BC]'
                        : 'text-cedar-amber-bright'
                    }`}
                  >
                    {comparisonDelta.thermalGainPercent > 0 ? '+' : ''}
                    {formatDecimalRu(comparisonDelta.thermalGainPercent, 1)}%
                  </dd>
                </div>
                <div className="rounded-lg bg-timber-cream/[0.04] px-2 py-1.5">
                  <dt className="text-[9px] text-frost-mist">Геометрия усадки</dt>
                  <dd className="mt-0.5 font-sans text-[10px] text-timber-cream">
                    {comparisonDelta.shrinkageDeltaLabelRu}
                  </dd>
                </div>
              </dl>

              <p className="mt-2 text-[10px] text-frost-mist">
                Конструктив угла:{' '}
                <span className="text-timber-cream">
                  {baseWallSpec.constructionMode === 'clt_panels'
                    ? 'Безусадочный угол CLT'
                    : `Перерубы ${Math.round(baseWallSpec.pererubLengthM * 100)} см`}{' '}
                  ↔{' '}
                  {comparedWallSpec.constructionMode === 'clt_panels'
                    ? 'Безусадочный угол CLT'
                    : `Перерубы ${Math.round(comparedWallSpec.pererubLengthM * 100)} см`}
                </span>
              </p>
            </div>
          )}
        </section>

        <div className="glass-divider my-4" />

        {/* 3. Colorways, Cladding & Foundation */}
        <section>
          <div className="mb-2.5 flex items-center justify-between">
            <p className="eyebrow text-[10px]">Расцветка и конструктив</p>
            <button
              type="button"
              onClick={() => {
                playDraftingTickSound();
                resetHouseConfig(houseId);
              }}
              className="flex items-center gap-1 text-[10px] text-frost-mist transition-colors hover:text-cedar-amber-bright"
            >
              <RotateCcw strokeWidth={1.5} className="h-3 w-3" />
              <span>Сбросить к эталону</span>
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
