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
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 10 }}
      transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
      aria-label="Индекс Кедрового квартала"
      className="no-print arch-sheet pointer-events-auto fixed bottom-5 left-5 z-20 w-[calc(100vw-2.5rem)] max-w-[440px] p-5"
    >
      <h1 className="display-title text-[26px]">Кедровый квартал</h1>
      <p className="mt-1 text-[12px] leading-relaxed text-[#8C939B]">
        Три реализованных дома Искони и свободный участок для вашего проекта.
      </p>

      {/* 3-Column Architectural Index separated by vertical hairlines */}
      <div className="my-4 grid grid-cols-3 divide-x divide-white/[0.08] border-y border-white/[0.08]">
        {CATALOG_BLUEPRINT_LIST.map((bp, index) => {
          const houseId = bp.id as CatalogHouseId;
          const livePrice = estimateHouseCost(bp, houseConfigs[houseId], 3).totalWarmContourRub;
          const isHovered = hoveredHouseId === houseId;
          const indexStr = String(index + 1).padStart(2, '0');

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
              className={`group flex flex-col justify-between py-3.5 text-left transition-colors ${
                index === 0 ? 'pr-3' : index === 1 ? 'px-3' : 'pl-3'
              } ${isHovered ? 'bg-white/[0.04]' : 'hover:bg-white/[0.03]'}`}
            >
              <div>
                <span className="metric-mono text-[10.5px] text-[#8C939B]">{indexStr}</span>
                <div className="mt-0.5 font-serif text-[19px] font-medium leading-tight text-[#EFECE6] transition-colors group-hover:text-white">
                  {bp.nameRu}
                </div>
              </div>

              <div className="mt-2 space-y-0.5">
                <div className="metric-mono text-[11px] text-[#8C939B]">
                  {bp.specs.totalAreaM2} м²
                </div>
                <div className="metric-mono text-[11.5px] text-[#EFECE6]/90">
                  {formatMillionsRu(livePrice)}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Plot #4 Editorial Link */}
      <button
        type="button"
        onMouseEnter={() => setHoveredHouseId('custom')}
        onMouseLeave={() => setHoveredHouseId(null)}
        onClick={() => {
          playWoodClickSound();
          enterCustomBuilder();
        }}
        className="group flex w-full items-center justify-between pt-0.5 text-left text-[12.5px] transition-colors"
      >
        <span className="flex items-baseline gap-2.5">
          <span className="metric-mono text-[10.5px] text-[#8C939B]">04</span>
          <span className="text-[#EFECE6]/90 transition-colors group-hover:text-[#EFECE6]">
            Индивидуальный проект на участке напротив
          </span>
        </span>
        <span
          aria-hidden="true"
          className="text-[#C4935F] transition-transform duration-200 group-hover:translate-x-0.5"
        >
          →
        </span>
      </button>
    </motion.aside>
  );
}
