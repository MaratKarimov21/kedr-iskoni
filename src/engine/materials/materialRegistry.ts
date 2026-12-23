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
import { computeExteriorDoorSconcePose } from '../geometry/openingMesher';
import { computeWallFrame } from '../geometry/wallMesher';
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
 * Patches architectural window glass (`MeshPhysicalMaterial`) with genuinely translucent
 * triple-pane optics, subtle vertical hearth-to-sill interior warmth gradient, and crisp
 * twilight sky/snow Fresnel grazing reflections — letting real 3D interiors shine through
 * cleanly instead of flat opaque yellow panes.
 */
function patchWarmArchitecturalGlass(material: THREE.MeshPhysicalMaterial): THREE.MeshPhysicalMaterial {
  const prevOnBeforeCompile = material.onBeforeCompile;
  const prevCacheKey = material.customProgramCacheKey
    ? material.customProgramCacheKey.bind(material)
    : null;

  material.customProgramCacheKey = function glassCacheKey(): string {
    const base = prevCacheKey ? prevCacheKey() : '';
    return `${base}|kedr-warm-glass-v2`;
  };

  material.onBeforeCompile = function glassOnBeforeCompile(
    shader: THREE.WebGLProgramParametersWithUniforms,
    renderer: THREE.WebGLRenderer,
  ): void {
    if (prevOnBeforeCompile) {
      prevOnBeforeCompile.call(material, shader, renderer);
    }

    shader.uniforms.uInteriorGlow = GlobalSeasonalUniforms.uInteriorGlow;
    shader.uniforms.uSnowAmount = GlobalSeasonalUniforms.uSnowAmount;

    if (
      shader.vertexShader.includes('#include <project_vertex>') &&
      !shader.vertexShader.includes('vKedrGlassWorldY')
    ) {
      shader.vertexShader = `varying float vKedrGlassWorldY;\n${shader.vertexShader}`.replace(
        '#include <project_vertex>',
        /* glsl */ `#include <project_vertex>
        vKedrGlassWorldY = ( modelMatrix * vec4( transformed, 1.0 ) ).y;`,
      );
    }

    if (!shader.fragmentShader.includes('vKedrGlassWorldY')) {
      shader.fragmentShader = `uniform float uInteriorGlow;\nuniform float uSnowAmount;\nvarying float vKedrGlassWorldY;\n${shader.fragmentShader}`;
    }

    if (shader.fragmentShader.includes('#include <emissivemap_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        float kedrGlassFresnel = pow( 1.0 - clamp( abs( dot( normalize( vNormal ), normalize( vViewPosition ) ) ), 0.0, 1.0 ), 2.7 );
        // Subtle vertical hearth/lamp warmth gradient per floor story (softer near sill, warmer near ceiling lamps)
        float kedrStoryFrac = clamp( fract( max( vKedrGlassWorldY - 0.35, 0.0 ) / 3.05 ), 0.0, 1.0 );
        float kedrVertWarmth = 0.58 + 0.42 * smoothstep( 0.08, 0.72, kedrStoryFrac );

        vec3 kedrWarmRim = vec3( 1.0, 0.52, 0.18 );
        vec3 kedrSkyReflect = mix(
          vec3( 0.22, 0.35, 0.52 ),
          vec3( 0.46, 0.58, 0.74 ),
          clamp( uSnowAmount * 0.55, 0.0, 1.0 )
        );

        // Delicate warm glass veil (0.28..0.44) + natural sky/snow Fresnel glazing reflection
        vec3 kedrGlassGlow = kedrWarmRim * ( 0.19 + 0.39 * kedrVertWarmth ) * uInteriorGlow * ( 1.0 - kedrGlassFresnel * 0.62 );
        vec3 kedrReflection = inverseTransformDirection( reflect( -normalize(vViewPosition), normalize(vNormal) ), viewMatrix );
        float kedrSkyBand = smoothstep( -0.02, 0.26, kedrReflection.y );
        vec3 kedrGrazingSky = kedrSkyReflect * (kedrGlassFresnel + 0.58 * kedrSkyBand) * mix( 0.58, 0.24, clamp( uInteriorGlow, 0.0, 1.0 ) );
        totalEmissiveRadiance += kedrGlassGlow + kedrGrazingSky;

        // Genuinely translucent architectural glazing (0.28..0.42 straight-on, richer reflection at grazing angles)
        float kedrCenterAlpha = mix( 0.23, 0.31, clamp( uInteriorGlow, 0.0, 1.0 ) );
        diffuseColor.a = clamp( kedrCenterAlpha + kedrGlassFresnel * 0.30 + kedrSkyBand * 0.18, 0.26, 0.68 );`,
      );
    }
  };

  material.needsUpdate = true;
  return material;
}

/**
 * Adds soft 2700K indirect interior bounce warmth modulated by `GlobalSeasonalUniforms.uInteriorGlow`
 * so 3D interior walls, ceilings, floors, and furniture read warmly through the translucent glazing
 * even when distant houses have their dynamic `PointLight`s culled for locked 60 FPS.
 */
function patchInteriorWarmBounce<T extends THREE.MeshStandardMaterial>(
  material: T,
  bounceStrength: number,
): T {
  const prevOnBeforeCompile = material.onBeforeCompile;
  const prevCacheKey = material.customProgramCacheKey
    ? material.customProgramCacheKey.bind(material)
    : null;
  const uKedrBounceStrength = { value: bounceStrength };

  material.userData = {
    ...(material.userData ?? {}),
    __kedrBounceStrengthUniform: uKedrBounceStrength,
  };

  material.customProgramCacheKey = function interiorBounceCacheKey(): string {
    const base = prevCacheKey ? prevCacheKey() : '';
    return `${base}|kedr-int-bounce-v1`;
  };

  material.onBeforeCompile = function interiorBounceOnBeforeCompile(
    shader: THREE.WebGLProgramParametersWithUniforms,
    renderer: THREE.WebGLRenderer,
  ): void {
    if (prevOnBeforeCompile) {
      prevOnBeforeCompile.call(material, shader, renderer);
    }

    shader.uniforms.uInteriorGlow = GlobalSeasonalUniforms.uInteriorGlow;
    shader.uniforms.uKedrBounceStrength = uKedrBounceStrength;

    if (!shader.fragmentShader.includes('uKedrBounceStrength')) {
      const needsGlowDecl = !shader.fragmentShader.includes('uniform float uInteriorGlow;');
      const header = `${needsGlowDecl ? 'uniform float uInteriorGlow;\n' : ''}uniform float uKedrBounceStrength;\n`;
      shader.fragmentShader = `${header}${shader.fragmentShader}`;
    }

    if (shader.fragmentShader.includes('#include <emissivemap_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <emissivemap_fragment>',
        /* glsl */ `#include <emissivemap_fragment>
        vec3 kedrInteriorAmber = vec3( 1.0, 0.71, 0.38 );
        totalEmissiveRadiance += diffuseColor.rgb * kedrInteriorAmber * uKedrBounceStrength * clamp( uInteriorGlow, 0.0, 1.0 );`,
      );
    }
  };

  material.needsUpdate = true;
  return material;
}

/** Project the two warm beams of each entrance light onto its timber wall.
 * The mesh and shader share the anchor, even when wall thickness changes.
 * No additional shadow maps or per-scene point lights are needed. */
function lightEntrances(mat: THREE.MeshStandardMaterial, bp: HouseBlueprint, config: HouseVisualConfig) {
  const floor = bp.floors[0];
  if (!floor) return;
  const lights: THREE.Vector3[] = [];
  for (const wall of floor.walls) {
    if (wall.role !== 'exterior') continue;
    const frame = computeWallFrame(wall, floor, config);
    if (!frame) continue;
    for (const opening of wall.openings) {
      const pose = computeExteriorDoorSconcePose(wall, opening, frame, floor.elevationY);
      if (pose) lights.push(new THREE.Vector3(...pose.center));
    }
  }
  if (!lights.length) return;
  const seasonal = mat.onBeforeCompile;
  const key = mat.customProgramCacheKey();
  mat.customProgramCacheKey = () => `${key}|porch-${lights.length}`;
  mat.onBeforeCompile = function (shader, renderer) {
    seasonal.call(this, shader, renderer);
    shader.uniforms.uPorchLights = { value: lights };
    shader.vertexShader = 'varying vec3 vHousePoint;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>', '#include <begin_vertex>\nvHousePoint = position;',
    );
    shader.fragmentShader = `varying vec3 vHousePoint;
      uniform vec3 uPorchLights[${lights.length}];
    ` + shader.fragmentShader.replace('#include <emissivemap_fragment>', /* glsl */ `
      #include <emissivemap_fragment>
      float glow = 0.0;
      for (int i = 0; i < ${lights.length}; i++) {
        vec3 p = vHousePoint - uPorchLights[i];
        float h = abs(p.y);
        float width = 0.11 + 0.42 * h;
        float beam = 1.0 - smoothstep(0.28 * width, width, length(p.xz));
        glow += beam * smoothstep(0.06, 0.16, h) * (1.0 - smoothstep(0.12, 1.65, h));
      }
      totalEmissiveRadiance += diffuseColor.rgb * vec3(3.1, 1.98, 0.9) * glow * uInteriorGlow;
    `);
  };
}

/**
 * Factory creating a `HouseMaterialProvider` covering all 21 `HouseMaterialRole`s with
 * procedural 512×512 PBR timber textures, seasonal snow shaders, warm 2700K glass,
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
          // Normalize the stain for the amber albedo already in the wood map.
          color: new THREE.Color(FACADE_STAIN_HEX[config.facadeColor]).multiply(
            new THREE.Color(1.38, 1.76, 2.06),
          ),
          map: wood.map,
          normalMap: wood.normalMap,
          normalScale: new THREE.Vector2(isClt ? 0.42 : 0.65, isClt ? 0.42 : 0.65),
          roughnessMap: wood.roughnessMap,
          roughness: isClt ? 0.50 : 0.54,
          metalness: 0.02,
          envMapIntensity: 0.85,
        });
        patchSeasonalMaterial(mat, {
          // The narrow bevels are sheltered by the course above.
          allowSnow: false,
          allowWetness: true,
          allowScannerWave: true,
        });
        lightEntrances(mat, blueprint, config);
        return mat;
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
          allowSnow: false,
          allowWetness: true,
          allowScannerWave: true,
        });
      }

      case 'interior_wall': {
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color(species === 'cedar' ? '#E8D8C6' : '#F3EFE8'),
          map: wood.map,
          normalMap: wood.normalMap,
          normalScale: new THREE.Vector2(0.14, 0.14),
          roughness: 0.64,
          metalness: 0.0,
          emissive: new THREE.Color('#3A220F'),
          emissiveIntensity: 0.08,
        });
        return patchInteriorWarmBounce(mat, 0.34);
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
        // Signature Begonia deep dark-chocolate eared window casings (respects explicit graphite/white override)
        const casingColor =
          config.trimColor === 'graphite_ral7016'
            ? '#2A2E35'
            : config.trimColor === 'white_ral9003'
              ? '#F3F1EC'
              : '#1E1410';
        return new THREE.MeshStandardMaterial({
          color: new THREE.Color(casingColor),
          normalMap: wood.normalMap,
          normalScale: new THREE.Vector2(0.24, 0.24),
          roughness: 0.52,
          metalness: 0.02,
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
          normalScale: new THREE.Vector2(isShingle ? 0.42 : 0.36, isShingle ? 0.42 : 0.36),
          roughnessMap: roofTex.roughnessMap,
          roughness: isShingle ? 0.84 : isSeam ? 0.56 : 0.66,
          metalness: isShingle ? 0.03 : isSeam ? 0.22 : 0.14,
          envMapIntensity: isShingle ? 0.52 : 0.66,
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
          color: new THREE.Color('#1E2F42'),
          roughness: 0.06,
          metalness: 0.12,
          ior: 1.52,
          reflectivity: 0.92,
          envMapIntensity: 1.65,
          transparent: true,
          opacity: 0.34,
          depthWrite: false,
          side: THREE.DoubleSide,
        });
        return patchWarmArchitecturalGlass(glassMat);
      }

      case 'floor_oak': {
        const oak = getFloorSurfaceTextures('oak');
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color('#D5AF84'),
          map: oak.map,
          normalMap: oak.normalMap,
          normalScale: new THREE.Vector2(0.35, 0.35),
          roughnessMap: oak.roughnessMap,
          roughness: 0.48,
          metalness: 0.02,
        });
        return patchInteriorWarmBounce(mat, 0.42);
      }

      case 'floor_tile': {
        const tile = getFloorSurfaceTextures('tile');
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color('#B8B6B0'),
          map: tile.map,
          normalMap: tile.normalMap,
          normalScale: new THREE.Vector2(0.3, 0.3),
          roughnessMap: tile.roughnessMap,
          roughness: 0.36,
          metalness: 0.04,
        });
        return patchInteriorWarmBounce(mat, 0.28);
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
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color('#DDA87A'),
          map: cedar.map,
          normalMap: cedar.normalMap,
          normalScale: new THREE.Vector2(0.35, 0.35),
          roughness: 0.52,
          metalness: 0.0,
          emissive: new THREE.Color('#4A240C'),
          emissiveIntensity: 0.12,
        });
        return patchInteriorWarmBounce(mat, 0.66);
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
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color('#C8AF99'),
          map: wood.map,
          roughness: 0.58,
          metalness: 0.02,
        });
        return patchInteriorWarmBounce(mat, 0.36);
      }

      case 'furniture_fabric': {
        const mat = new THREE.MeshStandardMaterial({
          color: new THREE.Color('#FAFAF9'),
          roughness: 0.88,
          metalness: 0.0,
        });
        return patchInteriorWarmBounce(mat, 0.38);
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
