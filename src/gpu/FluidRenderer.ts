import {WGSL_SHADERS} from 'virtual:wgsl-shaders';

const {
  common: commonWgsl,
  injectForces: injectForcesWgsl,
  advectVelocity: advectVelocityWgsl,
  vorticityCurl: vorticityCurlWgsl,
  vorticityForce: vorticityForceWgsl,
  divergence: divergenceWgsl,
  jacobiPressure: jacobiPressureWgsl,
  gradientSubtract: gradientSubtractWgsl,
  advectDye: advectDyeWgsl,
  advectParticles: advectParticlesWgsl,
  sampleProbes: sampleProbesWgsl,
  renderFluid: renderFluidWgsl,
  renderParticles: renderParticlesWgsl,
} = WGSL_SHADERS;

import {TARGET_FPS} from '../config';
import {
  EMITTER_STRIDE_BYTES,
  MAX_EMITTERS,
  PROBE_BUFFER_BYTES,
  PROBE_BUFFER_FLOATS,
  SIM_UNIFORMS_BYTES,
  emptyProbeData,
  writeEmittersBuffer,
  writeSimUniforms,
  type CanvasMetrics,
  type Emitter,
  type FluidSplat,
  type GpuCapabilities,
  type GpuErrorRecord,
  type IFluidSimulation,
  type PaletteId,
  type ProbeData,
  type RuntimeSimConfig,
  type SimUniformsData,
} from '../types';

export {emptyProbeData};

function spectralPaletteRgb(t: number, paletteId: PaletteId): [number, number, number] {
  const tau = Math.PI * 2;
  if (paletteId === 1) {
    return [
      Math.max(0, 0.55 + 0.45 * Math.cos(tau * (t + 0.0))),
      Math.max(0, 0.28 + 0.38 * Math.cos(tau * (0.9 * t + 0.15))),
      Math.max(0, 0.16 + 0.25 * Math.cos(tau * (0.7 * t + 0.42))),
    ];
  }
  if (paletteId === 2) {
    return [
      Math.max(0, 0.24 + 0.34 * Math.cos(tau * (t + 0.58))),
      Math.max(0, 0.48 + 0.45 * Math.cos(tau * (t + 0.22))),
      Math.max(0, 0.65 + 0.35 * Math.cos(tau * (0.8 * t + 0.05))),
    ];
  }
  if (paletteId === 3) {
    return [
      Math.max(0, 0.26 + 0.36 * Math.cos(tau * (t + 0.32))),
      Math.max(0, 0.58 + 0.4 * Math.cos(tau * (0.8 * t + 0.05))),
      Math.max(0, 0.32 + 0.42 * Math.cos(tau * (t + 0.52))),
    ];
  }
  return [
    0.5 + 0.5 * Math.cos(tau * (t + 0.0)),
    0.5 + 0.5 * Math.cos(tau * (t + 0.33)),
    0.5 + 0.5 * Math.cos(tau * (t + 0.67)),
  ];
}

const MAX_SPLATS = 16;
const SPLAT_STRIDE_BYTES = 32;
const PARTICLE_STRIDE_BYTES = 32;

const PASS_NAMES = [
  'inject_forces',
  'advect_velocity',
  'vorticity_curl',
  'vorticity_force',
  'divergence',
  'jacobi_pressure',
  'gradient_subtract',
  'advect_dye',
  'advect_particles',
  'sample_probes',
  'render',
] as const;

export function computeMetricsFromRgba(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  isBgra = false,
): CanvasMetrics {
  const total = Math.max(1, width * height);
  let nonBlack = 0;
  let clippedWhite = 0;
  let satSum = 0;
  let satCount = 0;
  let borderTotal = 0;
  let borderBlack = 0;

  // Stride sampling for very large canvases to stay super fast
  const step = total > 400_000 ? 2 : 1;
  let sampled = 0;

  for (let y = 0; y < height; y += step) {
    const isBorderY = y < 4 || y >= height - 4;
    for (let x = 0; x < width; x += step) {
      const idx = (y * width + x) * 4;
      const r = (isBgra ? rgba[idx + 2] : rgba[idx]) / 255;
      const g = rgba[idx + 1] / 255;
      const b = (isBgra ? rgba[idx] : rgba[idx + 2]) / 255;

      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const maxC = Math.max(r, g, b);
      const minC = Math.min(r, g, b);
      sampled++;

      if (luma > 0.02) {
        nonBlack++;
        if (maxC > 0.02) {
          satSum += (maxC - minC) / maxC;
          satCount++;
        }
      }
      if (r >= 0.99 && g >= 0.99 && b >= 0.99) {
        clippedWhite++;
      }
      if (isBorderY || x < 4 || x >= width - 4) {
        borderTotal++;
        if (luma <= 0.04) {
          borderBlack++;
        }
      }
    }
  }

  return {
    width,
    height,
    nonBlackRatio: nonBlack / Math.max(1, sampled),
    clippedWhiteRatio: clippedWhite / Math.max(1, sampled),
    meanSaturation: satCount > 0 ? satSum / satCount : 0,
    borderBlackRatio: borderTotal > 0 ? borderBlack / borderTotal : 1,
  };
}

export class FluidRenderer implements IFluidSimulation {
  readonly backend = 'webgpu' as const;
  readonly gpuTimestampSupported: boolean;

