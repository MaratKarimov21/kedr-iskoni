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
      className="no-print arch-sheet arch-landscape-street pointer-events-auto fixed inset-x-2.5 bottom-2.5 z-20 p-3 min-[360px]:p-3.5 md:inset-x-auto md:bottom-5 md:left-5 md:w-[440px] md:p-5"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h1 className="display-title text-[20px] md:text-[26px]">Кедровый квартал</h1>
        <span className="metric-mono whitespace-nowrap text-[10.5px] text-[#8C939B] md:hidden">
          3&nbsp;дома&nbsp;+&nbsp;уч.&nbsp;№4
        </span>
      </div>

      <p className="mt-1 hidden text-[12px] leading-relaxed text-[#8C939B] md:block">
        Три реализованных дома Искони и свободный участок для вашего проекта.
      </p>

      {/* 3-Column Architectural Index separated by vertical hairlines — zero orphan unit wraps */}
      <div className="my-2 grid grid-cols-3 divide-x divide-white/[0.08] border-y border-white/[0.08] md:my-4">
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
              className={`group flex min-w-0 flex-col justify-between py-2.5 text-left transition-colors md:py-3.5 ${
                index === 0
                  ? 'pr-2 min-[360px]:pr-2.5 md:pr-3'
                  : index === 1
                    ? 'px-2 min-[360px]:px-2.5 md:px-3'
                    : 'pl-2 min-[360px]:pl-2.5 md:pl-3'
              } ${isHovered ? 'bg-white/[0.04]' : 'hover:bg-white/[0.03] active:bg-white/[0.05]'}`}
            >
              <div>
                <span className="metric-mono hidden text-[10.5px] text-[#8C939B] md:inline">
                  {indexStr}
                </span>
                <div className="truncate font-serif text-[16px] font-medium leading-tight text-[#EFECE6] transition-colors group-hover:text-white min-[360px]:text-[17px] md:mt-0.5 md:text-[19px]">
                  {bp.nameRu}
                </div>
              </div>

              <div className="mt-1.5 space-y-0.5 md:mt-2">
                <div className="metric-mono whitespace-nowrap text-[10.5px] text-[#8C939B] md:text-[11px]">
                  <span>{bp.specs.totalAreaM2}&nbsp;м²</span>
                  <span className="hidden min-[385px]:inline md:hidden">
                    &nbsp;·&nbsp;{bp.specs.floors}&nbsp;эт.
                  </span>
                </div>
                <div className="metric-mono whitespace-nowrap text-[10.5px] font-medium text-[#EFECE6]/92 min-[360px]:text-[11px] md:font-normal md:text-[11.5px]">
                  {formatMillionsRu(livePrice)}
                </div>
              </div>
            </button>
          );
        })}
      </div>

      {/* Plot #4 Editorial Link (comfortable >= 38px touch target) */}
      <button
        type="button"
        onMouseEnter={() => setHoveredHouseId('custom')}
        onMouseLeave={() => setHoveredHouseId(null)}
        onClick={() => {
          playWoodClickSound();
          enterCustomBuilder();
        }}
        className="group -mb-1 flex min-h-[38px] w-full items-center justify-between gap-2 py-1.5 text-left text-[12px] transition-colors md:mb-0 md:min-h-0 md:py-0 md:pt-0.5 md:text-[12.5px]"
      >
        <span className="flex min-w-0 items-baseline gap-2">
          <span className="metric-mono shrink-0 text-[10.5px] text-[#8C939B]">04</span>
          <span className="truncate text-[#EFECE6]/90 transition-colors group-hover:text-[#EFECE6] md:hidden">
            Свой проект на участке напротив
          </span>
          <span className="hidden text-[#EFECE6]/90 transition-colors group-hover:text-[#EFECE6] md:inline">
            Индивидуальный проект на участке напротив
          </span>
        </span>
        <span
          aria-hidden="true"
          className="shrink-0 text-[#C4935F] transition-transform duration-200 group-hover:translate-x-0.5"
        >
          →
        </span>
      </button>
    </motion.aside>
  );
}
