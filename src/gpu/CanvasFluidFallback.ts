import {TARGET_FPS} from '../config';
import {computeMetricsFromRgba, emptyProbeData} from './FluidRenderer';
import {MAX_EMITTERS} from '../types';
import type {
  CanvasMetrics,
  Emitter,
  FluidSplat,
  GpuCapabilities,
  GpuErrorRecord,
  IFluidSimulation,
  PaletteId,
  PlayerAction,
  ProbeData,
  RuntimeSimConfig,
  SimUniformsData,
} from '../types';

function paletteRgb(t: number, paletteId: PaletteId): [number, number, number] {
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

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Faithful CPU Jos Stam Stable Fluids + Canvas2D renderer used automatically when
 * WebGPU is unavailable (e.g., headless containers without GPU adapters or legacy browsers).
 */
export class CanvasFluidFallback implements IFluidSimulation {
  readonly backend = 'cpu-fallback' as const;
  readonly gpuTimestampSupported = false;

  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private offscreen: HTMLCanvasElement;
  private offCtx: CanvasRenderingContext2D;
  private imgData: ImageData;

  private config: RuntimeSimConfig;
  private simW: number;
  private simH: number;

  private vx: Float32Array;
  private vy: Float32Array;
  private vxTmp: Float32Array;
  private vyTmp: Float32Array;
  private dyeR: Float32Array;
  private dyeG: Float32Array;
  private dyeB: Float32Array;
  private dyeRTmp: Float32Array;
  private dyeGTmp: Float32Array;
  private dyeBTmp: Float32Array;
  private curl: Float32Array;
  private div: Float32Array;
  private pA: Float32Array;
  private pB: Float32Array;

  // Pooled particles
  private pCount: number;
  private px: Float32Array;
  private py: Float32Array;
  private pvx: Float32Array;
  private pvy: Float32Array;
  private pcr: Float32Array;
  private pcg: Float32Array;
  private pcb: Float32Array;
  private plife: Float32Array;

  private pendingSplats: FluidSplat[] = [];
  private latestProbes: ProbeData = emptyProbeData();
  private frameCounter = 0;

  constructor(canvas: HTMLCanvasElement, config: RuntimeSimConfig) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', {alpha: false});
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable');
    }
    this.ctx = ctx;
    this.config = {...config};

    // Keep CPU grid crisp and fast (~112x64) upscaled smoothly with Canvas2D
    this.simW = Math.min(112, Math.max(72, Math.round(config.gridW / 2.5)));
    this.simH = Math.min(64, Math.max(40, Math.round(config.gridH / 2.5)));

    this.offscreen = document.createElement('canvas');
    this.offscreen.width = this.simW;
    this.offscreen.height = this.simH;
    const octx = this.offscreen.getContext('2d');
    if (!octx) {
      throw new Error('Offscreen 2D context unavailable');
    }
    this.offCtx = octx;
    this.imgData = octx.createImageData(this.simW, this.simH);

    const n = this.simW * this.simH;
    this.vx = new Float32Array(n);
    this.vy = new Float32Array(n);
    this.vxTmp = new Float32Array(n);
    this.vyTmp = new Float32Array(n);
    this.dyeR = new Float32Array(n);
    this.dyeG = new Float32Array(n);
    this.dyeB = new Float32Array(n);
    this.dyeRTmp = new Float32Array(n);
    this.dyeGTmp = new Float32Array(n);
    this.dyeBTmp = new Float32Array(n);
    this.curl = new Float32Array(n);
    this.div = new Float32Array(n);
    this.pA = new Float32Array(n);
    this.pB = new Float32Array(n);

    this.pCount = Math.min(320, config.particles);
    this.px = new Float32Array(this.pCount);
    this.py = new Float32Array(this.pCount);
    this.pvx = new Float32Array(this.pCount);
    this.pvy = new Float32Array(this.pCount);
    this.pcr = new Float32Array(this.pCount);
    this.pcg = new Float32Array(this.pCount);
    this.pcb = new Float32Array(this.pCount);
    this.plife = new Float32Array(this.pCount);
    this.seedAmbientPlasma(this.config.paletteId);
  }

  resize(cssWidth: number, cssHeight: number, dpr: number): void {
    const clampedDpr = Math.min(dpr, 1.5);
    const w = Math.max(1, Math.round(cssWidth * clampedDpr));
    const h = Math.max(1, Math.round(cssHeight * clampedDpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  updateConfig(partial: Partial<RuntimeSimConfig>): void {
    this.config = {...this.config, ...partial};
  }

  getConfig(): RuntimeSimConfig {
    return {...this.config};
  }

  getCapabilities(): GpuCapabilities {
    return {
      backend: 'cpu-fallback',
      adapterName: 'Canvas2D Software Fluid Engine',
      shaderF16: false,
      timestampQuery: false,
      subgroups: false,
      sharedWorkgroupTiling: false,
      maxWorkgroupInvocations: 0,
      targetFps: TARGET_FPS,
    };
  }

  seedAmbientPlasma(paletteId: PaletteId = this.config.paletteId): void {
    const w = this.simW;
    const h = this.simH;
    const tau = Math.PI * 2;
    for (let y = 0; y < h; y++) {
      const uy = (y + 0.5) / h;
      const py = uy * tau;
      for (let x = 0; x < w; x++) {
        const ux = (x + 0.5) / w;
        const px = ux * tau;
        const i = y * w + x;

        this.vx[i] =
          (-Math.cos(px * 0.85) * Math.sin(py * 0.95) * 0.95 +
            Math.cos(px * 1.45 - py * 1.35) * 0.55) *
          0.22;
        this.vy[i] =
          (-Math.sin(px * 0.85) * Math.cos(py * 0.95) * 0.9 +
            Math.cos(px * 1.45 - py * 1.35) * 0.55) *
          0.22;

        const wave = 0.5 + 0.5 * Math.sin(px * 1.15 - py * 0.9 + Math.sin(py * 1.6));
        const lum = 0.34 + 0.36 * wave;
        const hue = ux * 0.65 + uy * 0.44 + 0.18 * Math.sin(px * 0.9) * Math.cos(py * 0.85);
        const col = paletteRgb(hue, paletteId);
        this.dyeR[i] = col[0] * lum;
        this.dyeG[i] = col[1] * lum;
        this.dyeB[i] = col[2] * lum;
      }
    }
  }

  clearFluid(reseedAmbient = false): void {
    this.frameCounter = 0;
    this.pendingSplats.length = 0;
    this.vx.fill(0);
    this.vy.fill(0);
    this.dyeR.fill(0);
    this.dyeG.fill(0);
    this.dyeB.fill(0);
    this.pA.fill(0);
    this.pB.fill(0);
    this.plife.fill(0);
    this.latestProbes = emptyProbeData();
    if (reseedAmbient) {
      this.seedAmbientPlasma(this.config.paletteId);
    }
  }

  queueSplat(splat: FluidSplat): void {
    this.pendingSplats.push(splat);
  }

  private idx(x: number, y: number): number {
    const cx = x < 0 ? 0 : x >= this.simW ? this.simW - 1 : x;
    const cy = y < 0 ? 0 : y >= this.simH ? this.simH - 1 : y;
    return cy * this.simW + cx;
  }

  private addPaddleForces(
    u: SimUniformsData,
    posX: number,
    posY: number,
    action: PlayerAction,
    facingDir: number,
    hueOffset: number,
  ): void {
    const w = this.simW;
    const h = this.simH;
    const nozzleX = posX + facingDir * (u.paddleHalfSize.x + 0.012);
    const nozzleY = posY;

    if (action.jet > 0.01) {
      const col = paletteRgb(u.time * 0.14 + hueOffset, u.paletteId);
      const minX = Math.max(0, Math.floor((nozzleX - 0.24) * w));
      const maxX = Math.min(w - 1, Math.ceil((nozzleX + 0.24) * w));
      const minY = Math.max(0, Math.floor((nozzleY - 0.2) * h));
      const maxY = Math.min(h - 1, Math.ceil((nozzleY + 0.2) * h));
      for (let y = minY; y <= maxY; y++) {
        const uy = (y + 0.5) / h;
        const perp = uy - nozzleY;
        const yEnv = Math.exp(-(perp * perp) / (2 * 0.030 * 0.030));
        const mouthY = perp / 0.040;
        if (Math.abs(mouthY) > 4) continue;
        for (let x = minX; x <= maxX; x++) {
          const ux = (x + 0.5) / w;
          const along = (ux - nozzleX) * u.aspect * facingDir;
          const core = along - 0.025;
          const width = core > 0 ? 0.031 : 0.052;
          const xEnv = Math.exp(-(core * core) / (2 * width * width));
          const mask = yEnv * xEnv * action.jet;
          // Match the near-nozzle drive in inject_forces.wgsl.
          const mouthX = (along - 0.005) / 0.015;
          const mouth = Math.exp(-0.5 * (mouthX * mouthX + mouthY * mouthY)) * action.jet;
          if (mask <= 0.001 && mouth <= 0.0004) continue;
          const i = y * w + x;
          const swirl = Math.sin(u.time * 9.0 + uy * 22.0 + hueOffset * 6.283) * 0.55;
          const spreadY = perp * 26.0 + swirl;
          const strength = mask * u.dt * u.turbulenceScale;
          // Match the WebGPU nozzle source. Faster currents pass through without added thrust.
          const axialSpeed = this.vx[i] * facingDir;
          const forward = Math.max(0, 2.5 - axialSpeed) * Math.min(1, strength * 38);
          const mouthKick =
            Math.max(0, 2.1 - axialSpeed) * Math.min(1, mouth * u.dt * u.turbulenceScale * 108);
          this.vx[i] += facingDir * Math.max(forward, mouthKick);
          this.vy[i] += spreadY * strength * 3.1;
          const d = 1.85 * mask * u.dt * 12.0;
          this.dyeR[i] = Math.min(5.0, this.dyeR[i] + col[0] * d);
          this.dyeG[i] = Math.min(5.0, this.dyeG[i] + col[1] * d);
          this.dyeB[i] = Math.min(5.0, this.dyeB[i] + col[2] * d);
        }
      }
    }

    if (action.suction > 0.01) {
      const col = paletteRgb(u.time * 0.18 + hueOffset + 0.45, u.paletteId);
      const rad = 0.54 * u.aspect * 0.65;
      for (let y = 0; y < h; y++) {
        const uy = (y + 0.5) / h;
        const dy = uy - nozzleY;
        if (Math.abs(dy) > rad) continue;
        for (let x = 0; x < w; x++) {
          const ux = (x + 0.5) / w;
          const dx = (ux - nozzleX) * u.aspect;
          const dist = Math.hypot(dx, dy);
          if (dist < rad && dist > 0.004) {
            const f = 1 - dist / rad;
            const pull = (0.35 * f + 0.65 * f * f) * action.suction;
            const dirX = -dx / dist;
            const dirY = -dy / dist;
            const i = y * w + x;
            this.vx[i] += (dirX - dirY * facingDir * 0.34) * 9.5 * pull * u.dt * 2.4;
            this.vy[i] += (dirY + dirX * facingDir * 0.34) * 9.5 * pull * u.dt * 2.4;
            const d = 0.42 * pull * u.dt * 8.0;
            this.dyeR[i] = Math.min(5.0, this.dyeR[i] + col[0] * d);
            this.dyeG[i] = Math.min(5.0, this.dyeG[i] + col[1] * d);
            this.dyeB[i] = Math.min(5.0, this.dyeB[i] + col[2] * d);
          }
        }
      }
    }

    if (action.blastImpulse > 0.01) {
      const col = paletteRgb(u.time * 0.2 + hueOffset, u.paletteId);
      const impulseMag = (4.0 + 10.0 * clamp(action.suctionCharge, 0, 1)) * action.blastImpulse;
      const rad = 0.28;
      for (let y = 0; y < h; y++) {
        const uy = (y + 0.5) / h;
        const dy = uy - nozzleY;
        if (Math.abs(dy) > rad) continue;
        for (let x = 0; x < w; x++) {
          const ux = (x + 0.5) / w;
          const dx = (ux - nozzleX) * u.aspect;
          const dist = Math.hypot(dx, dy);
          if (dist < rad) {
            const nd = Math.max(dist, 0.008);
            const falloff = Math.exp(-(dist * dist) / (2 * 0.1 * 0.1));
            const ox = (dx / nd) * 0.65 + facingDir * 0.75;
            const oy = (dy / nd) * 0.65;
            const olen = Math.hypot(ox, oy) || 1;
            const i = y * w + x;
            this.vx[i] += (ox / olen) * impulseMag * falloff * 0.42;
            this.vy[i] += (oy / olen) * impulseMag * falloff * 0.42;
            const d = 2.6 * falloff * action.blastImpulse;
            this.dyeR[i] = Math.min(5.0, this.dyeR[i] + (col[0] * 0.45 + 0.55) * d);
            this.dyeG[i] = Math.min(5.0, this.dyeG[i] + (col[1] * 0.45 + 0.55) * d);
            this.dyeB[i] = Math.min(5.0, this.dyeB[i] + (col[2] * 0.45 + 0.55) * d);
          }
        }
      }
    }
  }

  private injectForces(u: SimUniformsData, emitters: readonly Emitter[]): void {
    const w = this.simW;
    const h = this.simH;

    // Continuous slow-swirling divergence-free ambient currents + velvety multi-hue replenishment
    if (u.dt > 0) {
      const t = u.time;
      const tau = Math.PI * 2;
      const velScale = u.dt * 0.18;
      const blend = Math.min(1, u.dt * 1.35);
      for (let y = 0; y < h; y++) {
        const uy = (y + 0.5) / h;
        const py = uy * tau;
        const sinPy = Math.sin(py * 0.95 - t * 0.27);
        const cosPy = Math.cos(py * 0.95 - t * 0.27);
        const waveY = Math.sin(py * 1.6 + t * 0.22);
        const cosHueY = Math.cos(py * 0.85 + t * 0.24);
        for (let x = 0; x < w; x++) {
          const ux = (x + 0.5) / w;
          const px = ux * tau;
          const i = y * w + x;

          const diag = Math.cos(px * 1.45 - py * 1.35 + t * 0.44) * 0.34;
          const curlVx = -Math.cos(px * 0.85 + t * 0.34) * sinPy * 0.52 + diag;
          const curlVy = -Math.sin(px * 0.85 + t * 0.34) * cosPy * 0.48 + diag;
          this.vx[i] += curlVx * velScale;
          this.vy[i] += curlVy * velScale;

          const wave = 0.5 + 0.5 * Math.sin(px * 1.15 - py * 0.9 + t * 0.38 + waveY);
          const targetLum = 0.3 + 0.34 * wave;
          const currLum = Math.max(this.dyeR[i], this.dyeG[i], this.dyeB[i]);
          if (currLum < targetLum) {
            const hue =
              t * 0.055 +
              ux * 0.62 +
              uy * 0.42 +
              0.18 * Math.sin(px * 0.9 - t * 0.28) * cosHueY;
            const amb = paletteRgb(hue, u.paletteId);
            const ar = amb[0] * targetLum;
            const ag = amb[1] * targetLum;
            const ab = amb[2] * targetLum;
            this.dyeR[i] += (Math.max(this.dyeR[i], ar) - this.dyeR[i]) * blend;
            this.dyeG[i] += (Math.max(this.dyeG[i], ag) - this.dyeG[i]) * blend;
            this.dyeB[i] += (Math.max(this.dyeB[i], ab) - this.dyeB[i]) * blend;
          }
        }
      }
    }

    if (!u.sandboxMode) {
      this.addPaddleForces(u, u.p1Pos.x, u.p1Pos.y, u.p1Action, 1, 0);
      this.addPaddleForces(u, u.p2Pos.x, u.p2Pos.y, u.p2Action, -1, 0.5);

      // Ball wake
      const bRad = Math.max(u.ballRadius * 2.2, 0.028);
      const speed = Math.hypot(u.ballVel.x, u.ballVel.y);
      const col = paletteRgb(u.time * 0.22 + speed * 0.35, u.paletteId);
      const minX = Math.max(0, Math.floor((u.ballPos.x - 0.08) * w));
      const maxX = Math.min(w - 1, Math.ceil((u.ballPos.x + 0.08) * w));
      const minY = Math.max(0, Math.floor((u.ballPos.y - 0.09) * h));
      const maxY = Math.min(h - 1, Math.ceil((u.ballPos.y + 0.09) * h));
      for (let y = minY; y <= maxY; y++) {
        const dy = (y + 0.5) / h - u.ballPos.y;
        for (let x = minX; x <= maxX; x++) {
          const dx = ((x + 0.5) / w - u.ballPos.x) * u.aspect;
          const mask = Math.exp(-(dx * dx + dy * dy) / (2 * bRad * bRad));
          if (mask > 0.01) {
            const i = y * w + x;
            this.vx[i] += u.ballVel.x * 0.35 * mask * u.dt * 4.5;
            this.vy[i] += u.ballVel.y * 0.35 * mask * u.dt * 4.5;
            const lum = (0.45 + Math.min(speed * 0.6, 1.2)) * mask * u.dt * 10.0;
            this.dyeR[i] = Math.min(5.0, this.dyeR[i] + col[0] * lum);
            this.dyeG[i] = Math.min(5.0, this.dyeG[i] + col[1] * lum);
            this.dyeB[i] = Math.min(5.0, this.dyeB[i] + col[2] * lum);
          }
        }
      }
    }

    // Sandbox pointer brush
    if (u.pointerMode > 0) {
      const col = paletteRgb(u.time * 0.16 + u.pointerPos.x * 0.7, u.paletteId);
      const rad = u.pointerMode === 1 ? 0.14 : 0.25;
      for (let y = 0; y < h; y++) {
        const dy = (y + 0.5) / h - u.pointerPos.y;
        if (Math.abs(dy) > rad) continue;
        for (let x = 0; x < w; x++) {
          const dx = ((x + 0.5) / w - u.pointerPos.x) * u.aspect;
          const dist = Math.hypot(dx, dy);
          if (dist > rad) continue;
          const i = y * w + x;
          if (u.pointerMode === 1) {
            const mask = Math.exp(-(dist * dist) / (2 * 0.048 * 0.048));
            const dl = Math.hypot(u.pointerDelta.x, u.pointerDelta.y);
            const dirX = dl > 0.001 ? u.pointerDelta.x / dl : Math.cos(u.time * 2.5);
            const dirY = dl > 0.001 ? u.pointerDelta.y / dl : Math.sin(u.time * 2.5);
            const mag = Math.max(dl * 28.0, 3.2);
            this.vx[i] += dirX * mag * mask * u.dt * 2.2;
            this.vy[i] += dirY * mag * mask * u.dt * 2.2;
            const d = 1.75 * mask * u.dt * 12.0;
            this.dyeR[i] = Math.min(5.0, this.dyeR[i] + col[0] * d);
            this.dyeG[i] = Math.min(5.0, this.dyeG[i] + col[1] * d);
            this.dyeB[i] = Math.min(5.0, this.dyeB[i] + col[2] * d);
          } else if (u.pointerMode === 2 && dist > 0.004) {
            const f = 1 - dist / rad;
            const inX = -dx / dist;
            const inY = -dy / dist;
            this.vx[i] += (inX * 0.65 - inY * 0.95) * 6.2 * f * f * u.dt * 2.0;
            this.vy[i] += (inY * 0.65 + inX * 0.95) * 6.2 * f * f * u.dt * 2.0;
            const d = 0.45 * f * f * u.dt * 9.0;
            this.dyeR[i] = Math.min(5.0, this.dyeR[i] + col[0] * d);
            this.dyeG[i] = Math.min(5.0, this.dyeG[i] + col[1] * d);
            this.dyeB[i] = Math.min(5.0, this.dyeB[i] + col[2] * d);
          } else if (u.pointerMode === 3) {
            const f = Math.exp(-(dist * dist) / (2 * 0.08 * 0.08));
            const nd = Math.max(dist, 0.006);
            this.vx[i] += (dx / nd) * 9.0 * f * 0.38;
            this.vy[i] += (dy / nd) * 9.0 * f * 0.38;
            const d = 2.4 * f;
            this.dyeR[i] = Math.min(5.0, this.dyeR[i] + (col[0] * 0.55 + 0.45) * d);
            this.dyeG[i] = Math.min(5.0, this.dyeG[i] + (col[1] * 0.55 + 0.45) * d);
            this.dyeB[i] = Math.min(5.0, this.dyeB[i] + (col[2] * 0.55 + 0.45) * d);
          }
        }
      }
    }

    // Persistent Emitters (honor u.emitterCount to match inject_forces.wgsl)
    const emitterCount = Math.min(Math.max(0, u.emitterCount), emitters.length, MAX_EMITTERS);
    for (let eIdx = 0; eIdx < emitterCount; eIdx++) {
      const e = emitters[eIdx];
      if (!e.active) continue;
      const col = paletteRgb(u.time * 0.14 + e.hueOffset, u.paletteId);
      const rad = e.mode === 2 ? 0.24 : 0.14;
      for (let y = 0; y < h; y++) {
        const dy = (y + 0.5) / h - e.pos.y;
        if (Math.abs(dy) > rad) continue;
        for (let x = 0; x < w; x++) {
          const dx = ((x + 0.5) / w - e.pos.x) * u.aspect;
          const dist = Math.hypot(dx, dy);
          if (dist > rad) continue;
          const i = y * w + x;
          if (e.mode === 1) {
            const mask = Math.exp(-(dist * dist) / (2 * 0.044 * 0.044));
            this.vx[i] += e.dir.x * e.strength * mask * u.dt * 2.0;
            this.vy[i] += e.dir.y * e.strength * mask * u.dt * 2.0;
            const d = 1.45 * mask * u.dt * 11.0;
            this.dyeR[i] = Math.min(5.0, this.dyeR[i] + col[0] * d);
            this.dyeG[i] = Math.min(5.0, this.dyeG[i] + col[1] * d);
            this.dyeB[i] = Math.min(5.0, this.dyeB[i] + col[2] * d);
          } else if (e.mode === 2 && dist > 0.004) {
            const f = 1 - dist / rad;
            const inX = -dx / dist;
            const inY = -dy / dist;
            this.vx[i] += (inX * 0.35 - inY * 1.1) * e.strength * f * f * u.dt * 1.8;
            this.vy[i] += (inY * 0.35 + inX * 1.1) * e.strength * f * f * u.dt * 1.8;
            const d = 0.55 * f * f * u.dt * 9.0;
            this.dyeR[i] = Math.min(5.0, this.dyeR[i] + col[0] * d);
            this.dyeG[i] = Math.min(5.0, this.dyeG[i] + col[1] * d);
            this.dyeB[i] = Math.min(5.0, this.dyeB[i] + col[2] * d);
          } else {
            const pulse = 0.5 + 0.5 * Math.sin(u.time * 4.5 + e.hueOffset * 6.283);
            const mask = Math.exp(-(dist * dist) / (2 * 0.055 * 0.055)) * pulse;
            const nd = Math.max(dist, 0.006);
            this.vx[i] += (dx / nd) * e.strength * mask * u.dt * 2.4;
            this.vy[i] += (dy / nd) * e.strength * mask * u.dt * 2.4;
            const d = 1.3 * mask * u.dt * 10.0;
            this.dyeR[i] = Math.min(5.0, this.dyeR[i] + col[0] * d);
            this.dyeG[i] = Math.min(5.0, this.dyeG[i] + col[1] * d);
            this.dyeB[i] = Math.min(5.0, this.dyeB[i] + col[2] * d);
          }
        }
      }
    }

    // Queued manual splats
    for (const sp of this.pendingSplats) {
      const r = sp.radius ?? 0.048;
      for (let y = 0; y < h; y++) {
        const dy = (y + 0.5) / h - sp.y;
        if (Math.abs(dy) > r * 3) continue;
        for (let x = 0; x < w; x++) {
          const dx = ((x + 0.5) / w - sp.x) * u.aspect;
          const mask = Math.exp(-(dx * dx + dy * dy) / (2 * r * r));
          if (mask > 0.005) {
            const i = y * w + x;
            this.vx[i] += sp.vx * mask;
            this.vy[i] += sp.vy * mask;
            this.dyeR[i] = Math.min(5.0, this.dyeR[i] + sp.rgb[0] * mask * 1.5);
            this.dyeG[i] = Math.min(5.0, this.dyeG[i] + sp.rgb[1] * mask * 1.5);
            this.dyeB[i] = Math.min(5.0, this.dyeB[i] + sp.rgb[2] * mask * 1.5);
          }
        }
      }
    }
    this.pendingSplats.length = 0;
  }

  private sampleField(field: Float32Array, fx: number, fy: number): number {
    const x = clamp(fx, 0, this.simW - 1.001);
    const y = clamp(fy, 0, this.simH - 1.001);
    const x0 = Math.floor(x);
    const y0 = Math.floor(y);
    const tx = x - x0;
    const ty = y - y0;
    const w = this.simW;
    const i00 = y0 * w + x0;
    const i10 = i00 + 1;
    const i01 = i00 + w;
    const i11 = i01 + 1;
    const a = field[i00] * (1 - tx) + field[i10] * tx;
    const b = field[i01] * (1 - tx) + field[i11] * tx;
    return a * (1 - ty) + b * ty;
  }

  private solveFluid(u: SimUniformsData): void {
    const w = this.simW;
    const h = this.simH;
    const dt = u.dt;

    // Advect velocity
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const px = x - dt * this.vx[i] * w * 0.42;
        const py = y - dt * this.vy[i] * h * 0.42;
        let nvx = this.sampleField(this.vx, px, py) * u.velDissipation;
        let nvy = this.sampleField(this.vy, px, py) * u.velDissipation;
        const mag = Math.hypot(nvx, nvy);
        if (mag > 18) {
          nvx *= 18 / mag;
          nvy *= 18 / mag;
        }
        this.vxTmp[i] = nvx;
        this.vyTmp[i] = nvy;
      }
    }
    this.vx.set(this.vxTmp);
    this.vy.set(this.vyTmp);

    // Vorticity curl + confinement
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        this.curl[i] =
          0.5 * (this.vy[i + 1] - this.vy[i - 1] - (this.vx[i + w] - this.vx[i - w]));
      }
    }
    const vScale = u.vorticityStrength * u.turbulenceScale * dt * 0.25;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        const gx = Math.abs(this.curl[i + 1]) - Math.abs(this.curl[i - 1]);
        const gy = Math.abs(this.curl[i + w]) - Math.abs(this.curl[i - w]);
        const len = Math.hypot(gx, gy) + 1e-5;
        const c = this.curl[i];
        this.vx[i] += (gy / len) * c * vScale;
        this.vy[i] -= (gx / len) * c * vScale;
      }
    }

    // Divergence & warm-start pressure (with physical vacuum sink terms matching divergence.wgsl)
    const p1Suck = !u.sandboxMode && u.p1Action.suction > 0.01;
    const p2Suck = !u.sandboxMode && u.p2Action.suction > 0.01;
    const p1NozzleX = u.p1Pos.x + (u.paddleHalfSize.x + 0.012);
    const p2NozzleX = u.p2Pos.x - (u.paddleHalfSize.x + 0.012);
    const resScale = clamp(180 / Math.max(48, h), 0.5, 3.0);
    const sinkInvTwoSig2 = 1 / (2 * 0.052 * 0.052);
    for (let y = 1; y < h - 1; y++) {
      const uy = (y + 0.5) / h;
      const dy1 = uy - u.p1Pos.y;
      const dy2 = uy - u.p2Pos.y;
      for (let x = 1; x < w - 1; x++) {
        const i = y * w + x;
        let d = 0.5 * (this.vx[i + 1] - this.vx[i - 1] + (this.vy[i + w] - this.vy[i - w]));
        if (p1Suck || p2Suck) {
          const ux = (x + 0.5) / w;
          if (p1Suck) {
            const dx1 = (ux - p1NozzleX) * u.aspect;
            d += 2.6 * resScale * u.p1Action.suction * Math.exp(-(dx1 * dx1 + dy1 * dy1) * sinkInvTwoSig2);
          }
          if (p2Suck) {
            const dx2 = (ux - p2NozzleX) * u.aspect;
            d += 2.6 * resScale * u.p2Action.suction * Math.exp(-(dx2 * dx2 + dy2 * dy2) * sinkInvTwoSig2);
          }
        }
        this.div[i] = d;
        this.pA[i] *= 0.8;
      }
    }

    // Jacobi iterations (14 iterations on compact CPU grid gives long-range vacuum pressure well)
    const iters = Math.min(16, Math.max(12, Math.round(this.config.jacobiIters / 2)));
    let src = this.pA;
    let dst = this.pB;
    for (let k = 0; k < iters; k++) {
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const i = y * w + x;
          dst[i] = (src[i - 1] + src[i + 1] + src[i - w] + src[i + w] - this.div[i]) * 0.25;
        }
      }
      const tmp = src;
      src = dst;
      dst = tmp;
    }

    // Gradient subtract & boundary conditions
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const pL = src[this.idx(x - 1, y)];
        const pR = src[this.idx(x + 1, y)];
        const pB = src[this.idx(x, y - 1)];
        const pT = src[this.idx(x, y + 1)];
        this.vx[i] -= 0.5 * (pR - pL);
        this.vy[i] -= 0.5 * (pT - pB);
        if (y === 0 || y === h - 1) this.vy[i] = 0;
        if (x <= 1 || x >= w - 2) {
          this.vx[i] *= 0.85;
          this.vy[i] *= 0.85;
        }
      }
    }

    // Advect dye (with gentle core absorption inside active vacuum apertures)
    const drainInvTwoSig2 = 1 / (2 * 0.036 * 0.036);
    for (let y = 0; y < h; y++) {
      const uy = (y + 0.5) / h;
      const dy1 = uy - u.p1Pos.y;
      const dy2 = uy - u.p2Pos.y;
      for (let x = 0; x < w; x++) {
        const i = y * w + x;
        const px = x - dt * this.vx[i] * w * 0.42;
        const py = y - dt * this.vy[i] * h * 0.42;
        const edge = x === 0 || x === w - 1 ? 0.96 : 1.0;
        let drain = 0;
        if (p1Suck || p2Suck) {
          const ux = (x + 0.5) / w;
          if (p1Suck) {
            const dx1 = (ux - p1NozzleX) * u.aspect;
            drain += Math.min(0.28, u.p1Action.suction * Math.exp(-(dx1 * dx1 + dy1 * dy1) * drainInvTwoSig2) * 0.28);
          }
          if (p2Suck) {
            const dx2 = (ux - p2NozzleX) * u.aspect;
            drain += Math.min(0.28, u.p2Action.suction * Math.exp(-(dx2 * dx2 + dy2 * dy2) * drainInvTwoSig2) * 0.28);
          }
        }
        const dec = u.dyeDissipation * edge * (1 - Math.min(0.45, drain));
        this.dyeRTmp[i] = this.sampleField(this.dyeR, px, py) * dec;
        this.dyeGTmp[i] = this.sampleField(this.dyeG, px, py) * dec;
        this.dyeBTmp[i] = this.sampleField(this.dyeB, px, py) * dec;
      }
    }
    this.dyeR.set(this.dyeRTmp);
    this.dyeG.set(this.dyeGTmp);
    this.dyeB.set(this.dyeBTmp);
  }

  private updateParticles(u: SimUniformsData): void {
    const dt = u.dt;
    let seed = (this.frameCounter * 1664525 + 1013904223) >>> 0;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let i = 0; i < this.pCount; i++) {
      this.plife[i] -= dt * 0.55;
      if (
        this.plife[i] <= 0 ||
        this.px[i] < 0.01 ||
        this.px[i] > 0.99 ||
        this.py[i] < 0.01 ||
        this.py[i] > 0.99
      ) {
        let sx = rand();
        let sy = rand();
        const r3 = rand();
        if (!u.sandboxMode) {
          if (r3 < 0.35 && u.p1Action.jet > 0.05) {
            sx = u.p1Pos.x + 0.03 + rand() * 0.05;
            sy = u.p1Pos.y + (rand() - 0.5) * 0.14;
          } else if (r3 < 0.7 && u.p2Action.jet > 0.05) {
            sx = u.p2Pos.x - 0.03 - rand() * 0.05;
            sy = u.p2Pos.y + (rand() - 0.5) * 0.14;
          } else if (r3 < 0.85) {
            sx = u.ballPos.x + (rand() - 0.5) * 0.04;
            sy = u.ballPos.y + (rand() - 0.5) * 0.04;
          }
        }
        sx = clamp(sx, 0.02, 0.98);
        sy = clamp(sy, 0.02, 0.98);
        const gi = this.idx(Math.floor(sx * this.simW), Math.floor(sy * this.simH));
        const dr = this.dyeR[gi];
        const dg = this.dyeG[gi];
        const db = this.dyeB[gi];
        const sum = dr + dg + db;
        this.px[i] = sx;
        this.py[i] = sy;
        this.pvx[i] = this.vx[gi];
        this.pvy[i] = this.vy[gi];
        if (sum > 0.06) {
          this.pcr[i] = clamp(dr * 1.4, 0, 1);
          this.pcg[i] = clamp(dg * 1.4, 0, 1);
          this.pcb[i] = clamp(db * 1.4, 0, 1);
          this.plife[i] = 0.55 + 0.45 * rand();
        } else {
          this.plife[i] = 0.1;
        }
      } else {
        const gi = this.idx(
          Math.floor(this.px[i] * this.simW),
          Math.floor(this.py[i] * this.simH),
        );
        this.pvx[i] = this.pvx[i] * 0.65 + this.vx[gi] * 0.35;
        this.pvy[i] = this.pvy[i] * 0.65 + this.vy[gi] * 0.35;
        this.px[i] += this.pvx[i] * dt * 0.26;
        this.py[i] += this.pvy[i] * dt * 0.26;
      }
    }
  }

  private sampleProbes(u: SimUniformsData): ProbeData {
    const sampleAt = (ux: number, uy: number): {x: number; y: number} => {
      const fx = clamp(ux, 0, 0.999) * (this.simW - 1);
      const fy = clamp(uy, 0, 0.999) * (this.simH - 1);
      return {
        x: this.sampleField(this.vx, fx, fy),
        y: this.sampleField(this.vy, fx, fy),
      };
    };

    const ballV = sampleAt(u.ballPos.x, u.ballPos.y);
    const spd = Math.hypot(u.ballVel.x, u.ballVel.y);
    const dx = spd > 1e-3 ? u.ballVel.x / spd : 1;
    const dy = spd > 1e-3 ? u.ballVel.y / spd : 0;

    const l1 = sampleAt(clamp(u.ballPos.x + dx * 0.1, 0.02, 0.98), clamp(u.ballPos.y + dy * 0.1, 0.02, 0.98));
    const l2 = sampleAt(clamp(u.ballPos.x + dx * 0.22, 0.02, 0.98), clamp(u.ballPos.y + dy * 0.22, 0.02, 0.98));
    const l3 = sampleAt(clamp(u.p2Pos.x - 0.08, 0.02, 0.98), u.ballPos.y);

    let energySum = 0;
    let maxSpd = 0;
    let hasNaN = false;
    for (let gy = 0; gy < 4; gy++) {
      for (let gx = 0; gx < 8; gx++) {
        const i = this.idx(
          Math.floor(((gx + 0.5) / 8) * this.simW),
          Math.floor(((gy + 0.5) / 4) * this.simH),
        );
        const s = Math.hypot(this.vx[i], this.vy[i]);
        if (!Number.isFinite(s)) {
          hasNaN = true;
        } else {
          energySum += s;
          if (s > maxSpd) maxSpd = s;
        }
      }
    }

    return {
      ballVelX: Number.isFinite(ballV.x) ? ballV.x : 0,
      ballVelY: Number.isFinite(ballV.y) ? ballV.y : 0,
      aiLookahead: [l1, l2, l3],
      kineticEnergy: energySum / 32,
      maxSpeed: maxSpd,
      gpuHasNaN: hasNaN,
    };
  }

  private render(u: SimUniformsData): void {
    const w = this.simW;
    const h = this.simH;
    const data = this.imgData.data;

    for (let i = 0; i < w * h; i++) {
      let r = this.dyeR[i];
      let g = this.dyeG[i];
      let b = this.dyeB[i];
      const density = Math.max(r, g, b);
      const p = i * 4;
      if (density < 0.002) {
        data[p] = 0;
        data[p + 1] = 0;
        data[p + 2] = 0;
        data[p + 3] = 255;
        continue;
      }

      const speed = Math.hypot(this.vx[i], this.vy[i]);
      const shimmer = 1 + Math.min(0.45, speed * 0.25);
      r *= shimmer;
      g *= shimmer;
      b *= shimmer;

      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = r / (1 + 0.36 * r);
      g = g / (1 + 0.36 * g);
      b = b / (1 + 0.36 * b);
      if (luma > 1.4) {
        const hot = clamp((luma - 1.4) * 0.42, 0, 0.78);
        r = r + (1 - r) * hot;
        g = g + (0.99 - g) * hot;
        b = b + (0.98 - b) * hot;
      }

      const floorMask = clamp((density - 0.002) / 0.016, 0, 1);
      data[p] = clamp(Math.round(r * floorMask * 255), 0, 255);
      data[p + 1] = clamp(Math.round(g * floorMask * 255), 0, 255);
      data[p + 2] = clamp(Math.round(b * floorMask * 255), 0, 255);
      data[p + 3] = 255;
    }

    this.offCtx.putImageData(this.imgData, 0, 0);

    const cw = this.canvas.width;
    const ch = this.canvas.height;
    const ctx = this.ctx;

    ctx.save();
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, cw, ch);

    const shakeX = -u.shakeOffset.x * cw;
    const shakeY = -u.shakeOffset.y * ch;
    ctx.translate(shakeX, shakeY);

    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.offscreen, 0, 0, cw, ch);

    // Additive plasma micro-particles
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < this.pCount; i++) {
      const life = this.plife[i];
      if (life <= 0.05) continue;
      const alpha = Math.min(1, life * 2) * Math.min(1, (1 - life) * 3) * 0.72;
      if (alpha <= 0.02) continue;
      const sx = this.px[i] * cw;
      const sy = this.py[i] * ch;
      const rad = Math.max(1.5, ch * 0.0032 * (0.65 + 0.55 * life));
      ctx.fillStyle = `rgba(${Math.round(this.pcr[i] * 255)}, ${Math.round(this.pcg[i] * 255)}, ${Math.round(this.pcb[i] * 255)}, ${alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalCompositeOperation = 'source-over';

    // Gameplay SDF entities
    if (!u.sandboxMode) {
      // Faint dotted center line
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
      ctx.lineWidth = Math.max(1.5, ch * 0.003);
      ctx.setLineDash([ch * 0.018, ch * 0.018]);
      ctx.beginPath();
      ctx.moveTo(cw * 0.5, 0);
      ctx.lineTo(cw * 0.5, ch);
      ctx.stroke();
      ctx.setLineDash([]);

      this.drawPaddle(ctx, cw, ch, u.p1Pos.x, u.p1Pos.y, u.paddleHalfSize.x, u.paddleHalfSize.y, u.p1Action, u.shockwaveAgeP1, 1, u.time, u.paletteId, 0);
      this.drawPaddle(ctx, cw, ch, u.p2Pos.x, u.p2Pos.y, u.paddleHalfSize.x, u.paddleHalfSize.y, u.p2Action, u.shockwaveAgeP2, -1, u.time, u.paletteId, 0.5);

      // Goal flash drawn BEFORE the ball so it never washes out the ball
      if (Math.abs(u.goalFlash) > 0.005) {
        const left = u.goalFlash < 0;
        const grad = ctx.createLinearGradient(left ? 0 : cw, 0, left ? cw * 0.16 : cw * 0.84, 0);
        const alpha = Math.abs(u.goalFlash) * 0.7;
        grad.addColorStop(0, `rgba(255,255,255,${alpha.toFixed(3)})`);
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = grad;
        ctx.fillRect(left ? 0 : cw * 0.84, 0, cw * 0.16, ch);
      }

      // Ball readability: opaque dark center + thin crisp bright outline drawn over all plasma/flash effects
      const bx = u.ballPos.x * cw;
      const by = u.ballPos.y * ch;
      const br = u.ballRadius * ch;
      const outlineR = br + Math.max(2.0, ch * 0.0028);

      const bSpd = Math.hypot(u.ballVel.x, u.ballVel.y);
      if (bSpd > 0.05) {
        const tailLen = Math.min(ch * 0.06, bSpd * ch * 0.032);
        const tx = bx - (u.ballVel.x / bSpd) * tailLen;
        const ty = by - (u.ballVel.y / bSpd) * tailLen;
        const grad = ctx.createLinearGradient(bx, by, tx, ty);
        grad.addColorStop(0, 'rgba(255,255,255,0.32)');
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.strokeStyle = grad;
        ctx.lineWidth = br * 1.3;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(bx, by);
        ctx.lineTo(tx, ty);
        ctx.stroke();
      }

      const bHalo = ctx.createRadialGradient(bx, by, outlineR, bx, by, br * 2.4);
      bHalo.addColorStop(0, 'rgba(255,255,255,0.34)');
      bHalo.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = bHalo;
      ctx.beginPath();
      ctx.arc(bx, by, br * 2.4, 0, Math.PI * 2);
      ctx.fill();

      // Thin crisp bright outline
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(bx, by, outlineR, 0, Math.PI * 2);
      ctx.fill();

      // Opaque dark center (matches BALL_RADIUS)
      ctx.fillStyle = '#040508';
      ctx.beginPath();
      ctx.arc(bx, by, br, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }

  private drawPaddle(
    ctx: CanvasRenderingContext2D,
    cw: number,
    ch: number,
    px: number,
    py: number,
    hw: number,
    hh: number,
    action: PlayerAction,
    shockAge: number,
    facingDir: number,
    time: number,
    paletteId: PaletteId,
    hueOffset: number,
  ): void {
    const cx = px * cw;
    const cy = py * ch;
    const pw = hw * cw * 2;
    const ph = hh * ch * 2;
    const r = Math.min(pw * 0.5, ph * 0.5);

    const col = paletteRgb(time * 0.14 + hueOffset, paletteId);
    const rgbStr = `${Math.round(col[0] * 255)}, ${Math.round(col[1] * 255)}, ${Math.round(col[2] * 255)}`;

    // Seamless additive directional jet nozzle flare (no clipped circle edge)
    if (action.jet > 0.02) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      const nx = cx + facingDir * (pw * 0.65);
      const radius = ch * 0.11;
      const flare = ctx.createRadialGradient(nx, cy, 1, nx + facingDir * ch * 0.025, cy, radius);
      flare.addColorStop(0, `rgba(255,255,255,${(action.jet * 0.65).toFixed(3)})`);
      flare.addColorStop(0.28, `rgba(${rgbStr},${(action.jet * 0.42).toFixed(3)})`);
      flare.addColorStop(0.65, `rgba(${rgbStr},${(action.jet * 0.12).toFixed(3)})`);
      flare.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = flare;
      ctx.beginPath();
      ctx.arc(nx + facingDir * ch * 0.025, cy, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Inward suction rings + charge arc
    if (action.suction > 0.02 || action.suctionCharge > 0.02) {
      const nx = cx + facingDir * (pw * 0.5);
      if (action.suction > 0.02) {
        for (let k = 0; k < 2; k++) {
          const phase = (1 - ((time * 2.2 + k * 0.5) % 1)) * ch * 0.18 + ch * 0.02;
          ctx.strokeStyle = `rgba(${rgbStr},${(action.suction * 0.45 * (1 - phase / (ch * 0.2))).toFixed(3)})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(nx, cy, phase, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
      if (action.suctionCharge > 0.02) {
        const arcR = ch * 0.095;
        const start = facingDir > 0 ? -action.suctionCharge * 1.8 : Math.PI - action.suctionCharge * 1.8;
        const end = facingDir > 0 ? action.suctionCharge * 1.8 : Math.PI + action.suctionCharge * 1.8;
        ctx.strokeStyle = 'rgba(235, 248, 255, 0.85)';
        ctx.lineWidth = Math.max(2, ch * 0.004);
        ctx.beginPath();
        ctx.arc(nx, cy, arcR, start, end);
        ctx.stroke();
      }
    }

    // Shockwave ring
    if (shockAge >= 0 && shockAge < 0.32) {
      const t = shockAge / 0.32;
      const nx = cx + facingDir * (pw * 0.5);
      const ringR = ch * (0.03 + t * 0.34);
      const alpha = (1 - t) * (1 - t) * 0.9;
      ctx.strokeStyle = `rgba(255,255,255,${alpha.toFixed(3)})`;
      ctx.lineWidth = Math.max(2, ch * 0.012 * (1 - t * 0.6));
      ctx.beginPath();
      ctx.arc(nx, cy, ringR, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Subtle dark contrast rim + crisp glowing white capsule paddle over full-canvas fluid
    ctx.fillStyle = 'rgba(0, 0, 0, 0.42)';
    ctx.beginPath();
    ctx.roundRect(cx - pw * 0.95, cy - ph * 0.56, pw * 1.9, ph * 1.12, r * 1.8);
    ctx.fill();

    ctx.fillStyle = 'rgba(255, 255, 255, 0.22)';
    ctx.beginPath();
    ctx.roundRect(cx - pw * 0.78, cy - ph * 0.53, pw * 1.56, ph * 1.06, r * 1.5);
    ctx.fill();

    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.roundRect(cx - pw * 0.5, cy - ph * 0.5, pw, ph, r);
    ctx.fill();
  }

  async step(
    uniforms: SimUniformsData,
    emitters: readonly Emitter[],
    _syncReadback = false,
  ): Promise<ProbeData> {
    this.frameCounter++;
    this.injectForces(uniforms, emitters);
    this.solveFluid(uniforms);
    this.updateParticles(uniforms);
    this.latestProbes = this.sampleProbes(uniforms);
    this.render(uniforms);
    return this.latestProbes;
  }

  getLatestProbes(): ProbeData {
    return this.latestProbes;
  }

  getGpuErrors(): GpuErrorRecord[] {
    return [];
  }

  getLastGpuPassTimings(): Record<string, number> {
    return {};
  }

  async getCanvasMetrics(): Promise<CanvasMetrics> {
    const w = Math.max(1, this.canvas.width);
    const h = Math.max(1, this.canvas.height);
    const img = this.ctx.getImageData(0, 0, w, h);
    return computeMetricsFromRgba(img.data, w, h, false);
  }

  async captureFrameDataURL(): Promise<string> {
    return this.canvas.toDataURL('image/png');
  }

  destroy(): void {
    // Nothing to release for Canvas2D
  }
}
