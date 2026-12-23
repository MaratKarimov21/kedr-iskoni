import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(rootDir, 'src'),
    },
  },
  server: {
    port: 5173,
    host: true,
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 1200,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes('node_modules')) return undefined;
          if (id.includes('/node_modules/three/')) {
            return 'three';
          }
          if (
            id.includes('/node_modules/@react-three/') ||
            id.includes('/node_modules/postprocessing/') ||
            id.includes('/node_modules/n8ao/') ||
            id.includes('/node_modules/camera-controls/') ||
            id.includes('/node_modules/maath/') ||
            id.includes('/node_modules/three-stdlib/') ||
            id.includes('/node_modules/troika-')
          ) {
            return 'r3f-ecosystem';
          }
          if (
            id.includes('/node_modules/react/') ||
            id.includes('/node_modules/react-dom/') ||
            id.includes('/node_modules/scheduler/') ||
            id.includes('/node_modules/motion/') ||
            id.includes('/node_modules/motion-dom/') ||
            id.includes('/node_modules/motion-utils/') ||
            id.includes('/node_modules/framer-motion/') ||
            id.includes('/node_modules/lucide-react/') ||
            id.includes('/node_modules/zustand/') ||
            id.includes('/node_modules/zod/')
          ) {
            return 'ui-vendor';
          }
          return undefined;
        },
      },
    },
  },
  test: {
    environment: 'node',
    globals: true,
    include: ['tests/**/*.{test,spec}.{ts,tsx}', 'src/**/*.{test,spec}.{ts,tsx}'],
  },
});
