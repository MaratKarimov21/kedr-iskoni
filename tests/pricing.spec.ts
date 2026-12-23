import { describe, expect, it } from 'vitest';
import type {
  CatalogHouseId,
  HouseBlueprint,
  HouseVisualConfig,
  WallSystemId,
} from '../src/contracts';
import {
  FACADE_COLORS,
  FACADE_COLOR_LIST,
  FOUNDATION_TYPES,
  FOUNDATION_TYPE_LIST,
  ROOF_COLORS,
  ROOF_COLOR_LIST,
  ROOF_MATERIALS,
  ROOF_MATERIAL_LIST,
  TRIM_COLORS,
  TRIM_COLOR_LIST,
  WALL_SYSTEMS,
  WALL_SYSTEM_LIST,
  getFacadeColorSpec,
  getRoofColorSpec,
  getTrimColorSpec,
  getWallSystemSpec,
} from '../src/domain/materials';
import {
  TURNKEY_PREMIUM_RATE,
  calculateMonthlyMortgage,
  compareWallTechnologies,
  computeHouseBom,
  estimateHouseCost,
  formatRub,
  polygonAreaM2,
} from '../src/domain/pricing';

const BASE_CONFIG: HouseVisualConfig = {
  wallSystem: 'insulated_gutex_200',
  facadeColor: 'golden_honey',
  roofColor: 'ral_7024_graphite',
  trimColor: 'chocolate_ears',
  roofMaterial: 'metal_tile',
  foundationType: 'pile_grillage',
};

function makeBlueprint(
  id: CatalogHouseId,
  nameRu: string,
  baseWarmContourRub: number,
  totalAreaM2: number,
): HouseBlueprint {
  return {
    id,
    nameRu,
    badgeRu: 'Тёплый контур',
    taglineRu: 'Тестовый проект',
    archetypeRu: 'Сруб',
    isCatalogProject: true,
    baseWarmContourRub,
    specs: {
      totalAreaM2,
      warmAreaM2: totalAreaM2,
      footprintWidthM: 10.86,
      footprintDepthM: 7.79,
      overallWidthM: 10.86,
      overallDepthM: 7.79,
      floors: 1,
      bedrooms: 2,
      bathrooms: 1,
      dimensionsLabelRu: '10,86 × 7,79 м',
    },
    defaultConfig: BASE_CONFIG,
    architecturalStyle: {
      cornerCapMode: 'white_plank',
      defaultCasingStyle: 'eared_dark',
    },
    foundation: {
      defaultType: 'pile_grillage',
      heightAboveGround: 0.5,
      mainFootprint: [
        [0, 0],
        [10.86, 0],
        [10.86, 7.79],
        [0, 7.79],
      ],
      terraceFootprints: [
        {
          id: 'porch_main',
          polygon: [
            [4, -2],
            [6, -2],
            [6, -0.5],
            [4, -0.5],
          ],
          deckElevationY: 0.55,
        },
      ],
      entrySteps: [],
    },
    floors: [
      {
        level: 1,
        elevationY: 0.5,
        wallHeight: 2.8,
        slabThickness: 0.2,
        slabPolygon: [
          [0, 0],
          [10.86, 0],
          [10.86, 7.79],
          [0, 7.79],
        ],
        walls: [
          {
            id: 'wall_south',
            start: [0, 0],
            end: [10.86, 0],
            role: 'exterior',
            openings: [
              {
                id: 'win_s1',
                kind: 'window',
                offsetAlongWall: 1.2,
                width: 1.2,
                height: 1.4,
                sillHeight: 0.9,
              },
              {
                id: 'door_main',
                kind: 'door_exterior',
                offsetAlongWall: 5,
                width: 0.9,
                height: 2.1,
                sillHeight: 0,
              },
            ],
          },
          {
            id: 'wall_north',
            start: [10.86, 7.79],
            end: [0, 7.79],
            role: 'load_bearing',
            openings: [
              {
                id: 'win_n1',
                kind: 'panoramic',
                offsetAlongWall: 4,
                width: 2.4,
                height: 2.2,
                sillHeight: 0.3,
              },
            ],
          },
          {
            id: 'wall_east',
            start: [10.86, 0],
            end: [10.86, 7.79],
            role: 'exterior',
            openings: [
              {
                id: 'win_e1',
                kind: 'window',
                offsetAlongWall: 3,
                width: 1.2,
                height: 1.4,
                sillHeight: 0.9,
                topShape: 'trapezoid_left',
                topRiseHeight: 0.6,
              },
            ],
          },
          {
            id: 'wall_west',
            start: [0, 7.79],
            end: [0, 0],
            role: 'exterior',
            openings: [],
          },
          {
            id: 'partition_1',
            start: [4, 0],
            end: [4, 7.79],
            role: 'partition',
            openings: [],
          },
        ],
        rooms: [],
        columns: [],
        railings: [],
        stairs: [],
      },
    ],
    roof: [
      {
        id: 'roof_south',
        footprintPolygon: [
          [0, 0],
          [10.86, 0],
          [10.86, 3.895],
          [0, 3.895],
        ],
        ridgeOrAnchorPoint: [5.43, 4.5, 3.895],
        slopeDirection: [0, 1],
        pitchDeg: 35,
      },
      {
        id: 'roof_north',
        footprintPolygon: [
          [0, 3.895],
          [10.86, 3.895],
          [10.86, 7.79],
          [0, 7.79],
        ],
        ridgeOrAnchorPoint: [5.43, 4.5, 3.895],
        slopeDirection: [0, -1],
        pitchDeg: 35,
      },
    ],
    povPortals: [],
  };
}