  private canvas: HTMLCanvasElement;
  private device: GPUDevice;
  private context: GPUCanvasContext;
  private format: GPUTextureFormat;
  private config: RuntimeSimConfig;

  private capabilities: GpuCapabilities;

  private errors: GpuErrorRecord[] = [];
  private frameIndex = 0;
  private probeScene = 0;
  private latestProbes: ProbeData = emptyProbeData();
  private lastPassTimings: Record<string, number> = {};

  private uniformData = new ArrayBuffer(SIM_UNIFORMS_BYTES);
  private emitterData = new ArrayBuffer(MAX_EMITTERS * EMITTER_STRIDE_BYTES);
  private splatData = new ArrayBuffer(MAX_SPLATS * SPLAT_STRIDE_BYTES);
  private splatF32 = new Float32Array(this.splatData);
  private pendingSplats: FluidSplat[] = [];

  private uniformBuf!: GPUBuffer;
  private emittersBuf!: GPUBuffer;
  private splatsBuf!: GPUBuffer;
  private velA!: GPUBuffer;
  private velB!: GPUBuffer;
  private dyeA!: GPUBuffer;
  private dyeB!: GPUBuffer;
  private pressureA!: GPUBuffer;
  private pressureB!: GPUBuffer;
  private divergenceBuf!: GPUBuffer;
  private curlBuf!: GPUBuffer;
  private particlesBuf!: GPUBuffer;
  private probesBuf!: GPUBuffer;
  private probeStaging: GPUBuffer[] = [];
  private probeMappingInFlight: boolean[] = [false, false];

  // Optional timestamp-query resources
  private querySet: GPUQuerySet | null = null;
  private queryResolveBuf: GPUBuffer | null = null;
  private queryReadBuf: GPUBuffer | null = null;
  private queryMappingInFlight = false;

  // Pipelines
  private injectPipe!: GPUComputePipeline;
  private advectVelPipe!: GPUComputePipeline;
  private curlPipe!: GPUComputePipeline;
  private vortForcePipe!: GPUComputePipeline;
  private divPipe!: GPUComputePipeline;
  private jacobiPipe!: GPUComputePipeline;
  private gradSubPipe!: GPUComputePipeline;
  private advectDyePipe!: GPUComputePipeline;
  private advectParticlesPipe!: GPUComputePipeline;
  private sampleProbesPipe!: GPUComputePipeline;
  private renderFluidPipe!: GPURenderPipeline;
  private renderParticlesPipe!: GPURenderPipeline;

  // Prebuilt bind groups (ping-ponged)
  private bgInject!: GPUBindGroup;
  private bgAdvectVel!: GPUBindGroup;
  private bgCurl!: GPUBindGroup;
  private bgVortForce!: GPUBindGroup;
  private bgDiv!: GPUBindGroup;
  private bgJacobiAB!: GPUBindGroup;
  private bgJacobiBA!: GPUBindGroup;
  private bgGradSubA!: GPUBindGroup;
  private bgGradSubB!: GPUBindGroup;
  private bgAdvectDye!: GPUBindGroup;
  private bgAdvectParticles!: GPUBindGroup;
  private bgSampleProbes!: GPUBindGroup;
  private bgRenderFluid!: GPUBindGroup;
  private bgRenderParticles!: GPUBindGroup;

  private lastUniforms: SimUniformsData | null = null;
  private destroyed = false;
  private deviceLost = false;
  private onDeviceLost?: (info: {reason: string; message: string}) => void;

  static async create(
    canvas: HTMLCanvasElement,
    config: RuntimeSimConfig,
    onDeviceLost?: (info: {reason: string; message: string}) => void,
  ): Promise<FluidRenderer | null> {
    if (typeof navigator === 'undefined' || !navigator.gpu) {
      return null;
    }

    let adapter: GPUAdapter | null = null;
    try {
      adapter = await navigator.gpu.requestAdapter({powerPreference: 'high-performance'});
      if (!adapter) {
        adapter = await navigator.gpu.requestAdapter();
      }
    } catch {
      return null;
    }

    if (!adapter) {
      return null;
    }

    const optionalCandidates = ['timestamp-query', 'shader-f16', 'subgroups'] as const;
    const requiredFeatures: GPUFeatureName[] = [];
    for (const feat of optionalCandidates) {
      if (adapter.features.has(feat as GPUFeatureName)) {
        requiredFeatures.push(feat as GPUFeatureName);
      }
    }

    let device: GPUDevice;
    try {
      device = await adapter.requestDevice({requiredFeatures});
    } catch {
      try {
        const tsOnly: GPUFeatureName[] = adapter.features.has('timestamp-query')
          ? ['timestamp-query']
          : [];
        device = await adapter.requestDevice({requiredFeatures: tsOnly});
      } catch {
        try {
          device = await adapter.requestDevice();
        } catch {
          return null;
        }
      }
    }

    const context = canvas.getContext('webgpu');
    if (!context) {
      device.destroy();
      return null;
    }

    const adapterInfo = (
      adapter as GPUAdapter & {
        info?: {description?: string; architecture?: string; vendor?: string; device?: string};
      }
    ).info;
    const adapterName =
      [adapterInfo?.vendor, adapterInfo?.description || adapterInfo?.architecture || adapterInfo?.device]
        .filter(Boolean)
        .join(' ')
        .trim() || 'WebGPU Adapter';

    const capabilities: GpuCapabilities = {
      backend: 'webgpu',
      adapterName,
      shaderF16: device.features.has('shader-f16' as GPUFeatureName),
      timestampQuery: device.features.has('timestamp-query'),
      subgroups: device.features.has('subgroups' as GPUFeatureName),
      sharedWorkgroupTiling: true,
      maxWorkgroupInvocations: device.limits.maxComputeInvocationsPerWorkgroup,
      targetFps: TARGET_FPS,
    };

    const format = navigator.gpu.getPreferredCanvasFormat();
    const renderer = new FluidRenderer(canvas, device, context, format, config, capabilities, onDeviceLost);

    const ok = await renderer.init();
    if (!ok) {
      renderer.destroy();
      return null;
    }
    return renderer;
  }

