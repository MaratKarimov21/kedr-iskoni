import type { CatalogHouseId, HouseBlueprint, PlotDescriptor } from '../../contracts';
import { ACACIA_BLUEPRINT } from './acacia.blueprint';
import { BEGONIA_BLUEPRINT } from './begonia.blueprint';
import { JUNKO_BLUEPRINT } from './junko.blueprint';

/** Official catalog house blueprints indexed by `CatalogHouseId`. */
export const CATALOG_BLUEPRINTS: Readonly<Record<CatalogHouseId, HouseBlueprint>> = {
  begonia: BEGONIA_BLUEPRINT,
  acacia: ACACIA_BLUEPRINT,
  junko: JUNKO_BLUEPRINT,
};

/** Ordered list of showcase projects along the north side of «Кедровый квартал». */
export const CATALOG_BLUEPRINT_LIST: readonly HouseBlueprint[] = [
  BEGONIA_BLUEPRINT,
  ACACIA_BLUEPRINT,
  JUNKO_BLUEPRINT,
];

/** Retrieves an official 1:1 catalog `HouseBlueprint` by its identifier. */
export function getCatalogBlueprint(id: CatalogHouseId): HouseBlueprint {
  return CATALOG_BLUEPRINTS[id];
}

/**
 * Spatial plot descriptors for all 4 plots of «Кедровый квартал».
 * Plots #1–#3 sit on the north side of the road (`Z < 0`, `rotationY = 0`) facing `+Z` toward the street.
 * Plot #4 sits opposite Plot #2 across the road (`Z = +16.0`, `rotationY = Math.PI`) facing `-Z` toward the street.
 */
export const STREET_PLOTS: readonly PlotDescriptor[] = [
  {
    plotNumber: 1,
    houseId: 'begonia',
    position: [-21, 0, -15.5],
    rotationY: 0,
    lotSize: [18, 22],
    storyTitleRu: 'Камерный скандинавский ретрит',
  },
  {
    plotNumber: 2,
    houseId: 'acacia',
    position: [0, 0, -15.5],
    rotationY: 0,
    lotSize: [20, 24],
    storyTitleRu: 'Семейное шале со вторым светом',
  },
  {
    plotNumber: 3,
    houseId: 'junko',
    position: [22, 0, -16.0],
    rotationY: 0,
    lotSize: [22, 26],
    storyTitleRu: 'Резиденция с банным спа-контуром',
  },
  {
    plotNumber: 4,
    houseId: 'custom',
    position: [0, 0, 16.0],
    rotationY: Math.PI,
    lotSize: [20, 25],
    storyTitleRu: 'Участок №4 · Ваш будущий дом',
  },
];
