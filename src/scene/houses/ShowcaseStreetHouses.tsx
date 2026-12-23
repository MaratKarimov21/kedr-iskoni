import { usePlotVisibility } from '../camera/usePlotVisibility';
import { Line } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import { damp } from 'maath/easing';
import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import type { CatalogHouseId, HouseVisualConfig, PlotDescriptor } from '../../contracts';
import { getCatalogBlueprint } from '../../domain/blueprints';
import { playDraftingTickSound, playWoodClickSound } from '../../engine/audio';
import { useSceneStore } from '../../store';
import { STREET_PLOTS } from '../environment';
import { FloorplanOverlay } from './FloorplanOverlay';
import { ParametricHouse } from './ParametricHouse';
import type { HouseCutawayMode } from './ParametricHouse';

const SELECTION_HALO_VERTEX = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
}
`;

const SELECTION_HALO_FRAGMENT = /* glsl */ `
uniform float uIntensity;
uniform float uTime;

varying vec2 vUv;

void main() {
  vec2 p = ( vUv - 0.5 ) * 2.0;
  float r = length( p );
  if ( r > 1.0 ) discard;

  // Crisp outer architectural ring + soft inner hearth glow
  float ring = (1.0 - smoothstep( 0.90, 0.98, r )) * smoothstep( 0.72, 0.87, r );
  float softFill = pow( clamp( 1.0 - r, 0.0, 1.0 ), 2.2 ) * 0.28;
  float pulse = 0.86 + 0.14 * sin( uTime * 2.8 );

  float alpha = ( ring * 0.78 + softFill ) * uIntensity * pulse;
  if ( alpha < 0.006 ) discard;

  vec3 amber = vec3( 0.93, 0.663, 0.345 );
  gl_FragColor = vec4( amber, alpha );
}
`;

interface ShowcasePlotItemProps {
  readonly houseId: CatalogHouseId;
  readonly plot: PlotDescriptor;
}

function ShowcasePlotItem({ houseId, plot }: ShowcasePlotItemProps) {
  const mode = useSceneStore((s) => s.mode);
  const selectedHouseId = useSceneStore((s) => s.selectedHouseId);
  const hoveredHouseId = useSceneStore((s) => s.hoveredHouseId);
  const activeFloorView = useSceneStore((s) => s.activeFloorView);
  const baseConfig = useSceneStore((s) => s.houseConfigs[houseId]);
  const compareWallSystem = useSceneStore((s) => s.compareWallSystem);
  const setHoveredHouseId = useSceneStore((s) => s.setHoveredHouseId);
  const selectShowcaseHouse = useSceneStore((s) => s.selectShowcaseHouse);

  const blueprint = useMemo(() => getCatalogBlueprint(houseId), [houseId]);

  const isSelected = selectedHouseId === houseId;
  const effectiveConfig = useMemo<HouseVisualConfig>(() => {
    if (isSelected && compareWallSystem && compareWallSystem !== baseConfig.wallSystem) {
      return {
        ...baseConfig,
        wallSystem: compareWallSystem,
      };
    }
    return baseConfig;
  }, [baseConfig, compareWallSystem, isSelected]);

  const cutawayMode: HouseCutawayMode = useMemo(() => {
    if (!isSelected) return 'EXTERIOR';
    if (mode === 'HOUSE_FLOORPLAN_F2') return 'FLOORPLAN_F2';
    if (mode === 'HOUSE_FLOORPLAN_F1') return 'FLOORPLAN_F1';
    return 'EXTERIOR';
  }, [isSelected, mode]);

  const isFloorplanActive =
    isSelected && (mode === 'HOUSE_FLOORPLAN_F1' || mode === 'HOUSE_FLOORPLAN_F2');
  const isInspectedInExterior = isSelected && mode === 'HOUSE_EXTERIOR';
  const isInteractiveInOverview = mode === 'STREET_OVERVIEW';
  const isHoveredInOverview = isInteractiveInOverview && hoveredHouseId === houseId;

  const haloUniforms = useMemo(
    () => ({
      uIntensity: { value: 0 },
      uTime: { value: 0 },
    }),
    [],
  );

  const haloMeshRef = useRef<THREE.Mesh>(null);

  useFrame(({ clock }, delta) => {
    const dt = Math.min(Math.max(delta, 0), 0.1);
    const state = useSceneStore.getState();
    const targetIntensity =
      state.mode === 'STREET_OVERVIEW' && state.hoveredHouseId === houseId
        ? 1.0
        : state.mode === 'HOUSE_EXTERIOR' && state.selectedHouseId === houseId
          ? 0.34
          : 0.0;

    haloUniforms.uTime.value = clock.getElapsedTime();
    damp(haloUniforms.uIntensity, 'value', targetIntensity, 0.2, dt);

    if (haloMeshRef.current) {
      haloMeshRef.current.visible = haloUniforms.uIntensity.value > 0.008;
    }
  });

  const haloDiameterX = blueprint.specs.overallWidthM + 5.2;
  const haloDiameterZ = blueprint.specs.overallDepthM + 5.2;
  const bracketW = blueprint.specs.overallWidthM * 0.5 + 1.15;
  const bracketD = blueprint.specs.overallDepthM * 0.5 + 1.15;
  const tickLen = 1.05;

  const plotRef = usePlotVisibility(plot);
  const handlePointerOver = (e: ThreeEvent<PointerEvent>) => {
    if (e.pointerType === 'touch') return;
    const curMode = useSceneStore.getState().mode;
    if (curMode !== 'STREET_OVERVIEW') return;
    e.stopPropagation();
    if (useSceneStore.getState().hoveredHouseId !== houseId) {
      playDraftingTickSound();
      setHoveredHouseId(houseId);
    }
    if (typeof document !== 'undefined') {
      document.body.style.cursor = 'pointer';
    }
  };

  const handlePointerOut = (e: ThreeEvent<PointerEvent>) => {
    if (useSceneStore.getState().mode !== 'STREET_OVERVIEW') return;
    e.stopPropagation();
    if (useSceneStore.getState().hoveredHouseId === houseId) {
      setHoveredHouseId(null);
    }
    if (typeof document !== 'undefined') {
      document.body.style.cursor = '';
    }
  };

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 5) return;
    const state = useSceneStore.getState();
    const canSelect =
      state.mode === 'STREET_OVERVIEW' ||
      (state.mode === 'HOUSE_EXTERIOR' && state.selectedHouseId !== houseId);
    if (!canSelect) return;

    e.stopPropagation();
    if (typeof document !== 'undefined') {
      document.body.style.cursor = '';
    }
    playWoodClickSound();
    selectShowcaseHouse(houseId);
  };

  return (
    <group
      ref={plotRef}
      position={[plot.position[0], plot.position[1], plot.position[2]]}
      rotation={[0, plot.rotationY, 0]}
      name={`showcase-plot-${plot.plotNumber}-${houseId}`}
      onPointerOver={handlePointerOver}
      onPointerOut={handlePointerOut}
      onClick={handleClick}
    >
      {/* Generous invisible plot hit pad in STREET_OVERVIEW for flicker-free hover */}
      {isInteractiveInOverview && (
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.044, 0]}>
          <planeGeometry args={[blueprint.specs.overallWidthM + 3.6, blueprint.specs.overallDepthM + 3.6]} />
          <meshBasicMaterial transparent opacity={0} colorWrite={false} depthWrite={false} />
        </mesh>
      )}

      {/* Warm ground selection halo projected onto snow */}
      <mesh
        ref={haloMeshRef}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0.042, 0]}
        renderOrder={7}
        visible={false}
      >
        <planeGeometry args={[haloDiameterX, haloDiameterZ]} />
        <shaderMaterial
          vertexShader={SELECTION_HALO_VERTEX}
          fragmentShader={SELECTION_HALO_FRAGMENT}
          uniforms={haloUniforms}
          transparent
          depthWrite={false}
          polygonOffset
          polygonOffsetFactor={-5}
          polygonOffsetUnits={-5}
          blending={THREE.AdditiveBlending}
        />
      </mesh>

      {/* Crisp architectural corner brackets on ground when hovered in STREET_OVERVIEW */}
      {isHoveredInOverview && (
        <group name="hover-corner-brackets">
          <Line
            points={[
              [-bracketW, 0.064, -bracketD + tickLen],
              [-bracketW, 0.064, -bracketD],
              [-bracketW + tickLen, 0.064, -bracketD],
            ]}
            color="#EDA958"
            lineWidth={2.2}
            transparent
            opacity={0.92}
          />
          <Line
            points={[
              [bracketW - tickLen, 0.064, -bracketD],
              [bracketW, 0.064, -bracketD],
              [bracketW, 0.064, -bracketD + tickLen],
            ]}
            color="#EDA958"
            lineWidth={2.2}
            transparent
            opacity={0.92}
          />
          <Line
            points={[
              [bracketW, 0.064, bracketD - tickLen],
              [bracketW, 0.064, bracketD],
              [bracketW - tickLen, 0.064, bracketD],
            ]}
            color="#EDA958"
            lineWidth={2.2}
            transparent
            opacity={0.92}
          />
          <Line
            points={[
              [-bracketW + tickLen, 0.064, bracketD],
              [-bracketW, 0.064, bracketD],
              [-bracketW, 0.064, bracketD - tickLen],
            ]}
            color="#EDA958"
            lineWidth={2.2}
            transparent
            opacity={0.92}
          />
        </group>
      )}

      <ParametricHouse
        blueprint={blueprint}
        config={effectiveConfig}
        cutawayMode={cutawayMode}
        assemblyDriver="showcase"
        isInspectedInExterior={isInspectedInExterior}
        initialAssemblyProgress={7.0}
      />

      <FloorplanOverlay
        blueprint={blueprint}
        activeFloor={activeFloorView}
        active={isFloorplanActive}
      />
    </group>
  );
}

/**
 * Places the three 1:1 Iskoni showcase houses along the north side of «Кедровый квартал»:
 * - Plot #1: «Бегония» (`[-21, 0, -15.5]`)
 * - Plot #2: «Акация» (`[0, 0, -15.5]`)
 * - Plot #3: «Юнко» (`[22, 0, -16.0]`)
 */
export function ShowcaseStreetHouses() {
  useEffect(() => {
    return () => {
      if (typeof document !== 'undefined') {
        document.body.style.cursor = '';
      }
    };
  }, []);

  const showcasePlots = useMemo(
    () =>
      STREET_PLOTS.filter(
        (p): p is PlotDescriptor & { readonly houseId: CatalogHouseId } =>
          p.houseId === 'begonia' || p.houseId === 'acacia' || p.houseId === 'junko',
      ),
    [],
  );

  return (
    <group name="showcase-street-houses">
      {showcasePlots.map((plot) => (
        <ShowcasePlotItem key={plot.houseId} houseId={plot.houseId} plot={plot} />
      ))}
    </group>
  );
}
