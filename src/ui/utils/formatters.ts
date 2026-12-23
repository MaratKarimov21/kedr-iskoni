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

/** Replaces regular spaces with non-breaking spaces (`\u00A0`) so numbers and units never split across lines. */
export function toNbsp(text: string): string {
  return text.replace(/ /g, '\u00A0');
}

/** Formats rubles with non-breaking thousand separators and currency symbol (`11\u00A0700\u00A0000\u00A0₽`). */
export function formatRubNbsp(amount: number): string {
  return toNbsp(formatRub(amount));
}

/** Keeps architectural dimensions (`8,4 × 9,6 м`) together without orphan `×` or `м` wraps. */
export function formatDimensionsNbsp(dimensionsLabelRu: string): string {
  return dimensionsLabelRu
    .replace(/\s*[×xX]\s*/g, '\u00A0×\u00A0')
    .replace(/\s+м\b/g, '\u00A0м');
}

/** Formats rubles into compact millions with non-breaking spaces: `5 700 000` -> `5,70\u00A0млн\u00A0₽`. */
export function formatMillionsRu(rub: number): string {
  if (!Number.isFinite(rub)) {
    return '0,00\u00A0млн\u00A0₽';
  }
  const millionsRounded = Math.round(rub / 10_000) / 100;
  return `${millionsRounded.toFixed(2).replace('.', ',')}\u00A0млн\u00A0₽`;
}

/** Formats signed ruble deltas with non-breaking spaces (`+450\u00A0000\u00A0₽`, `−210\u00A0000\u00A0₽`, `0\u00A0₽`). */
export function formatSignedRub(deltaRub: number): string {
  const rounded = Math.round(deltaRub);
  if (rounded === 0) {
    return '0\u00A0₽';
  }
  if (rounded > 0) {
    return `+${formatRubNbsp(rounded)}`;
  }
  return formatRubNbsp(rounded);
}

/** Formats wall price multiplier into a clean tabular delta (`База`, `+28%`, `−14%`). */
export function formatWallPriceDeltaLabel(
  priceMultiplier: number,
  baseWarmContourRub?: number,
): string {
  if (Math.abs(priceMultiplier - 1) < 0.001) {
    return 'База';
  }
  if (baseWarmContourRub && Number.isFinite(baseWarmContourRub)) {
    const deltaRub = Math.round(baseWarmContourRub * (priceMultiplier - 1));
    const absMillions = Math.abs(deltaRub) / 1_000_000;
    const sign = deltaRub > 0 ? '+' : '−';
    if (absMillions >= 1) {
      return `${sign}${absMillions.toFixed(2).replace('.', ',')}\u00A0млн`;
    }
    const thousands = Math.round(Math.abs(deltaRub) / 1000);
    return `${sign}${thousands}\u00A0тыс.`;
  }
  const pct = Math.round((priceMultiplier - 1) * 100);
  return pct > 0 ? `+${pct}%` : `−${Math.abs(pct)}%`;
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
  const mainFacadeAzimuth = (compassAzimuthDeg + 180) % 360;
  const terraceSide = formatCardinalRu(mainFacadeAzimuth);

  const facadeOrientationRu = `Главный фасад — ${terraceSide.fullRu.toLowerCase()} (${Math.round(compassAzimuthDeg)}° С)`;

  if (sunHour >= 6 && sunHour < 10.5) {
    return {
      phaseRu: 'Утренний низкий свет',
      noteRu:
        'Мягкие косые лучи освещают кухню-столовую и восточные комнаты без дневного перегрева.',
      facadeOrientationRu,
    };
  }

  if (sunHour >= 10.5 && sunHour < 16) {
    return {
      phaseRu: 'Дневной зенит',
      noteRu:
        'Высокое солнце прогревает остекление и террасу, глубокие свесы кровли отсекают прямой летний зной.',
      facadeOrientationRu,
    };
  }

  if (sunHour >= 16 && sunHour < 19.25) {
    return {
      phaseRu: 'Вечер и сумерки (2700K)',
      noteRu:
        'Низкие закатные лучи скользят по рельефу бруса, переходя в тёплый камерный свет интерьера.',
      facadeOrientationRu,
    };
  }

  return {
    phaseRu: 'Ночной силуэт',
    noteRu:
        'Подсветка свесов кровли и тёплый свет панорамных окон формируют спокойный контур дома на участке.',
    facadeOrientationRu,
  };
}

