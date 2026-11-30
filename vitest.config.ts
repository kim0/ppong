import fs from 'node:fs';
import path from 'node:path';
import {defineConfig} from 'vitest/config';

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

export default defineConfig({
  plugins: [
    {
      name: 'vitest-wgsl-shaders',
      resolveId(id: string): string | undefined {
        if (id === VIRTUAL_WGSL_ID) return RESOLVED_VIRTUAL_WGSL_ID;
        return undefined;
      },
      load(id: string): string | undefined {
        if (id !== RESOLVED_VIRTUAL_WGSL_ID) return undefined;
        const shaderDir = path.resolve(import.meta.dirname, 'src/gpu/shaders');
        const entries: Record<string, string> = {};

        for (const [key, file] of WGSL_MANIFEST) {
          entries[key] = fs.readFileSync(path.join(shaderDir, file), 'utf8');
        }

        return `export const WGSL_SHADERS = ${JSON.stringify(entries)};\n`;
      },
    },
  ],
  test: {
    include: ['tests/unit/**/*.spec.ts'],
  },
});
