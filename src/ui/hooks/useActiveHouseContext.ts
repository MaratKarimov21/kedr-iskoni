import { useMemo } from 'react';
import type {
  CatalogHouseId,
  FacadeColorId,
  FoundationTypeId,
  HouseBlueprint,
  HouseVisualConfig,
  RoofColorId,
  RoofMaterialId,
  SceneMode,
  TrimColorId,
  WallSystemId,
} from '@/contracts';
import { getCatalogBlueprint } from '@/domain/blueprints';
import { generateCustomBlueprint } from '@/domain/custom-generator';
import { useSceneStore } from '@/store';

export function isCustomPlotMode(mode: SceneMode): boolean {
  return (
    mode === 'CUSTOM_PLOT_BUILDER' ||
    mode === 'CUSTOM_PLOT_FLOORPLAN_F1' ||
    mode === 'CUSTOM_PLOT_FLOORPLAN_F2'
  );
}

export function isShowcaseInspectionMode(mode: SceneMode): boolean {
  return (
    mode === 'HOUSE_EXTERIOR' ||
    mode === 'HOUSE_FLOORPLAN_F1' ||
    mode === 'HOUSE_FLOORPLAN_F2'
  );
}

export interface ActiveHouseContext {
  readonly isCustom: boolean;
  readonly catalogHouseId: CatalogHouseId;
  readonly blueprint: HouseBlueprint;
  readonly config: HouseVisualConfig;
  readonly setWallSystem: (wallSystem: WallSystemId) => void;
  readonly setFacadeColor: (facadeColor: FacadeColorId) => void;
  readonly setRoofColor: (roofColor: RoofColorId) => void;
  readonly setTrimColor: (trimColor: TrimColorId) => void;
  readonly setRoofMaterial: (roofMaterial: RoofMaterialId) => void;
  readonly setFoundationType: (foundationType: FoundationTypeId) => void;
}

/**
 * Resolves the active `HouseBlueprint`, `HouseVisualConfig`, and unified mutators
 * seamlessly across both showcase houses (Plots #1–#3) and Plot #4 custom builder.
 */
export function useActiveHouseContext(): ActiveHouseContext {
  const mode = useSceneStore((s) => s.mode);
  const selectedHouseId = useSceneStore((s) => s.selectedHouseId);
  const houseConfigs = useSceneStore((s) => s.houseConfigs);
  const customParams = useSceneStore((s) => s.customParams);

  const setHouseWallSystem = useSceneStore((s) => s.setHouseWallSystem);
  const setHouseFacadeColor = useSceneStore((s) => s.setHouseFacadeColor);
  const setHouseRoofColor = useSceneStore((s) => s.setHouseRoofColor);
  const setHouseTrimColor = useSceneStore((s) => s.setHouseTrimColor);
  const setHouseRoofMaterial = useSceneStore((s) => s.setHouseRoofMaterial);
  const setHouseFoundationType = useSceneStore((s) => s.setHouseFoundationType);
  const updateCustomParams = useSceneStore((s) => s.updateCustomParams);

  const isCustom = isCustomPlotMode(mode);
  const catalogHouseId: CatalogHouseId = selectedHouseId ?? 'acacia';

  const blueprint = useMemo<HouseBlueprint>(() => {
    if (isCustom) {
      return generateCustomBlueprint(customParams);
    }
    return getCatalogBlueprint(catalogHouseId);
  }, [isCustom, customParams, catalogHouseId]);

  const config = useMemo<HouseVisualConfig>(() => {
    if (isCustom) {
      return {
        wallSystem: customParams.wallSystem,
        facadeColor: customParams.facadeColor,
        roofColor: customParams.roofColor,
        trimColor: customParams.trimColor,
        roofMaterial: customParams.roofMaterial,
        foundationType: customParams.foundationType,
      };
    }
    return houseConfigs[catalogHouseId];
  }, [isCustom, customParams, houseConfigs, catalogHouseId]);

  return useMemo<ActiveHouseContext>(
    () => ({
      isCustom,
      catalogHouseId,
      blueprint,
      config,
      setWallSystem: (wallSystem) => {
        if (isCustom) {
          updateCustomParams({ wallSystem });
        } else {
          setHouseWallSystem(catalogHouseId, wallSystem);
        }
      },
      setFacadeColor: (facadeColor) => {
        if (isCustom) {
          updateCustomParams({ facadeColor });
        } else {
          setHouseFacadeColor(catalogHouseId, facadeColor);
        }
      },
      setRoofColor: (roofColor) => {
        if (isCustom) {
          updateCustomParams({ roofColor });
        } else {
          setHouseRoofColor(catalogHouseId, roofColor);
        }
      },
      setTrimColor: (trimColor) => {
        if (isCustom) {
          updateCustomParams({ trimColor });
        } else {
          setHouseTrimColor(catalogHouseId, trimColor);
        }
      },
      setRoofMaterial: (roofMaterial) => {
        if (isCustom) {
          updateCustomParams({ roofMaterial });
        } else {
          setHouseRoofMaterial(catalogHouseId, roofMaterial);
        }
      },
      setFoundationType: (foundationType) => {
        if (isCustom) {
          updateCustomParams({ foundationType });
        } else {
          setHouseFoundationType(catalogHouseId, foundationType);
        }
      },
    }),
    [
      isCustom,
      catalogHouseId,
      blueprint,
      config,
      updateCustomParams,
      setHouseWallSystem,
      setHouseFacadeColor,
      setHouseRoofColor,
      setHouseTrimColor,
      setHouseRoofMaterial,
      setHouseFoundationType,
    ],
  );
}
