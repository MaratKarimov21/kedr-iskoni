import { Fragment, useCallback, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { MilestoneStageIndex } from '@/contracts';
import { estimateHouseCost, formatRub } from '@/domain/pricing';
import { playDraftingTickSound, playWoodClickSound } from '@/engine/audio';
import { useSceneStore } from '@/store';
import { useActiveHouseContext } from '../hooks/useActiveHouseContext';
import { formatDecimalRu } from '../utils/formatters';

const STAGE_TRACK_STEPS: Readonly<
  Record<MilestoneStageIndex, { roman: string; labelRu: string; share: string }>
> = {
  1: { roman: 'I', labelRu: 'Фундамент', share: '15%' },
  2: { roman: 'II', labelRu: 'Стены', share: '45%' },
  3: { roman: 'III', labelRu: 'Контур', share: '25%' },
  4: { roman: 'IV', labelRu: 'Под ключ', share: '15%' },
};

function captureWebglCanvasSnapshot(): string | null {
  if (typeof window !== 'undefined') {
    try {
      const hookSnapshot = (
        window as unknown as { __captureKedrSnapshot?: () => string | null }
      ).__captureKedrSnapshot?.();
      if (typeof hookSnapshot === 'string' && hookSnapshot.startsWith('data:image/')) {
        return hookSnapshot;
      }
    } catch {
      // Fall back to direct canvas capture
    }
  }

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
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 10 }}
      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      className="no-print pointer-events-none fixed bottom-4 left-4 right-4 z-20 flex flex-col lg:right-[384px]"
    >
      {/* Expandable Hairline Cost & Physical BOM Schedule */}
      <AnimatePresence>
        {bomOpen && (
          <motion.section
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            aria-label="Позиционная смета и ведомость объёмов материалов"
            className="arch-sheet pointer-events-auto mb-2.5 w-full p-5"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-3 border-b border-white/[0.08] pb-3">
              <div>
                <p className="section-label">Ведомость объёмов и смета · {blueprint.nameRu}</p>
              </div>
              <p className="metric-mono text-[11.5px] text-[#8C939B]">
                Древесина{' '}
                <span className="text-[#EFECE6]">
                  {formatDecimalRu(pricing.bom.wallVolumeM3, 1)} м³
                </span>
                <span className="mx-2 text-white/20">·</span>
                Кровля{' '}
                <span className="text-[#EFECE6]">
                  {formatDecimalRu(pricing.bom.roofAreaM2, 1)} м²
                </span>
                <span className="mx-2 text-white/20">·</span>
                Остекление{' '}
                <span className="text-[#EFECE6]">
                  {formatDecimalRu(pricing.bom.glazingAreaM2, 1)} м²
                </span>
                <span className="mx-2 text-white/20">·</span>
                Утепление{' '}
                <span className="text-[#EFECE6]">
                  {formatDecimalRu(pricing.bom.insulationVolumeM3, 1)} м³
                </span>
              </p>
            </div>

            <div className="scrollbar-architectural mt-1 max-h-[260px] divide-y divide-white/[0.06] overflow-y-auto text-[12px]">
              {pricing.items.map((item) => (
                <div
                  key={item.id}
                  className="flex items-baseline justify-between gap-4 py-2"
                >
                  <div className="min-w-0 flex-1">
                    <span className="text-[#EFECE6]">{item.labelRu}</span>
                    <span className="metric-mono ml-2.5 text-[11px] text-[#8C939B]">
                      {item.quantityLabelRu}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-baseline gap-4">
                    <span className="hidden text-[11px] text-[#8C939B] sm:inline">
                      {item.includedInWarmContour ? 'Тёплый контур' : 'IV Под ключ'}
                    </span>
                    <span className="metric-mono font-medium text-[#EFECE6]">
                      {formatRub(item.amountRub)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </motion.section>
        )}
      </AnimatePresence>

      {/* Single Sleek 60px Horizontal Architectural Ledger */}
      <div className="arch-sheet pointer-events-auto flex w-full flex-col justify-between gap-2.5 px-4 py-2.5 lg:h-[60px] lg:flex-row lg:items-center lg:gap-4 lg:py-0">
        {/* Left: Total Price + RUB/m² & Mortgage + Clean Смета Toggle */}
        <div className="flex shrink-0 items-center justify-between gap-3 lg:justify-start">
          <div>
            <div className="metric-mono text-[20px] font-medium leading-none tracking-tight text-[#EFECE6] xl:text-[22px]">
              {formatRub(pricing.activeStageTotalRub)}
            </div>
            <div className="metric-mono mt-1 text-[11px] leading-none text-[#8C939B]">
              {formatRub(pricing.pricePerM2Rub)}/м² · от{' '}
              {formatRub(pricing.monthlyMortgageEstimateRub)}/мес
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              playDraftingTickSound();
              setBomOpen((prev) => !prev);
            }}
            aria-expanded={bomOpen}
            className="flex items-center gap-1 border-l border-white/[0.08] pl-3 text-[12px] text-[#8C939B] transition-colors hover:text-[#EFECE6]"
          >
            <span>Смета</span>
            {bomOpen ? (
              <ChevronDown strokeWidth={1.5} className="h-3.5 w-3.5" />
            ) : (
              <ChevronUp strokeWidth={1.5} className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        {/* Center: 4-Step Connected Architectural Progress Track */}
        <div
          role="group"
          aria-label="Этапы строительства и поэтапной оплаты"
          className="no-scrollbar flex min-w-0 flex-1 items-center justify-start overflow-x-auto lg:justify-center"
        >
          <div className="flex items-center">
            {pricing.milestones.map((m, index) => {
              const isSelected = m.stageIndex === activeMilestoneStage;
              const isReached = m.stageIndex <= activeMilestoneStage;
              const step = STAGE_TRACK_STEPS[m.stageIndex];

              return (
                <Fragment key={m.id}>
                  {index > 0 && (
                    <span
                      aria-hidden="true"
                      className={`mx-1.5 h-px w-2.5 shrink-0 transition-colors xl:mx-2.5 xl:w-4 ${
                        isReached ? 'bg-[#C4935F]/75' : 'bg-white/12'
                      }`}
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => handleStageSelect(m.stageIndex)}
                    title={`${m.titleRu}: ${formatRub(m.amountRub)} (${m.durationDays} дн.)`}
                    className={`relative flex shrink-0 items-baseline gap-1 rounded px-1.5 py-1 text-[11.5px] transition-colors ${
                      isSelected
                        ? 'bg-white/[0.07] font-medium text-[#EFECE6]'
                        : isReached
                          ? 'text-[#EFECE6]/80 hover:text-[#EFECE6]'
                          : 'text-[#8C939B] hover:text-[#EFECE6]'
                    }`}
                  >
                    <span
                      className={`metric-mono text-[10.5px] ${
                        isSelected
                          ? 'text-[#C4935F]'
                          : isReached
                            ? 'text-[#EFECE6]/70'
                            : 'text-[#8C939B]/75'
                      }`}
                    >
                      {step.roman}
                    </span>
                    <span>{step.labelRu}</span>
                    <span className="metric-mono text-[10.5px] text-[#8C939B]">
                      {step.share}
                    </span>
                  </button>
                </Fragment>
              );
            })}
          </div>
        </div>

        {/* Right: Single Primary Action Button (#C4935F) */}
        <div className="flex shrink-0 items-center justify-end">
          <button
            type="button"
            onClick={handleOpenPassport}
            className="btn-primary-bronze w-full px-3.5 py-2 text-[12px] lg:w-auto"
          >
            Паспорт проекта (PDF)
          </button>
        </div>
      </div>
    </motion.div>
  );
}
