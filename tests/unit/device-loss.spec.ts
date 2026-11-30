import {afterEach, describe, expect, it, vi} from 'vitest';
import {defaultSimConfig} from '../../src/config';
import {FluidRenderer} from '../../src/gpu/FluidRenderer';

interface FakeLostInfo {
  reason: string;
  message: string;
}

describe('FluidRenderer WebGPU device loss handling', () => {
  const origNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const origUsage = Object.getOwnPropertyDescriptor(globalThis, 'GPUBufferUsage');

  afterEach(() => {
    if (origNavigator) {
      Object.defineProperty(globalThis, 'navigator', origNavigator);
    } else {
      delete (globalThis as {navigator?: Navigator}).navigator;
    }

    if (origUsage) {
      Object.defineProperty(globalThis, 'GPUBufferUsage', origUsage);
    } else {
      delete (globalThis as {GPUBufferUsage?: typeof GPUBufferUsage}).GPUBufferUsage;
    }
  });

  it('surfaces device loss via FluidRenderer.create onDeviceLost and halts subsequent step submissions', async () => {
    let resolveLost!: (info: FakeLostInfo) => void;
    const lostPromise = new Promise<FakeLostInfo>((resolve) => {
      resolveLost = resolve;
    });

    const submitSpy = vi.fn();
    const fakePipe = {getBindGroupLayout: () => ({})};
    const fakeDevice = {
      features: new Set<string>(),
      limits: {maxComputeInvocationsPerWorkgroup: 256},
      addEventListener: vi.fn(),
      lost: lostPromise,
      pushErrorScope: vi.fn(),
      popErrorScope: vi.fn(async () => null),
      createShaderModule: vi.fn(() => ({})),
      createComputePipeline: vi.fn(() => fakePipe),
      createRenderPipeline: vi.fn(() => fakePipe),
      createBuffer: vi.fn(() => ({destroy: vi.fn(), mapState: 'unmapped'})),
      createBindGroup: vi.fn(() => ({})),
      queue: {
        writeBuffer: vi.fn(),
        submit: submitSpy,
      },
      destroy: vi.fn(),
    };

    const fakeAdapter = {
      features: new Set<string>(),
      info: {vendor: 'test', description: 'Injected WebGPU Stub'},
      requestDevice: vi.fn(async () => fakeDevice),
    };

    Object.defineProperty(globalThis, 'GPUBufferUsage', {
      configurable: true,
      writable: true,
      value: {
        MAP_READ: 0x01,
        COPY_SRC: 0x04,
        COPY_DST: 0x08,
        UNIFORM: 0x40,
        STORAGE: 0x80,
      },
    });
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      writable: true,
      value: {
        gpu: {
          requestAdapter: vi.fn(async () => fakeAdapter),
          getPreferredCanvasFormat: () => 'bgra8unorm',
        },
      },
    });

    const gpuCtxPartial: Partial<GPUCanvasContext> = {configure: vi.fn()};
    // SAFETY: WebGPU context stub implements configure() called during FluidRenderer.init().
    const gpuCtx = gpuCtxPartial as GPUCanvasContext;
    const partialCanvas: Partial<HTMLCanvasElement> = {
      width: 320,
      height: 180,
    };
    Object.defineProperty(partialCanvas, 'getContext', {
      value: (contextId: string) => (contextId === 'webgpu' ? gpuCtx : null),
    });

    // SAFETY: Partial stub provides the canvas surface needed by FluidRenderer.create().
    const canvas = partialCanvas as HTMLCanvasElement;

    const onDeviceLost = vi.fn();
    const renderer = await FluidRenderer.create(canvas, defaultSimConfig(false), onDeviceLost);
    expect(renderer).not.toBeNull();
    if (!renderer) return;

    resolveLost({reason: 'unknown', message: 'Injected GPU reset'});
    await lostPromise;
    await Promise.resolve();

    expect(onDeviceLost).toHaveBeenCalledTimes(1);
    expect(onDeviceLost).toHaveBeenCalledWith({
      reason: 'unknown',
      message: 'Injected GPU reset',
    });
    expect(renderer.getGpuErrors()).toEqual([
      {frame: 0, type: 'device-lost', message: 'unknown: Injected GPU reset'},
    ]);

    // Stepping after device loss must be a safe no-op without touching the lost device queue
    await renderer.step(
      {
        gridW: 320,
        gridH: 180,
        dt: 1 / 60,
        time: 1,
        velDissipation: 0.994,
        dyeDissipation: 0.994,
        vorticityStrength: 24,
        turbulenceScale: 1,
        aspect: 16 / 9,
        level: 1,
        p1Pos: {x: 0.045, y: 0.5},
        p2Pos: {x: 0.955, y: 0.5},
        paddleHalfSize: {x: 0.011, y: 0.085},
        ballPos: {x: 0.5, y: 0.5},
        ballVel: {x: 0.5, y: 0},
        ballRadius: 0.014,
        shockwaveAgeP1: -1,
        p1Action: {jet: 0, suction: 0, blastImpulse: 0, suctionCharge: 0},
        p2Action: {jet: 0, suction: 0, blastImpulse: 0, suctionCharge: 0},
        pointerPos: {x: 0.5, y: 0.5},
        pointerDelta: {x: 0, y: 0},
        shockwaveAgeP2: -1,
        goalFlash: 0,
        sandboxMode: false,
        paletteId: 0,
        pointerMode: 0,
        emitterCount: 0,
        shakeOffset: {x: 0, y: 0},
      },
      [],
    );
    expect(submitSpy).not.toHaveBeenCalled();

    // Fresh restart via FluidRenderer.create succeeds on a new adapter/device
    const freshRenderer = await FluidRenderer.create(canvas, defaultSimConfig(false), onDeviceLost);
    expect(freshRenderer).not.toBeNull();
    expect(freshRenderer?.getCapabilities().backend).toBe('webgpu');
    freshRenderer?.destroy();
    renderer.destroy();
  });
});
