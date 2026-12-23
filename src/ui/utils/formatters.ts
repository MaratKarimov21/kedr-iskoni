import type { CSSProperties } from 'react';
import type {
  ColorSwatchSpec,
  Season,
  TimeOfDay,
  WallBrandBadgeRu,
  WallConstructionMode,
  WoodSpecies,
} from '@/contracts';
import { formatRub } from '@/domain/pricing';

/** Formats rubles into compact millions: `5 700 000` -> `5,70 млн ₽`, `9 425 000` -> `9,43 млн ₽`. */
export function formatMillionsRu(rub: number): string {
  if (!Number.isFinite(rub)) {
    return '0,00 млн ₽';
  }
  const millionsRounded = Math.round(rub / 10_000) / 100;
  return `${millionsRounded.toFixed(2).replace('.', ',')} млн ₽`;
}

/** Formats signed ruble deltas (`+450 000 ₽`, `−210 000 ₽`, `0 ₽`). */
export function formatSignedRub(deltaRub: number): string {
  const rounded = Math.round(deltaRub);
  if (rounded === 0) {
    return '0 ₽';
  }
  if (rounded > 0) {
    return `+${formatRub(rounded)}`;
  }
  return formatRub(rounded);
}

/** Formats decimal values with Russian comma (`76,6`, `4,2`). */
export function formatDecimalRu(value: number, fractionDigits = 1): string {
  if (!Number.isFinite(value)) {
    return '0';
  }
  return value
    .toFixed(fractionDigits)
    .replace(/\.0+$/, '')
    .replace(/(\.\d*?)0+$/, '$1')
    .replace('.', ',');
}

/** Formats shrinkage percentage (`0.6` -> `<1%`, `1.5` -> `1,5%`). */
export function formatShrinkageRu(percent: number): string {
  if (percent > 0 && percent < 1) {
    return '<1%';
  }
  return `${formatDecimalRu(percent, 1)}%`;
}