  private constructor(
    canvas: HTMLCanvasElement,
    device: GPUDevice,
    context: GPUCanvasContext,
    format: GPUTextureFormat,
    config: RuntimeSimConfig,
    capabilities: GpuCapabilities,
    onDeviceLost?: (info: {reason: string; message: string}) => void,
  ) {
    this.canvas = canvas;
    this.device = device;
    this.context = context;
    this.format = format;
    this.config = {...config};
    this.capabilities = capabilities;
    this.gpuTimestampSupported = capabilities.timestampQuery;
    this.onDeviceLost = onDeviceLost;

    this.device.addEventListener('uncapturederror', (event: Event) => {
      const gpuEvent = event as GPUUncapturedErrorEvent;
      this.errors.push({
        frame: this.frameIndex,
        type: 'uncaptured',
        message: gpuEvent.error?.message ?? 'Unknown WebGPU error',
      });
    });

    void this.device.lost.then((info) => {
      if (this.destroyed || this.deviceLost) return;
      this.deviceLost = true;
      this.errors.push({
        frame: this.frameIndex,
        type: 'device-lost',
        message: `${info.reason}: ${info.message}`,
      });
      this.onDeviceLost?.({reason: info.reason, message: info.message});
    });
  }

  private async init(): Promise<boolean> {
    try {
      this.configureCanvas();

      this.device.pushErrorScope('validation');
      this.device.pushErrorScope('internal');

      this.createPipelines();
      this.createGridResources();
      this.createTimestampResources();
      this.seedAmbientPlasma(this.config.paletteId);

      const internalErr = await this.device.popErrorScope();
      const validationErr = await this.device.popErrorScope();

      if (internalErr) {
        this.errors.push({frame: 0, type: 'internal', message: internalErr.message});
        console.warn('[Plasma Pong] WebGPU internal error during init:', internalErr.message);
        return false;
      }
      if (validationErr) {
        this.errors.push({frame: 0, type: 'validation', message: validationErr.message});
        console.warn('[Plasma Pong] WebGPU validation error during init:', validationErr.message);
        return false;
      }
      return true;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.errors.push({frame: 0, type: 'init-exception', message});
      console.warn('[Plasma Pong] WebGPU init failed, using CPU fluid fallback:', message);
      return false;
    }
  }

  private configureCanvas(): void {
    this.context.configure({
      device: this.device,
      format: this.format,
      alphaMode: 'opaque',
    });
  }

  private compileShader(label: string, body: string): GPUShaderModule {
    return this.device.createShaderModule({
      label,
      code: `${commonWgsl}\n${body}`,
    });
  }

  private createPipelines(): void {
    const makeCompute = (label: string, code: string): GPUComputePipeline =>
      this.device.createComputePipeline({
        label,
        layout: 'auto',
        compute: {
          module: this.compileShader(label, code),
          entryPoint: 'main',
        },
      });

    this.injectPipe = makeCompute('inject_forces', injectForcesWgsl);
    this.advectVelPipe = makeCompute('advect_velocity', advectVelocityWgsl);
    this.curlPipe = makeCompute('vorticity_curl', vorticityCurlWgsl);
    this.vortForcePipe = makeCompute('vorticity_force', vorticityForceWgsl);
    this.divPipe = makeCompute('divergence', divergenceWgsl);
    this.jacobiPipe = makeCompute('jacobi_pressure', jacobiPressureWgsl);
    this.gradSubPipe = makeCompute('gradient_subtract', gradientSubtractWgsl);
    this.advectDyePipe = makeCompute('advect_dye', advectDyeWgsl);
    this.advectParticlesPipe = makeCompute('advect_particles', advectParticlesWgsl);
    this.sampleProbesPipe = makeCompute('sample_probes', sampleProbesWgsl);

    const fluidMod = this.compileShader('render_fluid', renderFluidWgsl);
    this.renderFluidPipe = this.device.createRenderPipeline({
      label: 'render_fluid',
      layout: 'auto',
      vertex: {module: fluidMod, entryPoint: 'vs_main'},
      fragment: {
        module: fluidMod,
        entryPoint: 'fs_main',
        targets: [{format: this.format}],
      },
      primitive: {topology: 'triangle-list'},
    });

    const sparkMod = this.compileShader('render_particles', renderParticlesWgsl);
    this.renderParticlesPipe = this.device.createRenderPipeline({
      label: 'render_particles',
      layout: 'auto',
      vertex: {module: sparkMod, entryPoint: 'vs_main'},
      fragment: {
        module: sparkMod,
        entryPoint: 'fs_main',
        targets: [
          {
            format: this.format,
            blend: {
              color: {srcFactor: 'one', dstFactor: 'one', operation: 'add'},
              alpha: {srcFactor: 'one', dstFactor: 'one', operation: 'add'},
            },
          },
        ],
      },
      primitive: {topology: 'triangle-list'},
    });
  }

