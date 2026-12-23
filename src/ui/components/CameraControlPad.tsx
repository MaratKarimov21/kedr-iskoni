import { useCallback, useEffect, useRef, useState } from 'react';
import { Compass, HelpCircle, Minus, Plus, RotateCcw, RotateCw, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { playDraftingTickSound } from '@/engine/audio';
import { useSceneStore } from '@/store';
import {
  isCustomPlotMode,
  isShowcaseInspectionMode,
} from '../hooks/useActiveHouseContext';

interface KedrCameraControlBridge {
  rotateByDeg: (deg: number) => void;
  zoomBy: (delta: number) => void;
  resetView: () => void;
}

interface KedrCameraWindow {
  __kedrCameraControl?: KedrCameraControlBridge;
}

let hasShownHouseCameraWhisperInSession = false;

function getCameraControlBridge(): KedrCameraControlBridge | undefined {
  if (typeof window === 'undefined') {
    return undefined;
  }
  return (window as unknown as KedrCameraWindow).__kedrCameraControl;
}

export function CameraControlPad() {
  const mode = useSceneStore((s) => s.mode);
  const selectedHouseId = useSceneStore((s) => s.selectedHouseId);
  const sunCompassOpen = useSceneStore((s) => s.sunCompassOpen);

  const [mobilePadOpen, setMobilePadOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [whisperVisible, setWhisperVisible] = useState(false);
  const [isTouchPrimary, setIsTouchPrimary] = useState(false);

  const whisperTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia('(pointer: coarse)');
    const syncPointer = () => setIsTouchPrimary(mq.matches);
    syncPointer();

    mq.addEventListener('change', syncPointer);
    return () => mq.removeEventListener('change', syncPointer);
  }, []);

  // Collapse mobile camera bar whenever user changes scene mode, house, or opens AtmosphereDock
  useEffect(() => {
    setMobilePadOpen(false);
    setGuideOpen(false);
  }, [mode, selectedHouseId]);

  useEffect(() => {
    if (sunCompassOpen) {
      setMobilePadOpen(false);
      setGuideOpen(false);
    }
  }, [sunCompassOpen]);

  // Auto-onboarding 1-line whisper on first house entry in the session
  useEffect(() => {
    const isFirstHouseEntry =
      mode === 'HOUSE_EXTERIOR' || mode === 'CUSTOM_PLOT_BUILDER';

    if (isFirstHouseEntry && !hasShownHouseCameraWhisperInSession) {
      hasShownHouseCameraWhisperInSession = true;
      setWhisperVisible(true);

      if (whisperTimerRef.current !== null) {
        clearTimeout(whisperTimerRef.current);
      }
      whisperTimerRef.current = setTimeout(() => {
        setWhisperVisible(false);
      }, 4800);
    }
  }, [mode]);

  useEffect(() => {
    return () => {
      if (whisperTimerRef.current !== null) {
        clearTimeout(whisperTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!guideOpen && !mobilePadOpen) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setGuideOpen(false);
        setMobilePadOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [guideOpen, mobilePadOpen]);

  const dismissWhisper = useCallback(() => {
    setWhisperVisible(false);
    if (whisperTimerRef.current !== null) {
      clearTimeout(whisperTimerRef.current);
      whisperTimerRef.current = null;
    }
  }, []);

  const handleRotate = useCallback((deg: number) => {
    playDraftingTickSound();
    getCameraControlBridge()?.rotateByDeg(deg);
  }, []);

  const handleZoom = useCallback((delta: number) => {
    playDraftingTickSound();
    const bridge = getCameraControlBridge();
    if (bridge) {
      bridge.zoomBy(delta);
      return;
    }
    if (typeof document !== 'undefined') {
      const canvas =
        document.querySelector<HTMLCanvasElement>('#kedr-webgl-canvas canvas') ??
        document.querySelector<HTMLCanvasElement>('canvas');
      if (canvas) {
        canvas.dispatchEvent(
          new WheelEvent('wheel', {
            deltaY: delta > 0 ? -160 : 160,
            bubbles: true,
            cancelable: true,
          }),
        );
      }
    }
  }, []);

  const handleResetView = useCallback(() => {
    playDraftingTickSound();
    getCameraControlBridge()?.resetView();
  }, []);

  const handleToggleGuide = useCallback(() => {
    playDraftingTickSound();
    dismissWhisper();
    setGuideOpen((prev) => !prev);
  }, [dismissWhisper]);

  if (mode === 'HOUSE_POV') {
    return null;
  }

  const isOverview = mode === 'STREET_OVERVIEW';
  const isInspectingHouseOrPlot =
    isShowcaseInspectionMode(mode) || isCustomPlotMode(mode);

  // Mobile (<640px): 54px in Street Overview (1-row header), 90px in House/Plot (2-row header).
  // Landscape/Tablet (640..1023px): 54px below 1-row 46px header.
  // Desktop (>=1024px): bottom-left above BottomPriceBar or bottom-right in Street Overview.
  const mobileTopClasses = isOverview ? 'top-[54px]' : 'top-[90px] sm:top-[54px]';

  const desktopPositionClasses = isInspectingHouseOrPlot
    ? 'lg:bottom-[88px] lg:left-4 lg:right-auto lg:top-auto'
    : 'lg:bottom-5 lg:right-5 lg:left-auto lg:top-auto';

  const desktopPopoverAlignClasses = isInspectingHouseOrPlot
    ? 'lg:left-0 lg:right-auto'
    : 'lg:right-0 lg:left-auto';

  return (
    <div
      data-print="hide"
      className={`no-print pointer-events-none fixed right-2.5 z-20 flex flex-col items-end sm:right-3.5 lg:items-start ${mobileTopClasses} ${desktopPositionClasses} ${
        sunCompassOpen ? 'max-lg:hidden' : ''
      }`}
    >
      {/* Click-away backdrop when Gesture Guide or Mobile Pad is open */}
      {(guideOpen || mobilePadOpen) && (
        <div
          aria-hidden="true"
          onClick={() => {
            setGuideOpen(false);
            setMobilePadOpen(false);
          }}
          className={`pointer-events-auto fixed inset-0 z-10 ${
            guideOpen ? '' : 'lg:hidden'
          }`}
        />
      )}

      {/* Auto-Onboarding 1-Line Whisper Bar (fades out after 4.8s) */}
      <AnimatePresence>
        {whisperVisible && !guideOpen && !mobilePadOpen && (
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
            role="status"
            className={`arch-sheet pointer-events-auto relative z-20 order-2 mt-2 flex max-w-[min(300px,calc(100vw-1.25rem))] items-center gap-2 px-2.5 py-1.5 text-[11px] text-[#EFECE6]/92 lg:order-1 lg:mb-2 lg:mt-0 lg:max-w-[540px] lg:px-3 lg:text-[11.5px] ${
              !isInspectingHouseOrPlot ? 'lg:self-end' : 'lg:self-start'
            }`}
          >
            <span
              aria-hidden="true"
              className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#C4935F]"
            />
            <span className="leading-snug">
              {isTouchPrimary
                ? '1 палец — обзор 360° · щипок — масштаб'
                : 'Тачпад: свайп 2 пальцами или зажатие — вращение · щипок — масштаб · Shift — сдвиг'}
            </span>
            <button
              type="button"
              onClick={dismissWhisper}
              aria-label="Скрыть подсказку управления"
              className="ml-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded text-[#8C939B] transition-colors hover:text-[#EFECE6]"
            >
              <X strokeWidth={1.5} className="h-3.5 w-3.5" />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Architectural Gesture Guide Popover Card */}
      <AnimatePresence>
        {guideOpen && (
          <motion.section
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            aria-label="Памятка по управлению камерой"
            className={`arch-sheet pointer-events-auto absolute right-0 top-full z-30 mt-2 w-[min(316px,calc(100vw-1.25rem))] p-3.5 sm:p-4 lg:bottom-full lg:top-auto lg:mb-2.5 lg:mt-0 lg:w-[332px] ${desktopPopoverAlignClasses}`}
          >
            <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] pb-2.5">
              <div>
                <p className="section-label">Навигация по 3D-сцене</p>
                <p className="mt-0.5 text-[12.5px] font-medium text-[#EFECE6]">
                  {isTouchPrimary
                    ? 'Сенсорные жесты'
                    : 'Тачпад MacBook и мышь'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setGuideOpen(false)}
                aria-label="Закрыть памятку управления"
                className="flex h-8 w-8 items-center justify-center rounded-md border border-white/10 text-[#8C939B] transition-colors hover:border-white/25 hover:text-[#EFECE6] lg:h-6 lg:w-6"
              >
                <X strokeWidth={1.5} className="h-3.5 w-3.5" />
              </button>
            </div>

            {isTouchPrimary ? (
              <dl className="mt-3 space-y-2.5 text-[12px]">
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="shrink-0 font-medium text-[#EFECE6]">Вращение 360°</dt>
                  <dd className="text-right text-[#8C939B]">движение 1 пальцем</dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="shrink-0 font-medium text-[#EFECE6]">Приближение</dt>
                  <dd className="text-right text-[#8C939B]">щипок 2 пальцами</dd>
                </div>
                <div className="flex items-baseline justify-between gap-3">
                  <dt className="shrink-0 font-medium text-[#EFECE6]">Сдвиг камеры</dt>
                  <dd className="text-right text-[#8C939B]">сдвиг 2 пальцами</dd>
                </div>
              </dl>
            ) : (
              <dl className="mt-3 divide-y divide-white/[0.06] text-[12px]">
                <div className="pb-2.5">
                  <dt className="font-medium text-[#EFECE6]">Вращение 360°</dt>
                  <dd className="mt-0.5 leading-relaxed text-[#8C939B]">
                    зажать и вести <span className="text-[#EFECE6]/70">или</span> свайп 2 пальцами
                    влево-вправо
                  </dd>
                </div>
                <div className="py-2.5">
                  <dt className="font-medium text-[#EFECE6]">Приближение</dt>
                  <dd className="mt-0.5 leading-relaxed text-[#8C939B]">
                    щипок 2 пальцами <span className="text-[#EFECE6]/70">или</span> прокрутка
                    вверх-вниз
                  </dd>
                </div>
                <div className="pt-2.5">
                  <dt className="font-medium text-[#EFECE6]">Сдвиг камеры</dt>
                  <dd className="mt-0.5 leading-relaxed text-[#8C939B]">
                    <kbd className="metric-mono rounded border border-white/15 bg-white/[0.05] px-1.5 py-0.5 text-[10.5px] text-[#EFECE6]">
                      Shift
                    </kbd>{' '}
                    + перетаскивание (или 2 пальца с{' '}
                    <span className="metric-mono text-[11px] text-[#EFECE6]/85">Shift</span>)
                  </dd>
                </div>
              </dl>
            )}
          </motion.section>
        )}
      </AnimatePresence>

      {/* =====================================================================
          MOBILE & TABLET (< 1024px): Subordinated Collapsible Camera Pad
          Folded to a quiet 38×38px viewfinder trigger by default so 3D leads
         ===================================================================== */}
      <div className="pointer-events-auto relative z-20 order-1 lg:hidden">
        {!mobilePadOpen ? (
          <button
            type="button"
            onClick={() => {
              playDraftingTickSound();
              dismissWhisper();
              setMobilePadOpen(true);
            }}
            aria-expanded={false}
            aria-label="Пульт ракурса камеры"
            title="Ракурс камеры и жесты"
            className="flex h-[38px] w-[38px] items-center justify-center rounded-[10px] border border-white/[0.1] bg-[#0E1115]/72 text-[#EFECE6]/85 shadow-lg backdrop-blur-md transition-colors active:bg-[#15191F]"
          >
            <Compass strokeWidth={1.55} className="h-4 w-4 text-[#EFECE6]/85" />
          </button>
        ) : (
          <div
            role="toolbar"
            aria-label="Управление ракурсом камеры"
            className="arch-sheet flex h-[44px] max-w-[calc(100vw-1.25rem)] items-center gap-0.5 px-1"
          >
            <button
              type="button"
              onClick={() => handleRotate(-45)}
              aria-label="Повернуть на −45°"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[7px] text-[#EFECE6]/90 transition-colors active:bg-white/[0.12]"
            >
              <RotateCcw strokeWidth={1.6} className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => handleRotate(45)}
              aria-label="Повернуть на +45°"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[7px] text-[#EFECE6]/90 transition-colors active:bg-white/[0.12]"
            >
              <RotateCw strokeWidth={1.6} className="h-4 w-4" />
            </button>

            <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-white/10" />

            <button
              type="button"
              onClick={() => handleZoom(-1)}
              aria-label="Отдалить"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[7px] text-[#EFECE6]/90 transition-colors active:bg-white/[0.12]"
            >
              <Minus strokeWidth={1.6} className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => handleZoom(1)}
              aria-label="Приблизить"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[7px] text-[#EFECE6]/90 transition-colors active:bg-white/[0.12]"
            >
              <Plus strokeWidth={1.6} className="h-4 w-4" />
            </button>

            <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-white/10" />

            <button
              type="button"
              onClick={handleResetView}
              className="flex h-9 shrink-0 items-center rounded-[7px] px-2 text-[11.5px] text-[#EFECE6]/85 transition-colors active:bg-white/[0.12]"
            >
              Сброс
            </button>

            <button
              type="button"
              onClick={handleToggleGuide}
              aria-expanded={guideOpen}
              aria-label="Памятка по сенсорным жестам"
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-[7px] transition-colors ${
                guideOpen
                  ? 'bg-white/[0.12] text-[#EFECE6]'
                  : 'text-[#C4935F] active:bg-white/[0.1]'
              }`}
            >
              <HelpCircle strokeWidth={1.6} className="h-4 w-4" />
            </button>

            <button
              type="button"
              onClick={() => {
                playDraftingTickSound();
                setGuideOpen(false);
                setMobilePadOpen(false);
              }}
              aria-label="Свернуть пульт камеры"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[7px] text-[#8C939B] transition-colors active:bg-white/[0.1] active:text-[#EFECE6]"
            >
              <X strokeWidth={1.6} className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>

      {/* =====================================================================
          DESKTOP (>= 1024px): Tactile Architectural Camera Instrument Bar
         ===================================================================== */}
      <div
        role="toolbar"
        aria-label="Управление ракурсом камеры"
        className={`arch-sheet pointer-events-auto relative z-20 order-2 hidden h-[36px] items-center gap-0.5 px-1.5 lg:flex ${
          !isInspectingHouseOrPlot ? 'lg:self-end' : 'lg:self-start'
        }`}
      >
        <button
          type="button"
          onClick={() => handleRotate(-45)}
          title="Повернуть на −45°"
          aria-label="Повернуть на −45°"
          className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#EFECE6]/85 transition-colors hover:bg-white/[0.08] hover:text-[#EFECE6] active:bg-white/[0.12]"
        >
          <RotateCcw strokeWidth={1.6} className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => handleRotate(45)}
          title="Повернуть на +45°"
          aria-label="Повернуть на +45°"
          className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#EFECE6]/85 transition-colors hover:bg-white/[0.08] hover:text-[#EFECE6] active:bg-white/[0.12]"
        >
          <RotateCw strokeWidth={1.6} className="h-3.5 w-3.5" />
        </button>

        <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-white/10" />

        <button
          type="button"
          onClick={() => handleZoom(-1)}
          title="Отдалить"
          aria-label="Отдалить"
          className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#EFECE6]/85 transition-colors hover:bg-white/[0.08] hover:text-[#EFECE6] active:bg-white/[0.12]"
        >
          <Minus strokeWidth={1.6} className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => handleZoom(1)}
          title="Приблизить"
          aria-label="Приблизить"
          className="flex h-7 w-7 items-center justify-center rounded-[6px] text-[#EFECE6]/85 transition-colors hover:bg-white/[0.08] hover:text-[#EFECE6] active:bg-white/[0.12]"
        >
          <Plus strokeWidth={1.6} className="h-3.5 w-3.5" />
        </button>

        <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-white/10" />

        <button
          type="button"
          onClick={handleResetView}
          title="Вернуть исходный ракурс"
          className="rounded-[6px] px-2 py-1 text-[11.5px] text-[#8C939B] transition-colors hover:bg-white/[0.08] hover:text-[#EFECE6] active:bg-white/[0.12]"
        >
          Сброс
        </button>

        <span aria-hidden="true" className="mx-0.5 h-3.5 w-px bg-white/10" />

        <button
          type="button"
          onClick={handleToggleGuide}
          aria-expanded={guideOpen}
          title="Памятка по управлению на тачпаде и мыши"
          className={`flex h-7 items-center gap-1.5 rounded-[6px] px-2 text-[11.5px] transition-colors ${
            guideOpen
              ? 'bg-white/[0.11] font-medium text-[#EFECE6]'
              : 'text-[#8C939B] hover:bg-white/[0.08] hover:text-[#EFECE6]'
          }`}
        >
          <HelpCircle strokeWidth={1.6} className="h-3.5 w-3.5 shrink-0 text-[#C4935F]" />
          <span>Управление</span>
        </button>
      </div>
    </div>
  );
}
