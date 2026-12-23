import { Fragment } from 'react';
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
      className="no-print arch-sheet pointer-events-auto fixed bottom-3 left-1/2 z-30 flex w-[calc(100vw-1.5rem)] max-w-[720px] -translate-x-1/2 flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 sm:bottom-5 sm:w-[calc(100vw-2rem)] sm:gap-4 sm:px-5 sm:py-3"
    >
      <div>
        <div className="flex items-baseline gap-2.5">
          <span className="font-serif text-[17px] font-medium text-[#EFECE6] sm:text-[18px]">
            {activePortal ? activePortal.labelRu : 'Ракурс человека'}
          </span>
          <span className="metric-mono whitespace-nowrap text-[11px] text-[#8C939B]">
            отм. 1,65 м
          </span>
        </div>
        <p className="text-[11.5px] text-[#8C939B]">
          {activePortal
            ? `${blueprint.nameRu} · ${activePortal.subtitleRu}`
            : `${blueprint.nameRu} · Вид с высоты человеческого роста`}
        </p>
      </div>

      <div className="flex w-full flex-wrap items-center justify-between gap-3 text-[12px] sm:w-auto sm:justify-end">
        <div className="flex flex-wrap items-center gap-1.5">
          {portals.map((portal, index) => {
            const isCurrent = activePortal?.id === portal.id;
            return (
              <Fragment key={portal.id}>
                {index > 0 && <span className="text-[#8C939B]/50">·</span>}
                <button
                  type="button"
                  onClick={() => {
                    playDraftingTickSound();
                    enterPovPortal(portal.id, portal.floor);
                  }}
                  className={`whitespace-nowrap transition-colors ${
                    isCurrent
                      ? 'font-medium text-[#EFECE6] underline decoration-[#C4935F] underline-offset-4'
                      : 'text-[#8C939B] hover:text-[#EFECE6]'
                  }`}
                >
                  {portal.labelRu}
                </button>
              </Fragment>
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
          className="shrink-0 whitespace-nowrap rounded-md border border-white/12 bg-white/[0.05] px-3 py-1.5 text-[12px] font-medium text-[#EFECE6] transition-colors hover:bg-white/[0.1]"
        >
          ← К макету
        </button>
      </div>
    </motion.div>
  );
}
