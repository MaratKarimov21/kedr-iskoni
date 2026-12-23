import { Line } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import type { ThreeEvent } from '@react-three/fiber';
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type {
  FloorLevel,
  FloorSpec,
  HouseBlueprint,
  PovPortalSpec,
  RoomSpec,
  Vec2,
} from '../../contracts';
import { polygonAreaXZ } from '../../domain/blueprints';
import { playDraftingTickSound, playWoodClickSound } from '../../engine/audio';
import { useSceneStore } from '../../store';

export interface FloorplanOverlayProps {
  readonly blueprint: HouseBlueprint;
  readonly activeFloor: FloorLevel;
  readonly active: boolean;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * Renders a crisp HiDPI editorial dark-glass Cyrillic room label texture (`anisotropy = 4`)
 * with zero external `.woff` network dependencies — guaranteed sharp Cyrillic on frame 1.
 */
function createRoomLabelTexture(
  nameRu: string,
  areaLabelRu: string,
  isHovered: boolean,
  isExterior: boolean,
): THREE.Texture {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 176;
    const ctx = canvas.getContext('2d');

    if (ctx) {
      ctx.clearRect(0, 0, 512, 176);

      // Smoked obsidian dark-glass card with warm highlight on hover
      const grad = ctx.createLinearGradient(0, 12, 0, 164);
      if (isHovered) {
        grad.addColorStop(0, 'rgba(28, 36, 44, 0.96)');
        grad.addColorStop(1, 'rgba(14, 19, 24, 0.96)');
      } else {
        grad.addColorStop(0, 'rgba(18, 24, 30, 0.88)');
        grad.addColorStop(1, 'rgba(10, 14, 18, 0.90)');
      }

      drawRoundedRect(ctx, 14, 14, 484, 148, 18);
      ctx.fillStyle = grad;
      ctx.fill();

      // Editorial border
      ctx.lineWidth = isHovered ? 4.5 : 2.5;
      ctx.strokeStyle = isHovered
        ? 'rgba(237, 169, 88, 0.96)'
        : isExterior
          ? 'rgba(242, 236, 225, 0.28)'
          : 'rgba(237, 169, 88, 0.44)';
      ctx.stroke();

      // Architectural corner drafting accents
      ctx.strokeStyle = '#EDA958';
      ctx.lineWidth = 3.5;
      const tick = 16;
      ctx.beginPath();
      ctx.moveTo(26, 26 + tick);
      ctx.lineTo(26, 26);
      ctx.lineTo(26 + tick, 26);
      ctx.moveTo(486 - tick, 26);
      ctx.lineTo(486, 26);
      ctx.lineTo(486, 26 + tick);
      ctx.stroke();

      // Room Cyrillic title
      ctx.fillStyle = '#F2ECE1';
      const titleFontPx = nameRu.length > 13 ? 40 : 47;
      ctx.font = `600 ${titleFontPx}px "Golos Text", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(nameRu, 256, 66, 446);

      // Tabular architectural area metric
      ctx.fillStyle = isHovered ? '#FFD28E' : '#EDA958';
      ctx.font =
        '600 31px "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Monaco, monospace';
      ctx.fillText(areaLabelRu, 256, 120, 446);

      const tex = new THREE.CanvasTexture(canvas);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.anisotropy = 4;
      tex.needsUpdate = true;
      return tex;
    }
  }

  const fallback = new THREE.DataTexture(
    new Uint8Array([18, 24, 30, 230]),
    1,
    1,
    THREE.RGBAFormat,
  );
  fallback.needsUpdate = true;
  return fallback;
}

/** Creates a crisp HiDPI POV portal caption badge (`👁 Второй свет`). */
function createPovBadgeTexture(labelRu: string, isHovered: boolean, compact: boolean): THREE.Texture {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 128;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      if (compact) {
        canvas.width = 128;
        ctx.beginPath();
        ctx.arc(64, 64, 59, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(17, 26, 34, 0.9)';
        ctx.fill();
        ctx.lineWidth = 5;
        ctx.strokeStyle = '#F2CAA2';
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(20, 64);
        ctx.quadraticCurveTo(64, 10, 108, 64);
        ctx.quadraticCurveTo(64, 118, 20, 64);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(64, 64, 14, 0, Math.PI * 2);
        ctx.fillStyle = '#F2CAA2';
        ctx.fill();
        const badge = new THREE.CanvasTexture(canvas);
        badge.colorSpace = THREE.SRGBColorSpace;
        return badge;
      }
      ctx.clearRect(0, 0, 512, 128);

      drawRoundedRect(ctx, 12, 16, 488, 96, 48);
      ctx.fillStyle = isHovered ? 'rgba(237, 169, 88, 0.96)' : 'rgba(15, 21, 27, 0.92)';
      ctx.fill();

      ctx.lineWidth = 3.5;
      ctx.strokeStyle = '#EDA958';
      ctx.stroke();

      // Minimalist eye icon on left
      const eyeX = 66;
      const eyeY = 64;
      ctx.strokeStyle = isHovered ? '#0B1014' : '#EDA958';
      ctx.lineWidth = 3.6;
      ctx.beginPath();
      ctx.moveTo(eyeX - 22, eyeY);
      ctx.quadraticCurveTo(eyeX, eyeY - 17, eyeX + 22, eyeY);
      ctx.quadraticCurveTo(eyeX, eyeY + 17, eyeX - 22, eyeY);
      ctx.stroke();

      ctx.fillStyle = isHovered ? '#0B1014' : '#EDA958';
      ctx.beginPath();
      ctx.arc(eyeX, eyeY, 6.5, 0, Math.PI * 2);
      ctx.fill();

      // Portal Cyrillic title
      ctx.fillStyle = isHovered ? '#0B1014' : '#F2ECE1';
      ctx.font =
        '600 31px "Golos Text", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(labelRu, 108, 65);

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

/** StrictMode-safe interactive room hit-polygon + floating HiDPI Cyrillic room badge. */
function InteractiveRoomZone({
  houseId,
  floorSpec,
  room,
  deckElevationY,
}: {
  readonly houseId: string;
  readonly floorSpec: FloorSpec;
  readonly room: RoomSpec;
  readonly deckElevationY: number;
}) {
  const compact = useThree((s) => s.size.width < 768);
  const hoveredRoomId = useSceneStore((s) =>
    s.hoveredRoom?.houseId === houseId ? s.hoveredRoom.roomId : null,
  );
  const setHoveredRoom = useSceneStore((s) => s.setHoveredRoom);

  const isHovered = hoveredRoomId === room.id;

  const rawArea = room.displayAreaM2 ?? room.declaredAreaM2;
  const effectiveArea =
    rawArea > 0 ? rawArea : Math.max(0.1, Math.round(polygonAreaXZ(room.polygon) * 10) / 10);
  const areaLabelRu =
    room.kind === 'second_light' && rawArea <= 0
      ? `АТРИУМ · ${effectiveArea.toFixed(1)} м²`
      : `${effectiveArea.toFixed(1)} м²`;

  const [labelTexture, setLabelTexture] = useState<THREE.Texture | null>(null);
  useEffect(() => {
    if (compact) return;
    const tex = createRoomLabelTexture(
      room.nameRu,
      areaLabelRu,
      isHovered,
      Boolean(room.isExterior),
    );
    setLabelTexture(tex);
    return () => {
      tex.dispose();
    };
  }, [room.nameRu, areaLabelRu, isHovered, room.isExterior, compact]);

  const [hitGeometry, setHitGeometry] = useState<THREE.ShapeGeometry | null>(null);
  useEffect(() => {
    if (room.polygon.length < 3) {
      setHitGeometry(null);
      return;
    }
    const shape = new THREE.Shape();
    const first = room.polygon[0]!;
    // Shape in (x, -z) rotated by -PI/2 around +X maps exactly to (x, 0, z) in house-local space!
    shape.moveTo(first[0], -first[1]);
    for (let i = 1; i < room.polygon.length; i++) {
      const pt = room.polygon[i]!;
      shape.lineTo(pt[0], -pt[1]);
    }
    shape.closePath();

    const geo = new THREE.ShapeGeometry(shape);
    setHitGeometry(geo);
    return () => {
      geo.dispose();
    };
  }, [room.polygon]);

  const outlinePoints = useMemo<ReadonlyArray<readonly [number, number, number]>>(() => {
    if (room.polygon.length < 3) return [];
    const y = deckElevationY + 0.036;
    const pts: Array<readonly [number, number, number]> = room.polygon.map(([x, z]) => [x, y, z]);
    pts.push([room.polygon[0]![0], y, room.polygon[0]![1]]);
    return pts;
  }, [room.polygon, deckElevationY]);

  const handlePointerOver = (e: ThreeEvent<PointerEvent | MouseEvent>) => {
    e.stopPropagation();
    if (useSceneStore.getState().hoveredRoom?.roomId !== room.id) {
      playDraftingTickSound();
    }
    setHoveredRoom({
      houseId,
      roomId: room.id,
      nameRu: room.nameRu,
      areaM2: Number(effectiveArea.toFixed(2)),
      floor: floorSpec.level,
    });
    if (!compact && typeof document !== 'undefined') {
      document.body.style.cursor = 'pointer';
    }
  };

  const handlePointerOut = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    const cur = useSceneStore.getState().hoveredRoom;
    if (cur && cur.houseId === houseId && cur.roomId === room.id) {
      setHoveredRoom(null);
    }
    if (typeof document !== 'undefined') {
      document.body.style.cursor = '';
    }
  };

  const labelY = deckElevationY + (room.isExterior ? 0.85 : 1.18);
  const badgeScale: readonly [number, number, number] = isHovered
    ? [2.12, 0.73, 1]
    : [1.94, 0.67, 1];

  return (
    <group name={`room-overlay-${room.id}`}>
      {/* Interactive translucent floor hit-polygon */}
      {hitGeometry && (
        <mesh
          geometry={hitGeometry}
          rotation={[-Math.PI / 2, 0, 0]}
          position={[0, deckElevationY + 0.03, 0]}
          renderOrder={18}
          onPointerOver={compact ? undefined : handlePointerOver}
          onPointerOut={compact ? undefined : handlePointerOut}
          onClick={compact ? (event) => {
            if (event.delta <= 5) handlePointerOver(event);
          } : undefined}
        >
          <meshBasicMaterial
            color="#EDA958"
            transparent
            opacity={isHovered ? 0.22 : 0.015}
            depthWrite={false}
            side={THREE.DoubleSide}
          />
        </mesh>
      )}

      {/* Crisp amber room outline when hovered */}
      {isHovered && outlinePoints.length >= 4 && (
        <Line
          points={outlinePoints}
          color="#EDA958"
          lineWidth={2.2}
          transparent
          opacity={0.9}
        />
      )}

      {/* Floating HiDPI CanvasTexture Cyrillic room label badge */}
      {!compact && labelTexture && (
        <sprite
          position={[room.labelPosition[0], labelY, room.labelPosition[1]]}
          scale={badgeScale}
          renderOrder={25}
        >
          <spriteMaterial
            map={labelTexture}
            transparent
            depthTest={false}
            depthWrite={false}
          />
        </sprite>
      )}
    </group>
  );
}

/** Pulsing clickable eye-level POV portal architectural pin & medallion. */
function PovPortalMedallion({
  portal,
  floorElevationY,
  phaseOffset,
}: {
  readonly portal: PovPortalSpec;
  readonly floorElevationY: number;
  readonly phaseOffset: number;
}) {
  const compact = useThree((s) => s.size.width < 768);
  const enterPovPortal = useSceneStore((s) => s.enterPovPortal);
  const [hovered, setHovered] = useState(false);
  const [badgeTexture, setBadgeTexture] = useState<THREE.Texture | null>(null);

  const pulseRingRef = useRef<THREE.Mesh>(null);
  const orbRef = useRef<THREE.Mesh>(null);

  useEffect(() => {
    const tex = createPovBadgeTexture(portal.labelRu, hovered, compact);
    setBadgeTexture(tex);
    return () => {
      tex.dispose();
    };
  }, [portal.labelRu, hovered, compact]);

  useFrame(({ clock }) => {
    const t = clock.getElapsedTime() * 2.4 + phaseOffset;
    if (pulseRingRef.current) {
      const s = hovered ? 1.32 : 1.0 + 0.22 * (Math.sin(t) * 0.5 + 0.5);
      pulseRingRef.current.scale.set(s, s, 1);
      const mat = pulseRingRef.current.material as THREE.MeshBasicMaterial;
      mat.opacity = hovered ? 0.85 : 0.62 - 0.26 * (Math.sin(t) * 0.5 + 0.5);
    }
    if (orbRef.current) {
      orbRef.current.position.y = 0.72 + Math.sin(t * 0.85) * 0.04;
    }
  });

  const handlePointerOver = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    setHovered(true);
    playDraftingTickSound();
    if (typeof document !== 'undefined') {
      document.body.style.cursor = 'pointer';
    }
  };

  const handlePointerOut = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    setHovered(false);
    if (typeof document !== 'undefined') {
      document.body.style.cursor = '';
    }
  };

  const handleClick = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation();
    if (typeof document !== 'undefined') {
      document.body.style.cursor = '';
    }
    if (e.delta > 5) return;
    playWoodClickSound();
    enterPovPortal(portal.id, portal.floor);
  };

  // Gaze direction indicator tick on floor showing where the POV portal looks
  const gazeAngle = Math.atan2(
    portal.lookAt[0] - portal.cameraPos[0],
    portal.lookAt[2] - portal.cameraPos[2],
  );

  return (
    <group
      position={[portal.cameraPos[0], floorElevationY + 0.04, portal.cameraPos[2]]}
      name={`pov-portal-medallion-${portal.id}`}
    >
      {/* Invisible generous hit cylinder for effortless clicking */}
      <mesh
        position={[0, 0.45, 0]}
        onPointerOver={handlePointerOver}
        onPointerOut={handlePointerOut}
        onClick={handleClick}
      >
        <cylinderGeometry args={[0.48, 0.48, 1.05, 12]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>

      {/* Core floor anchor ring */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} renderOrder={22}>
        <ringGeometry args={[0.16, 0.24, 28]} />
        <meshBasicMaterial color="#EDA958" side={THREE.DoubleSide} transparent opacity={0.92} />
      </mesh>

      {/* Breathing outer radar ring */}
      <mesh ref={pulseRingRef} rotation={[-Math.PI / 2, 0, 0]} renderOrder={22}>
        <ringGeometry args={[0.28, 0.34, 28]} />
        <meshBasicMaterial color="#EDA958" side={THREE.DoubleSide} transparent opacity={0.55} />
      </mesh>

      {/* Directional view cone pointer on floor */}
      <group rotation={[0, gazeAngle, 0]}>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.005, 0.38]} renderOrder={22}>
          <coneGeometry args={[0.11, 0.22, 3]} />
          <meshBasicMaterial color="#FFD28E" transparent opacity={0.85} />
        </mesh>
      </group>

      {/* Delicate architectural pin stem */}
      <mesh position={[0, 0.36, 0]} renderOrder={23}>
        <cylinderGeometry args={[0.014, 0.014, 0.72, 8]} />
        <meshBasicMaterial color="#EDA958" transparent opacity={0.82} />
      </mesh>

      {/* Floating glowing amber medallion jewel */}
      <mesh
        ref={orbRef}
        position={[0, 0.72, 0]}
        scale={hovered ? 1.24 : 1.0}
        renderOrder={26}
        onPointerOver={handlePointerOver}
        onPointerOut={handlePointerOut}
        onClick={handleClick}
      >
        <octahedronGeometry args={[0.12, 0]} />
        <meshStandardMaterial
          color="#FFE3B8"
          emissive="#EDA958"
          emissiveIntensity={hovered ? 3.1 : 2.1}
          toneMapped={false}
        />
      </mesh>

      {/* Floating Cyrillic POV portal caption pill */}
      {badgeTexture && (
        <sprite
          position={[0, 1.06, 0]}
          scale={compact ? [1.1, 1.1, 1] : hovered ? [1.96, 0.49, 1] : [1.76, 0.44, 1]}
          renderOrder={28}
          onPointerOver={handlePointerOver}
          onPointerOut={handlePointerOut}
          onClick={handleClick}
        >
          <spriteMaterial
            map={badgeTexture}
            transparent
            depthTest={false}
            depthWrite={false}
          />
        </sprite>
      )}
    </group>
  );
}

function resolveRoomDeckElevation(
  room: RoomSpec,
  floorSpec: FloorSpec,
  blueprint: HouseBlueprint,
): number {
  if (!room.isExterior || floorSpec.level !== 1) {
    return floorSpec.elevationY;
  }
  const [lx, lz] = room.labelPosition;
  for (const tf of blueprint.foundation.terraceFootprints) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const [px, pz] of tf.polygon) {
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (pz < minZ) minZ = pz;
      if (pz > maxZ) maxZ = pz;
    }
    if (lx >= minX - 0.1 && lx <= maxX + 0.1 && lz >= minZ - 0.1 && lz <= maxZ + 0.1) {
      return tf.deckElevationY;
    }
  }
  return floorSpec.elevationY;
}

function isExteriorTerracePortal(portal: PovPortalSpec, mainFootprint: readonly Vec2[]): boolean {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of mainFootprint) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  const [cx, , cz] = portal.cameraPos;
  return cx < minX - 0.05 || cx > maxX + 0.05 || cz < minZ - 0.05 || cz > maxZ + 0.05;
}

/**
 * Interactive 3D Dollhouse floorplan overlay rendering:
 * 1. Crisp HiDPI `CanvasTexture` Cyrillic room labels (`nameRu` + `areaM2`) at `renderOrder = 25`,
 * 2. Warm `#EDA958` translucent room hit-polygons updating `setHoveredRoom`,
 * 3. Glowing clickable eye-level POV portal medallions calling `enterPovPortal`.
 */
export function FloorplanOverlay({ blueprint, activeFloor, active }: FloorplanOverlayProps) {
  useEffect(() => {
    if (!active) {
      const cur = useSceneStore.getState().hoveredRoom;
      if (cur && cur.houseId === blueprint.id) {
        useSceneStore.getState().setHoveredRoom(null);
      }
    }
    return () => {
      const cur = useSceneStore.getState().hoveredRoom;
      if (cur && cur.houseId === blueprint.id) {
        useSceneStore.getState().setHoveredRoom(null);
      }
    };
  }, [active, blueprint.id]);

  if (!active) {
    return null;
  }

  const floorSpec =
    blueprint.floors.find((f) => f.level === activeFloor) ?? blueprint.floors[0];
  if (!floorSpec) {
    return null;
  }

  const floor1ElevationY =
    blueprint.floors.find((f) => f.level === 1)?.elevationY ??
    blueprint.foundation.heightAboveGround;

  const visiblePortals = blueprint.povPortals.filter(
    (portal) =>
      portal.floor === floorSpec.level ||
      (floorSpec.level === 2 &&
        portal.floor === 1 &&
        isExteriorTerracePortal(portal, blueprint.foundation.mainFootprint)),
  );

  return (
    <group name={`floorplan-overlay-${blueprint.id}-f${floorSpec.level}`}>
      {floorSpec.rooms.map((room) => (
        <InteractiveRoomZone
          key={room.id}
          houseId={blueprint.id}
          floorSpec={floorSpec}
          room={room}
          deckElevationY={resolveRoomDeckElevation(room, floorSpec, blueprint)}
        />
      ))}

      {visiblePortals.map((portal, idx) => {
        const portalFloorElev =
          portal.floor === 2 ? floorSpec.elevationY : floor1ElevationY;
        return (
          <PovPortalMedallion
            key={portal.id}
            portal={portal}
            floorElevationY={portalFloorElev}
            phaseOffset={idx * 1.4}
          />
        );
      })}
    </group>
  );
}
