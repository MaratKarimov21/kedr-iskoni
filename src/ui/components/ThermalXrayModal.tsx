import { useEffect } from 'react';
import { X } from 'lucide-react';
import { motion } from 'motion/react';
import { WALL_SYSTEMS, WALL_SYSTEM_LIST } from '@/domain/materials';
import { playWoodClickSound } from '@/engine/audio';
import { useSceneStore } from '@/store';
import { useActiveHouseContext } from '../hooks/useActiveHouseContext';
import { formatDecimalRu, formatShrinkageRu } from '../utils/formatters';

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
  const wallHeight = 184;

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

  const gutexLayer = renderedLayers.find((l) => l.isGutex);
  const barrierX = gutexLayer ? gutexLayer.x + 4 : wallBlockStartX + 18;

  const outdoorY = wallTopY + wallHeight - 24;
  const indoorY = wallTopY + 30;
  const curvePath = `M 36 ${outdoorY} L ${wallBlockStartX} ${outdoorY} C ${
    wallBlockStartX + wallBlockWidth * 0.38
  } ${outdoorY - 8}, ${wallBlockStartX + wallBlockWidth * 0.62} ${indoorY + 8}, ${
    wallBlockStartX + wallBlockWidth
  } ${indoorY} L 664 ${indoorY}`;

  return (
    <motion.div
      data-print="hide"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      onClick={() => setThermalXrayOpen(false)}
      className="no-print pointer-events-auto fixed inset-0 z-40 overflow-y-auto overflow-x-hidden overscroll-contain bg-[#0E1115]/82 p-2 min-[360px]:p-3 backdrop-blur-md sm:p-6"
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-label="Тепловой разрез стены"
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        exit={{ opacity: 0, y: 8 }}
        transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
        onClick={(e) => e.stopPropagation()}
        className="arch-sheet mx-auto my-2 w-full max-w-[840px] min-w-0 overflow-hidden p-3.5 min-[360px]:p-4 sm:my-6 sm:p-6"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="section-label">Теплофизический разрез стены</p>
            <h2 className="display-title mt-1 text-[21px] min-[360px]:text-[23px] sm:text-[28px]">
              {wallSpec.labelRu}
            </h2>
            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11.5px] text-[#8C939B] sm:text-[12px]">
              <span className="whitespace-nowrap">{wallSpec.brandBadgeRu}</span>
              <span aria-hidden="true" className="text-white/25">·</span>
              <span className="whitespace-nowrap">{blueprint.nameRu}</span>
              <span aria-hidden="true" className="text-white/25">·</span>
              <span className="whitespace-nowrap">расчётная толщина {totalMm}&nbsp;мм</span>
            </p>
          </div>

          <button
            type="button"
            onClick={() => setThermalXrayOpen(false)}
            aria-label="Закрыть тепловой разрез"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border border-white/12 text-[#8C939B] transition-colors hover:border-white/25 hover:text-[#EFECE6]"
          >
            <X strokeWidth={1.5} className="h-4 w-4" />
          </button>
        </div>

        {/* Clean Architectural Tab Strip for 6 Wall Systems */}
        <div
          role="tablist"
          aria-label="Системы стен"
          className="no-scrollbar mt-3.5 flex items-center gap-4 overflow-x-auto border-b border-white/[0.08] sm:mt-4 sm:gap-5"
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
                className={`relative min-h-[36px] shrink-0 whitespace-nowrap pb-2 pt-1 text-[12px] transition-colors sm:text-[12.5px] ${
                  active
                    ? 'font-medium text-[#EFECE6]'
                    : 'text-[#8C939B] hover:text-[#EFECE6]'
                }`}
              >
                <span>{item.shortLabelRu}</span>
                <span className="metric-mono ml-1.5 text-[11px] text-[#8C939B]">
                  R&nbsp;{formatDecimalRu(item.thermalResistanceR, 1)}
                </span>
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-[1.5px] bg-[#C4935F]"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Technical Cross-Section Drawing (Full-width side-by-side −28 °C / +23 °C view on all phones) */}
        <div className="mt-3.5 overflow-hidden rounded-lg border border-white/[0.08] bg-[#0B0E12] sm:mt-4">
          <svg
            viewBox="0 0 700 308"
            className="h-auto w-full"
            role="img"
            aria-label={`Инженерный разрез: ${wallSpec.labelRu}`}
          >
            <defs>
              <linearGradient id="xray-frost-bg" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#2A4459" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#0B0E12" stopOpacity="0.02" />
              </linearGradient>

              <linearGradient id="xray-hearth-bg" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#0B0E12" stopOpacity="0.02" />
                <stop offset="100%" stopColor="#C4935F" stopOpacity="0.22" />
              </linearGradient>

              <linearGradient id="xray-temp-curve" x1="0%" y1="0%" x2="100%" y2="0%">
                <stop offset="0%" stopColor="#86ABC6" />
                <stop offset="50%" stopColor="#A6B0A8" />
                <stop offset="100%" stopColor="#C4935F" />
              </linearGradient>

              <pattern
                id="xray-wood-grain"
                width="24"
                height="36"
                patternUnits="userSpaceOnUse"
              >
                <path
                  d="M 4 0 Q 11 18 4 36 M 14 0 Q 20 18 14 36"
                  fill="none"
                  stroke="rgba(38, 20, 8, 0.24)"
                  strokeWidth="1"
                />
                {wallSpec.constructionMode === 'timber_courses' && (
                  <line
                    x1="0"
                    y1="35"
                    x2="24"
                    y2="35"
                    stroke="rgba(28, 15, 6, 0.34)"
                    strokeWidth="1.1"
                  />
                )}
              </pattern>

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
                  stroke="rgba(38, 20, 8, 0.2)"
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

              <pattern
                id="xray-gutex-fiber"
                width="12"
                height="12"
                patternUnits="userSpaceOnUse"
              >
                <path
                  d="M 0 12 L 12 0 M -3 3 L 3 -3 M 9 15 L 15 9"
                  stroke="rgba(64, 48, 22, 0.36)"
                  strokeWidth="1"
                />
                <path
                  d="M 0 0 L 12 12"
                  stroke="rgba(255, 244, 214, 0.16)"
                  strokeWidth="0.8"
                />
              </pattern>
            </defs>

            <rect x="0" y="0" width={wallBlockStartX} height="308" fill="url(#xray-frost-bg)" />
            <rect
              x={wallBlockStartX + wallBlockWidth}
              y="0"
              width={700 - (wallBlockStartX + wallBlockWidth)}
              height="308"
              fill="url(#xray-hearth-bg)"
            />

            {/* Exterior & Interior Labels */}
            <text
              x="24"
              y="28"
              fill="#8C939B"
              fontSize="13"
              fontFamily="var(--font-sans)"
            >
              Наружный воздух
            </text>
            <text
              x="24"
              y="54"
              fill="#D4E2EE"
              fontSize="22"
              fontWeight="500"
              fontFamily="var(--font-mono)"
            >
              −28,0 °C
            </text>

            <text
              x="676"
              y="28"
              textAnchor="end"
              fill="#8C939B"
              fontSize="13"
              fontFamily="var(--font-sans)"
            >
              Внутренняя среда
            </text>
            <text
              x="676"
              y="54"
              textAnchor="end"
              fill="#EFECE6"
              fontSize="22"
              fontWeight="500"
              fontFamily="var(--font-mono)"
            >
              +{formatDecimalRu(wallSpec.indoorTempAtMinus28C, 1)} °C
            </text>

            {/* Wall Thickness Dimension Line */}
            <line
              x1={wallBlockStartX}
              y1="36"
              x2={wallBlockStartX + wallBlockWidth}
              y2="36"
              stroke="rgba(255, 255, 255, 0.3)"
              strokeWidth="1"
            />
            <line
              x1={wallBlockStartX}
              y1="30"
              x2={wallBlockStartX}
              y2="42"
              stroke="#C4935F"
              strokeWidth="1.2"
            />
            <line
              x1={wallBlockStartX + wallBlockWidth}
              y1="30"
              x2={wallBlockStartX + wallBlockWidth}
              y2="42"
              stroke="#C4935F"
              strokeWidth="1.2"
            />
            <rect
              x={wallBlockStartX + wallBlockWidth / 2 - 42}
              y="25"
              width="84"
              height="20"
              rx="3"
              fill="#0B0E12"
              stroke="rgba(255, 255, 255, 0.14)"
            />
            <text
              x={wallBlockStartX + wallBlockWidth / 2}
              y="39"
              textAnchor="middle"
              fill="#EFECE6"
              fontSize="12"
              fontWeight="500"
              fontFamily="var(--font-mono)"
            >
              {totalMm} мм
            </text>

            {/* Wall Layers */}
            {renderedLayers.map((layer) => {
              const centerX = layer.x + layer.width / 2;
              const isStaggeredOdd = layer.index % 2 === 1;
              const calloutY = isStaggeredOdd ? 284 : 266;

              return (
                <g key={`${layer.nameRu}-${layer.index}`}>
                  <rect
                    x={layer.x}
                    y={wallTopY}
                    width={Math.max(4, layer.width)}
                    height={wallHeight}
                    fill={layer.colorHex}
                    stroke="rgba(11, 14, 18, 0.72)"
                    strokeWidth="1"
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

                  <line
                    x1={centerX}
                    y1={wallTopY + wallHeight}
                    x2={centerX}
                    y2={calloutY - 10}
                    stroke="rgba(255, 255, 255, 0.28)"
                    strokeWidth="0.9"
                    strokeDasharray="2 2"
                  />
                  <text
                    x={centerX}
                    y={calloutY}
                    textAnchor="middle"
                    fill={layer.isGutex ? '#C4935F' : '#EFECE6'}
                    fontSize="10"
                    fontWeight="500"
                    fontFamily="var(--font-mono)"
                  >
                    {layer.thicknessMm} мм
                  </text>
                </g>
              );
            })}

            {/* Thermal Break Vertical Line */}
            <line
              x1={barrierX}
              y1={wallTopY - 4}
              x2={barrierX}
              y2={wallTopY + wallHeight + 4}
              stroke="#86ABC6"
              strokeWidth="1.5"
              strokeDasharray="4 3"
              opacity="0.75"
            />

            {/* Subtle Cold Deflection Flow */}
            {[98, 148, 198].map((yPos, idx) => {
              const deflectDir = idx === 2 ? 24 : -24;
              const arrowD = `M 26 ${yPos} L ${barrierX - 18} ${yPos} Q ${barrierX - 4} ${yPos} ${
                barrierX - 8
              } ${yPos + deflectDir}`;
              return (
                <g key={yPos}>
                  <motion.path
                    d={arrowD}
                    fill="none"
                    stroke="#86ABC6"
                    strokeWidth="1.5"
                    strokeLinecap="round"
                    strokeDasharray="7 8"
                    animate={{ strokeDashoffset: [30, 0] }}
                    transition={{
                      duration: 1.8 + idx * 0.2,
                      repeat: Infinity,
                      ease: 'linear',
                    }}
                  />
                  <circle cx={barrierX - 6} cy={yPos} r="2.2" fill="#86ABC6" opacity="0.75" />
                </g>
              );
            })}

            <text
              x="24"
              y="234"
              fill="#8C939B"
              fontSize="10.5"
              fontFamily="var(--font-sans)"
            >
              Отсечка холодного контура
            </text>

            <text
              x="676"
              y="234"
              textAnchor="end"
              fill="#C4935F"
              fontSize="10.5"
              fontFamily="var(--font-sans)"
            >
              Стабильная температура стены
            </text>

            {/* Temperature Gradient Curve */}
            <path
              d={curvePath}
              fill="none"
              stroke="url(#xray-temp-curve)"
              strokeWidth="2.2"
              strokeLinecap="round"
            />
          </svg>
        </div>

        {/* Hairline Layer Specification Table */}
        <div className="mt-4">
          <p className="section-label mb-2">Послойный состав стены</p>
          <div className="divide-y divide-white/[0.06] border-y border-white/[0.08] text-[12px]">
            {renderedLayers.map((layer) => (
              <div
                key={`legend-${layer.index}`}
                className="flex items-baseline justify-between gap-3 py-2"
              >
                <div className="flex min-w-0 items-baseline gap-2.5">
                  <span
                    aria-hidden="true"
                    style={{ backgroundColor: layer.colorHex }}
                    className="mt-0.5 h-3.5 w-3.5 shrink-0 self-center rounded-[3px] border border-white/15"
                  />
                  <span className="min-w-0 leading-snug text-[#EFECE6]/90">
                    {layer.index + 1}.&nbsp;{layer.nameRu}
                  </span>
                </div>
                <span className="metric-mono shrink-0 whitespace-nowrap text-[#EFECE6]">
                  {layer.thicknessMm}&nbsp;мм
                </span>
              </div>
            ))}
          </div>
        </div>

        {/* 4-Column Hairline Engineering Metrics (Clean 2×2 Grid on Mobile, fits 320px) */}
        <dl className="mt-4 grid grid-cols-2 border-y border-white/[0.08] sm:grid-cols-4 sm:divide-x sm:divide-white/[0.08]">
          <div className="min-w-0 border-b border-white/[0.08] py-2.5 pr-2.5 min-[360px]:py-3 min-[360px]:pr-3 sm:border-b-0">
            <dt className="text-[11px] text-[#8C939B]">Сопротивление R</dt>
            <dd className="metric-mono mt-1 whitespace-nowrap text-[12.5px] font-medium text-[#EFECE6] min-[360px]:text-[14px] sm:text-[15px]">
              {formatDecimalRu(wallSpec.thermalResistanceR, 1)}&nbsp;м²·°C/Вт
            </dd>
          </div>

          <div className="min-w-0 border-b border-l border-white/[0.08] py-2.5 pl-2.5 min-[360px]:py-3 min-[360px]:pl-3 sm:border-b-0 sm:border-l-0 sm:px-3.5">
            <dt className="text-[11px] text-[#8C939B]">Расчётная усадка</dt>
            <dd className="metric-mono mt-1 whitespace-nowrap text-[12.5px] font-medium text-[#EFECE6] min-[360px]:text-[14px] sm:text-[15px]">
              {formatShrinkageRu(wallSpec.shrinkagePercent)}
            </dd>
          </div>

          <div className="min-w-0 py-2.5 pr-2.5 min-[360px]:py-3 min-[360px]:pr-3 sm:px-3.5">
            <dt className="text-[11px] text-[#8C939B]">Энергоэффективность</dt>
            <dd className="metric-mono mt-1 whitespace-nowrap text-[12.5px] font-medium text-[#EFECE6] min-[360px]:text-[14px] sm:text-[15px]">
              {wallSpec.energySavingPercent > 0
                ? `−${wallSpec.energySavingPercent}% затрат`
                : 'Базовый контур'}
            </dd>
          </div>

          <div className="min-w-0 border-l border-white/[0.08] py-2.5 pl-2.5 min-[360px]:py-3 min-[360px]:pl-3 sm:border-l-0 sm:pl-3.5">
            <dt className="text-[11px] text-[#8C939B]">Угловое соединение</dt>
            <dd className="mt-1 text-[11.5px] font-medium leading-snug text-[#EFECE6] min-[360px]:text-[12px] sm:text-[12.5px]">
              {wallSpec.constructionMode === 'clt_panels'
                ? 'Безусадочный узел CLT'
                : `Чаша с перерубом ${Math.round(wallSpec.pererubLengthM * 1000)}\u00A0мм`}
            </dd>
          </div>
        </dl>

        <p className="mt-4 text-[12px] leading-relaxed text-[#8C939B]">
          {wallSpec.descriptionRu}
        </p>
      </motion.div>
    </motion.div>
  );
}
