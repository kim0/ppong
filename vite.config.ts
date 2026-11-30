import tailwindcss from '@tailwindcss/vite';
import fs from 'node:fs';
import path from 'node:path';
import {defineConfig} from 'vite';

const rootDir = import.meta.dirname;
const VIRTUAL_WGSL_ID = 'virtual:wgsl-shaders';
const RESOLVED_VIRTUAL_WGSL_ID = `\0${VIRTUAL_WGSL_ID}`;

const WGSL_MANIFEST = [
  ['common', 'common.wgsl'],
  ['injectForces', 'inject_forces.wgsl'],
  ['advectVelocity', 'advect_velocity.wgsl'],
  ['vorticityCurl', 'vorticity_curl.wgsl'],
  ['vorticityForce', 'vorticity_force.wgsl'],
  ['divergence', 'divergence.wgsl'],
  ['jacobiPressure', 'jacobi_pressure.wgsl'],
  ['gradientSubtract', 'gradient_subtract.wgsl'],
  ['advectDye', 'advect_dye.wgsl'],
  ['advectParticles', 'advect_particles.wgsl'],
  ['sampleProbes', 'sample_probes.wgsl'],
  ['renderFluid', 'render_fluid.wgsl'],
  ['renderParticles', 'render_particles.wgsl'],
] as const;

export default defineConfig(({command}) => {
  const labBridgeEnabled = command === 'serve' || process.env.VITE_LAB_BRIDGE === '1';
  return {
    define: {
      __PLASMA_LAB_BRIDGE__: JSON.stringify(labBridgeEnabled),
    },
    plugins: [
      tailwindcss(),
      {
        name: 'bundle-wgsl-shaders',
        resolveId(id: string): string | undefined {
          if (id === VIRTUAL_WGSL_ID) return RESOLVED_VIRTUAL_WGSL_ID;
          return undefined;
        },
        load(id: string): string | undefined {
          if (id !== RESOLVED_VIRTUAL_WGSL_ID) return undefined;
          const shaderDir = path.resolve(rootDir, 'src/gpu/shaders');
          const entries: Record<string, string> = {};
          for (const [key, file] of WGSL_MANIFEST) {
            const fullPath = path.join(shaderDir, file);
            this.addWatchFile(fullPath);
            entries[key] = fs.readFileSync(fullPath, 'utf8');
          }
          return `export const WGSL_SHADERS = ${JSON.stringify(entries)};\n`;
        },
      },
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(rootDir, 'dist');
          const srcAssets = path.resolve(rootDir, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    assetsInclude: ['**/*.wgsl'],
    build: {
      target: 'esnext',
      sourcemap: false,
      modulePreload: {polyfill: false},
      rollupOptions: {
        output: {
          manualChunks(id: string): string | undefined {
            if (id.includes('/src/gpu/')) return 'gpu-fluid';
            if (id.includes('/src/audio/')) return 'audio-synth';
            if (id.includes('/src/game/')) return 'game-core';
            return undefined;
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(rootDir, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
