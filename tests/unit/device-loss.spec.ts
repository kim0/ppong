import {describe, expect, it, vi} from 'vitest';

vi.mock('virtual:wgsl-shaders', () => ({WGSL_SHADERS: {}}));

import {defaultSimConfig} from '../../src/config';
import {FluidRenderer} from '../../src/gpu/FluidRenderer';

describe('FluidRenderer WebGPU device loss handling', () => {
  it('surfaces device loss via onDeviceLost callback and halts subsequent step submissions', async () => {
    let resolveLost!: (info: {reason: string; message: string}) => void;
    const lostPromise = new Promise<{reason: string; message: string}>((resolve) => {
      resolveLost = resolve;
    });

    const submitSpy = vi.fn();
    const fakeDevice = {
      addEventListener: vi.fn(),
      lost: lostPromise,
      queue: {
        writeBuffer: vi.fn(),
        submit: submitSpy,
      },
      destroy: vi.fn(),
    };

    const onDeviceLost = vi.fn();
    const Ctor = FluidRenderer as unknown as new (
      canvas: HTMLCanvasElement,
      device: unknown,
      context: unknown,
      format: string,
      config: ReturnType<typeof defaultSimConfig>,
      capabilities: Record<string, unknown>,
      onDeviceLost?: (info: {reason: string; message: string}) => void,
    ) => FluidRenderer;

    const renderer = new Ctor(
      {} as HTMLCanvasElement,
      fakeDevice,
      {},
      'bgra8unorm',
      defaultSimConfig(false),
      {
        backend: 'webgpu',
        adapterName: 'Test Adapter',
        shaderF16: false,
        timestampQuery: false,
        subgroups: false,
        sharedWorkgroupTiling: true,
        maxWorkgroupInvocations: 256,
        targetFps: 120,
      },
      onDeviceLost,
    );

    resolveLost({reason: 'unknown', message: 'Simulated GPU reset'});
    await lostPromise;
    await Promise.resolve();

    expect(onDeviceLost).toHaveBeenCalledTimes(1);
    expect(onDeviceLost).toHaveBeenCalledWith({
      reason: 'unknown',
      message: 'Simulated GPU reset',
    });
    expect(renderer.getGpuErrors()).toEqual([
      {frame: 0, type: 'device-lost', message: 'unknown: Simulated GPU reset'},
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
  });
});
