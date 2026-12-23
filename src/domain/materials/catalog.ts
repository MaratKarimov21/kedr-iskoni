import type {
  ColorSwatchSpec,
  FacadeColorId,
  FoundationTypeId,
  FoundationTypeSpec,
  RoofColorId,
  RoofMaterialId,
  RoofMaterialSpec,
  TrimColorId,
  WallLayerAnatomy,
  WallSystemId,
  WallSystemSpec,
} from '../../contracts';

/**
 * Approved wall construction systems of «Кедр × Искони».
 * `insulated_gutex_200` is the official `1.00x` catalog baseline on iskoni.ru.
 */
export const WALL_SYSTEMS: Readonly<Record<WallSystemId, WallSystemSpec>> = {
  profiled_dry_140: {
    id: 'profiled_dry_140',
    labelRu: 'Профилированный сухой брус 140×190',
    shortLabelRu: 'Сухой брус 140',
    brandBadgeRu: 'Технология Искони',
    constructionMode: 'timber_courses',
    thicknessM: 0.14,
    courseHeightM: 0.19,
    pererubLengthM: 0.22,
    woodSpecies: 'pine',
    priceMultiplier: 0.86,
    baseRatePerM2Rub: 64500,
    thermalResistanceR: 2.1,
    shrinkagePercent: 3.2,
    indoorTempAtMinus28C: 20.5,
    energySavingPercent: 0,
    descriptionRu:
      'Классический профилированный сухой брус 140×190 мм из отборной сосны камерной сушки. Соединение «гребень-паз» и естественная фактура дерева создают тёплый рустикальный силуэт с выразительными перерубами. Оптимальный сезонный и дачный формат с честной стартовой ценой.',
    layerAnatomy: [
      {
        nameRu: 'Профилированный сухой брус 140×190 (сосна, камерная сушка)',
        thicknessMm: 120,
        colorHex: '#D9A05F',
      },
      {
        nameRu: 'Внутренняя шлифовка и защитная био-пропитка',
        thicknessMm: 20,
        colorHex: '#E8CB9B',
      },
    ],
  },
  glued_pine_200: {
    id: 'glued_pine_200',
    labelRu: 'Клееный брус Сосна/Ель 200×180',
    shortLabelRu: 'Клееный брус 200',
    brandBadgeRu: 'Завод Кедр',
    constructionMode: 'timber_courses',
    thicknessM: 0.2,
    courseHeightM: 0.18,
    pererubLengthM: 0.25,
    woodSpecies: 'pine',
    priceMultiplier: 0.95,
    baseRatePerM2Rub: 71250,
    thermalResistanceR: 2.8,
    shrinkagePercent: 1.5,
    indoorTempAtMinus28C: 22.0,
    energySavingPercent: 18,
    descriptionRu:
      'Клееный брус 200×180 мм заводского производства «Кедр» из северной сосны и ели. Ламели склеены на экологичный клей AkzoNobel с нулевой эмиссией, что даёт минимальную усадку и стабильную геометрию круглый год. Надёжный экономичный выбор для постоянного проживания.',
    layerAnatomy: [
      {
        nameRu: 'Наружная ламель клеёного бруса (сосна/ель)',
        thicknessMm: 45,
        colorHex: '#D9A25F',
      },
      {
        nameRu: 'Пакет ламелей, клей Zero-Emission AkzoNobel',
        thicknessMm: 110,
        colorHex: '#DFAF6E',
      },
      {
        nameRu: 'Внутренняя ламель клеёного бруса',
        thicknessMm: 45,
        colorHex: '#E7BC81',
      },
    ],
  },
  insulated_gutex_200: {
    id: 'insulated_gutex_200',
    labelRu: 'Утеплённый клееный брус 200×180 + GUTEX',
    shortLabelRu: 'Гутекс 200',
    brandBadgeRu: 'Кедр × Искони',
    constructionMode: 'timber_courses',
    thicknessM: 0.2,
    courseHeightM: 0.18,
    pererubLengthM: 0.25,
    woodSpecies: 'pine',
    priceMultiplier: 1.0,
    baseRatePerM2Rub: 75000,
    thermalResistanceR: 4.2,
    shrinkagePercent: 1.2,
    indoorTempAtMinus28C: 23.2,
    energySavingPercent: 34,
    descriptionRu:
      'Официальный эталон «Тёплого контура» iskoni.ru: фирменный клееный брус 200×180 мм с внутренним контуром утепления GUTEX из немецкого натурального древесного волокна. Эко-термос с сопротивлением теплопередаче R = 4,2 м²·К/Вт, комфортными +23 °C в сибирский мороз −28 °C и экономией на отоплении до 34%.',
    layerAnatomy: [
      {
        nameRu: 'Наружная ламель клеёного бруса (сосна/ель)',
        thicknessMm: 50,
        colorHex: '#D9A25F',
      },
      {
        nameRu: 'GUTEX Multitherm 80 мм — натуральное древесное волокно',
        thicknessMm: 80,
        colorHex: '#C9B58A',
      },
      {
        nameRu: 'Несущая внутренняя ламель клеёного бруса',
        thicknessMm: 50,
        colorHex: '#E0B274',
      },
      {
        nameRu: 'Внутренняя финишная обшивка и вентзазор',
        thicknessMm: 20,
        colorHex: '#EAD9BC',
      },
    ],
  },
  glued_pine_240: {
    id: 'glued_pine_240',
    labelRu: 'Клееный брус Северная Сосна 240×180',
    shortLabelRu: 'Северная сосна 240',
    brandBadgeRu: 'Завод Кедр',
    constructionMode: 'timber_courses',
    thicknessM: 0.24,
    courseHeightM: 0.18,
    pererubLengthM: 0.28,
    woodSpecies: 'pine',
    priceMultiplier: 1.12,
    baseRatePerM2Rub: 84000,
    thermalResistanceR: 3.6,
    shrinkagePercent: 1.4,
    indoorTempAtMinus28C: 22.8,
    energySavingPercent: 28,
    descriptionRu:
      'Массивный клееный брус 240×180 мм из отборной карельской сосны с увеличенным сечением и глубокими перерубами. Арктический контур с R = 3,6 м²·К/Вт уверенно держит тепло в морозы и придаёт дому мощную, основательную пластику русской усадьбы.',
    layerAnatomy: [
      {
        nameRu: 'Наружная ламель Северной сосны',
        thicknessMm: 50,
        colorHex: '#D9A25F',
      },
      {
        nameRu: 'Массив клеёного бруса 240×180 (6 ламелей)',
        thicknessMm: 140,
        colorHex: '#DDA964',
      },
      {
        nameRu: 'Внутренняя ламель Северной сосны',
        thicknessMm: 50,
        colorHex: '#E7BC81',
      },
    ],
  },
  siberian_cedar_200: {
    id: 'siberian_cedar_200',
    labelRu: 'Сибирский кедр Премиум 200×180',
    shortLabelRu: 'Сибирский кедр',
    brandBadgeRu: 'Завод Кедр',
    constructionMode: 'timber_courses',
    thicknessM: 0.2,
    courseHeightM: 0.18,
    pererubLengthM: 0.25,
    woodSpecies: 'cedar',
    priceMultiplier: 1.28,
    baseRatePerM2Rub: 96000,
    thermalResistanceR: 3.8,
    shrinkagePercent: 1.2,
    indoorTempAtMinus28C: 23.4,
    energySavingPercent: 31,
    descriptionRu:
      'Флагман «Завода Кедр»: клееный брус 200×180 мм из сибирского кедра с медово-розовой текстурой и тонким хвойно-ореховым ароматом. Кедр насыщает воздух фитонцидами, обладает природной антисептикой и служит столетиями, передавая дом следующим поколениям. Премиальный статус с R = 3,8 м²·К/Вт.',
    layerAnatomy: [
      {
        nameRu: 'Наружная ламель сибирского кедра',
        thicknessMm: 45,
        colorHex: '#B97648',
      },
      {
        nameRu: 'Ядро сибирского кедра (6 ламелей, фитонциды)',
        thicknessMm: 110,
        colorHex: '#C68A57',
      },
      {
        nameRu: 'Внутренняя ламель сибирского кедра',
        thicknessMm: 45,
        colorHex: '#D4A06B',
      },
    ],
  },
  clt_thermo_220: {
    id: 'clt_thermo_220',
    labelRu: 'Панели CLT-TERMO 220 мм + GUTEX',
    shortLabelRu: 'CLT-TERMO 220',
    brandBadgeRu: 'Кедр × Искони',
    constructionMode: 'clt_panels',
    thicknessM: 0.22,
    courseHeightM: 2.8,
    pererubLengthM: 0.0,
    woodSpecies: 'spruce',
    priceMultiplier: 1.22,
    baseRatePerM2Rub: 91500,
    thermalResistanceR: 4.8,
    shrinkagePercent: 0.6,
    indoorTempAtMinus28C: 23.8,
    energySavingPercent: 42,
    descriptionRu:
      'Инновационные перекрёстно-ламелированные панели CLT-TERMO 220 мм с утеплителем GUTEX: безусадочный гладкий фасад без перерубов, усадка менее 1% и возможность немедленной чистовой отделки сразу после монтажа. Рекордная теплотехника R = 4,8 м²·К/Вт и экономия энергии до 42% — современная архитектура с сибирским характером.',
    layerAnatomy: [
      {
        nameRu: 'Наружная облицовочная ламель CLT (ель)',
        thicknessMm: 30,
        colorHex: '#D8B47D',
      },
      {
        nameRu: 'Перекрёстно-ламелированная плита CLT 90 мм',
        thicknessMm: 90,
        colorHex: '#E2C08A',
      },
      {
        nameRu: 'GUTEX Multitherm 60 мм — древесное волокно',
        thicknessMm: 60,
        colorHex: '#C9B58A',
      },
      {
        nameRu: 'Внутренняя несущая ламель CLT 30 мм',
        thicknessMm: 30,
        colorHex: '#E7CB9A',
      },
      {
        nameRu: 'Финишная шлифовка под покраску и штукатурку',
        thicknessMm: 10,
        colorHex: '#F0DEBD',
      },
    ],
  },
};

