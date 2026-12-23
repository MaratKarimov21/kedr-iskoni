import { Line } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { damp, damp3 } from 'maath/easing';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { Season } from '../../contracts';
import { useSceneStore } from '../../store';
import { STREET_PLOTS } from '../environment';

const DEG2RAD = Math.PI / 180;
const COMPASS_INNER_RADIUS_M = 9.4;
const COMPASS_OUTER_RADIUS_M = 10.25;
const COMPASS_HOUR_RADIUS_M = 11.15;

const SEASON_MAX_SOLAR_ELEVATION_DEG: Readonly<Record<Season, number>> = {
  winter: 22,
  spring: 44,
  summer: 58,
  autumn: 38,
};

/** Exact astronomical solar angle equation matching `AtmosphereRig.tsx`. */
function evaluateSolarAngles(
  season: Season,
  sunHour: number,
  compassAzimuthDeg: number,
): {
  readonly azimuthRad: number;
  readonly elevationRad: number;
} {
  const maxElevRad = SEASON_MAX_SOLAR_ELEVATION_DEG[season] * DEG2RAD;
  const hourPhase = ((sunHour - 13.0) / 12.0) * Math.PI;
  const minElevRad = -26 * DEG2RAD;
  const elevationRad =
    minElevRad + (maxElevRad - minElevRad) * (Math.cos(hourPhase) * 0.5 + 0.5);
  const azimuthRad = hourPhase * 0.88 + compassAzimuthDeg * DEG2RAD + Math.PI * 0.18;
  return { azimuthRad, elevationRad };
}

