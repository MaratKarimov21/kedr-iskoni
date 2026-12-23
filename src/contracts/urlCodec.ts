import { z } from 'zod';
import { CATALOG_HOUSE_IDS } from './blueprint.types';
import {
  CUSTOM_ROOF_STYLES,
  CUSTOM_ROOMS_COUNTS,
  PLOT_SOTKAS_PRESETS,
} from './builder.types';
import {
  FACADE_COLOR_IDS,
  FOUNDATION_TYPE_IDS,
  ROOF_COLOR_IDS,
  ROOF_MATERIAL_IDS,
  TRIM_COLOR_IDS,
  WALL_SYSTEM_IDS,
} from './configurator.types';
import { SCENE_MODES, SEASONS, TIMES_OF_DAY } from './scene.types';

/** Hash key prefix used in shareable 3D configuration links (`#cfg=...`). */
export const SHARE_HASH_PARAM = 'cfg';

/** Maximum accepted raw token length to safely guard URL decoding. */
const MAX_ENCODED_TOKEN_LENGTH = 8192;

/** Strict base64url character set validator. */
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

export const catalogHouseIdSchema = z.enum(CATALOG_HOUSE_IDS);
export const wallSystemIdSchema = z.enum(WALL_SYSTEM_IDS);
export const facadeColorIdSchema = z.enum(FACADE_COLOR_IDS);
export const roofColorIdSchema = z.enum(ROOF_COLOR_IDS);
export const trimColorIdSchema = z.enum(TRIM_COLOR_IDS);
export const roofMaterialIdSchema = z.enum(ROOF_MATERIAL_IDS);
export const foundationTypeIdSchema = z.enum(FOUNDATION_TYPE_IDS);
export const customRoofStyleSchema = z.enum(CUSTOM_ROOF_STYLES);
export const sceneModeSchema = z.enum(SCENE_MODES);
export const seasonSchema = z.enum(SEASONS);
export const timeOfDaySchema = z.enum(TIMES_OF_DAY);

export const floorLevelSchema = z.union([z.literal(1), z.literal(2)]);
export const milestoneStageIndexSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
]);

export const plotSotkasPresetSchema = z.union([
  z.literal(PLOT_SOTKAS_PRESETS[0]),
  z.literal(PLOT_SOTKAS_PRESETS[1]),
  z.literal(PLOT_SOTKAS_PRESETS[2]),
  z.literal(PLOT_SOTKAS_PRESETS[3]),
]);

export const customRoomsCountSchema = z.union([
  z.literal(CUSTOM_ROOMS_COUNTS[0]),
  z.literal(CUSTOM_ROOMS_COUNTS[1]),
  z.literal(CUSTOM_ROOMS_COUNTS[2]),
  z.literal(CUSTOM_ROOMS_COUNTS[3]),
]);

export const houseVisualConfigSchema = z.object({
  wallSystem: wallSystemIdSchema,
  facadeColor: facadeColorIdSchema,
  roofColor: roofColorIdSchema,
  trimColor: trimColorIdSchema,
  roofMaterial: roofMaterialIdSchema,
  foundationType: foundationTypeIdSchema,
});

export const partialHouseVisualConfigSchema = houseVisualConfigSchema.partial();

export const customBuilderParamsSchema = z.object({
  foundationType: foundationTypeIdSchema,
  floors: floorLevelSchema,
  targetAreaM2: z.number().min(45).max(320),
  roomsCount: customRoomsCountSchema,
  includeSauna: z.boolean(),
  includeSecondLight: z.boolean(),
  includeTerrace: z.boolean(),
  wallSystem: wallSystemIdSchema,
  roofStyle: customRoofStyleSchema,
  roofMaterial: roofMaterialIdSchema,
  facadeColor: facadeColorIdSchema,
  roofColor: roofColorIdSchema,
  trimColor: trimColorIdSchema,
  plotSotkas: plotSotkasPresetSchema,
  snappedCatalogId: catalogHouseIdSchema.nullable(),
});

export const partialCustomBuilderParamsSchema = customBuilderParamsSchema.partial();

