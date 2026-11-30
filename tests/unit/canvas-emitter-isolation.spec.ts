import {afterEach, describe, expect, it} from 'vitest';
import {defaultSimConfig} from '../../src/config';
import {GameEngine} from '../../src/game/GameEngine';
import {CanvasFluidFallback} from '../../src/gpu/CanvasFluidFallback';

function createMockCanvas2D(): HTMLCanvasElement {
  const noop = () => {};
  const grad = {addColorStop: noop};
  let lastImageData = {
    width: 112,
    height: 64,
    data: new Uint8ClampedArray(112 * 64 * 4),
  };

  const ctxPartial: Partial<CanvasRenderingContext2D> = {
    // SAFETY: Minimal ImageData shape matches CanvasFluidFallback usage in Node.
    createImageData: ((w: number, h: number) => ({
      width: w,
      height: h,
      colorSpace: 'srgb',
      data: new Uint8ClampedArray(w * h * 4),
    })) as CanvasRenderingContext2D['createImageData'],
    putImageData: (img: ImageData) => {
      lastImageData = {width: img.width, height: img.height, data: new Uint8ClampedArray(img.data)};
    },
    save: noop,
    restore: noop,
    fillRect: noop,
    translate: noop,
    drawImage: noop,
    beginPath: noop,
    arc: noop,
    fill: noop,
    stroke: noop,
    setLineDash: noop,
    moveTo: noop,
    lineTo: noop,
    roundRect: noop,
    // SAFETY: Gradient stub implements addColorStop used by CanvasFluidFallback.
    createLinearGradient: () => grad as CanvasGradient,
    // SAFETY: Gradient stub implements addColorStop used by CanvasFluidFallback.
    createRadialGradient: () => grad as CanvasGradient,
    // SAFETY: Returns last putImageData snapshot for dye assertions.
    getImageData: () => ({...lastImageData, colorSpace: 'srgb'} as ImageData),
    imageSmoothingEnabled: true,
    imageSmoothingQuality: 'high',
    globalCompositeOperation: 'source-over',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
  };

  // SAFETY: Mock 2D context implements every CanvasRenderingContext2D member used by CanvasFluidFallback.
  const ctx = ctxPartial as CanvasRenderingContext2D;
  const partial: Partial<HTMLCanvasElement> = {
    width: 112,
    height: 64,
    toDataURL: () => 'data:image/png;base64,',
  };
  Object.defineProperty(partial, 'getContext', {
    value: (contextId: string) => (contextId === '2d' ? ctx : null),
  });

  // SAFETY: Partial stub provides the canvas surface needed by CanvasFluidFallback in Node tests.
  return partial as HTMLCanvasElement;
}

const neutralInput = {targetY: null, moveDir: 0, jet: 0, suction: 0};

describe('CanvasFluidFallback emitter isolation', () => {
  const originalDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');

  afterEach(() => {
    if (originalDocument) {
      Object.defineProperty(globalThis, 'document', originalDocument);
    } else {
      delete (globalThis as {document?: Document}).document;
    }
  });

  it('applies active emitters in Sandbox, adds zero force or dye in Arcade, and restores them on return to Sandbox', async () => {
    const offscreens: HTMLCanvasElement[] = [];
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      writable: true,
      value: {
        createElement: () => {
          const c = createMockCanvas2D();
          offscreens.push(c);
          return c;
        },
      },
    });

    const cfg = defaultSimConfig(false);
    const engineWithEmitter = new GameEngine(1337);
    const engineControl = new GameEngine(1337);
    const fluidWithEmitter = new CanvasFluidFallback(createMockCanvas2D(), cfg);
    const fluidControl = new CanvasFluidFallback(createMockCanvas2D(), cfg);

    const stepBoth = async (frames: number) => {
      for (let i = 0; i < frames; i++) {
        const u1 = engineWithEmitter.step(
          1 / 60,
          neutralInput,
          null,
          fluidWithEmitter.getLatestProbes(),
          cfg,
        );
        const u2 = engineControl.step(
          1 / 60,
          neutralInput,
          null,
          fluidControl.getLatestProbes(),
          cfg,
        );
        await fluidWithEmitter.step(u1, engineWithEmitter.sandbox.getEmitters());
        await fluidControl.step(u2, engineControl.sandbox.getEmitters());
      }
    };

    const maxRenderedDyeDiff = () => {
      const a = offscreens[0].getContext('2d')?.getImageData(0, 0, 112, 64).data;
      const b = offscreens[1].getContext('2d')?.getImageData(0, 0, 112, 64).data;
      if (!a || !b) return 0;

      let maxDiff = 0;
      for (let i = 0; i < a.length; i++) {
        const d = Math.abs(a[i] - b[i]);
        if (d > maxDiff) maxDiff = d;
      }

      return maxDiff;
    };

    const probeSpeedDiff = () => {
      const p1 = fluidWithEmitter.getLatestProbes();
      const p2 = fluidControl.getLatestProbes();
      return Math.max(
        Math.abs(p1.kineticEnergy - p2.kineticEnergy),
        Math.abs(p1.maxSpeed - p2.maxSpeed),
        Math.abs(p1.ballVelX - p2.ballVelX),
        Math.abs(p1.ballVelY - p2.ballVelY),
      );
    };

    // 1. Sandbox: active emitter injects clear velocity and dye
    engineWithEmitter.setMode('sandbox');
    engineControl.setMode('sandbox');
    engineWithEmitter.sandbox.addEmitter({x: 0.5, y: 0.5}, {x: 1, y: 0}, 1, 10.0);
    fluidWithEmitter.clearFluid(false);
    fluidControl.clearFluid(false);
    await stepBoth(6);

    expect(probeSpeedDiff()).toBeGreaterThan(0.05);
    expect(maxRenderedDyeDiff()).toBeGreaterThan(20);

    // 2. Arcade: emitter stays saved in SandboxTools, but adds zero force or dye
    engineWithEmitter.startArcade(1);
    engineControl.startArcade(1);
    expect(engineWithEmitter.sandbox.getEmitters()).toHaveLength(1);
    fluidWithEmitter.clearFluid(false);
    fluidControl.clearFluid(false);
    await stepBoth(6);

    expect(probeSpeedDiff()).toBe(0);
    expect(maxRenderedDyeDiff()).toBe(0);

    // 3. Return to Sandbox: saved emitter is still active and injects again
    engineWithEmitter.setMode('sandbox');
    engineControl.setMode('sandbox');
    expect(engineWithEmitter.sandbox.getEmitters()).toHaveLength(1);
    fluidWithEmitter.clearFluid(false);
    fluidControl.clearFluid(false);
    await stepBoth(6);

    expect(probeSpeedDiff()).toBeGreaterThan(0.05);
    expect(maxRenderedDyeDiff()).toBeGreaterThan(20);
  });
});