export const WALL_SYSTEM_LIST: readonly WallSystemSpec[] = Object.values(WALL_SYSTEMS);

/** Curated timber facade stains for procedural PBR materials and UI swatches. */
export const FACADE_COLORS: Readonly<Record<FacadeColorId, ColorSwatchSpec<FacadeColorId>>> = {
  golden_honey: {
    id: 'golden_honey',
    labelRu: 'Золотистый мёд',
    hex: '#C88A4B',
    secondaryHex: '#E0B175',
    roughness: 0.52,
    metalness: 0.0,
  },
  cognac_cedar: {
    id: 'cognac_cedar',
    labelRu: 'Коньячный кедр',
    hex: '#A86B3E',
    secondaryHex: '#C98F5E',
    roughness: 0.5,
    metalness: 0.0,
  },
  nordic_pine: {
    id: 'nordic_pine',
    labelRu: 'Нордическая сосна',
    hex: '#DFC39D',
    secondaryHex: '#F0DCC0',
    roughness: 0.55,
    metalness: 0.0,
  },
  scandi_graphite: {
    id: 'scandi_graphite',
    labelRu: 'Скандинавский графит',
    hex: '#3C4248',
    secondaryHex: '#565D64',
    roughness: 0.48,
    metalness: 0.0,
  },
  dark_walnut: {
    id: 'dark_walnut',
    labelRu: 'Тёмный орех',
    hex: '#4E3524',
    secondaryHex: '#6B4A33',
    roughness: 0.5,
    metalness: 0.0,
  },
};

