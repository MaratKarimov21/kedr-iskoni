import { useEffect } from 'react';
import { Flame, ShieldCheck, Snowflake, X } from 'lucide-react';
import { motion } from 'motion/react';
import { WALL_SYSTEMS, WALL_SYSTEM_LIST } from '@/domain/materials';
import { playWoodClickSound } from '@/engine/audio';
import { useSceneStore } from '@/store';
import { useActiveHouseContext } from '../hooks/useActiveHouseContext';
import {
  formatDecimalRu,
  formatShrinkageRu,
  getBrandBadgeClasses,
} from '../utils/formatters';

function isInsulationLayer(nameRu: string): boolean {
  return /gutex|multitherm|волокн|утепл/i.test(nameRu);
}

export function ThermalXrayModal() {
  const setThermalXrayOpen = useSceneStore((s) => s.setThermalXrayOpen);
  const { blueprint, config, setWallSystem } = useActiveHouseContext();

  const wallSpec = WALL_SYSTEMS[config.wallSystem];

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setThermalXrayOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [setThermalXrayOpen]);

  const totalMm = wallSpec.layerAnatomy.reduce((sum, l) => sum + l.thicknessMm, 0);
  const wallBlockStartX = 210;
  const wallBlockWidth = 280;
  const wallTopY = 58;
  const wallHeight = 186;

  let cursorX = wallBlockStartX;
  const renderedLayers = wallSpec.layerAnatomy.map((layer, index) => {
    const rawW = totalMm > 0 ? (layer.thicknessMm / totalMm) * wallBlockWidth : wallBlockWidth;
    const width =
      index === wallSpec.layerAnatomy.length - 1
        ? wallBlockStartX + wallBlockWidth - cursorX
        : rawW;
    const x = cursorX;
    cursorX += width;
    return {
      ...layer,
      index,
      x,
      width,
      isGutex: isInsulationLayer(layer.nameRu),
    };
  });

  // Find barrier X where frost arrows get blocked (GUTEX front face or outer lamella seam)
  const gutexLayer = renderedLayers.find((l) => l.isGutex);
  const barrierX = gutexLayer ? gutexLayer.x + 4 : wallBlockStartX + 18;

  // Build smooth temperature curve from -28°C (left) to +indoorTemp (right)
  const outdoorY = wallTopY + wallHeight - 24;
  const indoorY = wallTopY + 30;
  const curvePath = `M 40 ${outdoorY} L ${wallBlockStartX} ${outdoorY} C ${
    wallBlockStartX + wallBlockWidth * 0.38
  } ${outdoorY - 8}, ${wallBlockStartX + wallBlockWidth * 0.62} ${indoorY + 8}, ${
    wallBlockStartX + wallBlockWidth
  } ${indoorY} L 660 ${indoorY}`;

  return (
    <motion.div
      data-print="hide"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2 }}
      onClick={() => setThermalXrayOpen(false)}
      className="no-print pointer-events-auto fixed inset-0 z-40 flex items-center justify-center bg-taiga-twilight/75 p-3 backdrop-blur-md sm:p-6"
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label="Тепловизионный разрез стены Кедр × Искони"
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={{ opacity: 0, scale: 0.96, y: 10 }}
        transition={{ duration: 0.26, ease: [0.22, 1, 0.36, 1] }}
        onClick={(e) => e.stopPropagation()}
        className="glass-panel scrollbar-architectural max-h-[92vh] w-full max-w-[880px] overflow-y-auto p-5 sm:p-6"
      >
        {/* Modal Header */}
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="eyebrow text-cedar-amber-bright">
                Теплофизический рентген стены · −28°C / +{formatDecimalRu(wallSpec.indoorTempAtMinus28C, 1)}°C
              </span>
              <span
                className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${getBrandBadgeClasses(
                  wallSpec.brandBadgeRu,
                )}`}
              >
                {wallSpec.brandBadgeRu}
              </span>
            </div>
            <h2 className="display-title mt-1.5 text-2xl sm:text-3xl">{wallSpec.labelRu}</h2>
            <p className="mt-0.5 text-xs text-frost-mist">
              Активный макет: {blueprint.nameRu} · Толщина контура {totalMm} мм
            </p>
          </div>

          <button
            type="button"
            onClick={() => setThermalXrayOpen(false)}
            aria-label="Закрыть тепловизор"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-timber-cream/15 bg-smoked-bark/75 text-frost-mist transition-colors hover:border-cedar-amber/50 hover:text-timber-cream"
          >
            <X strokeWidth={1.6} className="h-4 w-4" />
          </button>
        </div>

        {/* Live 6-Wall Quick Switcher Pills */}
        <div
          role="tablist"
          aria-label="Переключение технологии стен в тепловизоре"
          className="mt-4 flex flex-wrap gap-1.5"
        >
          {WALL_SYSTEM_LIST.map((item) => {
            const active = item.id === wallSpec.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  playWoodClickSound();
                  setWallSystem(item.id);
                }}
                className={`flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs transition-all ${
                  active
                    ? 'border-cedar-amber-bright bg-cedar-amber/22 font-medium text-timber-cream'
                    : 'border-timber-cream/12 bg-smoked-bark/65 text-frost-mist hover:border-timber-cream/30 hover:text-timber-cream'
                }`}
              >
                <span>{item.shortLabelRu}</span>
                <span className="metric-mono text-[10px] text-cedar-amber-bright">
                  R={formatDecimalRu(item.thermalResistanceR, 1)}
                </span>
              </button>
            );
          })}
        </div>

        {/* Animated SVG Cross-Section Cutaway */}
        <div className="mt-4 overflow-hidden rounded-2xl border border-timber-cream/12 bg-[#090E12]">
          <svg
            viewBox="0 0 700 315"
            className="h-auto w-full"
            role="img"
            aria-label={`Инженерный разрез: ${wallSpec.labelRu}`}
          >
            <defs>
              <linearGradient id="xray-frost-bg" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#1B3B5A" stopOpacity="0.48" />
                <stop offset="100%" stopColor="#090E12" stopOpacity="0.05" />
              </linearGradient>

              <linearGradient id="xray-hearth-bg" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#090E12" stopOpacity="0.05" />
                <stop offset="100%" stopColor="#D98A3C" stopOpacity="0.42" />
              </linearGradient>

              <linearGradient id="xray-temp-curve" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#64B5F6" />
                <stop offset="48%" stopColor="#9EC5AB" />
                <stop offset="100%" stopColor="#EDA958" />
              </linearGradient>

              {/* Timber Grain Hatch Pattern */}
              <pattern
                id="xray-wood-grain"
                width="24"
                height="36"
                patternUnits="userSpaceOnUse"
              >
                <path
                  d="M 4 0 Q 11 18 4 36 M 14 0 Q 20 18 14 36"
                  fill="none"
                  stroke="rgba(48, 24, 8, 0.24)"
                  strokeWidth="1"
                />
                {wallSpec.constructionMode === 'timber_courses' && (
                  <line
                    x1="0"
                    y1="35"
                    x2="24"
                    y2="35"
                    stroke="rgba(35, 18, 6, 0.35)"
                    strokeWidth="1.2"
                  />
                )}
              </pattern>

              {/* CLT Cross-Lamella Pattern */}
              <pattern
                id="xray-clt-grain"
                width="16"
                height="16"
                patternUnits="userSpaceOnUse"
              >
                <line
                  x1="0"
                  y1="8"
                  x2="16"
                  y2="8"
                  stroke="rgba(48, 24, 8, 0.2)"
                  strokeWidth="0.9"
                />
                <line
                  x1="8"
                  y1="0"
                  x2="8"
                  y2="16"
                  stroke="rgba(255, 245, 230, 0.14)"
                  strokeWidth="0.8"
                />
              </pattern>

              {/* German GUTEX Natural Wood-Fiber Cross-Hatch */}
              <pattern
                id="xray-gutex-fiber"
                width="12"
                height="12"
                patternUnits="userSpaceOnUse"
              >
                <path
                  d="M 0 12 L 12 0 M -3 3 L 3 -3 M 9 15 L 15 9"
                  stroke="rgba(68, 52, 24, 0.38)"
                  strokeWidth="1.1"
                />
                <path
                  d="M 0 0 L 12 12"
                  stroke="rgba(255, 244, 214, 0.18)"
                  strokeWidth="0.9"
                />
              </pattern>
            </defs>

            {/* Left Exterior Frost Zone & Right Interior Warm Hearth Zone */}
            <rect x="0" y="0" width={wallBlockStartX} height="315" fill="url(#xray-frost-bg)" />
            <rect
              x={wallBlockStartX + wallBlockWidth}
              y="0"
              width={700 - (wallBlockStartX + wallBlockWidth)}
              height="315"
              fill="url(#xray-hearth-bg)"
            />

            {/* Exterior Zone Header */}
            <text
              x="24"
              y="30"
              fill="#8CC8FF"
              fontSize="10"
              fontFamily="var(--font-mono)"
              letterSpacing="1.4"
            >
              СИБИРСКАЯ ЗИМА · УЛИЦА
            </text>
            <text
              x="24"
              y="54"
              fill="#E3F2FD"
              fontSize="22"
              fontWeight="600"
              fontFamily="var(--font-mono)"
            >
              −28,0°C
            </text>

            {/* Interior Zone Header */}
            <text
              x="676"
              y="30"
              textAnchor="end"
              fill="#EDA958"
              fontSize="10"
              fontFamily="var(--font-mono)"
              letterSpacing="1.4"
            >
              ДОМАШНИЙ ОЧАГ · ВНУТРИ
            </text>
            <text
              x="676"
              y="54"
              textAnchor="end"
              fill="#F2ECE1"
              fontSize="22"
              fontWeight="600"
              fontFamily="var(--font-mono)"
            >
              +{formatDecimalRu(wallSpec.indoorTempAtMinus28C, 1)}°C
            </text>

            {/* Total Wall Thickness Architectural Dimension Bar */}
            <line
              x1={wallBlockStartX}
              y1="36"
              x2={wallBlockStartX + wallBlockWidth}
              y2="36"
              stroke="rgba(242, 236, 225, 0.45)"
              strokeWidth="1"
            />
            <line
              x1={wallBlockStartX}
              y1="30"
              x2={wallBlockStartX}
              y2="42"
              stroke="#EDA958"
              strokeWidth="1.4"
            />
            <line
              x1={wallBlockStartX + wallBlockWidth}
              y1="30"
              x2={wallBlockStartX + wallBlockWidth}
              y2="42"
              stroke="#EDA958"
              strokeWidth="1.4"
            />
            <rect
              x={wallBlockStartX + wallBlockWidth / 2 - 44}
              y="26"
              width="88"
              height="18"
              rx="5"
              fill="#0B1014"
              stroke="rgba(237, 169, 88, 0.4)"
            />
            <text
              x={wallBlockStartX + wallBlockWidth / 2}
              y="38.5"
              textAnchor="middle"
              fill="#EDA958"
              fontSize="10.5"
              fontWeight="600"
              fontFamily="var(--font-mono)"
            >
              {totalMm} мм
            </text>

            {/* Proportional Wall Anatomy Layers */}
            {renderedLayers.map((layer) => {
              const centerX = layer.x + layer.width / 2;
              const isStaggeredOdd = layer.index % 2 === 1;
              const calloutY = isStaggeredOdd ? 286 : 268;

              return (
                <g key={`${layer.nameRu}-${layer.index}`}>
                  <rect
                    x={layer.x}
                    y={wallTopY}
                    width={Math.max(4, layer.width)}
                    height={wallHeight}
                    fill={layer.colorHex}
                    stroke="rgba(11, 16, 20, 0.72)"
                    strokeWidth="1.2"
                  />
                  <rect
                    x={layer.x}
                    y={wallTopY}
                    width={Math.max(4, layer.width)}
                    height={wallHeight}
                    fill={
                      layer.isGutex
                        ? 'url(#xray-gutex-fiber)'
                        : wallSpec.constructionMode === 'clt_panels'
                          ? 'url(#xray-clt-grain)'
                          : 'url(#xray-wood-grain)'
                    }
                  />

                  {/* Layer Dimension Leader & mm Callout */}
                  <line
                    x1={centerX}
                    y1={wallTopY + wallHeight}
                    x2={centerX}
                    y2={calloutY - 10}
                    stroke="rgba(242, 236, 225, 0.35)"
                    strokeWidth="0.9"
                    strokeDasharray="2 2"
                  />
                  <text
                    x={centerX}
                    y={calloutY}
                    textAnchor="middle"
                    fill={layer.isGutex ? '#EDA958' : '#F2ECE1'}
                    fontSize="10"
                    fontWeight="600"
                    fontFamily="var(--font-mono)"
                  >
                    {layer.thicknessMm} мм
                  </text>
                </g>
              );
            })}

            {/* Thermal Barrier Highlight Line */}
            <line
              x1={barrierX}
              y1={wallTopY - 4}
              x2={barrierX}
              y2={wallTopY + wallHeight + 4}
              stroke="#64B5F6"
              strokeWidth="2"
              strokeDasharray="4 3"
              opacity="0.85"
            />

            {/* Animated -28°C Siberian Frost Airflow Arrows Deflected at Barrier */}
            {[96, 148, 200].map((yPos, idx) => {
              const deflectDir = idx === 2 ? 26 : -26;
              const arrowD = `M 26 ${yPos} L ${barrierX - 18} ${yPos} Q ${barrierX - 4} ${yPos} ${
                barrierX - 8
              } ${yPos + deflectDir}`;
              return (
                <g key={yPos}>
                  <motion.path
                    d={arrowD}
                    fill="none"
                    stroke="#7CC4FF"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeDasharray="8 8"
                    animate={{ strokeDashoffset: [32, 0] }}
                    transition={{
                      duration: 1.5 + idx * 0.2,
                      repeat: Infinity,
                      ease: 'linear',
                    }}
                  />
                  <circle cx={barrierX - 6} cy={yPos} r="3" fill="#8CC8FF" opacity="0.85" />
                </g>
              );
            })}

            <text
              x="24"
              y="236"
              fill="#9CCBFF"
              fontSize="10"
              fontFamily="var(--font-sans)"
            >
              Мостик холода отсечён
            </text>

            {/* Animated Warm 2700K Interior Radiant Waves */}
            {[105, 152, 198].map((yPos, idx) => (
              <motion.path
                key={yPos}
                d={`M ${wallBlockStartX + wallBlockWidth + 24} ${yPos} Q ${
                  wallBlockStartX + wallBlockWidth + 68
                } ${yPos - 10} 668 ${yPos}`}
                fill="none"
                stroke="#EDA958"
                strokeWidth="1.8"
                strokeLinecap="round"
                strokeDasharray="6 7"
                animate={{ strokeDashoffset: [26, 0], opacity: [0.45, 0.9, 0.45] }}
                transition={{
                  duration: 2.2 + idx * 0.25,
                  repeat: Infinity,
                  ease: 'easeInOut',
                }}
              />
            ))}

            <text
              x="676"
              y="236"
              textAnchor="end"
              fill="#EDA958"
              fontSize="10"
              fontFamily="var(--font-sans)"
            >
              Тёплая поверхность стены (2700K)
            </text>

            {/* Smooth Thermal Gradient Profile Curve across the Wall */}
            <path
              d={curvePath}
              fill="none"
              stroke="url(#xray-temp-curve)"
              strokeWidth="2.6"
              strokeLinecap="round"
            />
          </svg>
        </div>

        {/* Ordered Layer Legend List */}
        <div className="mt-3.5 grid gap-1.5 sm:grid-cols-2">
          {renderedLayers.map((layer) => (
            <div
              key={`legend-${layer.index}`}
              className="flex items-center justify-between gap-2 rounded-xl border border-timber-cream/10 bg-smoked-bark/65 px-3 py-2 text-xs"
            >
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  style={{ backgroundColor: layer.colorHex }}
                  className="h-3.5 w-3.5 shrink-0 rounded border border-black/40"
                />
                <span className="text-timber-cream/90">
                  {layer.index + 1}. {layer.nameRu}
                </span>
              </div>
              <span className="metric-mono shrink-0 font-medium text-cedar-amber-bright">
                {layer.thicknessMm} мм
              </span>
            </div>
          ))}
        </div>

        {/* Engineering Performance Dashboard */}
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className="rounded-xl border border-timber-cream/10 bg-smoked-bark/75 p-3">
            <div className="flex items-center gap-1.5 text-[10px] text-frost-mist">
              <Flame strokeWidth={1.5} className="h-3.5 w-3.5 text-cedar-amber-bright" />
              <span>Сопротивление R</span>
            </div>
            <div className="metric-mono mt-1 text-base font-semibold text-timber-cream">
              {formatDecimalRu(wallSpec.thermalResistanceR, 1)} м²·°C/Вт
            </div>
          </div>

          <div className="rounded-xl border border-timber-cream/10 bg-smoked-bark/75 p-3">
            <div className="flex items-center gap-1.5 text-[10px] text-frost-mist">
              <ShieldCheck strokeWidth={1.5} className="h-3.5 w-3.5 text-cedar-amber-bright" />
              <span>Усадка сруба</span>
            </div>
            <div className="metric-mono mt-1 text-base font-semibold text-timber-cream">
              {formatShrinkageRu(wallSpec.shrinkagePercent)}
            </div>
          </div>

          <div className="rounded-xl border border-timber-cream/10 bg-smoked-bark/75 p-3">
            <div className="flex items-center gap-1.5 text-[10px] text-frost-mist">
              <Snowflake strokeWidth={1.5} className="h-3.5 w-3.5 text-[#8CC8FF]" />
              <span>Экономия отопления</span>
            </div>
            <div className="metric-mono mt-1 text-base font-semibold text-[#B8D2BC]">
              {wallSpec.energySavingPercent > 0
                ? `до ${wallSpec.energySavingPercent}% / год`
                : 'Сезонный стандарт'}
            </div>
          </div>

          <div className="rounded-xl border border-timber-cream/10 bg-smoked-bark/75 p-3">
            <div className="text-[10px] text-frost-mist">Угловой узел</div>
            <div className="mt-1 text-xs font-medium text-timber-cream">
              {wallSpec.constructionMode === 'clt_panels'
                ? 'Безусадочный угол CLT'
                : `Чаша с перерубом ${Math.round(wallSpec.pererubLengthM * 1000)} мм`}
            </div>
          </div>
        </div>

        <p className="mt-3.5 text-xs leading-relaxed text-frost-mist">
          {wallSpec.descriptionRu}
        </p>
      </motion.div>
    </motion.div>
  );
}
