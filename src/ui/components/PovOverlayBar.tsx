import { Eye, LogOut } from 'lucide-react';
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
      initial={{ opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 16 }}
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      className="no-print glass-panel pointer-events-auto fixed bottom-5 left-1/2 z-30 flex w-[calc(100vw-2rem)] max-w-[760px] -translate-x-1/2 flex-wrap items-center justify-between gap-3 px-4 py-3"
    >
      <div className="flex items-center gap-3">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-cedar-amber/45 bg-cedar-amber/15 text-cedar-amber-bright">
          <Eye strokeWidth={1.5} className="h-4 w-4" />
        </span>
        <div>
          <div className="flex items-center gap-2">
            <span className="font-serif text-base font-medium text-timber-cream">
              {activePortal ? activePortal.labelRu : 'Взгляд от первого лица'}
            </span>
            <span className="metric-mono rounded-full border border-timber-cream/15 bg-timber-cream/[0.06] px-2 py-0.5 text-[10px] text-cedar-amber-bright">
              Высота глаз 1.65 м
            </span>
          </div>
          <p className="text-[11px] text-frost-mist">
            {activePortal
              ? `${blueprint.nameRu} · ${activePortal.subtitleRu}`
              : `${blueprint.nameRu} · Панорамный обзор с роста человека`}
          </p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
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
              className={`rounded-xl border px-2.5 py-1.5 text-xs transition-all duration-200 ${
                isCurrent
                  ? 'border-cedar-amber/55 bg-cedar-amber/20 font-medium text-timber-cream'
                  : 'border-timber-cream/10 bg-smoked-bark/65 text-frost-mist hover:border-timber-cream/25 hover:text-timber-cream'
              }`}
            >
              {portal.labelRu}
            </button>
          );
        })}

        <button
          type="button"
          onClick={() => {
            playDraftingTickSound();
            exitPovPortal();
          }}
          className="ml-1 flex items-center gap-1.5 rounded-xl border border-cedar-amber/55 bg-cedar-amber px-3 py-1.5 text-xs font-medium text-taiga-twilight transition-colors hover:bg-cedar-amber-bright"
        >
          <LogOut strokeWidth={1.6} className="h-3.5 w-3.5" />
          <span>Выйти к макету дома</span>
        </button>
      </div>
    </motion.div>
  );
}
