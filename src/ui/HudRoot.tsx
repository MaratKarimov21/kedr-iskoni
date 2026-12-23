import { useEffect } from 'react';
import { AnimatePresence } from 'motion/react';
import { SoundscapeController } from '@/engine/audio';
import { useSceneStore } from '@/store';
import { ArchitecturalPassportModal } from './components/ArchitecturalPassportModal';
import { AtmosphereDock } from './components/AtmosphereDock';
import { BottomPriceBar } from './components/BottomPriceBar';
import { CustomBuilderPanel } from './components/CustomBuilderPanel';
import { HouseInspectorPanel } from './components/HouseInspectorPanel';
import { PovOverlayBar } from './components/PovOverlayBar';
import { StreetOverviewOverlay } from './components/StreetOverviewOverlay';
import { ThermalXrayModal } from './components/ThermalXrayModal';
import { TopBrandBar } from './components/TopBrandBar';
import {
  isCustomPlotMode,
  isShowcaseInspectionMode,
} from './hooks/useActiveHouseContext';

/**
 * Architectural HUD root for «Кедр × Искони».
 * Guarantees a zero-collision viewport grid:
 * - Single 52px TopBrandBar (`top-0 h-[52px]`) with anchored Insolation popover
 * - Right 356px Architectural Sheet (`top-[64px] right-4 bottom-4 w-[356px]`)
 * - Bottom 60px Price & Stage Ledger (`left-4 bottom-4 lg:right-[384px]`, 12px clear of right sheet)
 */
export function HudRoot() {
  const mode = useSceneStore((s) => s.mode);
  const thermalXrayOpen = useSceneStore((s) => s.thermalXrayOpen);
  const passportModalOpen = useSceneStore((s) => s.passportModalOpen);
  const hydrateFromUrlHash = useSceneStore((s) => s.hydrateFromUrlHash);

  useEffect(() => {
    hydrateFromUrlHash();

    const handleHashChange = () => {
      hydrateFromUrlHash();
    };
    window.addEventListener('hashchange', handleHashChange);
    return () => window.removeEventListener('hashchange', handleHashChange);
  }, [hydrateFromUrlHash]);

  const showShowcaseInspector = isShowcaseInspectionMode(mode);
  const showCustomBuilder = isCustomPlotMode(mode);
  const showBottomPriceBar = showShowcaseInspector || showCustomBuilder;

  return (
    <div className="pointer-events-none fixed inset-0 z-20 select-none overflow-hidden print:static print:h-auto print:select-text print:overflow-visible">
      <SoundscapeController />

      <TopBrandBar />
      <AtmosphereDock />

      <AnimatePresence mode="wait">
        {mode === 'STREET_OVERVIEW' && (
          <StreetOverviewOverlay key="street-overview-overlay" />
        )}
      </AnimatePresence>

      <AnimatePresence mode="wait">
        {showShowcaseInspector && (
          <HouseInspectorPanel key="showcase-house-inspector" />
        )}
        {showCustomBuilder && (
          <CustomBuilderPanel key="custom-plot-builder" />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {mode === 'HOUSE_POV' && <PovOverlayBar key="house-pov-bar" />}
      </AnimatePresence>

      <AnimatePresence>
        {showBottomPriceBar && <BottomPriceBar key="bottom-price-bar" />}
      </AnimatePresence>

      <AnimatePresence>
        {thermalXrayOpen && <ThermalXrayModal key="thermal-xray-modal" />}
      </AnimatePresence>

      <AnimatePresence>
        {passportModalOpen && (
          <ArchitecturalPassportModal key="architectural-passport-modal" />
        )}
      </AnimatePresence>
    </div>
  );
}