export const shareableConfigSchema = z.object({
  v: z.literal(1),
  mode: sceneModeSchema.optional(),
  selectedHouseId: catalogHouseIdSchema.nullable().optional(),
  activeFloorView: floorLevelSchema.optional(),
  activePovPortalId: z.string().min(1).max(64).nullable().optional(),
  season: seasonSchema.optional(),
  timeOfDay: timeOfDaySchema.optional(),
  sunHour: z.number().min(0).max(24).optional(),
  compassAzimuthDeg: z.number().min(0).max(360).optional(),
  activeMilestoneStage: milestoneStageIndexSchema.optional(),
  houseConfig: partialHouseVisualConfigSchema.optional(),
  houseConfigs: z
    .object({
      begonia: partialHouseVisualConfigSchema.optional(),
      acacia: partialHouseVisualConfigSchema.optional(),
      junko: partialHouseVisualConfigSchema.optional(),
    })
    .optional(),
  customParams: partialCustomBuilderParamsSchema.optional(),
});

/** Validated payload serialized inside `#cfg=...` shareable links (WOW Feature #8). */
export type ShareableConfigPayload = z.infer<typeof shareableConfigSchema>;

function utf8ToBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i];
    if (byte !== undefined) {
      binary += String.fromCharCode(byte);
    }
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function base64UrlToUtf8(token: string): string | null {
  if (token.length === 0 || token.length > MAX_ENCODED_TOKEN_LENGTH) {
    return null;
  }
  if (!BASE64URL_PATTERN.test(token)) {
    return null;
  }

  const normalized = token.replace(/-/g, '+').replace(/_/g, '/');
  const paddingLength = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(paddingLength);

  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

/**
 * Extracts the raw base64url token from a full URL, hash fragment (`#cfg=...`),
 * query-style fragment (`cfg=...&...`), or raw token string.
 */
function extractCfgToken(input: string): string | null {
  const trimmed = input.trim();
  if (trimmed.length === 0) {
    return null;
  }

  let fragment = trimmed;
  const hashIndex = trimmed.indexOf('#');
  if (hashIndex !== -1) {
    fragment = trimmed.slice(hashIndex + 1);
  }

  if (fragment.includes('=')) {
    const params = new URLSearchParams(fragment);
    const cfgValue = params.get(SHARE_HASH_PARAM);
    return cfgValue && cfgValue.length > 0 ? cfgValue : null;
  }

  return fragment;
}

/**
 * Serializes a shareable configuration payload into a compact, URL-safe base64url token.
 */
export function encodeShareableConfig(payload: ShareableConfigPayload): string {
  const validated = shareableConfigSchema.parse(payload);
  return utf8ToBase64Url(JSON.stringify(validated));
}

/**
 * Parses and strictly validates a `#cfg=...` hash, full URL, or raw base64url token.
 * Never throws on malformed or tampered input; returns `null` when invalid.
 */
export function decodeShareableConfig(hashOrUrl: string): ShareableConfigPayload | null {
  try {
    const token = extractCfgToken(hashOrUrl);
    if (!token) {
      return null;
    }
    const jsonText = base64UrlToUtf8(token);
    if (!jsonText) {
      return null;
    }
    const parsed: unknown = JSON.parse(jsonText);
    const result = shareableConfigSchema.safeParse(parsed);
    return result.success ? result.data : null;
  } catch {
    return null;
  }
}

/**
 * Builds a complete shareable URL containing the `#cfg=<token>` hash fragment.
 * Uses `baseUrl` when provided, falling back to `window.location` in browsers.
 */
export function buildShareableUrl(payload: ShareableConfigPayload, baseUrl?: string): string {
  const token = encodeShareableConfig(payload);
  const hashSuffix = `#${SHARE_HASH_PARAM}=${token}`;

  if (baseUrl !== undefined) {
    const cleanBase = baseUrl.split('#')[0] ?? '';
    return `${cleanBase}${hashSuffix}`;
  }

  if (typeof globalThis.window !== 'undefined' && globalThis.window.location) {
    const { origin, pathname, search } = globalThis.window.location;
    return `${origin}${pathname}${search}${hashSuffix}`;
  }

  return hashSuffix;
}