export const FACADE_COLOR_LIST: readonly ColorSwatchSpec<FacadeColorId>[] =
  Object.values(FACADE_COLORS);

/** RAL-calibrated roof finishes. */
export const ROOF_COLORS: Readonly<Record<RoofColorId, ColorSwatchSpec<RoofColorId>>> = {
  ral_7024_graphite: {
    id: 'ral_7024_graphite',
    labelRu: 'Графит',
    ralCode: 'RAL 7024',
    hex: '#383E42',
    secondaryHex: '#525961',
    roughness: 0.42,
    metalness: 0.35,
  },
  ral_8017_chocolate: {
    id: 'ral_8017_chocolate',
    labelRu: 'Шоколад',
    ralCode: 'RAL 8017',
    hex: '#442F29',
    secondaryHex: '#61463D',
    roughness: 0.44,
    metalness: 0.32,
  },
  ral_9005_black: {
    id: 'ral_9005_black',
    labelRu: 'Чёрный янтарь',
    ralCode: 'RAL 9005',
    hex: '#1E2022',
    secondaryHex: '#34383C',
    roughness: 0.4,
    metalness: 0.4,
  },
  ral_6020_pine: {
    id: 'ral_6020_pine',
    labelRu: 'Хвойная зелень',
    ralCode: 'RAL 6020',
    hex: '#2E4233',
    secondaryHex: '#46604C',
    roughness: 0.44,
    metalness: 0.32,
  },
};

export const ROOF_COLOR_LIST: readonly ColorSwatchSpec<RoofColorId>[] =
  Object.values(ROOF_COLORS);

