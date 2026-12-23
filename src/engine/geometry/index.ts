export {
  ASSEMBLY_STAGES,
  createAssemblyDepthMaterial,
  patchAssemblyMaterial,
  stampAssemblyAttributes,
  stampAssemblyAttributesPerVertex,
} from './assemblyShaderHook';
export type { AssemblyStage } from './assemblyShaderHook';

export { compileHouseGeometry } from './compileHouseGeometry';
export { createDefaultHouseMaterialProvider } from './defaultMaterialProvider';

export {
  evaluateRoofHeightAt,
  evaluateSingleRoofPlaneY,
  getWallSystemMetrics,
  pointInPolygonXZ,
} from './geometryUtils';
export type { WallSystemGeometryMetrics } from './geometryUtils';

export { getOpeningProfile } from './wallMesher';
export type { OpeningProfile, WallFrame } from './wallMesher';
