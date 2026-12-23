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
      className="no-print arch-sheet pointer-events-auto fixed inset-x-3 bottom-3 z-20 max-h-[190px] p-3.5 md:inset-x-auto md:bottom-5 md:left-5 md:max-h-none md:w-[440px] md:p-5"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h1 className="display-title text-[20px] md:text-[26px]">Кедровый квартал</h1>
        <span className="metric-mono text-[10.5px] text-[#8C939B] md:hidden">
          3 дома + участок №4
        </span>
      </div>

      <p className="mt-1 hidden text-[12px] leading-relaxed text-[#8C939B] md:block">
        Три реализованных дома Искони и свободный участок для вашего проекта.
      </p>

      {/* 3-Column Architectural Index separated by vertical hairlines */}
      <div className="my-2.5 grid grid-cols-3 divide-x divide-white/[0.08] border-y border-white/[0.08] md:my-4">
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
              className={`group flex flex-col justify-between py-2 text-left transition-colors md:py-3.5 ${
                index === 0 ? 'pr-2.5 md:pr-3' : index === 1 ? 'px-2.5 md:px-3' : 'pl-2.5 md:pl-3'
              } ${isHovered ? 'bg-white/[0.04]' : 'hover:bg-white/[0.03] active:bg-white/[0.05]'}`}
            >
              <div className="flex items-baseline justify-between gap-1 md:block">
                <span className="metric-mono hidden text-[10.5px] text-[#8C939B] md:inline">
                  {indexStr}
                </span>
                <div className="font-serif text-[16px] font-medium leading-tight text-[#EFECE6] transition-colors group-hover:text-white md:mt-0.5 md:text-[19px]">
                  {bp.nameRu}
                </div>
                <span className="metric-mono text-[10.5px] text-[#8C939B] md:hidden">
                  {bp.specs.totalAreaM2} м²
                </span>
              </div>

              <div className="mt-1 space-y-0.5 md:mt-2">
                <div className="metric-mono hidden text-[11px] text-[#8C939B] md:block">
                  {bp.specs.totalAreaM2} м²
                </div>
                <div className="metric-mono text-[11px] text-[#EFECE6]/90 md:text-[11.5px]">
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
        className="group flex w-full items-center justify-between pt-0.5 text-left text-[12px] transition-colors md:text-[12.5px]"
      >
        <span className="flex items-baseline gap-2">
          <span className="metric-mono text-[10.5px] text-[#8C939B]">04</span>
          <span className="text-[#EFECE6]/90 transition-colors group-hover:text-[#EFECE6] md:hidden">
            Свой проект на участке напротив
          </span>
          <span className="hidden text-[#EFECE6]/90 transition-colors group-hover:text-[#EFECE6] md:inline">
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
