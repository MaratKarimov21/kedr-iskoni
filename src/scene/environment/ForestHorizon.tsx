import { useFrame } from '@react-three/fiber';
import { useMemo, useRef } from 'react';
import * as THREE from 'three';
import { GlobalSeasonalUniforms } from '../../engine/materials';

// Two distant wooded ridges close the hard edge of the ground plane. They
// share one static mesh and stay outside the normal camera orbit and shadow map.
function buildRidges() {
  const vertices: number[] = [];
  const colors: number[] = [];
  const indices: number[] = [];
  function point(angle: number, radius: number, y: number, shade: number) {
    colors.push(shade, shade, shade);
    return vertices.push(Math.cos(angle) * radius, y, Math.sin(angle) * radius) / 3 - 1;
  }
  let seed = 1342;
  const rand = () => (seed = Math.imul(48271, seed) >>> 0) / 4294967296;
  for (const layer of [0, 1]) {
    const radius = 98 + layer * 64;
    const steps = 280 + layer * 120;
    const height = (a: number) => 4 + layer * 4 + Math.sin(a * 5 + layer) * 2.8
      + Math.cos(a * 8.0 + layer * 4) * 1.8 + Math.sin(a * 17 - layer) * 0.9;
    for (let i = 0; i <= steps; i++) {
      const angle = 2 * Math.PI * i / steps;
      const base = point(angle, radius - 19, -1.5, 0.86);
      point(angle, radius, height(angle), 0.68);
      point(angle, radius + 24, -2, 0.32);
      if (i) {
        for (const v of [base, base + 1]) indices.push(v - 3, v - 2, v, v, v - 2, v + 1);
      }
    }
    for (let i = 0; i < steps * 2; i++) {
      const a = (i + rand()) * Math.PI / steps;
      const r = radius - rand() * 13;
      const h = height(a) * (1 - (radius - r) / 19) - 1.6;
      const size = 3.5 + rand() * 5.2;
      const shade = 0.14 + 0.37 * rand();
      for (let tier = 0; tier < 3; tier++) {
        const y = h + size * tier * 0.22;
        const w = size * (0.19 - tier * 0.045);
        const top = point(a, r, y + size * 0.56, shade * 1.22);
        point(a - w / r, r, y, shade);
        point(a, r - w, y, shade * 0.76);
        point(a + w / r, r, y, shade);
        indices.push(top, top + 1, top + 2, top, top + 2, top + 3);
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

const summer = new THREE.Color('#445C4B');
const winter = new THREE.Color('#CFDBEC');

export function ForestHorizon() {
  const geometry = useMemo(buildRidges, []);
  const material = useRef<THREE.MeshLambertMaterial>(null);
  useFrame(() => {
    material.current?.color.lerpColors(summer, winter, GlobalSeasonalUniforms.uSnowAmount.value);
  });
  return (
    <mesh geometry={geometry}>
      <meshLambertMaterial ref={material} vertexColors side={THREE.DoubleSide} />
    </mesh>
  );
}
