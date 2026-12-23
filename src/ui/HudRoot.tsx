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
 * Editorial HUD overlay root for «Кедр × Искони».
 * Keeps 85%+ of the 3D snowy evening viewport unobstructed (`pointer-events-none` root,
 * `pointer-events-auto` only on compact floating `.glass-panel` controls and modals).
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
