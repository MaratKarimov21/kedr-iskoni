import { motion } from 'motion/react';
import { getCatalogBlueprint } from '@/domain/blueprints';
import { generateCustomBlueprint } from '@/domain/custom-generator';
import { playDraftingTickSound } from '@/engine/audio';
import { useSceneStore } from '@/store';

export function PovOverlayBar() {
  const selectedHouseId = useSceneStore((s) => s.selectedHouseId);
  const customParams = useSceneStore((s) => s.customParams);
  const activePovPortalId = useSceneStore((s) => s.activePovPortalId);
  const enterPovPortal = useSceneStore((s) => s.enterPovPortal);
  const exitPovPortal = useSceneStore((s) => s.exitPovPortal);

  const blueprint = selectedHouseId
    ? getCatalogBlueprint(selectedHouseId)
    : generateCustomBlueprint(customParams);

  const portals = blueprint.povPortals;
  const activePortal =
    portals.find((p) => p.id === activePovPortalId) ?? portals[0] ?? null;

  return (
    <motion.div
      data-print="hide"
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 10 }}
      transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      className="no-print arch-sheet pointer-events-auto fixed bottom-2.5 left-1/2 z-30 flex w-[calc(100vw-1rem)] max-w-[720px] -translate-x-1/2 flex-col gap-2.5 px-3 py-2.5 min-[360px]:px-3.5 sm:bottom-5 sm:w-[calc(100vw-2rem)] sm:flex-row sm:items-center sm:justify-between sm:gap-4 sm:px-5 sm:py-3"
    >
      <div className="flex items-center justify-between gap-2 sm:block">
        <div className="min-w-0">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="font-serif text-[17px] font-medium text-[#EFECE6] sm:text-[18px]">
              {activePortal ? activePortal.labelRu : 'Ракурс человека'}
            </span>
            <span className="metric-mono whitespace-nowrap text-[11px] text-[#8C939B]">
              отм.&nbsp;1,65&nbsp;м
            </span>
          </div>
          <p className="truncate text-[11.5px] text-[#8C939B]">
            {activePortal
              ? `${blueprint.nameRu} · ${activePortal.subtitleRu}`
              : `${blueprint.nameRu} · Вид с высоты человеческого роста`}
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            playDraftingTickSound();
            exitPovPortal();
          }}
          className="flex h-9 shrink-0 items-center whitespace-nowrap rounded-md border border-white/14 bg-white/[0.06] px-3 text-[11.5px] font-medium text-[#EFECE6] transition-colors active:bg-white/[0.12] sm:hidden"
        >
          ← К макету
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px] sm:justify-end sm:gap-3">
        <div className="no-scrollbar flex max-w-full items-center gap-1.5 overflow-x-auto">
          {portals.map((portal) => {
            const isCurrent = activePortal?.id === portal.id;
            return (
              <button
                key={portal.id}
                type="button"
                onClick={() => {
                  playDraftingTickSound();
                  enterPovPortal(portal.id, portal.floor);
                }}
                className={`flex min-h-[32px] shrink-0 items-center whitespace-nowrap rounded-md border px-2.5 py-1 text-[11.5px] transition-colors sm:text-[12px] ${
                  isCurrent
                    ? 'border-[#C4935F]/50 bg-white/[0.09] font-medium text-[#EFECE6]'
                    : 'border-white/[0.07] bg-white/[0.025] text-[#8C939B] hover:text-[#EFECE6]'
                }`}
              >
                {portal.labelRu}
              </button>
            );
          })}
        </div>

        <span aria-hidden="true" className="hidden h-3.5 w-px bg-white/12 sm:inline-block" />

        <button
          type="button"
          onClick={() => {
            playDraftingTickSound();
            exitPovPortal();
          }}
          className="hidden h-9 shrink-0 items-center whitespace-nowrap rounded-md border border-white/12 bg-white/[0.05] px-3 text-[12px] font-medium text-[#EFECE6] transition-colors hover:bg-white/[0.1] sm:flex"
        >
          ← К макету
        </button>
      </div>
    </motion.div>
  );
}
