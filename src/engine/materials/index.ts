export {
  FACADE_STAIN_HEX,
  ROOF_COLOR_HEX,
  TRIM_COLOR_HEX,
  createHouseMaterialProvider,
  defaultHouseMaterialProvider,
  resolveWoodSpeciesForWallSystem,
} from './materialRegistry';

export {
  GlobalAtmosphereUniforms,
  GlobalSeasonalUniforms,
  computeInteriorGlowTarget,
  patchCameraTreeOcclusion,
  patchSeasonalMaterial,
  triggerCraftsmanshipScannerWave,
  updateGlobalSeasonalUniforms,
} from './seasonalShaderPatch';
export type {
  GlobalSeasonalUniformMap,
  PatchSeasonalMaterialOptions,
} from './seasonalShaderPatch';

export {
  getCobblestoneStreetTextures,
  getFloorSurfaceTextures,
  getPlinthStoneTextures,
  getRoofPbrTextures,
  getTerrainGroundTextures,
  getWoodPbrTextures,
  prewarmAllMaterialsAsync,
} from './woodTextureFactory';
export type { SurfacePbrTextureSet, WoodPbrTextureSet } from './woodTextureFactory';
