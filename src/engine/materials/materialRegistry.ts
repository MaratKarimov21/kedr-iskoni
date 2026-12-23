import * as THREE from 'three';
import type {
  FacadeColorId,
  HouseBlueprint,
  HouseMaterialProvider,
  HouseMaterialRole,
  HouseVisualConfig,
  RoofColorId,
  TrimColorId,
  WallSystemId,
  WoodSpecies,
} from '../../contracts';
import { GlobalSeasonalUniforms, patchSeasonalMaterial } from './seasonalShaderPatch';
import {
  getFloorSurfaceTextures,
  getPlinthStoneTextures,
  getRoofPbrTextures,
  getWoodPbrTextures,
} from './woodTextureFactory';

/** Curated oil/stain timber facade tint hexes calibrated to iskoni.ru showcase renders. */
export const FACADE_STAIN_HEX: Readonly<Record<FacadeColorId, string>> = {
  golden_honey: '#CE9256',
  cognac_cedar: '#B87544',
  nordic_pine: '#E2C9A4',
  scandi_graphite: '#4E535A',
  dark_walnut: '#5E412E',
};

/** Cross-cut timber end-grain tints (freshly milled heartwood or matching dark oil). */
const END_GRAIN_TINT_HEX: Readonly<Record<FacadeColorId, string>> = {
  golden_honey: '#DFB07D',
  cognac_cedar: '#CFA073',
  nordic_pine: '#EAD8BC',
  scandi_graphite: '#686D75',
  dark_walnut: '#7A5942',
};

/** RAL-calibrated roofing finishes. */
export const ROOF_COLOR_HEX: Readonly<Record<RoofColorId, string>> = {
  ral_7024_graphite: '#3D424B',
  ral_8017_chocolate: '#47342D',
  ral_9005_black: '#212429',
  ral_6020_pine: '#2E4334',
};

/** Trim, fascia, and porch woodwork palette. */
export const TRIM_COLOR_HEX: Readonly<Record<Exclude<TrimColorId, 'match_facade'>, string>> = {
  white_ral9003: '#F4F2ED',
  graphite_ral7016: '#34383F',
  chocolate_ears: '#3A2921',
};

/** Maps each wall system to its authentic timber species for procedural PBR grain selection. */
export function resolveWoodSpeciesForWallSystem(wallSystem: WallSystemId): WoodSpecies {
  switch (wallSystem) {
    case 'siberian_cedar_200':
      return 'cedar';
    case 'clt_thermo_220':
      return 'spruce';
    case 'profiled_dry_140':
    case 'glued_pine_200':
    case 'insulated_gutex_200':
    case 'glued_pine_240':
      return 'pine';
  }
}

function resolveTrimHex(trimColor: TrimColorId, facadeColor: FacadeColorId): string {
  if (trimColor === 'match_facade') {
    return FACADE_STAIN_HEX[facadeColor];
  }
  return TRIM_COLOR_HEX[trimColor];
}

/**
 * Patches architectural window glass (`MeshPhysicalMaterial`) with warm 2700K interior
 * radiance driven live by `GlobalSeasonalUniforms.uInteriorGlow` while chaining any
 * existing `onBeforeCompile` (e.g. Worktree A's `patchAssemblyMaterial`).
 */
