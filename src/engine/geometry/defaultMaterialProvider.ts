import * as THREE from 'three';
import type {
  FacadeColorId,
  HouseBlueprint,
  HouseMaterialProvider,
  HouseMaterialRole,
  HouseVisualConfig,
  RoofColorId,
  TrimColorId,
} from '@/contracts';

const FACADE_HEX: Readonly<Record<FacadeColorId, number>> = {
  golden_honey: 0xc9924a,
  cognac_cedar: 0x9f5e34,
  nordic_pine: 0xd8bd93,
  scandi_graphite: 0x4a4e52,
  dark_walnut: 0x523624,
};

const ROOF_HEX: Readonly<Record<RoofColorId, number>> = {
  ral_7024_graphite: 0x383e42,
  ral_8017_chocolate: 0x442f29,
  ral_9005_black: 0x1d1f21,
  ral_6020_pine: 0x354336,
};

const TRIM_HEX: Readonly<Record<TrimColorId, number>> = {
  white_ral9003: 0xf4f3ee,
  graphite_ral7016: 0x363c40,
  chocolate_ears: 0x432b21,
  match_facade: 0xc9924a,
};

/**
 * Built-in calibrated PBR `HouseMaterialProvider` fallback used when callers invoke
 * `compileHouseGeometry` without injecting a custom procedural-texture provider.
 */
export function createDefaultHouseMaterialProvider(): HouseMaterialProvider {
  return (
    role: HouseMaterialRole,
    config: HouseVisualConfig,
    _blueprint: HouseBlueprint,
  ): THREE.Material => {
    const facadeColor = new THREE.Color(FACADE_HEX[config.facadeColor]);
    if (config.wallSystem === 'siberian_cedar_200') {
      // Subtle rosy-amber warmth distinctive to Siberian Cedar
      facadeColor.lerp(new THREE.Color(0xc47b52), 0.18);
    } else if (config.wallSystem === 'clt_thermo_220') {
      // Slightly cleaner architectural satin sheen for CLT panels
      facadeColor.lerp(new THREE.Color(0xe5d6be), 0.06);
    }

    const trimHex =
      config.trimColor === 'match_facade'
        ? facadeColor.getHex()
        : TRIM_HEX[config.trimColor];

    const roofColor = new THREE.Color(ROOF_HEX[config.roofColor]);
    const roofRoughness =
      config.roofMaterial === 'standing_seam'
        ? 0.34
        : config.roofMaterial === 'metal_tile'
          ? 0.44
          : 0.86;
    const roofMetalness =
      config.roofMaterial === 'standing_seam'
        ? 0.45
        : config.roofMaterial === 'metal_tile'
          ? 0.32
          : 0.04;

    const isWindowFrameDark = config.trimColor === 'graphite_ral7016';
    const windowFrameHex = isWindowFrameDark ? 0x2f3438 : 0xf4f3ee;

    switch (role) {
      case 'facade_timber':
        return new THREE.MeshStandardMaterial({
          color: facadeColor,
          roughness: config.wallSystem === 'clt_thermo_220' ? 0.62 : 0.72,
          metalness: 0.02,
        });

      case 'end_grain_timber': {
        const endGrainColor = facadeColor.clone().multiplyScalar(0.84);
        return new THREE.MeshStandardMaterial({
          color: endGrainColor,
          roughness: 0.85,
          metalness: 0.02,
        });
      }

      case 'interior_wall':
        return new THREE.MeshStandardMaterial({
          color: 0xe6cfa8,
          roughness: 0.72,
          metalness: 0.02,
        });

      case 'trim':
        return new THREE.MeshStandardMaterial({
          color: trimHex,
          roughness: 0.56,
          metalness: 0.04,
        });

      case 'white_accent':
        return new THREE.MeshStandardMaterial({
          color: 0xf5f4ef,
          roughness: 0.52,
          metalness: 0.03,
        });

      case 'dark_eared_casing':
        return new THREE.MeshStandardMaterial({
          color: 0x3b241a,
          roughness: 0.58,
          metalness: 0.04,
        });

      case 'window_frame':
        return new THREE.MeshStandardMaterial({
          color: windowFrameHex,
          roughness: 0.42,
          metalness: 0.12,
        });

      case 'roof_cladding':
        return new THREE.MeshStandardMaterial({
          color: roofColor,
          roughness: roofRoughness,
          metalness: roofMetalness,
        });

      case 'soffit_wood':
        return new THREE.MeshStandardMaterial({
          color: facadeColor.clone().lerp(new THREE.Color(0xc59a64), 0.35),
          roughness: 0.74,
          metalness: 0.02,
        });

      case 'gutter_metal':
        return new THREE.MeshStandardMaterial({
          color:
            config.trimColor === 'white_ral9003' || config.trimColor === 'chocolate_ears'
              ? 0xf0efe9
              : 0x31363a,
          roughness: 0.36,
          metalness: 0.55,
        });

      case 'plinth_stone':
        return new THREE.MeshStandardMaterial({
          color: 0x45494d,
          roughness: 0.88,
          metalness: 0.04,
        });

      case 'glass':
        return new THREE.MeshPhysicalMaterial({
          color: 0xaad0e6,
          roughness: 0.08,
          metalness: 0.12,
          transparent: true,
          opacity: 0.34,
          reflectivity: 0.9,
          depthWrite: false,
          side: THREE.DoubleSide,
        });

      case 'floor_oak':
        return new THREE.MeshStandardMaterial({
          color: 0xc59b6d,
          roughness: 0.55,
          metalness: 0.03,
        });

      case 'floor_tile':
        return new THREE.MeshStandardMaterial({
          color: 0xcfd2d4,
          roughness: 0.42,
          metalness: 0.05,
        });

      case 'floor_deck':
        return new THREE.MeshStandardMaterial({
          color: 0x9c7248,
          roughness: 0.78,
          metalness: 0.02,
        });

      case 'floor_sauna':
        return new THREE.MeshStandardMaterial({
          color: 0xdab078,
          roughness: 0.68,
          metalness: 0.02,
        });

      case 'section_cap':
        return new THREE.MeshStandardMaterial({
          color: 0x26292d,
          roughness: 0.92,
          metalness: 0.02,
        });

      case 'furniture_wood':
        return new THREE.MeshStandardMaterial({
          color: 0x9e744c,
          roughness: 0.62,
          metalness: 0.04,
        });

      case 'furniture_fabric':
        return new THREE.MeshStandardMaterial({
          color: 0xd9d2c5,
          roughness: 0.9,
          metalness: 0.0,
        });

      case 'furniture_ceramic':
        return new THREE.MeshStandardMaterial({
          color: 0xf4f4f2,
          roughness: 0.22,
          metalness: 0.04,
        });

      case 'furniture_metal':
        return new THREE.MeshStandardMaterial({
          color: 0x3b4046,
          roughness: 0.34,
          metalness: 0.72,
        });
    }
  };
}