const BEGONIA = makeBlueprint('begonia', 'Бегония', 5_700_000, 76);
const ACACIA = makeBlueprint('acacia', 'Акация', 9_425_000, 119);
const JUNKO = makeBlueprint('junko', 'Юнко', 11_700_000, 180);

describe('materials catalog', () => {
  it('defines all six approved wall systems with exact baseline constants', () => {
    expect(WALL_SYSTEM_LIST).toHaveLength(6);
    expect(Object.keys(WALL_SYSTEMS)).toEqual([
      'profiled_dry_140',
      'glued_pine_200',
      'insulated_gutex_200',
      'glued_pine_240',
      'siberian_cedar_200',
      'clt_thermo_220',
    ]);

    const expected: Record<
      WallSystemId,
      {
        multiplier: number;
        rate: number;
        thickness: number;
        course: number;
        pererub: number;
        r: number;
        shrink: number;
        indoor: number;
        energy: number;
        mode: 'timber_courses' | 'clt_panels';
        species: 'pine' | 'spruce' | 'cedar';
      }
    > = {
      profiled_dry_140: {
        multiplier: 0.86,
        rate: 64500,
        thickness: 0.14,
        course: 0.19,
        pererub: 0.22,
        r: 2.1,
        shrink: 3.2,
        indoor: 20.5,
        energy: 0,
        mode: 'timber_courses',
        species: 'pine',
      },
      glued_pine_200: {
        multiplier: 0.95,
        rate: 71250,
        thickness: 0.2,
        course: 0.18,
        pererub: 0.25,
        r: 2.8,
        shrink: 1.5,
        indoor: 22.0,
        energy: 18,
        mode: 'timber_courses',
        species: 'pine',
      },
      insulated_gutex_200: {
        multiplier: 1.0,
        rate: 75000,
        thickness: 0.2,
        course: 0.18,
        pererub: 0.25,
        r: 4.2,
        shrink: 1.2,
        indoor: 23.2,
        energy: 34,
        mode: 'timber_courses',
        species: 'pine',
      },
      glued_pine_240: {
        multiplier: 1.12,
        rate: 84000,
        thickness: 0.24,
        course: 0.18,
        pererub: 0.28,
        r: 3.6,
        shrink: 1.4,
        indoor: 22.8,
        energy: 28,
        mode: 'timber_courses',
        species: 'pine',
      },
      siberian_cedar_200: {
        multiplier: 1.28,
        rate: 96000,
        thickness: 0.2,
        course: 0.18,
        pererub: 0.25,
        r: 3.8,
        shrink: 1.2,
        indoor: 23.4,
        energy: 31,
        mode: 'timber_courses',
        species: 'cedar',
      },
      clt_thermo_220: {
        multiplier: 1.22,
        rate: 91500,
        thickness: 0.22,
        course: 2.8,
        pererub: 0,
        r: 4.8,
        shrink: 0.6,
        indoor: 23.8,
        energy: 42,
        mode: 'clt_panels',
        species: 'spruce',
      },
    };

    for (const spec of WALL_SYSTEM_LIST) {
      const target = expected[spec.id];
      expect(spec.priceMultiplier).toBe(target.multiplier);
      expect(spec.baseRatePerM2Rub).toBe(target.rate);
      expect(spec.thicknessM).toBe(target.thickness);
      expect(spec.courseHeightM).toBe(target.course);
      expect(spec.pererubLengthM).toBe(target.pererub);
      expect(spec.thermalResistanceR).toBe(target.r);
      expect(spec.shrinkagePercent).toBe(target.shrink);
      expect(spec.indoorTempAtMinus28C).toBe(target.indoor);
      expect(spec.energySavingPercent).toBe(target.energy);
      expect(spec.constructionMode).toBe(target.mode);
      expect(spec.woodSpecies).toBe(target.species);
      expect(spec.descriptionRu.length).toBeGreaterThan(80);
      expect(spec.layerAnatomy.length).toBeGreaterThanOrEqual(2);
      expect(spec.layerAnatomy.every((layer) => layer.thicknessMm > 0 && /^#[0-9A-F]{6}$/i.test(layer.colorHex))).toBe(true);
      expect(getWallSystemSpec(spec.id)).toBe(spec);
    }

    expect(WALL_SYSTEMS.insulated_gutex_200.layerAnatomy).toHaveLength(4);
    expect(WALL_SYSTEMS.insulated_gutex_200.layerAnatomy.some((layer) => /GUTEX/i.test(layer.nameRu))).toBe(true);
    expect(WALL_SYSTEMS.insulated_gutex_200.brandBadgeRu).toBe('Кедр × Искони');
    expect(WALL_SYSTEMS.clt_thermo_220.layerAnatomy).toHaveLength(5);
    expect(WALL_SYSTEMS.siberian_cedar_200.descriptionRu).toMatch(/фитонцид/i);
  });

  it('provides facade, roof, trim palettes and roof/foundation delta tables', () => {
    expect(FACADE_COLOR_LIST).toHaveLength(5);
    expect(ROOF_COLOR_LIST).toHaveLength(4);
    expect(TRIM_COLOR_LIST).toHaveLength(4);

    expect(FACADE_COLORS.golden_honey.hex).toBe('#C88A4B');
    expect(FACADE_COLORS.cognac_cedar.hex).toBe('#A86B3E');
    expect(FACADE_COLORS.nordic_pine.hex).toBe('#DFC39D');
    expect(FACADE_COLORS.scandi_graphite.hex).toBe('#3C4248');
    expect(FACADE_COLORS.dark_walnut.hex).toBe('#4E3524');

    expect(ROOF_COLORS.ral_7024_graphite.hex).toBe('#383E42');
    expect(ROOF_COLORS.ral_8017_chocolate.hex).toBe('#442F29');
    expect(ROOF_COLORS.ral_9005_black.hex).toBe('#1E2022');
    expect(ROOF_COLORS.ral_6020_pine.hex).toBe('#2E4233');

    expect(TRIM_COLORS.white_ral9003.hex).toBe('#F4F3EE');
    expect(TRIM_COLORS.graphite_ral7016.hex).toBe('#33393F');
    expect(TRIM_COLORS.chocolate_ears.hex).toBe('#3A251C');
    expect(TRIM_COLORS.match_facade.hex).toBe('#B97D45');

    expect(getFacadeColorSpec('golden_honey')).toBe(FACADE_COLORS.golden_honey);
    expect(getRoofColorSpec('ral_7024_graphite')).toBe(ROOF_COLORS.ral_7024_graphite);
    expect(getTrimColorSpec('white_ral9003')).toBe(TRIM_COLORS.white_ral9003);

    expect(ROOF_MATERIAL_LIST).toHaveLength(3);
    expect(ROOF_MATERIALS.metal_tile.priceDeltaPerM2Rub).toBe(0);
    expect(ROOF_MATERIALS.standing_seam.priceDeltaPerM2Rub).toBe(1400);
    expect(ROOF_MATERIALS.soft_shingle.priceDeltaPerM2Rub).toBe(1900);

    expect(FOUNDATION_TYPE_LIST).toHaveLength(3);
    expect(FOUNDATION_TYPES.pile_grillage.priceDeltaPerM2Rub).toBe(0);
    expect(FOUNDATION_TYPES.strip.priceDeltaPerM2Rub).toBe(2800);
    expect(FOUNDATION_TYPES.monolith_slab.priceDeltaPerM2Rub).toBe(6500);
  });
});

describe('calibrated pricing and BOM', () => {
  it('matches exact iskoni.ru baseline warm contour prices for all three catalog projects', () => {
    expect(estimateHouseCost(BEGONIA, BASE_CONFIG).totalWarmContourRub).toBe(5_700_000);
    expect(estimateHouseCost(ACACIA, BASE_CONFIG).totalWarmContourRub).toBe(9_425_000);
    expect(estimateHouseCost(JUNKO, BASE_CONFIG).totalWarmContourRub).toBe(11_700_000);
  });

  it('computes non-negative BOM quantities analytically from the blueprint', () => {
    const bom = computeHouseBom(BEGONIA, BASE_CONFIG);
    for (const value of Object.values(bom)) {
      expect(Number.isFinite(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
    }

    const planRoofArea =
      polygonAreaM2(BEGONIA.roof[0]!.footprintPolygon) +
      polygonAreaM2(BEGONIA.roof[1]!.footprintPolygon);
    const expectedRoofArea = planRoofArea / Math.cos((35 * Math.PI) / 180);
    expect(bom.roofAreaM2).toBeCloseTo(expectedRoofArea, 2);
    expect(bom.roofAreaM2).toBeGreaterThan(planRoofArea);

    expect(bom.foundationAreaM2).toBeCloseTo(10.86 * 7.79, 2);
    expect(bom.foundationPerimeterM).toBeCloseTo(2 * (10.86 + 7.79), 2);
    expect(bom.terraceAreaM2).toBeCloseTo(2 * 1.5, 2);

    const wallAreaOfSouth = 10.86 * 2.8 - (1.2 * 1.4 + 0.9 * 2.1);
    const wallAreaOfNorth = 10.86 * 2.8 - 2.4 * 2.2;
    const wallAreaOfEast = 7.79 * 2.8 - (1.2 * 1.4 + 1.2 * 0.6 * 0.5);
    const wallAreaOfWest = 7.79 * 2.8;
    const expectedWallArea =
      wallAreaOfSouth + wallAreaOfNorth + wallAreaOfEast + wallAreaOfWest;
    expect(bom.wallAreaM2).toBeCloseTo(expectedWallArea, 2);
    expect(bom.wallVolumeM3).toBeCloseTo(expectedWallArea * 0.2, 2);
    expect(bom.glazingAreaM2).toBeCloseTo(1.2 * 1.4 + 2.4 * 2.2 + 1.2 * 1.4 + 0.36, 2);
    expect(bom.insulationVolumeM3).toBeCloseTo(bom.wallAreaM2 * 0.08 + bom.roofAreaM2 * 0.2, 2);
  });

  it('scales warm contour cleanly by wall priceMultiplier across all six technologies', () => {
    for (const spec of WALL_SYSTEM_LIST) {
      const result = estimateHouseCost(ACACIA, {
        ...BASE_CONFIG,
        wallSystem: spec.id,
      });
      expect(result.totalWarmContourRub).toBe(
        Math.round(ACACIA.baseWarmContourRub * spec.priceMultiplier),
      );
    }
    expect(
      estimateHouseCost(BEGONIA, { ...BASE_CONFIG, wallSystem: 'profiled_dry_140' })
        .totalWarmContourRub,
    ).toBe(4_902_000);
    expect(
      estimateHouseCost(BEGONIA, { ...BASE_CONFIG, wallSystem: 'siberian_cedar_200' })
        .totalWarmContourRub,
    ).toBe(7_296_000);
  });

  it('adds roof and foundation deltas proportionally from real BOM quantities', () => {
    const bom = computeHouseBom(BEGONIA, BASE_CONFIG);
    const base = estimateHouseCost(BEGONIA, BASE_CONFIG);

    const standingSeam = estimateHouseCost(BEGONIA, {
      ...BASE_CONFIG,
      roofMaterial: 'standing_seam',
    });
    expect(standingSeam.totalWarmContourRub).toBe(
      Math.round(base.totalWarmContourRub + bom.roofAreaM2 * 1400),
    );

    const softShingle = estimateHouseCost(BEGONIA, {
      ...BASE_CONFIG,
      roofMaterial: 'soft_shingle',
    });
    expect(softShingle.totalWarmContourRub).toBe(
      Math.round(base.totalWarmContourRub + bom.roofAreaM2 * 1900),
    );

    const slab = estimateHouseCost(BEGONIA, {
      ...BASE_CONFIG,
      foundationType: 'monolith_slab',
    });
    expect(slab.totalWarmContourRub).toBe(
      Math.round(base.totalWarmContourRub + bom.foundationAreaM2 * 6500),
    );

    const strip = estimateHouseCost(BEGONIA, {
      ...BASE_CONFIG,
      foundationType: 'strip',
    });
    expect(strip.totalWarmContourRub).toBe(
      Math.round(base.totalWarmContourRub + bom.foundationAreaM2 * 2800),
    );

    // Deltas stay additive on top of a non-default wall multiplier.
    const cltWithPremiumRoof = estimateHouseCost(BEGONIA, {
      ...BASE_CONFIG,
      wallSystem: 'clt_thermo_220',
      roofMaterial: 'standing_seam',
    });
    expect(cltWithPremiumRoof.totalWarmContourRub).toBe(
      Math.round(
        BEGONIA.baseWarmContourRub * 1.22 + bom.roofAreaM2 * 1400,
      ),
    );
  });

  it('adds ~1.32x turnkey finishing, computes price per m² and mortgage payment', () => {
    const result = estimateHouseCost(BEGONIA, BASE_CONFIG);

    expect(result.totalTurnkeyRub).toBe(
      result.totalWarmContourRub +
        Math.round(result.totalWarmContourRub * TURNKEY_PREMIUM_RATE),
    );
    expect(result.totalTurnkeyRub / result.totalWarmContourRub).toBeCloseTo(1.32, 2);
    expect(result.pricePerM2Rub).toBe(75_000);

    const included = result.items.filter((item) => item.includedInWarmContour);
    const extra = result.items.filter((item) => !item.includedInWarmContour);
    expect(included.reduce((sum, item) => sum + item.amountRub, 0)).toBe(
      result.totalWarmContourRub,
    );
    expect(extra.reduce((sum, item) => sum + item.amountRub, 0)).toBe(
      result.totalTurnkeyRub - result.totalWarmContourRub,
    );
    expect(
      extra.some((item) => item.labelRu === 'Инженерия и чистовая отделка «Под ключ»'),
    ).toBe(true);
    expect(result.items.reduce((sum, item) => sum + item.amountRub, 0)).toBe(
      result.totalTurnkeyRub,
    );
    expect(result.items.every((item) => item.amountRub >= 0)).toBe(true);

    expect(result.monthlyMortgageEstimateRub % 100).toBe(0);
    expect(result.monthlyMortgageEstimateRub).toBe(
      calculateMonthlyMortgage(result.totalTurnkeyRub),
    );
    expect(result.monthlyMortgageEstimateRub).toBeGreaterThan(30_000);
    expect(result.monthlyMortgageEstimateRub).toBeLessThan(50_000);
  });

  it('builds four consistent payment milestones with assembly targets', () => {
    const result = estimateHouseCost(BEGONIA, BASE_CONFIG, 3);
    expect(result.milestones.map((m) => m.sharePercent)).toEqual([15, 45, 25, 15]);
    expect(result.milestones.map((m) => m.durationDays)).toEqual([14, 30, 25, 45]);
    expect(result.milestones.map((m) => m.assemblyProgressTarget)).toEqual([
      1.2, 4.5, 7.0, 7.0,
    ]);
    expect(result.milestones.map((m) => m.id)).toEqual([
      'foundation_only',
      'wall_kit',
      'warm_contour',
      'turnkey',
    ]);

    const [s1, s2, s3, s4] = result.milestones;
    expect(s1!.amountRub + s2!.amountRub + s3!.amountRub).toBe(
      result.totalWarmContourRub,
    );
    expect(result.milestones.reduce((sum, m) => sum + m.amountRub, 0)).toBe(
      result.totalTurnkeyRub,
    );
    expect(s3!.cumulativeAmountRub).toBe(result.totalWarmContourRub);
    expect(s4!.cumulativeAmountRub).toBe(result.totalTurnkeyRub);
    expect(result.milestones.every((m) => m.amountRub > 0)).toBe(true);

    expect(result.activeStageTotalRub).toBe(result.totalWarmContourRub);
    expect(estimateHouseCost(BEGONIA, BASE_CONFIG, 1).activeStageTotalRub).toBe(s1!.amountRub);
    expect(estimateHouseCost(BEGONIA, BASE_CONFIG, 2).activeStageTotalRub).toBe(
      s2!.cumulativeAmountRub,
    );
    expect(estimateHouseCost(BEGONIA, BASE_CONFIG, 4).activeStageTotalRub).toBe(
      result.totalTurnkeyRub,
    );
  });

  it('compares wall technologies with signed price, mortgage, thermal and shrinkage deltas', () => {
    const base = estimateHouseCost(BEGONIA, BASE_CONFIG);
    const cltDelta = compareWallTechnologies(
      BEGONIA,
      BASE_CONFIG,
      'clt_thermo_220',
    );

    expect(cltDelta.baseWall).toBe('insulated_gutex_200');
    expect(cltDelta.comparedWall).toBe('clt_thermo_220');
    expect(cltDelta.priceDeltaRub).toBe(6_954_000 - 5_700_000);
    expect(cltDelta.monthlyMortgageDeltaRub).toBe(
      estimateHouseCost(BEGONIA, { ...BASE_CONFIG, wallSystem: 'clt_thermo_220' })
        .monthlyMortgageEstimateRub - base.monthlyMortgageEstimateRub,
    );
    expect(cltDelta.monthlyMortgageDeltaRub).toBeGreaterThan(0);
    expect(cltDelta.thermalGainPercent).toBeCloseTo(14.3, 1);
    expect(cltDelta.shrinkageDeltaLabelRu).toBe('Усадка <1% vs 1,2%');

    const cheaperDelta = compareWallTechnologies(
      BEGONIA,
      BASE_CONFIG,
      'profiled_dry_140',
    );
    expect(cheaperDelta.priceDeltaRub).toBe(4_902_000 - 5_700_000);
    expect(cheaperDelta.monthlyMortgageDeltaRub).toBeLessThan(0);
    expect(cheaperDelta.thermalGainPercent).toBeCloseTo(-50, 1);
    expect(cheaperDelta.shrinkageDeltaLabelRu).toBe('Усадка 3,2% vs 1,2%');
  });

  it('formats ruble amounts in Russian typography', () => {
    expect(formatRub(9_425_000)).toBe('9 425 000 ₽');
    expect(formatRub(5_700_000)).toBe('5 700 000 ₽');
    expect(formatRub(0)).toBe('0 ₽');
    expect(formatRub(1234.6)).toBe('1 235 ₽');
    expect(formatRub(-1_200_000)).toBe('−1 200 000 ₽');
  });
});
