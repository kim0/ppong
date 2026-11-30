import {TARGET_FPS} from '../config';
import type {GpuCapabilities, PerfReport, RuntimeSimConfig} from '../types';

const MAX_SAMPLES = 300;
const SPARKLINE_SAMPLES = 60;

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx];
}

/** Fixed-capacity zero-shift ring buffer for 120Hz+ telemetry recording. */
class FloatRingBuffer {
  private buf: Float64Array;
  private head = 0;
  private count = 0;

  constructor(capacity: number) {
    this.buf = new Float64Array(capacity);
  }

  push(val: number): void {
    this.buf[this.head] = val;
    this.head = (this.head + 1) % this.buf.length;
    if (this.count < this.buf.length) this.count++;
  }

  clear(): void {
    this.head = 0;
    this.count = 0;
  }

  get length(): number {
    return this.count;
  }

  toSortedArray(): number[] {
    const out = new Array<number>(this.count);
    const cap = this.buf.length;
    const start = this.count < cap ? 0 : this.head;
    for (let i = 0; i < this.count; i++) {
      out[i] = this.buf[(start + i) % cap];
    }
    out.sort((a, b) => a - b);
    return out;
  }

  recent(limit: number): number[] {
    const n = Math.min(this.count, limit);
    const out = new Array<number>(n);
    const cap = this.buf.length;
    const start = (this.head - n + cap) % cap;
    for (let i = 0; i < n; i++) {
      out[i] = Number(this.buf[(start + i) % cap].toFixed(2));
    }
    return out;
  }

  mean(): number {
    if (this.count === 0) return 0;
    const cap = this.buf.length;
    const start = this.count < cap ? 0 : this.head;
    let sum = 0;
    for (let i = 0; i < this.count; i++) {
      sum += this.buf[(start + i) % cap];
    }
    return sum / this.count;
  }
}

export class PerfTracker {
  private frameTimes = new FloatRingBuffer(MAX_SAMPLES);
  private cpuStepTimes = new FloatRingBuffer(MAX_SAMPLES);
  private passHistory = new Map<string, FloatRingBuffer>();
  private slowConsecutiveFrames = 0;

  record(frameMs: number, cpuStepMs: number, gpuPasses: Record<string, number>): void {
    if (Number.isFinite(frameMs) && frameMs >= 0) {
      this.frameTimes.push(frameMs);
    }
    if (Number.isFinite(cpuStepMs) && cpuStepMs >= 0) {
      this.cpuStepTimes.push(cpuStepMs);
    }

    for (const [name, ms] of Object.entries(gpuPasses)) {
      if (!Number.isFinite(ms) || ms < 0) continue;
      let ring = this.passHistory.get(name);
      if (!ring) {
        ring = new FloatRingBuffer(MAX_SAMPLES);
        this.passHistory.set(name, ring);
      }
      ring.push(ms);
    }
  }

  /**
   * Adaptive 120Hz/60Hz performance guardrail: steps down Jacobi iterations / particles
   * only when rolling p95 exceeds budget for 90 consecutive frames (disabled in ?autotest=1).
   */
  evaluateGuardrail(
    config: RuntimeSimConfig,
    backend: 'webgpu' | 'cpu-fallback' = 'webgpu',
    isMobile = false,
  ): Partial<RuntimeSimConfig> | null {
    if (!config.dynamicGuardrail || this.frameTimes.length < 45) {
      return null;
    }
    const sorted = this.frameTimes.toSortedArray();
    const p95 = percentile(sorted, 0.95);
    // Use the 60Hz frame-interval budget (16.67ms + jitter margin) so healthy 60Hz displays
    // never falsely trigger a downgrade from raw rAF pacing.
    void backend;
    void isMobile;
    const budgetMs = 18.5;
    if (p95 > budgetMs) {
      this.slowConsecutiveFrames++;
    } else {
      this.slowConsecutiveFrames = 0;
      return null;
    }

    if (this.slowConsecutiveFrames < 90) {
      return null;
    }
    this.slowConsecutiveFrames = 0;

    if (config.jacobiIters > 20) {
      return {jacobiIters: 20, particles: Math.min(config.particles, 2048)};
    }
    if (config.jacobiIters > 14) {
      return {jacobiIters: 14, particles: Math.min(config.particles, 1024)};
    }
    return null;
  }

  reset(): void {
    this.frameTimes.clear();
    this.cpuStepTimes.clear();
    this.passHistory.clear();
    this.slowConsecutiveFrames = 0;
  }

  getReport(
    capabilities: GpuCapabilities,
    config: RuntimeSimConfig,
  ): PerfReport {
    const fSorted = this.frameTimes.toSortedArray();
    const cSorted = this.cpuStepTimes.toSortedArray();
    const avgMs = this.frameTimes.length > 0 ? this.frameTimes.mean() : 1000 / TARGET_FPS;

    const gpuPassesMs: Record<string, {p50: number; p95: number}> = {};
    for (const [name, ring] of this.passHistory.entries()) {
      const s = ring.toSortedArray();
      gpuPassesMs[name] = {
        p50: Number(percentile(s, 0.5).toFixed(3)),
        p95: Number(percentile(s, 0.95).toFixed(3)),
      };
    }

    return {
      backend: capabilities.backend,
      targetFps: TARGET_FPS,
      samples: this.frameTimes.length,
      fpsAvg: avgMs > 0.01 ? Number((1000 / avgMs).toFixed(1)) : 0,
      frameMs: {
        p50: Number(percentile(fSorted, 0.5).toFixed(2)),
        p95: Number(percentile(fSorted, 0.95).toFixed(2)),
        p99: Number(percentile(fSorted, 0.99).toFixed(2)),
        max: Number((fSorted[fSorted.length - 1] ?? 0).toFixed(2)),
      },
      cpuStepMs: {
        p50: Number(percentile(cSorted, 0.5).toFixed(2)),
        p95: Number(percentile(cSorted, 0.95).toFixed(2)),
      },
      recentFrameMs: this.frameTimes.recent(SPARKLINE_SAMPLES),
      gpuTimestampSupported: capabilities.timestampQuery,
      gpuPassesMs,
      capabilities: {...capabilities},
      config: {
        gridW: config.gridW,
        gridH: config.gridH,
        jacobiIters: config.jacobiIters,
        particles: config.particles,
        dpr: config.dpr,
      },
    };
  }
}
