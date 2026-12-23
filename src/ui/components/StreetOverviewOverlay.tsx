import { ArrowRight, Sparkles } from 'lucide-react';
import { motion } from 'motion/react';
import type { CatalogHouseId } from '@/contracts';
import { CATALOG_BLUEPRINT_LIST } from '@/domain/blueprints';
import { estimateHouseCost } from '@/domain/pricing';
import { playWoodClickSound } from '@/engine/audio';
import { useSceneStore } from '@/store';
import { formatMillionsRu } from '../utils/formatters';

export function StreetOverviewOverlay() {
  const houseConfigs = useSceneStore((s) => s.houseConfigs);
  const hoveredHouseId = useSceneStore((s) => s.hoveredHouseId);
  const selectShowcaseHouse = useSceneStore((s) => s.selectShowcaseHouse);
  const enterCustomBuilder = useSceneStore((s) => s.enterCustomBuilder);
  const setHoveredHouseId = useSceneStore((s) => s.setHoveredHouseId);

  return (
    <motion.aside
      data-print="hide"
      initial={{ opacity: 0, y: 18 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 14 }}
      transition={{ duration: 0.32, ease: [0.22, 1, 0.36, 1] }}
      aria-label="Путеводитель по Кедровому кварталу"
      className="no-print glass-panel pointer-events-auto fixed bottom-4 left-4 z-20 w-[calc(100vw-2rem)] max-w-[440px] p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="eyebrow flex items-center gap-1.5 text-cedar-amber-bright">
            <span className="inline-block h-1.5 w-1.5 rounded-full bg-cedar-amber-bright animate-ember-pulse" />
            <span>Кедровый квартал · Вечерний показ</span>
          </p>
          <p className="mt-1.5 text-xs leading-relaxed text-timber-cream/85">
            Выберите один из трёх домов Искони или разверните камеру к свободному участку №4 напротив
          </p>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-3 gap-2">
        {CATALOG_BLUEPRINT_LIST.map((bp, index) => {
          const houseId = bp.id as CatalogHouseId;
          const livePrice = estimateHouseCost(bp, houseConfigs[houseId], 3).totalWarmContourRub;
          const isHovered = hoveredHouseId === houseId;

          return (
            <button
              key={bp.id}
              type="button"
              onMouseEnter={() => setHoveredHouseId(houseId)}
              onMouseLeave={() => setHoveredHouseId(null)}
              onClick={() => {
                playWoodClickSound();
                selectShowcaseHouse(houseId);
              }}
              className={`group flex flex-col justify-between rounded-xl border p-2.5 text-left transition-all duration-200 ${
                isHovered
                  ? 'border-cedar-amber/60 bg-cedar-amber/15'
                  : 'border-timber-cream/10 bg-smoked-bark/65 hover:border-cedar-amber/45 hover:bg-smoked-bark/90'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-1">
                  <span className="metric-mono text-[9px] uppercase tracking-[0.12em] text-frost-mist">
                    Уч. №{index + 1}
                  </span>
                  {bp.badgeRu && (
                    <span className="metric-mono rounded px-1 py-0.2 text-[8px] font-semibold tracking-[0.08em] bg-cedar-amber/20 text-cedar-amber-bright">
                      {bp.badgeRu}
                    </span>
                  )}
                </div>
                <div className="mt-1 font-serif text-base font-medium leading-tight text-timber-cream group-hover:text-cedar-amber-bright">
                  {bp.nameRu}
                </div>
                <div className="metric-mono mt-0.5 text-[10px] text-frost-mist">
                  {bp.specs.totalAreaM2} м² · {bp.specs.floors} эт.
                </div>
              </div>

              <div className="metric-mono mt-2 border-t border-timber-cream/8 pt-1.5 text-[11px] font-medium text-cedar-amber-bright">
                {formatMillionsRu(livePrice)}
              </div>
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onMouseEnter={() => setHoveredHouseId('custom')}
        onMouseLeave={() => setHoveredHouseId(null)}
        onClick={() => {
          playWoodClickSound();
          enterCustomBuilder();
        }}
        className="mt-2.5 flex w-full items-center justify-between rounded-xl border border-cedar-amber/45 bg-gradient-to-r from-cedar-amber/20 via-cedar-amber/12 to-transparent px-3.5 py-2.5 text-left transition-all duration-200 hover:border-cedar-amber-bright hover:from-cedar-amber/28"
      >
        <div className="flex items-center gap-2.5">
          <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-cedar-amber/40 bg-cedar-amber/18 text-cedar-amber-bright">
            <Sparkles strokeWidth={1.5} className="h-3.5 w-3.5" />
          </span>
          <div>
            <div className="text-xs font-medium text-timber-cream">
              Участок №4 · Живая лазерная геодезия
            </div>
            <div className="text-[10px] text-frost-mist">
              60–240 м² · СНиП участка · послойная 3D-сборка
            </div>
          </div>
        </div>
        <span className="flex shrink-0 items-center gap-1 text-xs font-medium text-cedar-amber-bright">
          <span>Собрать свой проект</span>
          <ArrowRight strokeWidth={1.6} className="h-3.5 w-3.5" />
        </span>
      </button>
    </motion.aside>
  );
}
