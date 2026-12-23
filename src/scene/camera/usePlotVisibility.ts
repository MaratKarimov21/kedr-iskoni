import type { CameraControlsImpl } from '@react-three/drei';
import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import { Vector3, type Group } from 'three';
import type { PlotDescriptor } from '../../contracts';
import { useSceneStore } from '../../store';

/** When orbiting one plot, omit the neighbouring building before it crosses
 * the lens. With a portrait projection the orbit can pass through its roof. */
export function usePlotVisibility(plot: PlotDescriptor) {
  const group = useRef<Group>(null);
  const pivot = useMemo(() => new Vector3(), []);
  useFrame(({ controls, camera }) => {
    if (!group.current || !controls) return;
    const { mode, selectedHouseId } = useSceneStore.getState();
    const focused = mode === 'HOUSE_EXTERIOR' ? selectedHouseId :
      mode === 'CUSTOM_PLOT_BUILDER' ? 'custom' : null;
    if (!focused || focused === plot.houseId) {
      group.current.visible = true;
      return;
    }
    (controls as CameraControlsImpl).getTarget(pivot, false);
    const dx = plot.position[0] - pivot.x;
    const dz = plot.position[2] - pivot.z;
    const cx = camera.position.x - pivot.x;
    const cz = camera.position.z - pivot.z;
    const distance = Math.hypot(dx, dz);
    const along = (dx * cx + dz * cz) / Math.max(0.01, Math.hypot(cx, cz));
    group.current.visible = distance < 12 || along < distance * 0.62;
  });
  return group;
}