function patchWarmArchitecturalGlass(material: THREE.MeshPhysicalMaterial): THREE.MeshPhysicalMaterial {
  const prevOnBeforeCompile = material.onBeforeCompile;
  const prevCacheKey = material.customProgramCacheKey
    ? material.customProgramCacheKey.bind(material)
    : null;

  material.customProgramCacheKey = function glassCacheKey(): string {
    const base = prevCacheKey ? prevCacheKey() : '';
    return `${base}|kedr-warm-glass-v1`;
  };

  material.onBeforeCompile = function glassOnBeforeCompile(
    shader: THREE.WebGLProgramParametersWithUniforms,
    renderer: THREE.WebGLRenderer,
  ): void {
    if (prevOnBeforeCompile) {
      prevOnBeforeCompile.call(material, shader, renderer);
    }

    shader.uniforms.uInteriorGlow = GlobalSeasonalUniforms.uInteriorGlow;

    if (!shader.fragmentShader.includes('uInteriorGlow')) {
      shader.fragmentShader = `uniform float uInteriorGlow;\n${shader.fragmentShader}`;
    }

    if (shader.fragmentShader.includes('#include <emissivemap_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        float kedrGlassFresnel = pow( 1.0 - clamp( abs( dot( normalize( vNormal ), normalize( vViewPosition ) ) ), 0.0, 1.0 ), 2.6 );
        // 2700K Cedar Hearth Amber interior glow (crosses Bloom 1.02 threshold in evening/night)
        vec3 kedrWarmHearth = vec3( 1.0, 0.655, 0.275 );
        vec3 kedrTwilightSky = vec3( 0.16, 0.24, 0.36 );
        totalEmissiveRadiance += mix( kedrWarmHearth * 1.42, kedrTwilightSky * 0.35, kedrGlassFresnel * 0.62 ) * uInteriorGlow;
        diffuseColor.a = mix( 0.44, 0.88, clamp( uInteriorGlow * 0.72 + kedrGlassFresnel * 0.35, 0.0, 1.0 ) );`,
      );
    }
  };

  material.needsUpdate = true;
  return material;
}

/**
 * Factory creating a `HouseMaterialProvider` covering all 21 `HouseMaterialRole`s with
 * procedural 1024×1024 PBR timber textures, seasonal snow shaders, warm 2700K glass,
 * and Golden "Wave of Craftsmanship" wall transitions.
 *
 * Each call returns fresh `THREE.Material` instances backed by cached GPU `THREE.Texture`
 * maps so `CompiledHouseAssembly.dispose()` can safely call `material.dispose()` without
 * invalidating shared textures across other houses on the street.
 */
export function createHouseMaterialProvider(): HouseMaterialProvider {
  return (
    role: HouseMaterialRole,
    config: HouseVisualConfig,
    blueprint: HouseBlueprint,
  ): THREE.Material => {
    const species = resolveWoodSpeciesForWallSystem(config.wallSystem);
    const wood = getWoodPbrTextures(species);

    switch (role) {
      case 'facade_timber': {
        const isClt = config.wallSystem === 'clt_thermo_220';
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(FACADE_STAIN_HEX[config.facadeColor]),
          map: wood.map,
          normalMap: wood.normalMap,
          normalScale: new THREE.Vector2(isClt ? 0.42 : 0.65, isClt ? 0.42 : 0.65),
          bumpMap: wood.bumpMap,
          bumpScale: isClt ? 0.008 : 0.014,
          roughnessMap: wood.roughnessMap,
          roughness: isClt ? 0.50 : 0.54,
          metalness: 0.02,
          envMapIntensity: 0.85,
        });
        return patchSeasonalMaterial(mat, {
          allowSnow: true,
          snowStrength: 0.22,
          allowWetness: true,
          allowScannerWave: true,
        });
      }

      case 'end_grain_timber': {
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(END_GRAIN_TINT_HEX[config.facadeColor]),
          map: wood.endGrainMap,
          normalMap: wood.endGrainNormalMap,
          normalScale: new THREE.Vector2(0.75, 0.75),
          roughnessMap: wood.endGrainRoughnessMap,
          roughness: 0.62,
          metalness: 0.01,
          envMapIntensity: 0.7,
        });
        return patchSeasonalMaterial(mat, {
          allowSnow: true,
          snowStrength: 0.30,
          allowWetness: true,
          allowScannerWave: true,
        });
      }

      case 'interior_wall': {
        return new THREE.MeshStandardMaterial({
          color: new THREE.Color(species === 'cedar' ? '#E8CFB4' : '#EFE3CE'),
          map: wood.map,
          normalMap: wood.normalMap,
          normalScale: new THREE.Vector2(0.32, 0.32),
          roughness: 0.64,
          metalness: 0.0,
          emissive: new THREE.Color('#3A220F'),
          emissiveIntensity: 0.10,
        });
      }

      case 'trim': {
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(resolveTrimHex(config.trimColor, config.facadeColor)),
          normalMap: wood.normalMap,
          normalScale: new THREE.Vector2(0.24, 0.24),
          roughness: 0.44,
          metalness: 0.04,
        });
        return patchSeasonalMaterial(mat, {
          allowSnow: true,
          snowStrength: 0.26,
          allowWetness: true,
        });
      }

      case 'white_accent': {
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color('#F4F2ED'),
          normalMap: wood.normalMap,
          normalScale: new THREE.Vector2(0.18, 0.18),
          roughness: 0.42,
          metalness: 0.02,
        });
        return patchSeasonalMaterial(mat, {
          allowSnow: true,
          snowStrength: 0.24,
          allowWetness: false,
        });
      }

      case 'dark_eared_casing': {
        // Signature Begonia dark chocolate eared window casings (respects explicit graphite override)
        const casingColor =
          config.trimColor === 'graphite_ral7016'
            ? '#32363D'
            : config.trimColor === 'white_ral9003'
              ? '#F3F1EC'
              : '#382820';
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(casingColor),
          normalMap: wood.normalMap,
          normalScale: new THREE.Vector2(0.28, 0.28),
          roughness: 0.46,
          metalness: 0.03,
        });
        return patchSeasonalMaterial(mat, {
          allowSnow: true,
          snowStrength: 0.28,
          allowWetness: true,
        });
      }

      case 'window_frame': {
        // Begonia ('chocolate_ears') & Junko ('white_ral9003') feature crisp white window sashes/mullions;
        // Acacia ('graphite_ral7016') features dark anthracite frames.
        const frameHex =
          config.trimColor === 'graphite_ral7016'
            ? '#30343B'
            : config.trimColor === 'match_facade'
              ? FACADE_STAIN_HEX[config.facadeColor]
              : '#F4F2ED';
        return new THREE.MeshStandardMaterial({
          color: new THREE.Color(frameHex),
          roughness: 0.36,
          metalness: 0.08,
        });
      }

      case 'roof_cladding': {
        const roofTex = getRoofPbrTextures(config.roofMaterial);
        const isShingle = config.roofMaterial === 'soft_shingle';
        const isSeam = config.roofMaterial === 'standing_seam';
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(ROOF_COLOR_HEX[config.roofColor]),
          map: roofTex.map,
          normalMap: roofTex.normalMap,
          normalScale: new THREE.Vector2(isShingle ? 0.55 : 0.8, isShingle ? 0.55 : 0.8),
          roughnessMap: roofTex.roughnessMap,
          roughness: isShingle ? 0.82 : isSeam ? 0.35 : 0.44,
          metalness: isShingle ? 0.04 : isSeam ? 0.45 : 0.30,
          envMapIntensity: isShingle ? 0.6 : 1.15,
        });
        return patchSeasonalMaterial(mat, {
          allowSnow: true,
          snowStrength: 0.94,
          allowWetness: true,
        });
      }

      case 'soffit_wood': {
        const useWhiteSoffit = Boolean(blueprint.architecturalStyle.hasWhiteSoffits);
        return new THREE.MeshStandardMaterial({
          color: new THREE.Color(useWhiteSoffit ? '#F3F1EC' : '#E2C499'),
          map: useWhiteSoffit ? null : wood.map,
          normalMap: wood.normalMap,
          normalScale: new THREE.Vector2(0.22, 0.22),
          roughness: 0.48,
          metalness: 0.02,
        });
      }

      case 'gutter_metal': {
        const useWhiteGutter =
          Boolean(blueprint.architecturalStyle.hasWhiteSoffits) &&
          config.trimColor !== 'graphite_ral7016';
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(useWhiteGutter ? '#F1EFEA' : '#32363D'),
          roughness: 0.34,
          metalness: 0.46,
          envMapIntensity: 1.2,
        });
        return patchSeasonalMaterial(mat, {
          allowSnow: true,
          snowStrength: 0.45,
          allowWetness: true,
        });
      }

      case 'plinth_stone': {
        const stone = getPlinthStoneTextures();
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color('#474B53'),
          map: stone.map,
          normalMap: stone.normalMap,
          normalScale: new THREE.Vector2(0.85, 0.85),
          roughnessMap: stone.roughnessMap,
          roughness: 0.72,
          metalness: 0.05,
        });
        return patchSeasonalMaterial(mat, {
          allowSnow: true,
          snowStrength: 0.38,
          allowWetness: true,
        });
      }

      case 'glass': {
        const glassMat = new THREE.MeshPhysicalMaterial({
          color: new THREE.Color('#1D2B3A'),
          roughness: 0.08,
          metalness: 0.08,
          ior: 1.52,
          reflectivity: 0.9,
          envMapIntensity: 1.4,
          transparent: true,
          opacity: 0.82,
          side: THREE.DoubleSide,
        });
        return patchWarmArchitecturalGlass(glassMat);
      }

      case 'floor_oak': {
        const oak = getFloorSurfaceTextures('oak');
        return new THREE.MeshStandardMaterial({
          color: new THREE.Color('#D5AF84'),
          map: oak.map,
          normalMap: oak.normalMap,
          normalScale: new THREE.Vector2(0.35, 0.35),
          roughnessMap: oak.roughnessMap,
          roughness: 0.48,
          metalness: 0.02,
        });
      }

      case 'floor_tile': {
        const tile = getFloorSurfaceTextures('tile');
        return new THREE.MeshStandardMaterial({
          color: new THREE.Color('#B8B6B0'),
          map: tile.map,
          normalMap: tile.normalMap,
          normalScale: new THREE.Vector2(0.3, 0.3),
          roughnessMap: tile.roughnessMap,
          roughness: 0.36,
          metalness: 0.04,
        });
      }

      case 'floor_deck': {
        const deck = getFloorSurfaceTextures('deck');
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color('#BA7947'),
          map: deck.map,
          normalMap: deck.normalMap,
          normalScale: new THREE.Vector2(0.55, 0.55),
          roughnessMap: deck.roughnessMap,
          roughness: 0.58,
          metalness: 0.02,
        });
        return patchSeasonalMaterial(mat, {
          allowSnow: true,
          snowStrength: 0.44,
          allowWetness: true,
        });
      }

      case 'floor_sauna': {
        const cedar = getWoodPbrTextures('cedar');
        return new THREE.MeshStandardMaterial({
          color: new THREE.Color('#DDA87A'),
          map: cedar.map,
          normalMap: cedar.normalMap,
          normalScale: new THREE.Vector2(0.35, 0.35),
          roughness: 0.52,
          metalness: 0.0,
          emissive: new THREE.Color('#4A240C'),
          emissiveIntensity: 0.14,
        });
      }

      case 'section_cap': {
        return new THREE.MeshStandardMaterial({
          color: new THREE.Color('#F2ECE1'),
          roughness: 0.72,
          metalness: 0.0,
          emissive: new THREE.Color('#2B1D10'),
          emissiveIntensity: 0.12,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          polygonOffsetUnits: -1,
        });
      }

      case 'furniture_wood': {
        return new THREE.MeshStandardMaterial({
          color: new THREE.Color('#CFA87E'),
          map: wood.map,
          roughness: 0.58,
          metalness: 0.02,
        });
      }

      case 'furniture_fabric': {
        return new THREE.MeshStandardMaterial({
          color: new THREE.Color('#DFD7C8'),
          roughness: 0.88,
          metalness: 0.0,
        });
      }

      case 'furniture_ceramic': {
        return new THREE.MeshStandardMaterial({
          color: new THREE.Color('#F3F1EC'),
          roughness: 0.26,
          metalness: 0.04,
        });
      }

      case 'furniture_metal': {
        return new THREE.MeshStandardMaterial({
          color: new THREE.Color('#3B3F46'),
          roughness: 0.32,
          metalness: 0.74,
          envMapIntensity: 1.2,
        });
      }
    }
  };
}

/** Shared singleton `HouseMaterialProvider` ready for `compileHouseGeometry`. */
export const defaultHouseMaterialProvider: HouseMaterialProvider = createHouseMaterialProvider();
