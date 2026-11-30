import {describe, expect, it, vi} from 'vitest';

vi.mock('virtual:wgsl-shaders', () => ({WGSL_SHADERS: {}}));

import {defaultSimConfig} from '../../src/config';
import {PerfTracker} from '../../src/debug/PerfTracker';
import {FluidRenderer} from '../../src/gpu/FluidRenderer';

describe('Performance guardrail and non-destructive quality downgrade', () => {
  it('does not trigger a downgrade on a healthy 60 Hz desktop WebGPU feed', () => {
    const perf = new PerfTracker();
    const cfg = defaultSimConfig(false);

    let patch = null;
    for (let i = 0; i < 200; i++) {
      perf.record(16.67, 1.4, {});
      patch = perf.evaluateGuardrail(cfg, 'webgpu', false);
      if (patch) break;
    }

    expect(patch).toBeNull();
  });

  it('recommends a step-down when sustained frame times exceed the 60 Hz budget', () => {
    const perf = new PerfTracker();
    const cfg = defaultSimConfig(false);

    let patch = null;
    for (let i = 0; i < 160; i++) {
      perf.record(24.0, 4.0, {});
      patch = perf.evaluateGuardrail(cfg, 'webgpu', false);
      if (patch) break;
    }

    expect(patch).toEqual({jacobiIters: 20, particles: 2048});
  });

  it('preserves velocity, dye, and pressure buffers when lowering particles/jacobiIters', () => {
    const prevUsage = (globalThis as {GPUBufferUsage?: unknown}).GPUBufferUsage;
    (globalThis as {GPUBufferUsage?: unknown}).GPUBufferUsage = {
      STORAGE: 0x80,
      COPY_DST: 0x08,
      COPY_SRC: 0x04,
    };
    try {
    const makeBuf = (label: string) => ({
      label,
      destroyed: false,
      destroy() {
        this.destroyed = true;
      },
    });

    const velA = makeBuf('velA');
    const velB = makeBuf('velB');
    const dyeA = makeBuf('dyeA');
    const dyeB = makeBuf('dyeB');
    const pressureA = makeBuf('pressureA');
    const pressureB = makeBuf('pressureB');
    const divergenceBuf = makeBuf('divergence');
    const curlBuf = makeBuf('curl');
    const particlesBuf = makeBuf('particles');

    const fakeRenderer = Object.create(FluidRenderer.prototype) as Record<string, unknown>;
    fakeRenderer.config = defaultSimConfig(false);
    fakeRenderer.velA = velA;
    fakeRenderer.velB = velB;
    fakeRenderer.dyeA = dyeA;
    fakeRenderer.dyeB = dyeB;
    fakeRenderer.pressureA = pressureA;
    fakeRenderer.pressureB = pressureB;
    fakeRenderer.divergenceBuf = divergenceBuf;
    fakeRenderer.curlBuf = curlBuf;
    fakeRenderer.particlesBuf = particlesBuf;
    fakeRenderer.uniformBuf = makeBuf('SimUniforms');
    fakeRenderer.emittersBuf = makeBuf('Emitters');
    fakeRenderer.splatsBuf = makeBuf('Splats');
    fakeRenderer.probesBuf = makeBuf('Probes');
    fakeRenderer.probeStaging = [makeBuf('ProbeStaging0'), makeBuf('ProbeStaging1')];
    fakeRenderer.device = {
      createBuffer: ({label}: {label: string}) => makeBuf(label),
    };
    fakeRenderer.rebuildBindGroups = vi.fn();

    (fakeRenderer as unknown as FluidRenderer).updateConfig({jacobiIters: 20, particles: 2048});

    expect(velA.destroyed).toBe(false);
    expect(velB.destroyed).toBe(false);
    expect(dyeA.destroyed).toBe(false);
    expect(dyeB.destroyed).toBe(false);
    expect(pressureA.destroyed).toBe(false);
    expect(pressureB.destroyed).toBe(false);
    expect(divergenceBuf.destroyed).toBe(false);
    expect(curlBuf.destroyed).toBe(false);
    expect(fakeRenderer.velA).toBe(velA);
    expect(fakeRenderer.dyeA).toBe(dyeA);
    expect(particlesBuf.destroyed).toBe(true);
    expect(fakeRenderer.rebuildBindGroups).toHaveBeenCalledTimes(1);
    } finally {
      if (prevUsage === undefined) {
        delete (globalThis as {GPUBufferUsage?: unknown}).GPUBufferUsage;
      } else {
        (globalThis as {GPUBufferUsage?: unknown}).GPUBufferUsage = prevUsage;
      }
    }
  });
});
