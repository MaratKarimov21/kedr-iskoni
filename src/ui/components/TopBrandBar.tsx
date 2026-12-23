import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Share2, SunMedium, Volume2, VolumeX } from 'lucide-react';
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
      className="no-print arch-topbar pointer-events-auto fixed inset-x-0 top-0 z-30"
    >
      {/* =====================================================================
          MOBILE & TABLET (< 1024px): Clean 2-Tier Non-Overflowing Header (82px)
         ===================================================================== */}
      <div className="flex flex-col lg:hidden">
        {/* Row 1 (44px): Wordmark on left; Среда (Зима · Вечер), Звук, Поделиться on right */}
        <div className="flex h-[44px] items-center justify-between gap-2 px-3.5">
          <button
            type="button"
            onClick={() => {
              playDraftingTickSound();
              enterStreetOverview();
            }}
            className="flex shrink-0 items-center gap-2 text-left transition-opacity active:opacity-80"
            title="Панорама Кедрового квартала"
          >
            <span className="font-serif text-[15px] font-medium tracking-[0.13em] text-[#EFECE6]">
              <span>КЕДР</span>
              <span className="mx-1 text-[#C4935F]">×</span>
              <span>ИСКОНИ</span>
            </span>
          </button>

          <div className="flex shrink-0 items-center gap-1.5">
            {/* Среда Button (Active Season + Time of Day -> Opens AtmosphereDock) */}
            <button
              type="button"
              onClick={() => {
                playDraftingTickSound();
                toggleSunCompass();
              }}
              aria-expanded={sunCompassOpen}
              aria-label={`Среда и инсоляция: ${SEASON_LABELS_RU[season]}, ${TIME_OF_DAY_LABELS_RU[timeOfDay]}`}
              className={`flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[11.5px] transition-colors ${
                sunCompassOpen
                  ? 'border-[#C4935F]/50 bg-white/[0.1] font-medium text-[#EFECE6]'
                  : 'border-white/[0.08] bg-white/[0.03] text-[#EFECE6]/90 active:bg-white/[0.08]'
              }`}
            >
              <SunMedium strokeWidth={1.6} className="h-3.5 w-3.5 shrink-0 text-[#C4935F]" />
              <span className="whitespace-nowrap">
                {SEASON_LABELS_RU[season]} · {TIME_OF_DAY_LABELS_RU[timeOfDay]}
              </span>
              <ChevronDown
                strokeWidth={1.6}
                className={`h-3 w-3 shrink-0 text-[#8C939B] transition-transform ${
                  sunCompassOpen ? 'rotate-180 text-[#EFECE6]' : ''
                }`}
              />
            </button>

            {/* Sound Icon Button */}
            <button
              type="button"
              onClick={() => toggleSound()}
              aria-pressed={soundEnabled}
              aria-label={
                soundEnabled
                  ? 'Выключить акустическую атмосферу'
                  : 'Включить акустическую атмосферу'
              }
              className={`flex h-8 w-8 items-center justify-center rounded-md border transition-colors ${
                soundEnabled
                  ? 'border-[#C4935F]/45 bg-white/[0.09] text-[#C4935F]'
                  : 'border-white/[0.08] bg-white/[0.03] text-[#8C939B] active:bg-white/[0.08]'
              }`}
            >
              {soundEnabled ? (
                <Volume2 strokeWidth={1.6} className="h-3.5 w-3.5" />
              ) : (
                <VolumeX strokeWidth={1.6} className="h-3.5 w-3.5" />
              )}
            </button>

            {/* Share Icon Button */}
            <button
              type="button"
              onClick={handleCopyShareLink}
              aria-label={copied ? 'Ссылка скопирована' : 'Поделиться ссылкой на проект'}
              className={`flex h-8 w-8 items-center justify-center rounded-md border transition-colors ${
                copied
                  ? 'border-[#C4935F]/45 bg-white/[0.1] text-[#C4935F]'
                  : 'border-white/[0.08] bg-white/[0.03] text-[#8C939B] active:bg-white/[0.08]'
              }`}
            >
              {copied ? (
                <Check strokeWidth={1.8} className="h-3.5 w-3.5" />
              ) : (
                <Share2 strokeWidth={1.6} className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </div>

        {/* Row 2 (38px): Horizontally Scrollable Project Navigation Strip */}
        <nav
          aria-label="Навигация по кварталу и проектам"
          className="no-scrollbar flex h-[38px] items-center gap-4 overflow-x-auto border-t border-white/[0.06] px-3.5 sm:gap-6"
        >
          <button
            type="button"
            onClick={() => {
              playDraftingTickSound();
              enterStreetOverview();
            }}
            className={`relative flex h-full shrink-0 items-center whitespace-nowrap text-[12.5px] transition-colors ${
              isOverviewActive ? 'font-medium text-[#EFECE6]' : 'text-[#8C939B]'
            }`}
          >
            <span>Квартал</span>
            {isOverviewActive && (
              <span
                aria-hidden="true"
                className="absolute inset-x-0 bottom-0 h-[1.5px] bg-[#C4935F]"
              />
            )}
          </button>

          {CATALOG_NAV_ITEMS.map((item) => {
            const isActive = !isOverviewActive && !isCustomActive && selectedHouseId === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  playWoodClickSound();
                  selectShowcaseHouse(item.id);
                }}
                className={`relative flex h-full shrink-0 items-center gap-1 whitespace-nowrap text-[12.5px] transition-colors ${
                  isActive ? 'font-medium text-[#EFECE6]' : 'text-[#8C939B]'
                }`}
              >
                <span>{item.labelRu}</span>
                <span
                  className={`metric-mono text-[11px] ${
                    isActive ? 'text-[#C4935F]' : 'text-[#8C939B]/75'
                  }`}
                >
                  {item.areaNumber}
                </span>
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[1.5px] bg-[#C4935F]"
                  />
                )}
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => {
              playWoodClickSound();
              enterCustomBuilder();
            }}
            className={`relative flex h-full shrink-0 items-center whitespace-nowrap text-[12.5px] transition-colors ${
              isCustomActive ? 'font-medium text-[#EFECE6]' : 'text-[#8C939B]'
            }`}
          >
            <span>Свой проект</span>
            {isCustomActive && (
              <span
                aria-hidden="true"
                className="absolute inset-x-0 bottom-0 h-[1.5px] bg-[#C4935F]"
              />
            )}
          </button>
        </nav>
      </div>

      {/* =====================================================================
          DESKTOP (>= 1024px): Sleek 52px Single-Row Architectural Header
         ===================================================================== */}
      <div className="hidden h-[52px] items-center justify-between gap-4 px-5 lg:flex">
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
          <span className="font-serif text-[16px] font-medium tracking-[0.14em] text-[#EFECE6]">
            <span>КЕДР</span>
            <span className="mx-1.5 text-[#C4935F]">×</span>
            <span>ИСКОНИ</span>
          </span>
          <span aria-hidden="true" className="h-3.5 w-px bg-white/14" />
          <span className="text-[11.5px] text-[#8C939B]">с 1995</span>
        </button>

        {/* Center: Typographic Navigation with 1.5px Active Indicator */}
        <nav
          aria-label="Навигация по кварталу и проектам"
          className="no-scrollbar flex h-full items-center gap-5 overflow-x-auto xl:gap-6"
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
            className="flex items-center rounded-md bg-white/[0.03] p-0.5"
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

          <span aria-hidden="true" className="h-3.5 w-px bg-white/10" />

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
            <span>Звук</span>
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
      </div>
    </header>
  );
}
