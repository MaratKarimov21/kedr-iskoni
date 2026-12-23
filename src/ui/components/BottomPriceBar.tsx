import { useCallback, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, FileText, PackageCheck } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { MilestoneStageIndex } from '@/contracts';
import { estimateHouseCost, formatRub } from '@/domain/pricing';
import { playDraftingTickSound, playWoodClickSound } from '@/engine/audio';
import { useSceneStore } from '@/store';
import { useActiveHouseContext } from '../hooks/useActiveHouseContext';
import { formatDecimalRu } from '../utils/formatters';

const TIMELINE_PILL_LABELS: Readonly<
  Record<MilestoneStageIndex, { shortRu: string; share: string }>
> = {
  1: { shortRu: '1. Фундамент', share: '15%' },
  2: { shortRu: '2. Стеновой комплект Кедр', share: '45%' },
  3: { shortRu: '3. Тёплый контур', share: '25%' },
  4: { shortRu: '4. Под ключ', share: '15%' },
};

function captureWebglCanvasSnapshot(): string | null {
  if (typeof document === 'undefined') {
    return null;
  }
  try {
    const canvas =
      document.querySelector<HTMLCanvasElement>('#kedr-webgl-canvas canvas') ??
      document.querySelector<HTMLCanvasElement>('canvas');
    if (!canvas || typeof canvas.toDataURL !== 'function') {
      return null;
    }
    const dataUrl = canvas.toDataURL('image/png');
    return dataUrl.startsWith('data:image/') ? dataUrl : null;
  } catch {
    return null;
  }
}

