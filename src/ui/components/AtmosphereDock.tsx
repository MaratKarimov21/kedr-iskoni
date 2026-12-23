import { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { SEASONS, TIMES_OF_DAY } from '@/contracts';
import { playDraftingTickSound } from '@/engine/audio';
import { useSceneStore } from '@/store';
import {
  SEASON_LABELS_RU,
  TIME_OF_DAY_LABELS_RU,
  describeSolarInsolation,
  formatCardinalRu,
  formatSunTimeRu,
} from '../utils/formatters';

const CARDINAL_PRESETS: readonly { readonly label: string; readonly deg: number }[] = [
  { label: 'С', deg: 0 },
  { label: 'В', deg: 90 },
  { label: 'Ю', deg: 180 },
  { label: 'З', deg: 270 },
];

/**
 * Clean dropdown popover anchored directly below `Инсоляция` in the unified `TopBrandBar`.
 * Renders zero floating UI on the top-left when closed.
 */
export function AtmosphereDock() {
  const mode = useSceneStore((s) => s.mode);
  const season = useSceneStore((s) => s.season);
  const timeOfDay = useSceneStore((s) => s.timeOfDay);
  const sunHour = useSceneStore((s) => s.sunHour);
  const compassAzimuthDeg = useSceneStore((s) => s.compassAzimuthDeg);
  const sunCompassOpen = useSceneStore((s) => s.sunCompassOpen);

  const setSeason = useSceneStore((s) => s.setSeason);
  const setTimeOfDay = useSceneStore((s) => s.setTimeOfDay);
  const setSunHour = useSceneStore((s) => s.setSunHour);
  const setCompassAzimuth = useSceneStore((s) => s.setCompassAzimuth);
  const toggleSunCompass = useSceneStore((s) => s.toggleSunCompass);

  useEffect(() => {
    if (!sunCompassOpen) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        toggleSunCompass(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [sunCompassOpen, toggleSunCompass]);

  const insolation = describeSolarInsolation(sunHour, compassAzimuthDeg);
  const cardinal = formatCardinalRu(compassAzimuthDeg);
  const clampedHour = Math.min(22, Math.max(6, sunHour));
  const sunOrbitDeg = ((clampedHour - 6) / 16) * 210 + 75 + compassAzimuthDeg;
  const isOverview = mode === 'STREET_OVERVIEW';
  const topOffsetClasses = isOverview
    ? 'top-[52px] max-h-[calc(100dvh-62px)] lg:top-[58px]'
    : 'top-[88px] max-h-[calc(100dvh-96px)] sm:top-[52px] sm:max-h-[calc(100dvh-62px)] lg:top-[58px]';

  return (
    <AnimatePresence>
      {sunCompassOpen && (
        <div data-print="hide" className="no-print">
          {/* Transparent click-away backdrop */}
          <div
            aria-hidden="true"
            onClick={() => toggleSunCompass(false)}
            className="pointer-events-auto fixed inset-0 z-30"
          />

          <motion.section
            initial={{ opacity: 0, y: -6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            aria-label="Инсоляция и ориентация участка"
            className={`arch-sheet scrollbar-architectural pointer-events-auto fixed right-2.5 z-40 w-[calc(100vw-1.25rem)] max-w-[324px] overflow-y-auto p-3.5 sm:right-3.5 sm:p-4 lg:right-5 ${topOffsetClasses}`}
          >
            {/* Responsive Season & Time selectors when viewport is narrower than xl */}
            <div className="mb-3.5 space-y-2.5 border-b border-white/[0.08] pb-3.5 xl:hidden">
              <div>
                <p className="section-label mb-1.5">Сезон года</p>
                <div
                  role="group"
                  aria-label="Сезон года"
                  className="grid grid-cols-4 gap-1 rounded-md bg-white/[0.04] p-0.5"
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
                        className={`min-h-[34px] rounded-[5px] py-1.5 text-[11.5px] transition-colors ${
                          active
                            ? 'bg-white/[0.11] font-medium text-[#EFECE6]'
                            : 'text-[#8C939B] hover:text-[#EFECE6]'
                        }`}
                      >
                        {SEASON_LABELS_RU[s]}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="lg:hidden">
                <p className="section-label mb-1.5">Время суток</p>
                <div
                  role="group"
                  aria-label="Время суток"
                  className="grid grid-cols-3 gap-1 rounded-md bg-white/[0.04] p-0.5"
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
                        className={`min-h-[34px] rounded-[5px] py-1.5 text-[11.5px] transition-colors ${
                          active
                            ? 'bg-white/[0.11] font-medium text-[#EFECE6]'
                            : 'text-[#8C939B] hover:text-[#EFECE6]'
                        }`}
                      >
                        {TIME_OF_DAY_LABELS_RU[t]}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Header + Minimal Architectural Dial */}
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="section-label">Инсоляция участка</p>
                <p className="mt-0.5 text-[13px] font-medium text-[#EFECE6]">
                  {insolation.phaseRu}
                </p>
              </div>

              <svg viewBox="0 0 44 44" className="h-10 w-10 shrink-0" aria-hidden="true">
                <circle
                  cx="22"
                  cy="22"
                  r="17"
                  fill="none"
                  stroke="rgba(255, 255, 255, 0.14)"
                  strokeWidth="1"
                />
                <g transform={`rotate(${compassAzimuthDeg} 22 22)`}>
                  <line
                    x1="22"
                    y1="7"
                    x2="22"
                    y2="37"
                    stroke="rgba(255, 255, 255, 0.14)"
                    strokeWidth="1"
                  />
                  <polygon points="22,5 20,11 24,11" fill="#EFECE6" />
                  <text
                    x="22"
                    y="17.5"
                    textAnchor="middle"
                    fill="#8C939B"
                    fontSize="6"
                    fontFamily="var(--font-mono)"
                  >
                    С
                  </text>
                </g>
                <g transform={`rotate(${sunOrbitDeg} 22 22)`}>
                  <circle cx="22" cy="5" r="2.6" fill="#C4935F" />
                </g>
              </svg>
            </div>

            {/* Solar Time Scrubber 06:00 — 22:00 */}
            <div className="mt-3.5">
              <div className="flex items-center justify-between text-[12px]">
                <span className="text-[#8C939B]">Время солнца</span>
                <span className="metric-mono whitespace-nowrap text-[#EFECE6]">
                  {formatSunTimeRu(clampedHour)}
                </span>
              </div>
              <input
                type="range"
                min={6}
                max={22}
                step={0.25}
                value={clampedHour}
                onChange={(e) => {
                  playDraftingTickSound();
                  setSunHour(Number(e.target.value));
                }}
                aria-label="Время солнца"
                className="arch-slider mt-1.5"
              />
              <div className="metric-mono mt-1 flex justify-between text-[10px] text-[#8C939B]">
                <span>06:00</span>
                <span>13:30</span>
                <span>17:30</span>
                <span>22:00</span>
              </div>
            </div>

            {/* Plot North Azimuth 0° — 360° */}
            <div className="mt-3.5 border-t border-white/[0.08] pt-3">
              <div className="flex items-center justify-between text-[12px]">
                <span className="text-[#8C939B]">Азимут Севера</span>
                <span className="metric-mono whitespace-nowrap text-[#EFECE6]">
                  {Math.round(compassAzimuthDeg)}°&nbsp;·&nbsp;{cardinal.shortRu}
                </span>
              </div>

              <input
                type="range"
                min={0}
                max={355}
                step={5}
                value={Math.round(compassAzimuthDeg)}
                onChange={(e) => {
                  playDraftingTickSound();
                  setCompassAzimuth(Number(e.target.value));
                }}
                aria-label="Поворот сторон света участка"
                className="arch-slider mt-1.5"
              />

              <div
                role="group"
                aria-label="Быстрый выбор стороны света"
                className="mt-1.5 grid grid-cols-4 gap-1 rounded-md bg-white/[0.03] p-0.5"
              >
                {CARDINAL_PRESETS.map((p) => {
                  const isNear =
                    Math.abs(((compassAzimuthDeg - p.deg + 540) % 360) - 180) <= 10;
                  return (
                    <button
                      key={p.label}
                      type="button"
                      onClick={() => {
                        playDraftingTickSound();
                        setCompassAzimuth(p.deg);
                      }}
                      className={`metric-mono min-h-[30px] rounded-[4px] text-[11px] transition-colors lg:min-h-[24px] lg:text-[10.5px] ${
                        isNear
                          ? 'bg-white/[0.12] font-medium text-[#EFECE6]'
                          : 'text-[#8C939B] hover:text-[#EFECE6]'
                      }`}
                    >
                      {p.label}&nbsp;{p.deg}°
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Quiet Insolation Readout */}
            <div className="mt-3.5 border-t border-white/[0.08] pt-3">
              <p className="text-[11.5px] font-medium text-[#EFECE6]">
                {insolation.facadeOrientationRu}
              </p>
              <p className="mt-1 text-[11.5px] leading-relaxed text-[#8C939B]">
                {insolation.noteRu}
              </p>
            </div>
          </motion.section>
        </div>
      )}
    </AnimatePresence>
  );
}
