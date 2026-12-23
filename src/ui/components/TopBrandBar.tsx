import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Compass, Link2, Sparkles, Volume2, VolumeX } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { CatalogHouseId } from '@/contracts';
import { playDraftingTickSound, playWoodClickSound } from '@/engine/audio';
import { useSceneStore } from '@/store';
import { isCustomPlotMode } from '../hooks/useActiveHouseContext';
import { copyTextToClipboard } from '../utils/formatters';

const CATALOG_NAV_ITEMS: readonly {
  readonly id: CatalogHouseId;
  readonly labelRu: string;
  readonly areaRu: string;
  readonly hitBadge?: boolean;
}[] = [
  { id: 'begonia', labelRu: 'Бегония', areaRu: '76 м²', hitBadge: true },
  { id: 'acacia', labelRu: 'Акация', areaRu: '119 м²' },
  { id: 'junko', labelRu: 'Юнко', areaRu: '180 м²' },
];

export function TopBrandBar() {
  const mode = useSceneStore((s) => s.mode);
  const selectedHouseId = useSceneStore((s) => s.selectedHouseId);
  const soundEnabled = useSceneStore((s) => s.soundEnabled);

  const enterStreetOverview = useSceneStore((s) => s.enterStreetOverview);
  const selectShowcaseHouse = useSceneStore((s) => s.selectShowcaseHouse);
  const enterCustomBuilder = useSceneStore((s) => s.enterCustomBuilder);
  const setHoveredHouseId = useSceneStore((s) => s.setHoveredHouseId);
  const toggleSound = useSceneStore((s) => s.toggleSound);
  const getShareableUrl = useSceneStore((s) => s.getShareableUrl);

  const [shareToastOpen, setShareToastOpen] = useState(false);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const handleCopyShareLink = useCallback(async () => {
    playDraftingTickSound();
    const shareUrl = getShareableUrl();
    const hashIdx = shareUrl.indexOf('#');
    if (hashIdx !== -1 && typeof window !== 'undefined') {
      window.location.hash = shareUrl.slice(hashIdx);
    }
    await copyTextToClipboard(shareUrl);

    setShareToastOpen(true);
    if (toastTimerRef.current !== null) {
      clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = setTimeout(() => {
      setShareToastOpen(false);
    }, 3200);
  }, [getShareableUrl]);

  const isCustomActive = isCustomPlotMode(mode);
  const isOverviewActive = mode === 'STREET_OVERVIEW';

  return (
    <header
      data-print="hide"
      className="no-print pointer-events-none fixed inset-x-0 top-0 z-30 flex flex-col items-center px-3 pt-3 sm:px-4"
    >
      <div className="flex w-full items-center justify-between gap-2.5">
        {/* Left: Dual Brand Lockup */}
        <button
          type="button"
          onClick={() => {
            playDraftingTickSound();
            enterStreetOverview();
          }}
          className="glass-panel pointer-events-auto group flex shrink-0 items-center gap-3 px-3.5 py-2 text-left transition-colors duration-200 hover:border-cedar-amber/40"
          title="Вернуться к панораме Кедрового квартала"
        >
          <span
            aria-hidden="true"
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-cedar-amber/35 bg-cedar-amber/12 text-cedar-amber-bright transition-transform duration-300 group-hover:scale-105"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none">
              <path
                d="M12 3L5 11.2H9.2L5.8 16.5H10.5V21H13.5V16.5H18.2L14.8 11.2H19L12 3Z"
                stroke="currentColor"
                strokeWidth="1.4"
                strokeLinejoin="round"
              />
            </svg>
          </span>
          <div className="leading-tight">
            <div className="flex items-center gap-1.5 font-serif text-[15px] font-semibold tracking-[0.14em] text-timber-cream sm:text-base">
              <span>КЕДР</span>
              <span className="text-cedar-amber-bright">×</span>
              <span>ИСКОНИ</span>
            </div>
            <p className="hidden text-[10px] tracking-[0.06em] text-frost-mist xl:block">
              С 1995 · Завод клееного бруса и кедра
            </p>
          </div>
        </button>

        {/* Center: Navigation Pill Bar */}
        <nav
          aria-label="Навигация по кварталу и проектам"
          className="glass-panel no-scrollbar pointer-events-auto flex max-w-full items-center gap-1 overflow-x-auto p-1"
        >
          <button
            type="button"
            onClick={() => {
              playDraftingTickSound();
              enterStreetOverview();
            }}
            className={`flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium transition-all duration-200 ${
              isOverviewActive
                ? 'bg-timber-cream/14 text-timber-cream shadow-inner'
                : 'text-frost-mist hover:bg-timber-cream/[0.06] hover:text-timber-cream'
            }`}
          >
            <Compass strokeWidth={1.5} className="h-3.5 w-3.5 text-cedar-amber-bright" />
            <span>Квартал</span>
          </button>

          <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-timber-cream/10" />

          {CATALOG_NAV_ITEMS.map((item) => {
            const isActive = !isOverviewActive && !isCustomActive && selectedHouseId === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setHoveredHouseId(item.id)}
                onMouseLeave={() => setHoveredHouseId(null)}
                onClick={() => {
                  playWoodClickSound();
                  selectShowcaseHouse(item.id);
                }}
                className={`flex shrink-0 items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs transition-all duration-200 ${
                  isActive
                    ? 'border border-cedar-amber/45 bg-cedar-amber/18 font-medium text-timber-cream'
                    : 'border border-transparent text-timber-cream/85 hover:bg-timber-cream/[0.06] hover:text-timber-cream'
                }`}
              >
                <span>{item.labelRu}</span>
                <span className="metric-mono text-[11px] text-frost-mist">· {item.areaRu}</span>
                {item.hitBadge && (
                  <span className="metric-mono rounded-full border border-cedar-amber/45 bg-cedar-amber/20 px-1.5 py-0.2 text-[9px] font-semibold tracking-[0.1em] text-cedar-amber-bright">
                    ХИТ
                  </span>
                )}
              </button>
            );
          })}

          <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-timber-cream/10" />

          <button
            type="button"
            onMouseEnter={() => setHoveredHouseId('custom')}
            onMouseLeave={() => setHoveredHouseId(null)}
            onClick={() => {
              playWoodClickSound();
              enterCustomBuilder();
            }}
            className={`flex shrink-0 items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-all duration-200 ${
              isCustomActive
                ? 'amber-glow border-cedar-amber-bright bg-cedar-amber text-taiga-twilight'
                : 'border-cedar-amber/55 bg-cedar-amber/14 text-cedar-amber-bright hover:border-cedar-amber-bright hover:bg-cedar-amber/24'
            }`}
          >
            <Sparkles strokeWidth={1.5} className="h-3.5 w-3.5" />
            <span>Участок №4 · Свой дом</span>
          </button>
        </nav>

        {/* Right: Utilities (Share 3D URL + Procedural Soundscape) */}
        <div className="glass-panel pointer-events-auto flex shrink-0 items-center gap-1 p-1">
          <button
            type="button"
            onClick={handleCopyShareLink}
            className="flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs text-timber-cream/90 transition-colors hover:bg-timber-cream/[0.08] hover:text-timber-cream"
            title="Скопировать прямую ссылку на текущую 3D-конфигурацию"
          >
            {shareToastOpen ? (
              <Check strokeWidth={1.6} className="h-3.5 w-3.5 text-cedar-amber-bright" />
            ) : (
              <Link2 strokeWidth={1.5} className="h-3.5 w-3.5 text-cedar-amber-bright" />
            )}
            <span className="hidden md:inline">3D-ссылка</span>
          </button>

          <span aria-hidden="true" className="h-4 w-px bg-timber-cream/10" />

          <button
            type="button"
            onClick={() => toggleSound()}
            aria-pressed={soundEnabled}
            className={`flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs transition-colors ${
              soundEnabled
                ? 'bg-cedar-amber/16 text-cedar-amber-bright'
                : 'text-frost-mist hover:bg-timber-cream/[0.08] hover:text-timber-cream'
            }`}
            title={
              soundEnabled
                ? 'Выключить атмосферу квартала и тактильный звук кедра'
                : 'Включить зимний воздух, камин и акустику дерева'
            }
          >
            {soundEnabled ? (
              <span className="flex h-3.5 items-end gap-[2px]" aria-hidden="true">
                <motion.span
                  animate={{ height: ['35%', '95%', '45%'] }}
                  transition={{ duration: 0.9, repeat: Infinity, ease: 'easeInOut' }}
                  className="w-[2px] rounded-full bg-cedar-amber-bright"
                />
                <motion.span
                  animate={{ height: ['90%', '40%', '100%'] }}
                  transition={{ duration: 0.75, repeat: Infinity, ease: 'easeInOut' }}
                  className="w-[2px] rounded-full bg-cedar-amber-bright"
                />
                <motion.span
                  animate={{ height: ['50%', '85%', '35%'] }}
                  transition={{ duration: 1.05, repeat: Infinity, ease: 'easeInOut' }}
                  className="w-[2px] rounded-full bg-cedar-amber-bright"
                />
              </span>
            ) : (
              <VolumeX strokeWidth={1.5} className="h-3.5 w-3.5" />
            )}
            <span className="hidden sm:inline">Звук</span>
            {soundEnabled && <Volume2 strokeWidth={1.5} className="hidden h-3 w-3 lg:inline" />}
          </button>
        </div>
      </div>

      {/* Floating Editorial Toast for Shareable 3D Link */}
      <AnimatePresence>
        {shareToastOpen && (
          <motion.div
            initial={{ opacity: 0, y: -10, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.97 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            role="status"
            className="glass-panel pointer-events-auto mt-2.5 flex items-center gap-2 border-cedar-amber/45 px-4 py-2 text-xs text-timber-cream"
          >
            <Check strokeWidth={1.6} className="h-3.5 w-3.5 text-cedar-amber-bright" />
            <span>Ссылка на вашу 3D-конфигурацию скопирована</span>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
}
