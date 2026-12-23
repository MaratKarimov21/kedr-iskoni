import type { CatalogMatch, CustomBuilderParams, HouseBlueprint } from '../../contracts';
import { CATALOG_BLUEPRINT_LIST } from '../blueprints';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function buildMatchReasonRu(
  catalog: HouseBlueprint,
  params: CustomBuilderParams,
  effectiveSecondLight: boolean,
): string {
  const parts: string[] = [];

  parts.push(catalog.specs.floors === 1 ? '1 этаж' : '2 этажа');

  if (catalog.specs.hasSauna && params.includeSauna) {
    parts.push('встроенная баня');
  } else if (catalog.specs.hasSecondLight && effectiveSecondLight) {
    parts.push('второй свет');
  } else if (catalog.specs.hasSauna) {
    parts.push('банный блок');
  } else if (catalog.specs.hasSecondLight) {
    parts.push('второй свет');
  }

  const bedroomWord =
    catalog.specs.bedrooms === 1
      ? 'спальня'
      : catalog.specs.bedrooms >= 2 && catalog.specs.bedrooms <= 4
        ? 'спальни'
        : 'спален';
  parts.push(`${catalog.specs.bedrooms} ${bedroomWord}`);
  parts.push(`${catalog.specs.totalAreaM2} м²`);

  return parts.join(', ');
}

function scoreCatalogMatch(catalog: HouseBlueprint, params: CustomBuilderParams): CatalogMatch {
  const effectiveSecondLight = params.floors === 2 && params.includeSecondLight;
  const areaDiff = Math.abs(catalog.specs.totalAreaM2 - params.targetAreaM2);

  // 1. Area proximity (max 38 pts)
  const areaScore = 38 * Math.max(0, 1 - areaDiff / 115);

  // 2. Floor count (max 24 pts)
  const floorScore = catalog.specs.floors === params.floors ? 24 : 3;

  // 3. Bedroom count proximity (max 16 pts)
  const roomsDiff = Math.abs(catalog.specs.bedrooms - params.roomsCount);
  const roomsScore = roomsDiff === 0 ? 16 : roomsDiff === 1 ? 10 : roomsDiff === 2 ? 4 : 0;

  // 4. Sauna feature alignment (max 11 pts)
  const catalogHasSauna = Boolean(catalog.specs.hasSauna);
  const saunaScore =
    catalogHasSauna === params.includeSauna
      ? 11
      : params.includeSauna && !catalogHasSauna
        ? 0
        : 3;

  // 5. Second-light atrium alignment (max 11 pts)
  const catalogHasSecondLight = Boolean(catalog.specs.hasSecondLight);
  const secondLightScore =
    catalogHasSecondLight === effectiveSecondLight
      ? 11
      : effectiveSecondLight && !catalogHasSecondLight
        ? 0
        : 3;

  const rawScore = areaScore + floorScore + roomsScore + saunaScore + secondLightScore;
  const similarityPercent = Math.round(clamp(rawScore, 5, 100));
  const areaDeltaM2 = Math.round(catalog.specs.totalAreaM2 - params.targetAreaM2);

  return {
    projectId: catalog.id as CatalogMatch['projectId'],
    nameRu: catalog.nameRu,
    similarityPercent,
    areaDeltaM2,
    reasonRu: buildMatchReasonRu(catalog, params, effectiveSecondLight),
  };
}

/**
 * Ranks all official Iskoni showcase projects (`begonia`, `acacia`, `junko`)
 * by multi-factor architectural similarity to the user's Plot #4 parameters (WOW Feature #6).
 */
export function findCatalogMatches(params: CustomBuilderParams): readonly CatalogMatch[] {
  return CATALOG_BLUEPRINT_LIST.map((catalog) => scoreCatalogMatch(catalog, params)).sort(
    (a, b) => {
      if (b.similarityPercent !== a.similarityPercent) {
        return b.similarityPercent - a.similarityPercent;
      }
      return Math.abs(a.areaDeltaM2) - Math.abs(b.areaDeltaM2);
    },
  );
}

/** Returns the single closest official catalog project for the given custom parameters. */
export function getBestCatalogMatch(params: CustomBuilderParams): CatalogMatch {
  return findCatalogMatches(params)[0];
}