/** Tactile procedural CSS wood-endgrain / lamella swatch for 28×28px wall system rows. */
export function buildWallGrainSwatchStyle(
  species: WoodSpecies,
  mode: WallConstructionMode,
): CSSProperties {
  const palette: Record<WoodSpecies, { base: string; highlight: string; ring: string }> = {
    pine: {
      base: '#B88652',
      highlight: '#D6AA78',
      ring: 'rgba(72, 42, 18, 0.38)',
    },
    spruce: {
      base: '#C9A878',
      highlight: '#E3C89E',
      ring: 'rgba(92, 66, 34, 0.32)',
    },
    cedar: {
      base: '#9E6039',
      highlight: '#C48458',
      ring: 'rgba(58, 28, 12, 0.46)',
    },
  };

  const p = palette[species];

  if (mode === 'clt_panels') {
    return {
      backgroundColor: p.base,
      backgroundImage: [
        `linear-gradient(135deg, rgba(255,255,255,0.14) 0%, transparent 60%)`,
        `repeating-linear-gradient(90deg, transparent 0px, transparent 6px, ${p.ring} 6px, ${p.ring} 7px)`,
        `repeating-linear-gradient(0deg, rgba(255,255,255,0.08) 0px, rgba(255,255,255,0.08) 7px, ${p.ring} 7px, ${p.ring} 8px)`,
        `linear-gradient(180deg, ${p.highlight} 0%, ${p.base} 100%)`,
      ].join(', '),
    };
  }

  return {
    backgroundColor: p.base,
    backgroundImage: [
      `radial-gradient(ellipse 14px 6px at 65% 34%, ${p.ring}, transparent 72%)`,
      `radial-gradient(ellipse 12px 5px at 35% 74%, ${p.ring}, transparent 72%)`,
      `repeating-linear-gradient(180deg, transparent 0px, transparent 8px, rgba(22, 12, 6, 0.42) 8px, rgba(255, 245, 230, 0.14) 9px)`,
      `linear-gradient(135deg, ${p.highlight} 0%, ${p.base} 100%)`,
    ].join(', '),
  };
}

/** Tactile CSS swatch for 24×24px physical facade wood stains, RAL metals, and trim finishes. */
export function buildColorSwatchStyle(
  swatch: ColorSwatchSpec,
  kind: 'wood' | 'roof' | 'trim',
): CSSProperties {
  const secondary = swatch.secondaryHex ?? swatch.hex;
  if (kind === 'wood') {
    return {
      backgroundColor: swatch.hex,
      backgroundImage: [
        `repeating-linear-gradient(12deg, rgba(255,255,255,0.06) 0px, rgba(255,255,255,0.06) 1.5px, transparent 1.5px, transparent 4px)`,
        `linear-gradient(135deg, ${secondary} 0%, ${swatch.hex} 76%)`,
      ].join(', '),
    };
  }

  if (kind === 'roof') {
    return {
      backgroundColor: swatch.hex,
      backgroundImage: [
        `repeating-linear-gradient(90deg, rgba(255,255,255,0.07) 0px, rgba(255,255,255,0.07) 1px, transparent 1px, transparent 5px)`,
        `linear-gradient(145deg, ${secondary} 0%, ${swatch.hex} 80%)`,
      ].join(', '),
    };
  }

  return {
    backgroundColor: swatch.hex,
    backgroundImage: `linear-gradient(135deg, ${secondary} 0%, ${swatch.hex} 82%)`,
  };
}

/** Retained for compatibility — understated neutral text classes without pill color noise. */
export function getBrandBadgeClasses(_badge: WallBrandBadgeRu): string {
  return 'text-[#8C939B]';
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
