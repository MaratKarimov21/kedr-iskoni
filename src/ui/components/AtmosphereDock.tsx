import { CloudSnow, Compass, Leaf, Moon, Flower2, Sun, Sunset } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { SEASONS, TIMES_OF_DAY } from '@/contracts';
import type { Season, TimeOfDay } from '@/contracts';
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

function SeasonIcon({ season }: { season: Season }) {
  switch (season) {
    case 'winter':
      return <CloudSnow strokeWidth={1.5} className="h-3.5 w-3.5" />;
    case 'spring':
      return <Flower2 strokeWidth={1.5} className="h-3.5 w-3.5" />;
    case 'summer':
      return <Sun strokeWidth={1.5} className="h-3.5 w-3.5" />;
    case 'autumn':
      return <Leaf strokeWidth={1.5} className="h-3.5 w-3.5" />;
  }
}

function TimeIcon({ time }: { time: TimeOfDay }) {
  switch (time) {
    case 'day':
      return <Sun strokeWidth={1.5} className="h-3.5 w-3.5" />;
    case 'evening':
      return <Sunset strokeWidth={1.5} className="h-3.5 w-3.5" />;
    case 'night':
      return <Moon strokeWidth={1.5} className="h-3.5 w-3.5" />;
  }
}

export function AtmosphereDock() {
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

  const insolation = describeSolarInsolation(sunHour, compassAzimuthDeg);
  const cardinal = formatCardinalRu(compassAzimuthDeg);

  // Visual sun angle around the mini compass dial (06:00 East -> 13:00 South -> 20:00 West)
  const sunOrbitDeg = ((sunHour - 6) / 16) * 210 + 75 + compassAzimuthDeg;

  return (
    <div
      data-print="hide"
      className="no-print pointer-events-none fixed left-3 top-[66px] z-20 flex max-w-[332px] flex-col gap-2 sm:left-4"
    >
      {/* Compact Seasons + Time of Day + Solar Compass Pill Dock */}
      <div className="glass-panel pointer-events-auto flex flex-col gap-1.5 p-2">
        {/* 4 Seasons Row */}
        <div className="grid grid-cols-4 gap-1" role="group" aria-label="Сезон года">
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
                className={`flex items-center justify-center gap-1 rounded-lg px-2 py-1 text-[11px] transition-all duration-200 ${
                  active
                    ? 'border border-cedar-amber/40 bg-cedar-amber/18 font-medium text-timber-cream'
                    : 'border border-transparent text-frost-mist hover:bg-timber-cream/[0.06] hover:text-timber-cream'
                }`}
              >
                <SeasonIcon season={s} />
                <span>{SEASON_LABELS_RU[s]}</span>
              </button>
            );
          })}
        </div>

        {/* Time of Day + Solar Compass Toggle Row */}
        <div className="flex items-center justify-between gap-1">
          <div className="flex flex-1 items-center gap-1" role="group" aria-label="Время суток">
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
                  className={`flex flex-1 items-center justify-center gap-1 rounded-lg px-2 py-1 text-[11px] transition-all duration-200 ${
                    active
                      ? 'bg-timber-cream/14 font-medium text-timber-cream'
                      : 'text-frost-mist hover:bg-timber-cream/[0.06] hover:text-timber-cream'
                  }`}
                >
                  <TimeIcon time={t} />
                  <span>{TIME_OF_DAY_LABELS_RU[t]}</span>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => {
              playDraftingTickSound();
              toggleSunCompass();
            }}
            aria-expanded={sunCompassOpen}
            className={`flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] transition-all duration-200 ${
              sunCompassOpen
                ? 'border-cedar-amber/55 bg-cedar-amber/20 font-medium text-cedar-amber-bright'
                : 'border-timber-cream/12 bg-smoked-bark/60 text-timber-cream/85 hover:border-cedar-amber/35 hover:text-timber-cream'
            }`}
            title="Инсоляция дома и ориентация участка по сторонам света"
          >
            <Compass strokeWidth={1.5} className="h-3.5 w-3.5 text-cedar-amber-bright" />
            <span>Компас солнца</span>
          </button>
        </div>
      </div>

      {/* Expandable Solar Insolation & Orientation Drawer */}
      <AnimatePresence>
        {sunCompassOpen && (
          <motion.section
            initial={{ opacity: 0, y: -8, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.98 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
            aria-label="Инсоляция и ориентация участка"
            className="glass-panel pointer-events-auto p-3.5"
          >
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="eyebrow text-[10px] text-cedar-amber-bright">Солнечный компас</p>
                <p className="mt-0.5 text-xs font-medium text-timber-cream">{insolation.phaseRu}</p>
              </div>

              {/* Miniature SVG Architectural Sun & North Dial */}
              <svg
                viewBox="0 0 48 48"
                className="h-11 w-11 shrink-0"
                aria-hidden="true"
              >
                <circle
                  cx="24"
                  cy="24"
                  r="19"
                  fill="rgba(11, 16, 20, 0.55)"
                  stroke="rgba(242, 236, 225, 0.18)"
                  strokeWidth="1"
                  strokeDasharray="2 2"
                />
                <g transform={`rotate(${compassAzimuthDeg} 24 24)`}>
                  <line
                    x1="24"
                    y1="8"
                    x2="24"
                    y2="40"
                    stroke="rgba(242, 236, 225, 0.16)"
                    strokeWidth="1"
                  />
                  <polygon points="24,6 21.5,13 26.5,13" fill="#EDA958" />
                  <text
                    x="24"
                    y="19"
                    textAnchor="middle"
                    fill="#F2ECE1"
                    fontSize="6.5"
                    fontFamily="var(--font-mono)"
                  >
                    С
                  </text>
                </g>
                <g transform={`rotate(${sunOrbitDeg} 24 24)`}>
                  <circle cx="24" cy="5.5" r="3" fill="#EDA958" />
                </g>
              </svg>
            </div>

            {/* Solar Time Scrubber 06:00 — 22:00 */}
            <div className="mt-3">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-frost-mist">Ход солнца (06:00 — 22:00)</span>
                <span className="metric-mono font-medium text-cedar-amber-bright">
                  {formatSunTimeRu(Math.min(22, Math.max(6, sunHour)))}
                </span>
              </div>
              <input
                type="range"
                min={6}
                max={22}
                step={0.25}
                value={Math.min(22, Math.max(6, sunHour))}
                onChange={(e) => {
                  playDraftingTickSound();
                  setSunHour(Number(e.target.value));
                }}
                aria-label="Время солнца"
                className="mt-1.5 h-1.5 w-full cursor-pointer appearance-none rounded-full bg-timber-cream/15 accent-cedar-amber-bright"
              />
              <div className="metric-mono mt-1 flex justify-between text-[9px] text-frost-mist/80">
                <span>06:00 Восход</span>
                <span>13:30 Зенит</span>
                <span>17:30 Синий час</span>
                <span>22:00</span>
              </div>
            </div>

            {/* Plot North Azimuth Rotation 0° — 360° */}
            <div className="mt-3 border-t border-timber-cream/10 pt-2.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-frost-mist">Азимут Севера участка</span>
                <span className="metric-mono text-timber-cream">
                  {Math.round(compassAzimuthDeg)}° · {cardinal.shortRu}
                </span>
              </div>
              <div className="mt-1.5 flex items-center gap-2">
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
                  className="h-1.5 flex-1 cursor-pointer appearance-none rounded-full bg-timber-cream/15 accent-cedar-amber-bright"
                />
                <div className="flex items-center gap-1">
                  {CARDINAL_PRESETS.map((p) => {
                    const isNear =
                      Math.abs((((compassAzimuthDeg - p.deg + 540) % 360) - 180)) <= 10;
                    return (
                      <button
                        key={p.label}
                        type="button"
                        onClick={() => {
                          playDraftingTickSound();
                          setCompassAzimuth(p.deg);
                        }}
                        className={`metric-mono h-5 w-5 rounded text-[10px] transition-colors ${
                          isNear
                            ? 'bg-cedar-amber/25 font-semibold text-cedar-amber-bright'
                            : 'bg-timber-cream/[0.06] text-frost-mist hover:text-timber-cream'
                        }`}
                      >
                        {p.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Architectural Insolation Narrative */}
            <div className="mt-2.5 rounded-xl border border-timber-cream/10 bg-smoked-bark/75 p-2.5">
              <p className="metric-mono text-[10px] text-cedar-amber-bright">
                {insolation.facadeOrientationRu}
              </p>
              <p className="mt-1 text-[11px] leading-relaxed text-timber-cream/85">
                {insolation.noteRu}
              </p>
            </div>
          </motion.section>
        )}
      </AnimatePresence>
    </div>
  );
}