export function BottomPriceBar() {
  const { isCustom, blueprint, config } = useActiveHouseContext();
  const activeMilestoneStage = useSceneStore((s) => s.activeMilestoneStage);
  const setActiveMilestoneStage = useSceneStore((s) => s.setActiveMilestoneStage);
  const scrubAssemblyToMilestone = useSceneStore((s) => s.scrubAssemblyToMilestone);
  const setCapturedSnapshotDataUrl = useSceneStore((s) => s.setCapturedSnapshotDataUrl);
  const setPassportModalOpen = useSceneStore((s) => s.setPassportModalOpen);

  const [bomOpen, setBomOpen] = useState(false);

  const pricing = useMemo(
    () => estimateHouseCost(blueprint, config, activeMilestoneStage),
    [blueprint, config, activeMilestoneStage],
  );

  const activeMilestone =
    pricing.milestones.find((m) => m.stageIndex === activeMilestoneStage) ??
    pricing.milestones[2]!;

  const handleStageSelect = useCallback(
    (stage: MilestoneStageIndex) => {
      playWoodClickSound();
      if (isCustom) {
        scrubAssemblyToMilestone(stage);
      } else {
        setActiveMilestoneStage(stage);
      }
    },
    [isCustom, scrubAssemblyToMilestone, setActiveMilestoneStage],
  );

  const handleOpenPassport = useCallback(() => {
    playWoodClickSound();
    const snapshot = captureWebglCanvasSnapshot();
    setCapturedSnapshotDataUrl(snapshot);
    setPassportModalOpen(true);
  }, [setCapturedSnapshotDataUrl, setPassportModalOpen]);

  return (
    <motion.div
      data-print="hide"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 18 }}
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      className="no-print pointer-events-none fixed inset-x-0 bottom-3 z-20 flex flex-col items-center px-3 sm:px-4"
    >
      {/* Expandable BOM & Line-Item Estimate Popover */}
      <AnimatePresence>
        {bomOpen && (
          <motion.section
            initial={{ opacity: 0, y: 12, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 10, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            aria-label="Физические объёмы BOM и позиционная смета"
            className="glass-panel pointer-events-auto mb-2.5 w-full max-w-[1120px] p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-timber-cream/10 pb-2.5">
              <div>
                <p className="eyebrow text-[10px] text-cedar-amber-bright">
                  Ведомость объёмов материалов (BOM) · {blueprint.nameRu}
                </p>
                <p className="mt-0.5 text-xs text-frost-mist">
                  Аналитический расчёт по 3D-геометрии стен, скатов кровли и светопрозрачных конструкций
                </p>
              </div>
              <div className="metric-mono flex flex-wrap items-center gap-2 text-xs">
                <span className="rounded-lg border border-timber-cream/12 bg-smoked-bark/80 px-2.5 py-1 text-timber-cream">
                  Древесина: <strong>{formatDecimalRu(pricing.bom.wallVolumeM3, 1)} м³</strong>
                </span>
                <span className="rounded-lg border border-timber-cream/12 bg-smoked-bark/80 px-2.5 py-1 text-timber-cream">
                  Кровля: <strong>{formatDecimalRu(pricing.bom.roofAreaM2, 1)} м²</strong>
                </span>
                <span className="rounded-lg border border-timber-cream/12 bg-smoked-bark/80 px-2.5 py-1 text-timber-cream">
                  Остекление: <strong>{formatDecimalRu(pricing.bom.glazingAreaM2, 1)} м²</strong>
                </span>
                <span className="rounded-lg border border-timber-cream/12 bg-smoked-bark/80 px-2.5 py-1 text-timber-cream">
                  Эко-утепление: <strong>{formatDecimalRu(pricing.bom.insulationVolumeM3, 1)} м³</strong>
                </span>
              </div>
            </div>

            <div className="mt-3 grid gap-1.5 sm:grid-cols-2 lg:grid-cols-4">
              {pricing.items.map((item) => (
                <div
                  key={item.id}
                  className={`flex flex-col justify-between rounded-xl border p-2.5 text-xs ${
                    item.includedInWarmContour
                      ? 'border-timber-cream/10 bg-smoked-bark/65'
                      : 'border-cedar-amber/30 bg-cedar-amber/[0.08]'
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[10px] text-frost-mist">
                        {item.includedInWarmContour ? 'Тёплый контур' : 'Этап 4 · Под ключ'}
                      </span>
                      <PackageCheck
                        strokeWidth={1.5}
                        className="h-3.5 w-3.5 text-cedar-amber-bright"
                      />
                    </div>
                    <div className="mt-1 font-medium leading-snug text-timber-cream">
                      {item.labelRu}
                    </div>
                    <div className="metric-mono mt-0.5 text-[10px] text-frost-mist">
                      {item.quantityLabelRu}
                    </div>
                  </div>
                  <div className="metric-mono mt-2 border-t border-timber-cream/8 pt-1.5 text-xs font-semibold text-cedar-amber-bright">
                    {formatRub(item.amountRub)}
                  </div>
                </div>
              ))}
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      {/* Main Floating Price, 4-Stage Timeline & PDF Passport Bar */}
      <div className="glass-panel pointer-events-auto flex w-full max-w-[1120px] flex-col gap-2.5 px-4 py-3 lg:flex-row lg:items-center lg:justify-between">
        {/* Left: Live Price, RUB/m², Mortgage & BOM Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-3 lg:justify-start">
          <div>
            <div className="flex items-center gap-2">
              <span className="eyebrow text-[9px] text-cedar-amber-bright">
                {activeMilestoneStage === 3
                  ? 'Тёплый контур (Этапы 1–3)'
                  : activeMilestoneStage === 4
                    ? 'Полный цикл под ключ (Этапы 1–4)'
                    : `Накопительно · Этап 1–${activeMilestoneStage}`}
              </span>
              {activeMilestoneStage !== 3 && (
                <span className="metric-mono text-[10px] text-frost-mist">
                  · Тёплый контур: {formatRub(pricing.totalWarmContourRub)}
                </span>
              )}
            </div>

            <div className="mt-0.5 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
              <span className="metric-mono text-xl font-semibold tracking-tight text-timber-cream sm:text-2xl">
                {formatRub(pricing.activeStageTotalRub)}
              </span>
              <span className="metric-mono text-xs text-frost-mist">
                {formatRub(pricing.pricePerM2Rub)}/м²
              </span>
              <span className="metric-mono text-xs text-cedar-amber-bright">
                ~{formatRub(pricing.monthlyMortgageEstimateRub)}/мес (ипотека 6%)
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              playDraftingTickSound();
              setBomOpen((prev) => !prev);
            }}
            aria-expanded={bomOpen}
            className="flex items-center gap-1 rounded-xl border border-timber-cream/14 bg-smoked-bark/70 px-2.5 py-1.5 text-[11px] text-timber-cream/90 transition-colors hover:border-cedar-amber/45 hover:text-timber-cream"
          >
            <span className="metric-mono">
              {formatDecimalRu(pricing.bom.wallVolumeM3, 0)} м³
            </span>
            <span className="text-frost-mist">· Смета</span>
            {bomOpen ? (
              <ChevronDown strokeWidth={1.5} className="h-3.5 w-3.5 text-cedar-amber-bright" />
            ) : (
              <ChevronUp strokeWidth={1.5} className="h-3.5 w-3.5 text-cedar-amber-bright" />
            )}
          </button>
        </div>

        {/* Center: 4-Step Construction & Payment Timeline Scrubber */}
        <div
          role="group"
          aria-label="Этапы строительства и поэтапной оплаты"
          className="no-scrollbar flex items-center gap-1 overflow-x-auto rounded-xl border border-timber-cream/10 bg-taiga-twilight/60 p-1"
        >
          {pricing.milestones.map((m) => {
            const isSelected = m.stageIndex === activeMilestoneStage;
            const isCompletedOrCurrent = m.stageIndex <= activeMilestoneStage;
            const meta = TIMELINE_PILL_LABELS[m.stageIndex];
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => handleStageSelect(m.stageIndex)}
                title={`${m.titleRu}: транш ${formatRub(m.amountRub)} (${m.durationDays} дн.)`}
                className={`flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] transition-all duration-200 ${
                  isSelected
                    ? 'border border-cedar-amber/60 bg-cedar-amber/22 font-medium text-timber-cream'
                    : isCompletedOrCurrent
                      ? 'border border-transparent bg-timber-cream/[0.06] text-timber-cream/85 hover:bg-timber-cream/10'
                      : 'border border-transparent text-frost-mist hover:bg-timber-cream/[0.05] hover:text-timber-cream'
                }`}
              >
                <span>{meta.shortRu}</span>
                <span
                  className={`metric-mono text-[10px] ${
                    isSelected ? 'text-cedar-amber-bright' : 'text-frost-mist'
                  }`}
                >
                  {meta.share}
                </span>
              </button>
            );
          })}
        </div>

        {/* Right: Primary Architectural Passport PDF CTA */}
        <div className="flex shrink-0 items-center justify-end gap-2">
          <div className="hidden text-right xl:block">
            <div className="metric-mono text-[10px] text-frost-mist">
              Транш этапа {activeMilestone.stageIndex} ({activeMilestone.durationDays} дн.)
            </div>
            <div className="metric-mono text-xs font-medium text-timber-cream">
              {formatRub(activeMilestone.amountRub)}
            </div>
          </div>

          <button
            type="button"
            onClick={handleOpenPassport}
            className="amber-glow flex w-full items-center justify-center gap-2 rounded-xl border border-cedar-amber-bright bg-gradient-to-r from-cedar-amber to-cedar-amber-bright px-4 py-2.5 text-xs font-semibold text-taiga-twilight transition-transform duration-150 hover:scale-[1.01] active:scale-[0.99] lg:w-auto"
          >
            <FileText strokeWidth={1.7} className="h-4 w-4 shrink-0" />
            <span>Архитектурный паспорт PDF</span>
          </button>
        </div>
      </div>
    </motion.div>
  );
}
