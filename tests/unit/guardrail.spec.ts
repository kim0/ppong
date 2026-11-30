import {describe, expect, it, vi} from 'vitest';
import {defaultSimConfig} from '../../src/config';
import {PerfTracker} from '../../src/debug/PerfTracker';
import {FluidRenderer} from '../../src/gpu/FluidRenderer';
import type {RuntimeSimConfig} from '../../src/types';

interface FakeGpuBuffer {
  label: string;
  destroyed: boolean;
  destroy(): void;
}

interface RendererBufferHarness {
  config: RuntimeSimConfig;
  velA: FakeGpuBuffer;
  velB: FakeGpuBuffer;
  dyeA: FakeGpuBuffer;
  dyeB: FakeGpuBuffer;
  pressureA: FakeGpuBuffer;
  pressureB: FakeGpuBuffer;
  divergenceBuf: FakeGpuBuffer;
  curlBuf: FakeGpuBuffer;
  particlesBuf: FakeGpuBuffer;
  uniformBuf: FakeGpuBuffer;
  emittersBuf: FakeGpuBuffer;
  splatsBuf: FakeGpuBuffer;
  probesBuf: FakeGpuBuffer;
  probeStaging: FakeGpuBuffer[];
  device: {createBuffer: (desc: {label: string}) => FakeGpuBuffer};
  rebuildBindGroups: () => void;
  updateConfig: FluidRenderer['updateConfig'];
}

function makeBuf(label: string): FakeGpuBuffer {
  return {
    label,
    destroyed: false,
    destroy() {
      this.destroyed = true;
    },
  };
}

describe('Performance guardrail and non-destructive quality downgrade', () => {
  it('does not trigger a downgrade on a healthy 60 Hz desktop WebGPU feed', () => {
    const perf = new PerfTracker();
    const cfg = defaultSimConfig(false);
    let patch: Partial<RuntimeSimConfig> | null = null;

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
    let patch: Partial<RuntimeSimConfig> | null = null;

    for (let i = 0; i < 160; i++) {
      perf.record(24.0, 4.0, {});
      patch = perf.evaluateGuardrail(cfg, 'webgpu', false);
      if (patch) break;
    }

    expect(patch).toEqual({jacobiIters: 20, particles: 2048});
  });

  it('preserves velocity, dye, and pressure buffers when lowering particles/jacobiIters', () => {
    const prevUsage = Object.getOwnPropertyDescriptor(globalThis, 'GPUBufferUsage');
    Object.defineProperty(globalThis, 'GPUBufferUsage', {
      configurable: true,
      writable: true,
      value: {STORAGE: 0x80, COPY_DST: 0x08, COPY_SRC: 0x04},
    });

    try {
      const velA = makeBuf('velA');
      const velB = makeBuf('velB');
      const dyeA = makeBuf('dyeA');
      const dyeB = makeBuf('dyeB');
      const pressureA = makeBuf('pressureA');
      const pressureB = makeBuf('pressureB');
      const divergenceBuf = makeBuf('divergence');
      const curlBuf = makeBuf('curl');
      const particlesBuf = makeBuf('particles');
      const rebuildSpy = vi.fn();

      // SAFETY: Prototype instance exercises FluidRenderer.updateConfig without requiring a live WebGPU adapter.
      const fakeRenderer: RendererBufferHarness = Object.assign(
        Object.create(FluidRenderer.prototype) as RendererBufferHarness,
        {
          config: defaultSimConfig(false),
          velA,
          velB,
          dyeA,
          dyeB,
          pressureA,
          pressureB,
          divergenceBuf,
          curlBuf,
          particlesBuf,
          uniformBuf: makeBuf('SimUniforms'),
          emittersBuf: makeBuf('Emitters'),
          splatsBuf: makeBuf('Splats'),
          probesBuf: makeBuf('Probes'),
          probeStaging: [makeBuf('ProbeStaging0'), makeBuf('ProbeStaging1')],
          device: {
            createBuffer: ({label}: {label: string}) => makeBuf(label),
          },
          rebuildBindGroups: rebuildSpy,
        },
      );

      fakeRenderer.updateConfig({jacobiIters: 20, particles: 2048});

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
      expect(rebuildSpy).toHaveBeenCalledTimes(1);
    } finally {
      if (prevUsage) {
        Object.defineProperty(globalThis, 'GPUBufferUsage', prevUsage);
      } else {
        delete (globalThis as {GPUBufferUsage?: typeof GPUBufferUsage}).GPUBufferUsage;
      }
    }
  });
});