function createCompassGlyphTexture(
  text: string,
  accentHex: string,
  sizePx = 128,
  isPrimary = false,
): THREE.Texture {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = sizePx;
    canvas.height = sizePx;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const c = sizePx * 0.5;
      const r = sizePx * 0.42;
      ctx.clearRect(0, 0, sizePx, sizePx);

      ctx.fillStyle = isPrimary ? 'rgba(15, 21, 27, 0.94)' : 'rgba(11, 16, 20, 0.82)';
      ctx.beginPath();
      ctx.arc(c, c, r, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = accentHex;
      ctx.lineWidth = isPrimary ? 5 : 3;
      ctx.beginPath();
      ctx.arc(c, c, r, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = isPrimary ? accentHex : '#F2ECE1';
      const fontPx = isPrimary ? Math.round(sizePx * 0.44) : Math.round(sizePx * 0.34);
      ctx.font = `700 ${fontPx}px "JetBrains Mono", "Golos Text", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, c, c + 2);

      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      return tex;
    }
  }

  const fallback = new THREE.DataTexture(
    new Uint8Array([237, 169, 88, 255]),
    1,
    1,
    THREE.RGBAFormat,
  );
  fallback.needsUpdate = true;
  return fallback;
}

function buildCirclePoints(
  radius: number,
  y: number,
  segments = 96,
): ReadonlyArray<readonly [number, number, number]> {
  const pts: Array<readonly [number, number, number]> = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push([Math.sin(a) * radius, y, -Math.cos(a) * radius]);
  }
  return pts;
}

const COMPASS_HOURS = [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21] as const;
const LABELED_HOURS = [6, 9, 12, 15, 18, 21] as const;

interface CompassBadgeBank {
  readonly north: THREE.Texture;
  readonly east: THREE.Texture;
  readonly south: THREE.Texture;
  readonly west: THREE.Texture;
  readonly hours: Readonly<Record<number, THREE.Texture>>;
}

/**
 * WOW Feature #3 — 3D Architectural Solar Insolation Compass Ring:
 * Renders around the currently inspected plot (or Plot #4 when `sunCompassOpen` is active)
 * with rotating `С · В · Ю · З` cardinal markers, `06–21` solar hour ticks, and a golden
 * directional sun ray indicator locked to `sunHour` + `compassAzimuthDeg`.
 */
export function SunInsolationCompass3D() {
  const sunCompassOpen = useSceneStore((s) => s.sunCompassOpen);
  const selectedHouseId = useSceneStore((s) => s.selectedHouseId);
  const mode = useSceneStore((s) => s.mode);
  const season = useSceneStore((s) => s.season);

  const rootRef = useRef<THREE.Group>(null);
  const cardinalRingRef = useRef<THREE.Group>(null);
  const sunIndicatorRef = useRef<THREE.Group>(null);
  const sunOrbGroupRef = useRef<THREE.Group>(null);
  const revealProgressRef = useRef(0);

  const targetPlotCenter = useMemo<THREE.Vector3>(() => {
    if (selectedHouseId) {
      const plot = STREET_PLOTS.find((p) => p.houseId === selectedHouseId) ?? STREET_PLOTS[1]!;
      return new THREE.Vector3(plot.position[0], 0, plot.position[2]);
    }
    if (
      mode === 'CUSTOM_PLOT_BUILDER' ||
      mode === 'CUSTOM_PLOT_FLOORPLAN_F1' ||
      mode === 'CUSTOM_PLOT_FLOORPLAN_F2' ||
      mode === 'STREET_OVERVIEW'
    ) {
      // Plot #4 when sunCompassOpen is active without a selected showcase house
      const plot4 = STREET_PLOTS[3]!;
      return new THREE.Vector3(plot4.position[0], 0, plot4.position[2]);
    }
    const fallback = STREET_PLOTS[3]!;
    return new THREE.Vector3(fallback.position[0], 0, fallback.position[2]);
  }, [selectedHouseId, mode]);

  const [badges, setBadges] = useState<CompassBadgeBank | null>(null);
  useEffect(() => {
    const hoursMap: Record<number, THREE.Texture> = {};
    for (const h of LABELED_HOURS) {
      const label = `${String(h).padStart(2, '0')}:00`;
      hoursMap[h] = createCompassGlyphTexture(label, 'rgba(237, 169, 88, 0.55)', 128, false);
    }

    const bank: CompassBadgeBank = {
      north: createCompassGlyphTexture('С', '#E85D4A', 144, true),
      east: createCompassGlyphTexture('В', '#F2ECE1', 128, true),
      south: createCompassGlyphTexture('Ю', '#EDA958', 144, true),
      west: createCompassGlyphTexture('З', '#F2ECE1', 128, true),
      hours: hoursMap,
    };
    setBadges(bank);

    return () => {
      bank.north.dispose();
      bank.east.dispose();
      bank.south.dispose();
      bank.west.dispose();
      Object.values(bank.hours).forEach((t) => t.dispose());
    };
  }, []);

  const innerRingPoints = useMemo(() => buildCirclePoints(COMPASS_INNER_RADIUS_M, 0.065), []);
  const outerRingPoints = useMemo(() => buildCirclePoints(COMPASS_OUTER_RADIUS_M, 0.065), []);

  // Precompute 15° degree ticks around the compass bezel
  const degreeTickSegments = useMemo(() => {
    const segs: Array<
      readonly [readonly [number, number, number], readonly [number, number, number]]
    > = [];
    for (let deg = 0; deg < 360; deg += 15) {
      const rad = deg * DEG2RAD;
      const isMajor = deg % 45 === 0;
      const r0 = isMajor ? COMPASS_INNER_RADIUS_M - 0.22 : COMPASS_INNER_RADIUS_M;
      const r1 = COMPASS_OUTER_RADIUS_M;
      segs.push([
        [Math.sin(rad) * r0, 0.066, -Math.cos(rad) * r0],
        [Math.sin(rad) * r1, 0.066, -Math.cos(rad) * r1],
      ]);
    }
    return segs;
  }, []);

  // Precompute 06–21 hour ticks in local compass space (before compassAzimuthDeg rotation)
  const hourTicks = useMemo(() => {
    return COMPASS_HOURS.map((hour) => {
      const hourPhase = ((hour - 13.0) / 12.0) * Math.PI;
      const localAz = hourPhase * 0.88 + Math.PI * 0.18;
      const sinA = Math.sin(localAz);
      const cosA = -Math.cos(localAz);
      const isLabeled = (LABELED_HOURS as readonly number[]).includes(hour);
      const r0 = COMPASS_OUTER_RADIUS_M + 0.08;
      const r1 = isLabeled ? COMPASS_OUTER_RADIUS_M + 0.56 : COMPASS_OUTER_RADIUS_M + 0.32;
      return {
        hour,
        isLabeled,
        p0: [sinA * r0, 0.068, cosA * r0] as const,
        p1: [sinA * r1, 0.068, cosA * r1] as const,
        badgePos: [
          sinA * COMPASS_HOUR_RADIUS_M,
          0.22,
          cosA * COMPASS_HOUR_RADIUS_M,
        ] as const,
      };
    });
  }, []);

  // Solar trajectory arc across 06:00 -> 21:00 for the active season
  const solarArcPoints = useMemo(() => {
    const pts: Array<readonly [number, number, number]> = [];
    const steps = 40;
    for (let i = 0; i <= steps; i++) {
      const h = 6 + (15 * i) / steps;
      const { azimuthRad, elevationRad } = evaluateSolarAngles(season, h, 0);
      const clampedElev = Math.max(0.01, elevationRad);
      const rHoriz = COMPASS_OUTER_RADIUS_M * Math.cos(clampedElev * 0.55);
      const y = 0.08 + Math.sin(Math.max(0, elevationRad)) * 6.8;
      pts.push([Math.sin(azimuthRad) * rHoriz, y, -Math.cos(azimuthRad) * rHoriz]);
    }
    return pts;
  }, [season]);

  useFrame((_, delta) => {
    const root = rootRef.current;
    if (!root) return;

    const dt = Math.min(Math.max(delta, 0), 0.1);
    const state = useSceneStore.getState();

    const targetReveal = state.sunCompassOpen ? 1 : 0;
    const revObj = { value: revealProgressRef.current };
    damp(revObj, 'value', targetReveal, 0.24, dt);
    revealProgressRef.current = revObj.value;

    if (revealProgressRef.current < 0.008 && !state.sunCompassOpen) {
      root.visible = false;
      return;
    }

    root.visible = true;
    damp3(root.position, targetPlotCenter, 0.28, dt);
    const s = 0.92 + 0.08 * revealProgressRef.current;
    root.scale.set(s, 1, s);

    // Three.js +Y rotation rotates (0, 0, -1) -> (-sin(ry), 0, -cos(ry)), so ry = -azimuthRad maps (0,0,-1) -> (+sin(az), 0, -cos(az))!
    const compassRad = state.compassAzimuthDeg * DEG2RAD;
    if (cardinalRingRef.current) {
      damp(cardinalRingRef.current.rotation, 'y', -compassRad, 0.2, dt);
    }

    const { azimuthRad, elevationRad } = evaluateSolarAngles(
      state.season,
      state.sunHour,
      state.compassAzimuthDeg,
    );

    if (sunIndicatorRef.current) {
      damp(sunIndicatorRef.current.rotation, 'y', -azimuthRad, 0.18, dt);
    }

    if (sunOrbGroupRef.current) {
      const clampedElev = Math.max(0, elevationRad);
      const orbRadius = COMPASS_OUTER_RADIUS_M * Math.cos(clampedElev * 0.55);
      const orbY = 0.14 + Math.sin(clampedElev) * 6.8;
      sunOrbGroupRef.current.position.set(0, orbY, -orbRadius);
    }
  });

  return (
    <group
      ref={rootRef}
      position={[targetPlotCenter.x, 0, targetPlotCenter.z]}
      visible={sunCompassOpen}
      name="sun-insolation-compass-3d"
    >
      {/* =====================================================================
          1. ROTATING CARDINAL RING (С · В · Ю · З + 06–21 HOUR TICKS + SOLAR ARC)
         ===================================================================== */}
      <group ref={cardinalRingRef}>
        <Line
          points={innerRingPoints}
          color="#F2ECE1"
          lineWidth={1.3}
          dashed
          dashSize={0.35}
          gapSize={0.22}
          transparent
          opacity={0.46}
        />
        <Line
          points={outerRingPoints}
          color="#EDA958"
          lineWidth={2.0}
          transparent
          opacity={0.78}
        />

        {/* 15° compass bezel ticks */}
        {degreeTickSegments.map((seg, idx) => (
          <Line
            key={idx}
            points={seg}
            color={idx % 6 === 0 ? '#EDA958' : '#F2ECE1'}
            lineWidth={idx % 6 === 0 ? 2.0 : 1.0}
            transparent
            opacity={idx % 6 === 0 ? 0.85 : 0.35}
          />
        ))}

        {/* 06–21 Solar Hour Ticks & HiDPI Time Medallions */}
        {hourTicks.map((ht) => (
          <group key={ht.hour}>
            <Line
              points={[ht.p0, ht.p1]}
              color="#EDA958"
              lineWidth={ht.isLabeled ? 2.0 : 1.1}
              transparent
              opacity={ht.isLabeled ? 0.86 : 0.45}
            />
            {ht.isLabeled && badges?.hours[ht.hour] && (
              <sprite position={[ht.badgePos[0], ht.badgePos[1], ht.badgePos[2]]} scale={[0.92, 0.92, 1]} renderOrder={24}>
                <spriteMaterial
                  map={badges.hours[ht.hour]}
                  transparent
                  depthTest={false}
                  depthWrite={false}
                />
              </sprite>
            )}
          </group>
        ))}

        {/* Seasonal 3D Solar Trajectory Arc (06:00 -> 21:00) */}
        <Line
          points={solarArcPoints}
          color="#EDA958"
          lineWidth={1.5}
          dashed
          dashSize={0.36}
          gapSize={0.22}
          transparent
          opacity={0.55}
        />

        {/* Cardinal Cyrillic Medallions: С (0° -Z), В (90° +X), Ю (180° +Z), З (270° -X) */}
        {badges && (
          <>
            <sprite
              position={[0, 0.34, -(COMPASS_INNER_RADIUS_M - 0.85)]}
              scale={[1.15, 1.15, 1]}
              renderOrder={26}
            >
              <spriteMaterial map={badges.north} transparent depthTest={false} depthWrite={false} />
            </sprite>
            <sprite
              position={[COMPASS_INNER_RADIUS_M - 0.85, 0.34, 0]}
              scale={[1.02, 1.02, 1]}
              renderOrder={26}
            >
              <spriteMaterial map={badges.east} transparent depthTest={false} depthWrite={false} />
            </sprite>
            <sprite
              position={[0, 0.34, COMPASS_INNER_RADIUS_M - 0.85]}
              scale={[1.15, 1.15, 1]}
              renderOrder={26}
            >
              <spriteMaterial map={badges.south} transparent depthTest={false} depthWrite={false} />
            </sprite>
            <sprite
              position={[-(COMPASS_INNER_RADIUS_M - 0.85), 0.34, 0]}
              scale={[1.02, 1.02, 1]}
              renderOrder={26}
            >
              <spriteMaterial map={badges.west} transparent depthTest={false} depthWrite={false} />
            </sprite>
          </>
        )}
      </group>

      {/* =====================================================================
          2. GOLDEN DIRECTIONAL SUN RAY INDICATOR (sunHour + compassAzimuthDeg)
         ===================================================================== */}
      <group ref={sunIndicatorRef}>
        {/* Ground directional sun ray shaft from outer ring inward toward plot facades */}
        <Line
          points={[
            [0, 0.075, -COMPASS_OUTER_RADIUS_M],
            [0, 0.075, -4.6],
          ]}
          color="#FFD28E"
          lineWidth={3.0}
          transparent
          opacity={0.95}
        />

        {/* Parallel flanking insolation rays illustrating facade sunlight incidence */}
        <Line
          points={[
            [-1.45, 0.072, -(COMPASS_OUTER_RADIUS_M - 0.15)],
            [-1.45, 0.072, -5.4],
          ]}
          color="#EDA958"
          lineWidth={1.3}
          dashed
          dashSize={0.34}
          gapSize={0.22}
          transparent
          opacity={0.58}
        />
        <Line
          points={[
            [1.45, 0.072, -(COMPASS_OUTER_RADIUS_M - 0.15)],
            [1.45, 0.072, -5.4],
          ]}
          color="#EDA958"
          lineWidth={1.3}
          dashed
          dashSize={0.34}
          gapSize={0.22}
          transparent
          opacity={0.58}
        />

        {/* Arrowhead pointing from sun toward house center */}
        <mesh rotation={[Math.PI / 2, 0, 0]} position={[0, 0.078, -4.45]} renderOrder={20}>
          <coneGeometry args={[0.24, 0.56, 3]} />
          <meshBasicMaterial color="#FFD28E" transparent opacity={0.95} />
        </mesh>

        {/* Ground solar azimuth marker ring on compass bezel */}
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.076, -COMPASS_OUTER_RADIUS_M]}>
          <ringGeometry args={[0.2, 0.32, 24]} />
          <meshBasicMaterial color="#FFD28E" side={THREE.DoubleSide} />
        </mesh>

        {/* Elevated 3D Glowing Sun Orb riding along the seasonal solar altitude curve */}
        <group ref={sunOrbGroupRef} position={[0, 1.8, -COMPASS_OUTER_RADIUS_M]}>
          <mesh renderOrder={27}>
            <sphereGeometry args={[0.26, 20, 20]} />
            <meshStandardMaterial
              color="#FFF0D4"
              emissive="#EDA958"
              emissiveIntensity={2.8}
              toneMapped={false}
            />
          </mesh>
          {/* Plumb drop line from 3D sun orb to compass ring */}
          <Line
            points={[
              [0, 0, 0],
              [0, -6.5, 0],
            ]}
            color="#EDA958"
            lineWidth={1.0}
            dashed
            dashSize={0.2}
            gapSize={0.2}
            transparent
            opacity={0.36}
          />
        </group>
      </group>
    </group>
  );
}