/** Formats decimal solar hour (`17.5`) as 24h clock (`17:30`). */
export function formatSunTimeRu(sunHour: number): string {
  const clamped = Math.min(24, Math.max(0, Number.isFinite(sunHour) ? sunHour : 17.5));
  const totalMinutes = Math.round(clamped * 60) % (24 * 60);
  const hh = String(Math.floor(totalMinutes / 60)).padStart(2, '0');
  const mm = String(totalMinutes % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

/** Resolves cardinal direction label in Russian for a `[0..360)` compass azimuth. */
export function formatCardinalRu(azimuthDeg: number): {
  shortRu: string;
  fullRu: string;
} {
  const norm = ((azimuthDeg % 360) + 360) % 360;
  if (norm >= 337.5 || norm < 22.5) return { shortRu: 'С', fullRu: 'Север' };
  if (norm < 67.5) return { shortRu: 'СВ', fullRu: 'Северо-восток' };
  if (norm < 112.5) return { shortRu: 'В', fullRu: 'Восток' };
  if (norm < 157.5) return { shortRu: 'ЮВ', fullRu: 'Юго-восток' };
  if (norm < 202.5) return { shortRu: 'Ю', fullRu: 'Юг' };
  if (norm < 247.5) return { shortRu: 'ЮЗ', fullRu: 'Юго-запад' };
  if (norm < 292.5) return { shortRu: 'З', fullRu: 'Запад' };
  return { shortRu: 'СЗ', fullRu: 'Северо-запад' };
}

/**
 * Generates an authentic Russian architectural insolation readout from solar hour
 * and plot North azimuth rotation.
 */
export function describeSolarInsolation(sunHour: number, compassAzimuthDeg: number): {
  phaseRu: string;
  noteRu: string;
  facadeOrientationRu: string;
} {
  // Street facade faces +Z (which is South = 180° when North is at -Z / 0°).
  const mainFacadeAzimuth = (compassAzimuthDeg + 180) % 360;
  const terraceSide = formatCardinalRu(mainFacadeAzimuth);

  const facadeOrientationRu = `Главный витраж ориентирован на ${terraceSide.fullRu.toLowerCase()} (${Math.round(compassAzimuthDeg)}° С)`;

  if (sunHour >= 6 && sunHour < 10.5) {
    return {
      phaseRu: 'Утренняя инсоляция · Косые лучи',
      noteRu:
        'Мягкое утреннее солнце проникает в кухню-столовую и восточные спальни — чистый бодрящий свет для утреннего кофе без перегрева.',
      facadeOrientationRu,
    };
  }

  if (sunHour >= 10.5 && sunHour < 16) {
    return {
      phaseRu: 'Дневной зенит · Пассивный солнечный прогрев',
      noteRu:
        'Высокое солнце прогревает панорамное остекление и открытую террасу, а глубокие свесы кровли защищают интерьер от летнего зноя.',
      facadeOrientationRu,
    };
  }

  if (sunHour >= 16 && sunHour < 19.25) {
    return {
      phaseRu: 'Золотой закат и «Синий час» (2700K)',
      noteRu:
        'Предзакатные лучи скользят по главной террасе и текстуре бруса, уступая место тёплому янтарному свечению очага и второго света на снегу.',
      facadeOrientationRu,
    };
  }

  return {
    phaseRu: 'Камерная ночная архитектура',
    noteRu:
      'Тёплая архитектурная подсветка подшивов кровли, деревянных мостков и панорамных витражей формирует приватный силуэт усадьбы.',
    facadeOrientationRu,
  };
}

/** Tactile procedural CSS wood-grain swatch for wall technology cards. */
export function buildWallGrainSwatchStyle(
  species: WoodSpecies,
  mode: WallConstructionMode,
): CSSProperties {
  const palette: Record<WoodSpecies, { base: string; highlight: string; ring: string }> = {
    pine: {
      base: '#C99255',
      highlight: '#E4BA82',
      ring: 'rgba(98, 58, 24, 0.34)',
    },
    spruce: {
      base: '#D7B27C',
      highlight: '#EED3A7',
      ring: 'rgba(116, 82, 42, 0.26)',
    },
    cedar: {
      base: '#B67043',
      highlight: '#D69868',
      ring: 'rgba(78, 39, 18, 0.42)',
    },
  };

  const p = palette[species];

  if (mode === 'clt_panels') {
    return {
      backgroundColor: p.base,
      backgroundImage: [
        `linear-gradient(135deg, rgba(255,255,255,0.16) 0%, transparent 55%)`,
        `repeating-linear-gradient(90deg, transparent 0px, transparent 9px, ${p.ring} 9px, ${p.ring} 10px)`,
        `repeating-linear-gradient(0deg, rgba(255,255,255,0.06) 0px, rgba(255,255,255,0.06) 5px, transparent 5px, transparent 10px)`,
        `linear-gradient(180deg, ${p.highlight} 0%, ${p.base} 100%)`,
      ].join(', '),
    };
  }

  return {
    backgroundColor: p.base,
    backgroundImage: [
      `radial-gradient(ellipse 18px 5px at 68% 36%, ${p.ring}, transparent 75%)`,
      `repeating-linear-gradient(180deg, transparent 0px, transparent 11px, rgba(28, 16, 8, 0.42) 11px, rgba(255, 244, 226, 0.16) 12.5px)`,
      `repeating-linear-gradient(3deg, transparent 0px, transparent 3px, ${p.ring} 3px, transparent 5px)`,
      `linear-gradient(135deg, ${p.highlight} 0%, ${p.base} 100%)`,
    ].join(', '),
  };
}

/** Tactile CSS swatch for facade wood stains, RAL metals, and trim finishes. */
export function buildColorSwatchStyle(
  swatch: ColorSwatchSpec,
  kind: 'wood' | 'roof' | 'trim',
): CSSProperties {
  const secondary = swatch.secondaryHex ?? swatch.hex;
  if (kind === 'wood') {
    return {
      backgroundColor: swatch.hex,
      backgroundImage: [
        `repeating-linear-gradient(8deg, rgba(255,255,255,0.07) 0px, rgba(255,255,255,0.07) 2px, transparent 2px, transparent 5px)`,
        `linear-gradient(135deg, ${secondary} 0%, ${swatch.hex} 72%)`,
      ].join(', '),
    };
  }

  if (kind === 'roof') {
    return {
      backgroundColor: swatch.hex,
      backgroundImage: [
        `repeating-linear-gradient(90deg, rgba(255,255,255,0.09) 0px, rgba(255,255,255,0.09) 1px, transparent 1px, transparent 6px)`,
        `linear-gradient(145deg, ${secondary} 0%, ${swatch.hex} 78%)`,
      ].join(', '),
    };
  }

  return {
    backgroundColor: swatch.hex,
    backgroundImage: `linear-gradient(135deg, ${secondary} 0%, ${swatch.hex} 80%)`,
  };
}

/** Styling classes for dual brand origin micro-badges on wall cards. */
export function getBrandBadgeClasses(badge: WallBrandBadgeRu): string {
  switch (badge) {
    case 'Кедр × Искони':
      return 'border-cedar-amber/45 bg-cedar-amber/15 text-cedar-amber-bright';
    case 'Завод Кедр':
      return 'border-siberian-lichen/60 bg-siberian-lichen/20 text-[#B8D2BC]';
    case 'Технология Искони':
    default:
      return 'border-timber-cream/18 bg-timber-cream/[0.06] text-frost-mist';
  }
}

export const SEASON_LABELS_RU: Readonly<Record<Season, string>> = {
  winter: 'Зима',
  spring: 'Весна',
  summer: 'Лето',
  autumn: 'Осень',
};

export const TIME_OF_DAY_LABELS_RU: Readonly<Record<TimeOfDay, string>> = {
  day: 'День',
  evening: 'Вечер',
  night: 'Ночь',
};

/** Safe clipboard writer with DOM fallback for restricted webviews. */
export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to legacy textarea copy
    }
  }

  if (typeof document === 'undefined') {
    return false;
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', 'true');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    textarea.style.pointerEvents = 'none';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
