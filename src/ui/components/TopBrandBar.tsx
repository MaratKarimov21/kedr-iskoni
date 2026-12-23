import { useCallback, useEffect, useRef, useState } from 'react';
import { SEASONS, TIMES_OF_DAY } from '@/contracts';
import type { CatalogHouseId } from '@/contracts';
import { playDraftingTickSound, playWoodClickSound } from '@/engine/audio';
import { useSceneStore } from '@/store';
import { isCustomPlotMode } from '../hooks/useActiveHouseContext';
import {
  SEASON_LABELS_RU,
  TIME_OF_DAY_LABELS_RU,
  copyTextToClipboard,
  formatSunTimeRu,
} from '../utils/formatters';

const CATALOG_NAV_ITEMS: readonly {
  readonly id: CatalogHouseId;
  readonly labelRu: string;
  readonly areaNumber: string;
}[] = [
  { id: 'begonia', labelRu: 'Бегония', areaNumber: '76' },
  { id: 'acacia', labelRu: 'Акация', areaNumber: '119' },
  { id: 'junko', labelRu: 'Юнко', areaNumber: '180' },
];

export function TopBrandBar() {
  const mode = useSceneStore((s) => s.mode);
  const selectedHouseId = useSceneStore((s) => s.selectedHouseId);
  const season = useSceneStore((s) => s.season);
  const timeOfDay = useSceneStore((s) => s.timeOfDay);
  const sunHour = useSceneStore((s) => s.sunHour);
  const sunCompassOpen = useSceneStore((s) => s.sunCompassOpen);
  const soundEnabled = useSceneStore((s) => s.soundEnabled);

  const enterStreetOverview = useSceneStore((s) => s.enterStreetOverview);
  const selectShowcaseHouse = useSceneStore((s) => s.selectShowcaseHouse);
  const enterCustomBuilder = useSceneStore((s) => s.enterCustomBuilder);
  const setHoveredHouseId = useSceneStore((s) => s.setHoveredHouseId);
  const setSeason = useSceneStore((s) => s.setSeason);
  const setTimeOfDay = useSceneStore((s) => s.setTimeOfDay);
  const toggleSunCompass = useSceneStore((s) => s.toggleSunCompass);
  const toggleSound = useSceneStore((s) => s.toggleSound);
  const getShareableUrl = useSceneStore((s) => s.getShareableUrl);

  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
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

    setCopied(true);
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
    }
    timerRef.current = setTimeout(() => {
      setCopied(false);
    }, 2600);
  }, [getShareableUrl]);

  const isCustomActive = isCustomPlotMode(mode);
  const isOverviewActive = mode === 'STREET_OVERVIEW';

  return (
    <header
      data-print="hide"
      className="no-print arch-topbar pointer-events-auto fixed inset-x-0 top-0 z-30 flex h-[52px] items-center justify-between gap-4 px-4 lg:px-5"
    >
      {/* Left: Quiet Architectural Wordmark */}
      <button
        type="button"
        onClick={() => {
          playDraftingTickSound();
          enterStreetOverview();
        }}
        className="group flex shrink-0 items-center gap-2.5 text-left transition-opacity hover:opacity-85"
        title="Панорама Кедрового квартала"
      >
        <span className="font-serif text-[15px] font-medium tracking-[0.14em] text-[#EFECE6] sm:text-[16px]">
          <span>КЕДР</span>
          <span className="mx-1.5 text-[#C4935F]">×</span>
          <span>ИСКОНИ</span>
        </span>
        <span aria-hidden="true" className="hidden h-3.5 w-px bg-white/14 sm:inline-block" />
        <span className="hidden text-[11.5px] text-[#8C939B] sm:inline">с 1995</span>
      </button>

      {/* Center: Typographic Navigation with 1.5px Active Indicator */}
      <nav
        aria-label="Навигация по кварталу и проектам"
        className="no-scrollbar flex h-full items-center gap-4 overflow-x-auto sm:gap-6"
      >
        <button
          type="button"
          onClick={() => {
            playDraftingTickSound();
            enterStreetOverview();
          }}
          className={`relative flex h-full shrink-0 items-center text-[13px] transition-colors ${
            isOverviewActive
              ? 'font-medium text-[#EFECE6]'
              : 'text-[#8C939B] hover:text-[#EFECE6]'
          }`}
        >
          <span>Квартал</span>
          {isOverviewActive && (
            <span
              aria-hidden="true"
              className="absolute inset-x-0 bottom-0 h-[1.5px] bg-[#EFECE6]"
            />
          )}
        </button>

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
              className={`relative flex h-full shrink-0 items-center gap-1.5 text-[13px] transition-colors ${
                isActive
                  ? 'font-medium text-[#EFECE6]'
                  : 'text-[#8C939B] hover:text-[#EFECE6]'
              }`}
            >
              <span>{item.labelRu}</span>
              <span
                className={`metric-mono text-[11.5px] ${
                  isActive ? 'text-[#EFECE6]/80' : 'text-[#8C939B]/75'
                }`}
              >
                {item.areaNumber}
              </span>
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute inset-x-0 bottom-0 h-[1.5px] bg-[#EFECE6]"
                />
              )}
            </button>
          );
        })}

        <button
          type="button"
          onMouseEnter={() => setHoveredHouseId('custom')}
          onMouseLeave={() => setHoveredHouseId(null)}
          onClick={() => {
            playWoodClickSound();
            enterCustomBuilder();
          }}
          className={`relative flex h-full shrink-0 items-center text-[13px] transition-colors ${
            isCustomActive
              ? 'font-medium text-[#EFECE6]'
              : 'text-[#8C939B] hover:text-[#EFECE6]'
          }`}
        >
          <span>Индивидуальный проект</span>
          {isCustomActive && (
            <span
              aria-hidden="true"
              className="absolute inset-x-0 bottom-0 h-[1.5px] bg-[#EFECE6]"
            />
          )}
        </button>
      </nav>

      {/* Right: Integrated Environment & Utility Strip */}
      <div className="flex shrink-0 items-center gap-2">
        {/* Seasons Segmented Control */}
        <div
          role="group"
          aria-label="Сезон года"
          className="hidden items-center rounded-md bg-white/[0.03] p-0.5 xl:flex"
        >
          {SEASONS.map((s) => {
            const active = season === s;
            return (
              <button
                key={s}
                type="button"
                onClick={() => {
                  playDraftingTickSound();
                  setSeason(s);
                }}
                className={`rounded-[5px] px-2 py-1 text-[11.5px] transition-colors ${
                  active
                    ? 'bg-white/[0.09] font-medium text-[#EFECE6]'
                    : 'text-[#8C939B] hover:text-[#EFECE6]'
                }`}
              >
                {SEASON_LABELS_RU[s]}
              </button>
            );
          })}
        </div>

        <span aria-hidden="true" className="hidden h-3.5 w-px bg-white/10 xl:inline-block" />

        {/* Time of Day Segmented Control */}
        <div
          role="group"
          aria-label="Время суток"
          className="hidden items-center rounded-md bg-white/[0.03] p-0.5 lg:flex"
        >
          {TIMES_OF_DAY.map((t) => {
            const active = timeOfDay === t;
            return (
              <button
                key={t}
                type="button"
                onClick={() => {
                  playDraftingTickSound();
                  setTimeOfDay(t);
                }}
                className={`rounded-[5px] px-2 py-1 text-[11.5px] transition-colors ${
                  active
                    ? 'bg-white/[0.09] font-medium text-[#EFECE6]'
                    : 'text-[#8C939B] hover:text-[#EFECE6]'
                }`}
              >
                {TIME_OF_DAY_LABELS_RU[t]}
              </button>
            );
          })}
        </div>

        <span aria-hidden="true" className="hidden h-3.5 w-px bg-white/10 lg:inline-block" />

        {/* Insolation Popover Trigger */}
        <button
          type="button"
          onClick={() => {
            playDraftingTickSound();
            toggleSunCompass();
          }}
          aria-expanded={sunCompassOpen}
          className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] transition-colors ${
            sunCompassOpen
              ? 'bg-white/[0.1] font-medium text-[#EFECE6]'
              : 'text-[#8C939B] hover:bg-white/[0.05] hover:text-[#EFECE6]'
          }`}
          title="Инсоляция дома и ориентация участка по сторонам света"
        >
          <span>Инсоляция</span>
          <span className="metric-mono hidden text-[11px] text-[#8C939B] 2xl:inline">
            {formatSunTimeRu(sunHour)}
          </span>
        </button>

        <span aria-hidden="true" className="h-3.5 w-px bg-white/10" />

        {/* Sound Toggle */}
        <button
          type="button"
          onClick={() => toggleSound()}
          aria-pressed={soundEnabled}
          className={`flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px] transition-colors ${
            soundEnabled
              ? 'bg-white/[0.08] font-medium text-[#EFECE6]'
              : 'text-[#8C939B] hover:bg-white/[0.05] hover:text-[#EFECE6]'
          }`}
          title={
            soundEnabled
              ? 'Выключить акустическую атмосферу участка'
              : 'Включить акустическую атмосферу участка'
          }
        >
          <span
            aria-hidden="true"
            className={`h-1.5 w-1.5 rounded-full transition-colors ${
              soundEnabled ? 'bg-[#C4935F]' : 'bg-white/20'
            }`}
          />
          <span className="hidden sm:inline">Звук</span>
        </button>

        {/* Shareable #cfg=... Link */}
        <button
          type="button"
          onClick={handleCopyShareLink}
          className={`rounded-md px-2 py-1 text-[12px] transition-colors ${
            copied
              ? 'bg-white/[0.09] font-medium text-[#EFECE6]'
              : 'text-[#8C939B] hover:bg-white/[0.05] hover:text-[#EFECE6]'
          }`}
          title="Скопировать прямую ссылку на текущую 3D-конфигурацию"
        >
          {copied ? 'Скопировано' : 'Поделиться'}
        </button>
      </div>
    </header>
  );
}