  private createTimestampResources(): void {
    if (!this.gpuTimestampSupported) return;
    const count = PASS_NAMES.length * 2;
    this.querySet = this.device.createQuerySet({type: 'timestamp', count});
    this.queryResolveBuf = this.device.createBuffer({
      size: count * 8,
      usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC,
    });
    this.queryReadBuf = this.device.createBuffer({
      size: count * 8,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });
  }

  private destroyGridResources(): void {
    this.velA?.destroy();
    this.velB?.destroy();
    this.dyeA?.destroy();
    this.dyeB?.destroy();
    this.pressureA?.destroy();
    this.pressureB?.destroy();
    this.divergenceBuf?.destroy();
    this.curlBuf?.destroy();
    this.particlesBuf?.destroy();
  }

  private createGridResources(): void {
    this.destroyGridResources();

    const cells = this.config.gridW * this.config.gridH;
    const storageUsage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;

    if (!this.uniformBuf) {
      this.uniformBuf = this.device.createBuffer({
        label: 'SimUniforms',
        size: SIM_UNIFORMS_BYTES,
        usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      });
      this.emittersBuf = this.device.createBuffer({
        label: 'Emitters',
        size: MAX_EMITTERS * EMITTER_STRIDE_BYTES,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      this.splatsBuf = this.device.createBuffer({
        label: 'Splats',
        size: MAX_SPLATS * SPLAT_STRIDE_BYTES,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      });
      this.probesBuf = this.device.createBuffer({
        label: 'Probes',
        size: PROBE_BUFFER_BYTES,
        usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC,
      });
      this.probeStaging = [
        this.device.createBuffer({
          label: 'ProbeStaging0',
          size: PROBE_BUFFER_BYTES,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
        }),
        this.device.createBuffer({
          label: 'ProbeStaging1',
          size: PROBE_BUFFER_BYTES,
          usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
        }),
      ];
    }

    this.velA = this.device.createBuffer({label: 'velA', size: cells * 8, usage: storageUsage});
    this.velB = this.device.createBuffer({label: 'velB', size: cells * 8, usage: storageUsage});
    this.dyeA = this.device.createBuffer({label: 'dyeA', size: cells * 16, usage: storageUsage});
    this.dyeB = this.device.createBuffer({label: 'dyeB', size: cells * 16, usage: storageUsage});
    this.pressureA = this.device.createBuffer({
      label: 'pressureA',
      size: cells * 4,
      usage: storageUsage,
    });
    this.pressureB = this.device.createBuffer({
      label: 'pressureB',
      size: cells * 4,
      usage: storageUsage,
    });
    this.divergenceBuf = this.device.createBuffer({
      label: 'divergence',
      size: cells * 4,
      usage: storageUsage,
    });
    this.curlBuf = this.device.createBuffer({
      label: 'curl',
      size: cells * 4,
      usage: storageUsage,
    });
    this.particlesBuf = this.device.createBuffer({
      label: 'particles',
      size: this.config.particles * PARTICLE_STRIDE_BYTES,
      usage: storageUsage,
    });

    this.rebuildBindGroups();
  }

  private rebuildBindGroups(): void {
    const bg = (
      pipe: GPUComputePipeline | GPURenderPipeline,
      entries: Array<{binding: number; resource: GPUBindingResource}>,
    ): GPUBindGroup =>
      this.device.createBindGroup({
        layout: pipe.getBindGroupLayout(0),
        entries,
      });

    // Pass 1: inject_forces (velA -> velB, dyeA -> dyeB)
    this.bgInject = bg(this.injectPipe, [
      {binding: 0, resource: {buffer: this.uniformBuf}},
      {binding: 1, resource: {buffer: this.velA}},
      {binding: 2, resource: {buffer: this.velB}},
      {binding: 3, resource: {buffer: this.dyeA}},
      {binding: 4, resource: {buffer: this.dyeB}},
      {binding: 5, resource: {buffer: this.emittersBuf}},
      {binding: 6, resource: {buffer: this.splatsBuf}},
    ]);

    // Pass 2: advect_velocity (velB -> velA)
    this.bgAdvectVel = bg(this.advectVelPipe, [
      {binding: 0, resource: {buffer: this.uniformBuf}},
      {binding: 1, resource: {buffer: this.velB}},
      {binding: 2, resource: {buffer: this.velA}},
    ]);

    // Pass 3: vorticity_curl (velA -> curl)
    this.bgCurl = bg(this.curlPipe, [
      {binding: 0, resource: {buffer: this.uniformBuf}},
      {binding: 1, resource: {buffer: this.velA}},
      {binding: 2, resource: {buffer: this.curlBuf}},
    ]);

    // Pass 4: vorticity_force (velA + curl -> velB)
    this.bgVortForce = bg(this.vortForcePipe, [
      {binding: 0, resource: {buffer: this.uniformBuf}},
      {binding: 1, resource: {buffer: this.velA}},
      {binding: 2, resource: {buffer: this.curlBuf}},
      {binding: 3, resource: {buffer: this.velB}},
    ]);

    // Pass 5: divergence (velB -> divergence, warm-start pressureA)
    this.bgDiv = bg(this.divPipe, [
      {binding: 0, resource: {buffer: this.uniformBuf}},
      {binding: 1, resource: {buffer: this.velB}},
      {binding: 2, resource: {buffer: this.divergenceBuf}},
      {binding: 3, resource: {buffer: this.pressureA}},
    ]);

    // Pass 6: jacobi_pressure ping-pong (A->B and B->A)
    this.bgJacobiAB = bg(this.jacobiPipe, [
      {binding: 0, resource: {buffer: this.uniformBuf}},
      {binding: 1, resource: {buffer: this.pressureA}},
      {binding: 2, resource: {buffer: this.divergenceBuf}},
      {binding: 3, resource: {buffer: this.pressureB}},
    ]);
    this.bgJacobiBA = bg(this.jacobiPipe, [
      {binding: 0, resource: {buffer: this.uniformBuf}},
      {binding: 1, resource: {buffer: this.pressureB}},
      {binding: 2, resource: {buffer: this.divergenceBuf}},
      {binding: 3, resource: {buffer: this.pressureA}},
    ]);

    // Pass 7: gradient_subtract (velB + pressureA/B -> velA)
    this.bgGradSubA = bg(this.gradSubPipe, [
      {binding: 0, resource: {buffer: this.uniformBuf}},
      {binding: 1, resource: {buffer: this.velB}},
      {binding: 2, resource: {buffer: this.pressureA}},
      {binding: 3, resource: {buffer: this.velA}},
    ]);
    this.bgGradSubB = bg(this.gradSubPipe, [
      {binding: 0, resource: {buffer: this.uniformBuf}},
      {binding: 1, resource: {buffer: this.velB}},
      {binding: 2, resource: {buffer: this.pressureB}},
      {binding: 3, resource: {buffer: this.velA}},
    ]);

    // Pass 8: advect_dye (velA + dyeB -> dyeA)
    this.bgAdvectDye = bg(this.advectDyePipe, [
      {binding: 0, resource: {buffer: this.uniformBuf}},
      {binding: 1, resource: {buffer: this.velA}},
      {binding: 2, resource: {buffer: this.dyeB}},
      {binding: 3, resource: {buffer: this.dyeA}},
    ]);

    // Pass 9: advect_particles (velA + dyeA + particles)
    this.bgAdvectParticles = bg(this.advectParticlesPipe, [
      {binding: 0, resource: {buffer: this.uniformBuf}},
      {binding: 1, resource: {buffer: this.velA}},
      {binding: 2, resource: {buffer: this.dyeA}},
      {binding: 3, resource: {buffer: this.particlesBuf}},
    ]);

    // Pass 10: sample_probes (velA -> probes)
    this.bgSampleProbes = bg(this.sampleProbesPipe, [
      {binding: 0, resource: {buffer: this.uniformBuf}},
      {binding: 1, resource: {buffer: this.velA}},
      {binding: 2, resource: {buffer: this.probesBuf}},
    ]);

    // Render: dyeA + velA, particles
    this.bgRenderFluid = bg(this.renderFluidPipe, [
      {binding: 0, resource: {buffer: this.uniformBuf}},
      {binding: 1, resource: {buffer: this.dyeA}},
      {binding: 2, resource: {buffer: this.velA}},
    ]);
    this.bgRenderParticles = bg(this.renderParticlesPipe, [
      {binding: 0, resource: {buffer: this.uniformBuf}},
      {binding: 1, resource: {buffer: this.particlesBuf}},
    ]);
  }

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    const clampedDpr = Math.min(dpr, this.config.dpr);
    const w = Math.max(1, Math.round(cssWidth * clampedDpr));
    const h = Math.max(1, Math.round(cssHeight * clampedDpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
      this.configureCanvas();
    }
  }

  private recreateParticleBuffer(): void {
    this.particlesBuf?.destroy();
    const storageUsage = GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST | GPUBufferUsage.COPY_SRC;
    this.particlesBuf = this.device.createBuffer({
      label: 'particles',
      size: this.config.particles * PARTICLE_STRIDE_BYTES,
      usage: storageUsage,
    });
    this.rebuildBindGroups();
  }

  updateConfig(partial: Partial<RuntimeSimConfig>): void {
    const prevW = this.config.gridW;
    const prevH = this.config.gridH;
    const prevParticles = this.config.particles;
    this.config = {...this.config, ...partial};
    if (this.config.gridW !== prevW || this.config.gridH !== prevH) {
      this.createGridResources();
    } else if (this.config.particles !== prevParticles) {
      this.recreateParticleBuffer();
    }
  }

  getConfig(): RuntimeSimConfig {
    return {...this.config};
  }

  getCapabilities(): GpuCapabilities {
    return {...this.capabilities};
  }

  seedAmbientPlasma(paletteId: PaletteId = this.config.paletteId): void {
    const w = this.config.gridW;
    const h = this.config.gridH;
    const cells = w * h;
    const velInit = new Float32Array(cells * 2);
    const dyeInit = new Float32Array(cells * 4);
    const tau = Math.PI * 2;

    for (let y = 0; y < h; y++) {
      const uy = (y + 0.5) / h;
      const py = uy * tau;
      for (let x = 0; x < w; x++) {
        const ux = (x + 0.5) / w;
        const px = ux * tau;
        const i = y * w + x;

        // Smooth gentle divergence-free curl-noise swirl field
        const vx =
          (-Math.cos(px * 0.85) * Math.sin(py * 0.95) * 0.95 +
            Math.cos(px * 1.45 - py * 1.35) * 0.55) *
          0.22;
        const vy =
          (-Math.sin(px * 0.85) * Math.cos(py * 0.95) * 0.9 +
            Math.cos(px * 1.45 - py * 1.35) * 0.55) *
          0.22;
        velInit[i * 2] = vx;
        velInit[i * 2 + 1] = vy;

        const wave = 0.5 + 0.5 * Math.sin(px * 1.15 - py * 0.9 + Math.sin(py * 1.6));
        const lum = 0.34 + 0.36 * wave;
        const hue = ux * 0.65 + uy * 0.44 + 0.18 * Math.sin(px * 0.9) * Math.cos(py * 0.85);
        const col = spectralPaletteRgb(hue, paletteId);
        dyeInit[i * 4 + 0] = col[0] * lum;
        dyeInit[i * 4 + 1] = col[1] * lum;
        dyeInit[i * 4 + 2] = col[2] * lum;
        dyeInit[i * 4 + 3] = 0.22;
      }
    }

    this.device.queue.writeBuffer(this.velA, 0, velInit);
    this.device.queue.writeBuffer(this.velB, 0, velInit);
    this.device.queue.writeBuffer(this.dyeA, 0, dyeInit);
    this.device.queue.writeBuffer(this.dyeB, 0, dyeInit);
  }

  clearFluid(reseedAmbient = false): void {
    this.probeScene++;
    this.pendingSplats.length = 0;
    const encoder = this.device.createCommandEncoder({label: 'clearFluid'});
    encoder.clearBuffer(this.velA);
    encoder.clearBuffer(this.velB);
    encoder.clearBuffer(this.dyeA);
    encoder.clearBuffer(this.dyeB);
    encoder.clearBuffer(this.pressureA);
    encoder.clearBuffer(this.pressureB);
    encoder.clearBuffer(this.divergenceBuf);
    encoder.clearBuffer(this.curlBuf);
    encoder.clearBuffer(this.particlesBuf);
    this.device.queue.submit([encoder.finish()]);
    this.latestProbes = emptyProbeData();
    if (reseedAmbient) {
      this.seedAmbientPlasma(this.config.paletteId);
    }
  }

  queueSplat(splat: FluidSplat): void {
    if (this.pendingSplats.length < MAX_SPLATS) {
      this.pendingSplats.push(splat);
    }
  }

  private uploadSplats(): void {
    const f32 = this.splatF32;
    f32.fill(0);
    const count = Math.min(MAX_SPLATS, this.pendingSplats.length);
    for (let i = 0; i < count; i++) {
      const s = this.pendingSplats[i];
      const base = i * 8;
      f32[base + 0] = s.x;
      f32[base + 1] = s.y;
      f32[base + 2] = s.vx;
      f32[base + 3] = s.vy;
      f32[base + 4] = s.rgb[0];
      f32[base + 5] = s.rgb[1];
      f32[base + 6] = s.rgb[2];
      f32[base + 7] = s.radius ?? 0.045;
    }
    this.pendingSplats.length = 0;
    this.device.queue.writeBuffer(this.splatsBuf, 0, this.splatData);
  }

  private tsWrites(passIdx: number): GPUComputePassTimestampWrites | undefined {
    if (!this.gpuTimestampSupported || !this.querySet) return undefined;
    return {
      querySet: this.querySet,
      beginningOfPassWriteIndex: passIdx * 2,
      endOfPassWriteIndex: passIdx * 2 + 1,
    };
  }

  async step(
    uniforms: SimUniformsData,
    emitters: readonly Emitter[],
    syncReadback = false,
  ): Promise<ProbeData> {
    if (this.destroyed || this.deviceLost) return this.latestProbes;

    const u: SimUniformsData = {
      ...uniforms,
      gridW: this.config.gridW,
      gridH: this.config.gridH,
    };
    this.lastUniforms = u;

    writeSimUniforms(this.uniformData, u);
    this.device.queue.writeBuffer(this.uniformBuf, 0, this.uniformData);

    writeEmittersBuffer(this.emitterData, emitters);
    this.device.queue.writeBuffer(this.emittersBuf, 0, this.emitterData);
    this.uploadSplats();

    const wgX = Math.ceil(this.config.gridW / 8);
    const wgY = Math.ceil(this.config.gridH / 8);
    const wgP = Math.ceil(this.config.particles / 64);

    const encoder = this.device.createCommandEncoder({label: `frame-${this.frameIndex}`});

    const dispatch2D = (
      passIdx: number,
      pipe: GPUComputePipeline,
      bindGroup: GPUBindGroup,
      x = wgX,
      y = wgY,
    ): void => {
      const pass = encoder.beginComputePass({
        label: PASS_NAMES[passIdx],
        timestampWrites: this.tsWrites(passIdx),
      });
      pass.setPipeline(pipe);
      pass.setBindGroup(0, bindGroup);
      pass.dispatchWorkgroups(x, y, 1);
      pass.end();
    };

    // 1..5
    dispatch2D(0, this.injectPipe, this.bgInject);
    dispatch2D(1, this.advectVelPipe, this.bgAdvectVel);
    dispatch2D(2, this.curlPipe, this.bgCurl);
    dispatch2D(3, this.vortForcePipe, this.bgVortForce);
    dispatch2D(4, this.divPipe, this.bgDiv);

    // 6. Jacobi pressure iterations in a single compute pass for minimal overhead
    const jacobiPass = encoder.beginComputePass({
      label: 'jacobi_pressure',
      timestampWrites: this.tsWrites(5),
    });
    jacobiPass.setPipeline(this.jacobiPipe);
    const iters = Math.max(2, this.config.jacobiIters);
    let readA = true;
    for (let i = 0; i < iters; i++) {
      jacobiPass.setBindGroup(0, readA ? this.bgJacobiAB : this.bgJacobiBA);
      jacobiPass.dispatchWorkgroups(wgX, wgY, 1);
      readA = !readA;
    }
    jacobiPass.end();

    // 7..10
    dispatch2D(6, this.gradSubPipe, readA ? this.bgGradSubA : this.bgGradSubB);
    dispatch2D(7, this.advectDyePipe, this.bgAdvectDye);
    dispatch2D(8, this.advectParticlesPipe, this.bgAdvectParticles, wgP, 1);
    dispatch2D(9, this.sampleProbesPipe, this.bgSampleProbes, 1, 1);

    // Copy 64B probes into ring-buffer slot if available
    const slot = this.frameIndex % 2;
    const canCopyProbe =
      !this.probeMappingInFlight[slot] && this.probeStaging[slot].mapState === 'unmapped';
    if (canCopyProbe) {
      encoder.copyBufferToBuffer(this.probesBuf, 0, this.probeStaging[slot], 0, PROBE_BUFFER_BYTES);
    }

    // Render pass (Fluid + SDF entities + Additive plasma sparks)
    const view = this.context.getCurrentTexture().createView();
    const renderPass = encoder.beginRenderPass({
      label: 'render',
      colorAttachments: [
        {
          view,
          clearValue: {r: 0, g: 0, b: 0, a: 1},
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
      timestampWrites:
        this.gpuTimestampSupported && this.querySet
          ? {
              querySet: this.querySet,
              beginningOfPassWriteIndex: 20,
              endOfPassWriteIndex: 21,
            }
          : undefined,
    });
    renderPass.setPipeline(this.renderFluidPipe);
    renderPass.setBindGroup(0, this.bgRenderFluid);
    renderPass.draw(3, 1, 0, 0);

    renderPass.setPipeline(this.renderParticlesPipe);
    renderPass.setBindGroup(0, this.bgRenderParticles);
    renderPass.draw(6, this.config.particles, 0, 0);
    renderPass.end();

    // Resolve GPU timestamps if supported
    const shouldResolveTs =
      this.gpuTimestampSupported &&
      this.querySet &&
      this.queryResolveBuf &&
      this.queryReadBuf &&
      !this.queryMappingInFlight &&
      this.queryReadBuf.mapState === 'unmapped';
    if (shouldResolveTs && this.querySet && this.queryResolveBuf && this.queryReadBuf) {
      encoder.resolveQuerySet(this.querySet, 0, PASS_NAMES.length * 2, this.queryResolveBuf, 0);
      encoder.copyBufferToBuffer(
        this.queryResolveBuf,
        0,
        this.queryReadBuf,
        0,
        PASS_NAMES.length * 2 * 8,
      );
    }

    this.device.queue.submit([encoder.finish()]);
    this.frameIndex++;

    // Map probe slot asynchronously (or synchronously in deterministic autotest)
    if (canCopyProbe) {
      const buf = this.probeStaging[slot];
      const scene = this.probeScene;
      this.probeMappingInFlight[slot] = true;
      const mapPromise = buf
        .mapAsync(GPUMapMode.READ)
        .then(() => {
          if (this.destroyed) return;
          const mapped = new Float32Array(buf.getMappedRange().slice(0));
          buf.unmap();
          if (scene === this.probeScene) this.parseProbeArray(mapped);
        })
        .catch(() => {
          // Ignore abort on destroy
        })
        .finally(() => {
          this.probeMappingInFlight[slot] = false;
        });

      if (syncReadback) {
        await this.device.queue.onSubmittedWorkDone();
        await mapPromise;
      }
    } else if (syncReadback) {
      await this.device.queue.onSubmittedWorkDone();
    }

    if (shouldResolveTs && this.queryReadBuf) {
      this.queryMappingInFlight = true;
      const qBuf = this.queryReadBuf;
      void qBuf
        .mapAsync(GPUMapMode.READ)
        .then(() => {
          if (this.destroyed) return;
          const raw = new BigUint64Array(qBuf.getMappedRange().slice(0));
          qBuf.unmap();
          const timings: Record<string, number> = {};
          for (let i = 0; i < PASS_NAMES.length; i++) {
            const start = raw[i * 2];
            const end = raw[i * 2 + 1];
            if (end >= start) {
              timings[PASS_NAMES[i]] = Number(end - start) / 1e6;
            }
          }
          this.lastPassTimings = timings;
        })
        .catch(() => {
          // Ignore abort on destroy
        })
        .finally(() => {
          this.queryMappingInFlight = false;
        });
    }

    return this.latestProbes;
  }

  private parseProbeArray(arr: Float32Array): void {
    if (arr.length < PROBE_BUFFER_FLOATS) return;
    const safe = (v: number): number => (Number.isFinite(v) ? v : 0);
    this.latestProbes = {
      ballVelX: safe(arr[0]),
      ballVelY: safe(arr[1]),
      aiLookahead: [
        {x: safe(arr[2]), y: safe(arr[3])},
        {x: safe(arr[4]), y: safe(arr[5])},
        {x: safe(arr[6]), y: safe(arr[7])},
      ],
      kineticEnergy: safe(arr[8]),
      maxSpeed: safe(arr[9]),
      gpuHasNaN: arr[10] > 0.5 || !Number.isFinite(arr[0]) || !Number.isFinite(arr[1]),
    };
  }

  getLatestProbes(): ProbeData {
    return this.latestProbes;
  }

  getGpuErrors(): GpuErrorRecord[] {
    return [...this.errors];
  }

  getLastGpuPassTimings(): Record<string, number> {
    return {...this.lastPassTimings};
  }

  private async readbackOffscreenPixels(): Promise<{
    rgba: Uint8Array;
    width: number;
    height: number;
    isBgra: boolean;
  }> {
    const width = Math.max(1, Math.min(this.canvas.width, 640));
    const height = Math.max(1, Math.min(this.canvas.height, 360));
    const bytesPerRow = Math.ceil((width * 4) / 256) * 256;

    const tex = this.device.createTexture({
      size: [width, height],
      format: this.format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
    });
    const readBuf = this.device.createBuffer({
      size: bytesPerRow * height,
      usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ,
    });

    if (this.lastUniforms) {
      writeSimUniforms(this.uniformData, this.lastUniforms);
      this.device.queue.writeBuffer(this.uniformBuf, 0, this.uniformData);
    }

    const encoder = this.device.createCommandEncoder({label: 'readbackMetrics'});
    const pass = encoder.beginRenderPass({
      colorAttachments: [
        {
          view: tex.createView(),
          clearValue: {r: 0, g: 0, b: 0, a: 1},
          loadOp: 'clear',
          storeOp: 'store',
        },
      ],
    });
    pass.setPipeline(this.renderFluidPipe);
    pass.setBindGroup(0, this.bgRenderFluid);
    pass.draw(3, 1, 0, 0);
    pass.setPipeline(this.renderParticlesPipe);
    pass.setBindGroup(0, this.bgRenderParticles);
    pass.draw(6, this.config.particles, 0, 0);
    pass.end();

    encoder.copyTextureToBuffer({texture: tex}, {buffer: readBuf, bytesPerRow}, [width, height]);
    this.device.queue.submit([encoder.finish()]);
    await this.device.queue.onSubmittedWorkDone();
    await readBuf.mapAsync(GPUMapMode.READ);

    const padded = new Uint8Array(readBuf.getMappedRange());
    const compact = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      compact.set(padded.subarray(y * bytesPerRow, y * bytesPerRow + width * 4), y * width * 4);
    }
    readBuf.unmap();
    readBuf.destroy();
    tex.destroy();

    return {
      rgba: compact,
      width,
      height,
      isBgra: this.format === 'bgra8unorm',
    };
  }

  async getCanvasMetrics(): Promise<CanvasMetrics> {
    const {rgba, width, height, isBgra} = await this.readbackOffscreenPixels();
    return computeMetricsFromRgba(rgba, width, height, isBgra);
  }

  async captureFrameDataURL(): Promise<string> {
    const {rgba, width, height, isBgra} = await this.readbackOffscreenPixels();
    const tmp = document.createElement('canvas');
    tmp.width = width;
    tmp.height = height;
    const ctx = tmp.getContext('2d');
    if (!ctx) return '';
    const img = ctx.createImageData(width, height);
    if (isBgra) {
      for (let i = 0; i < rgba.length; i += 4) {
        img.data[i] = rgba[i + 2];
        img.data[i + 1] = rgba[i + 1];
        img.data[i + 2] = rgba[i];
        img.data[i + 3] = 255;
      }
    } else {
      img.data.set(rgba);
    }
    ctx.putImageData(img, 0, 0);
    return tmp.toDataURL('image/png');
  }

  destroy(): void {
    this.destroyed = true;
    this.destroyGridResources();
    this.uniformBuf?.destroy();
    this.emittersBuf?.destroy();
    this.splatsBuf?.destroy();
    this.probesBuf?.destroy();
    for (const s of this.probeStaging) s.destroy();
    this.querySet?.destroy();
    this.queryResolveBuf?.destroy();
    this.queryReadBuf?.destroy();
    this.device.destroy();
  }
}