/** Window casing, fascia, gutter, and porch trim palettes. */
export const TRIM_COLORS: Readonly<Record<TrimColorId, ColorSwatchSpec<TrimColorId>>> = {
  white_ral9003: {
    id: 'white_ral9003',
    labelRu: 'Белый',
    ralCode: 'RAL 9003',
    hex: '#F4F3EE',
    secondaryHex: '#FFFFFF',
    roughness: 0.38,
    metalness: 0.05,
  },
  graphite_ral7016: {
    id: 'graphite_ral7016',
    labelRu: 'Антрацитовый графит',
    ralCode: 'RAL 7016',
    hex: '#33393F',
    secondaryHex: '#4B535A',
    roughness: 0.42,
    metalness: 0.3,
  },
  chocolate_ears: {
    id: 'chocolate_ears',
    labelRu: 'Тёмный шоколад',
    hex: '#3A251C',
    secondaryHex: '#573B2E',
    roughness: 0.5,
    metalness: 0.0,
  },
  match_facade: {
    id: 'match_facade',
    labelRu: 'В тон фасаду',
    hex: '#B97D45',
    secondaryHex: '#D29A63',
    roughness: 0.5,
    metalness: 0.0,
  },
};

export const TRIM_COLOR_LIST: readonly ColorSwatchSpec<TrimColorId>[] =
  Object.values(TRIM_COLORS);

/** Roofing cladding options with surcharge per m² over baseline metal tile. */
export const ROOF_MATERIALS: Readonly<Record<RoofMaterialId, RoofMaterialSpec>> = {
  metal_tile: {
    id: 'metal_tile',
    labelRu: 'Металлочерепица',
    shortLabelRu: 'Металлочерепица',
    priceDeltaPerM2Rub: 0,
    descriptionRu:
      'Базовая металлочерепица с полимерным покрытием и скрытым крепежом — практичный сибирский стандарт, входящий в цену «Тёплого контура».',
  },
  standing_seam: {
    id: 'standing_seam',
    labelRu: 'Фальцевая кровля Кликфальц',
    shortLabelRu: 'Кликфальц',
    priceDeltaPerM2Rub: 1400,
    descriptionRu:
      'Дизайнерская фальцевая кровля с самозащёлкивающимся замком Кликфальц: строгие вертикальные рёбра, долговечность 50+ лет и премиальная архитектурная геометрия.',
  },
  soft_shingle: {
    id: 'soft_shingle',
    labelRu: 'Мягкая черепица (шингл)',
    shortLabelRu: 'Мягкая черепица',
    priceDeltaPerM2Rub: 1900,
    descriptionRu:
      'Многослойная мягкая черепица с бесшумной укладкой и богатой палитрой оттенков — идеальна для сложных многоскатных крыш и уютного европейского шале.',
  },
};

export const ROOF_MATERIAL_LIST: readonly RoofMaterialSpec[] = Object.values(ROOF_MATERIALS);

/** Foundation engineering options with surcharge per m² of footprint. */
export const FOUNDATION_TYPES: Readonly<Record<FoundationTypeId, FoundationTypeSpec>> = {
  pile_grillage: {
    id: 'pile_grillage',
    labelRu: 'Ж/б сваи + монолитный ростверк М350',
    shortLabelRu: 'Сваи + ростверк',
    priceDeltaPerM2Rub: 0,
    descriptionRu:
      'Базовая фундаментная схема Искони: буронабивные железобетонные сваи и монолитный ростверк из бетона М350. Надёжно работает на сложных грунтах и входит в цену «Тёплого контура».',
  },
  strip: {
    id: 'strip',
    labelRu: 'Мелкозаглублённая монолитная лента',
    shortLabelRu: 'Монолитная лента',
    priceDeltaPerM2Rub: 2800,
    descriptionRu:
      'Непрерывная мелкозаглублённая железобетонная лента с утеплённой отмосткой — классическое основание для спокойных сухих участков с ровным рельефом.',
  },
  monolith_slab: {
    id: 'monolith_slab',
    labelRu: 'Утеплённая монолитная плита 250 мм',
    shortLabelRu: 'Плита 250 мм',
    priceDeltaPerM2Rub: 6500,
    descriptionRu:
      'Монолитная фундаментная плита 250 мм с двухслойным утеплением и гидроизоляцией: максимальная жёсткость, тёплый пол по всей площади и готовое основание под чистовые полы.',
  },
};

export const FOUNDATION_TYPE_LIST: readonly FoundationTypeSpec[] = Object.values(FOUNDATION_TYPES);

/** Typed getters guarding against accidental missing IDs at call sites. */
export function getWallSystemSpec(id: WallSystemId): WallSystemSpec {
  return WALL_SYSTEMS[id];
}

export function getFacadeColorSpec(id: FacadeColorId): ColorSwatchSpec<FacadeColorId> {
  return FACADE_COLORS[id];
}

export function getRoofColorSpec(id: RoofColorId): ColorSwatchSpec<RoofColorId> {
  return ROOF_COLORS[id];
}

export function getTrimColorSpec(id: TrimColorId): ColorSwatchSpec<TrimColorId> {
  return TRIM_COLORS[id];
}

export type { WallLayerAnatomy };
