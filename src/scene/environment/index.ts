import { Fragment, createElement } from 'react';
import { ForestHorizon } from './ForestHorizon';
import { AtmosphereRig } from './AtmosphereRig';
import { SeasonalFoliage } from './SeasonalFoliage';
import { StreetEnvironment } from './StreetEnvironment';
import { WeatherParticles } from './WeatherParticles';

export { AtmosphereRig } from './AtmosphereRig';
export {
  PlotFourGeodesyCanvas,
  computePlotSotkasDimensions,
  evaluatePlotFourFootprint,
} from './PlotFourGeodesyCanvas';
export { SeasonalFoliage } from './SeasonalFoliage';
export { STREET_PLOTS, StreetEnvironment } from './StreetEnvironment';
export { WeatherParticles } from './WeatherParticles';

/**
 * Convenience all-in-one «Кедровый квартал» environment stage assembling
 * `AtmosphereRig`, `StreetEnvironment`, `ForestHorizon`, `SeasonalFoliage`, and `WeatherParticles`.
 */
export function KedrQuarterEnvironment() {
  return createElement(
    Fragment,
    null,
    createElement(AtmosphereRig),
    createElement(StreetEnvironment),
    createElement(ForestHorizon),
    createElement(SeasonalFoliage),
    createElement(WeatherParticles),
  );
}
