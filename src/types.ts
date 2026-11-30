export type GameMode = 'title' | 'playing' | 'paused' | 'gameover' | 'sandbox';
export type PlaySubMode = '1p' | '2p';
export type ControlScheme = 'gesture' | 'split-thumb';
export type SandboxTool = 'jet' | 'vortex' | 'blast' | 'emitter';
export type PaletteId = 0 | 1 | 2 | 3;

export interface Vec2 {
  x: number;
  y: number;
}

export interface Emitter {
  pos: Vec2;
  dir: Vec2;
  mode: 1 | 2 | 3; // 1 = jet, 2 = vortex, 3 = blast pulse
  strength: number;
  hueOffset: number;
  active: boolean;
}

export interface FluidSplat {
  x: number;
  y: number;
  vx: number;
  vy: number;
  rgb: [number, number, number];
  radius?: number;
}

export interface PlayerAction {
  jet: number; // 0..1
  suction: number; // 0..1
  blastImpulse: number; // 0..1 (release strength for one frame)
  suctionCharge: number; // 0..1
}

export interface PlayerInputState {
  targetY: number | null; // normalized [0..1] or null if relative/keyboard
  moveDir: number; // -1..+1 keyboard velocity
  jet: number; // 0..1
  suction: number; // 0..1
}

export interface PaddleState {
  x: number;
  y: number;
  vy: number;
  halfWidth: number;
  halfHeight: number;
  action: PlayerAction;
  shockwaveAge: number; // 0..0.35, < 0 inactive
  blastMeterResidual: number; // 0..1 display only
  hitFlash: number; // 0..1
}

export interface BallState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  serveTimer: number; // > 0 brief pause before serve launch
  serveDir: -1 | 1;
  lastHitBy: 0 | 1 | 2;
}

export interface ProbeData {
  ballVelX: number;
  ballVelY: number;
  aiLookahead: [Vec2, Vec2, Vec2];
  kineticEnergy: number;
  maxSpeed: number;
  gpuHasNaN: boolean;
}

export interface RunStats {
  levelReached: number;
  bestLevel: number;
  longestRally: number;
  bestRally: number;
  peakBallSpeed: number;
  p1Score: number;
  p2Score: number;
  winner: 0 | 1 | 2;
}

export interface RuntimeSimConfig {
  gridW: number;
  gridH: number;
  jacobiIters: number;
  particles: number;
  dpr: number;
  velDissipation: number;
  dyeDissipation: number;
  vorticityStrength: number;
  paletteId: PaletteId;
  dynamicGuardrail: boolean;
}

export interface SimUniformsData {
  gridW: number;
  gridH: number;
  dt: number;
  time: number;
  velDissipation: number;
  dyeDissipation: number;
  vorticityStrength: number;
  turbulenceScale: number;
  aspect: number;
  level: number;
  p1Pos: Vec2;
  p2Pos: Vec2;
  paddleHalfSize: Vec2;
  ballPos: Vec2;
  ballVel: Vec2;
  ballRadius: number;
  shockwaveAgeP1: number;
  p1Action: PlayerAction;
  p2Action: PlayerAction;
  pointerPos: Vec2;
  pointerDelta: Vec2;
  shockwaveAgeP2: number;
  goalFlash: number;
  sandboxMode: boolean;
  paletteId: PaletteId;
  pointerMode: 0 | 1 | 2 | 3;
  emitterCount: number;
  shakeOffset: Vec2;
}

/**
 * Canonical SimUniforms byte contract (must match src/gpu/shaders/common.wgsl).
 */
export const SIM_UNIFORMS_BYTES = 176;
export const EMITTER_STRIDE_BYTES = 32;
export const MAX_EMITTERS = 16;
export const PROBE_BUFFER_FLOATS = 16;
export const PROBE_BUFFER_BYTES = PROBE_BUFFER_FLOATS * 4;

export const SIM_UNIFORM_OFFSETS = {
  gridSize: 0,
  invGridSize: 8,
  dt: 16,
  time: 20,
  velDissipation: 24,
  dyeDissipation: 28,
  vorticityStrength: 32,
  turbulenceScale: 36,
  aspect: 40,
  level: 44,
  p1Pos: 48,
  p2Pos: 56,
  paddleHalfSize: 64,
  ballPos: 72,
  ballVel: 80,
  ballRadius: 88,
  shockwaveAgeP1: 92,
  p1Action: 96,
  p2Action: 112,
  pointerPos: 128,
  pointerDelta: 136,
  shockwaveAgeP2: 144,
  goalFlash: 148,
  sandboxMode: 152,
  paletteId: 156,
  pointerMode: 160,
  emitterCount: 164,
  shakeOffset: 168,
} as const;

export function writeSimUniforms(buffer: ArrayBuffer, u: SimUniformsData): void {
  const f32 = new Float32Array(buffer);
  const u32 = new Uint32Array(buffer);

  u32[0] = u.gridW >>> 0;
  u32[1] = u.gridH >>> 0;
  f32[2] = 1 / Math.max(1, u.gridW);
  f32[3] = 1 / Math.max(1, u.gridH);

  f32[4] = u.dt;
  f32[5] = u.time;
  f32[6] = u.velDissipation;
  f32[7] = u.dyeDissipation;

  f32[8] = u.vorticityStrength;
  f32[9] = u.turbulenceScale;
  f32[10] = u.aspect;
  f32[11] = u.level;

  f32[12] = u.p1Pos.x;
  f32[13] = u.p1Pos.y;
  f32[14] = u.p2Pos.x;
  f32[15] = u.p2Pos.y;

  f32[16] = u.paddleHalfSize.x;
  f32[17] = u.paddleHalfSize.y;
  f32[18] = u.ballPos.x;
  f32[19] = u.ballPos.y;

  f32[20] = u.ballVel.x;
  f32[21] = u.ballVel.y;
  f32[22] = u.ballRadius;
  f32[23] = u.shockwaveAgeP1;

  f32[24] = u.p1Action.jet;
  f32[25] = u.p1Action.suction;
  f32[26] = u.p1Action.blastImpulse;
  f32[27] = u.p1Action.suctionCharge;

  f32[28] = u.p2Action.jet;
  f32[29] = u.p2Action.suction;
  f32[30] = u.p2Action.blastImpulse;
  f32[31] = u.p2Action.suctionCharge;

  f32[32] = u.pointerPos.x;
  f32[33] = u.pointerPos.y;
  f32[34] = u.pointerDelta.x;
  f32[35] = u.pointerDelta.y;

  f32[36] = u.shockwaveAgeP2;
  f32[37] = u.goalFlash;
  u32[38] = u.sandboxMode ? 1 : 0;
  u32[39] = u.paletteId >>> 0;

  u32[40] = u.pointerMode >>> 0;
  u32[41] = Math.min(MAX_EMITTERS, Math.max(0, u.emitterCount)) >>> 0;
  f32[42] = u.shakeOffset.x;
  f32[43] = u.shakeOffset.y;
}

export function writeEmittersBuffer(buffer: ArrayBuffer, emitters: readonly Emitter[]): void {
  const f32 = new Float32Array(buffer);
  const u32 = new Uint32Array(buffer);
  f32.fill(0);
  const count = Math.min(MAX_EMITTERS, emitters.length);
  for (let i = 0; i < count; i++) {
    const e = emitters[i];
    const base = i * 8;
    f32[base + 0] = e.pos.x;
    f32[base + 1] = e.pos.y;
    f32[base + 2] = e.dir.x;
    f32[base + 3] = e.dir.y;
    u32[base + 4] = e.mode >>> 0;
    f32[base + 5] = e.strength;
    f32[base + 6] = e.hueOffset;
    u32[base + 7] = e.active ? 1 : 0;
  }
}

export function emptyProbeData(): ProbeData {
  return {
    ballVelX: 0,
    ballVelY: 0,
    aiLookahead: [
      {x: 0, y: 0},
      {x: 0, y: 0},
      {x: 0, y: 0},
    ],
    kineticEnergy: 0,
    maxSpeed: 0,
    gpuHasNaN: false,
  };
}

export interface GpuErrorRecord {
  frame: number;
  type: string;
  message: string;
}

export interface AudioTelemetry {
  state: AudioContextState | 'uninitialized';
  bpm: number;
  semitoneShift: number;
  peakDbfs: number;
  activeLoops: { jet: boolean; suction: boolean };
}

export interface CanvasMetrics {
  width: number;
  height: number;
  nonBlackRatio: number;
  clippedWhiteRatio: number;
  meanSaturation: number;
  borderBlackRatio: number;
}

export interface GpuCapabilities {
  backend: 'webgpu' | 'cpu-fallback';
  adapterName: string;
  shaderF16: boolean;
  timestampQuery: boolean;
  subgroups: boolean;
  sharedWorkgroupTiling: boolean;
  maxWorkgroupInvocations: number;
  targetFps: number;
}

export interface PerfReport {
  backend: 'webgpu' | 'cpu-fallback';
  targetFps: number;
  samples: number;
  fpsAvg: number;
  frameMs: { p50: number; p95: number; p99: number; max: number };
  cpuStepMs: { p50: number; p95: number };
  recentFrameMs: number[];
  gpuTimestampSupported: boolean;
  gpuPassesMs: Record<string, { p50: number; p95: number }>;
  capabilities: GpuCapabilities;
  config: {
    gridW: number;
    gridH: number;
    jacobiIters: number;
    particles: number;
    dpr: number;
  };
}

export interface BenchmarkResult {
  frames: number;
  elapsedMs: number;
  budgetFrameMsP95: number;
  passed120FpsBudget: boolean;
  report: PerfReport;
}

export interface DebugSnapshot {
  mode: GameMode;
  subMode: PlaySubMode;
  level: number;
  lives: number;
  p1Score: number;
  p2Score: number;
  rally: number;
  longestRally: number;
  peakBallSpeed: number;
  ball: { x: number; y: number; vx: number; vy: number; speed: number };
  p1: { x: number; y: number; jet: number; suction: number; charge: number };
  p2: { x: number; y: number; jet: number; suction: number; charge: number };
  probes: ProbeData;
  hasNaN: boolean;
  frameCount: number;
  time: number;
}

export interface IFluidSimulation {
  readonly backend: 'webgpu' | 'cpu-fallback';
  readonly gpuTimestampSupported: boolean;
  resize(cssWidth: number, cssHeight: number, dpr: number): void;
  updateConfig(partial: Partial<RuntimeSimConfig>): void;
  getConfig(): RuntimeSimConfig;
  getCapabilities(): GpuCapabilities;
  clearFluid(reseedAmbient?: boolean): void;
  seedAmbientPlasma(paletteId?: PaletteId): void;
  queueSplat(splat: FluidSplat): void;
  step(uniforms: SimUniformsData, emitters: readonly Emitter[], syncReadback?: boolean): Promise<ProbeData>;
  getLatestProbes(): ProbeData;
  getGpuErrors(): GpuErrorRecord[];
  getCanvasMetrics(): Promise<CanvasMetrics>;
  captureFrameDataURL(): Promise<string>;
  getLastGpuPassTimings(): Record<string, number>;
  destroy(): void;
}

export interface PlasmaDebugAPI {
  pause(): void;
  resume(): void;
  reset(opts?: { seed?: number; mode?: GameMode; subMode?: PlaySubMode; level?: number }): void;
  step(frames: number, dt?: number): Promise<DebugSnapshot>;
  setInput(
    player: 1 | 2,
    input: { y?: number; jet?: number; suction?: number },
  ): void;
  setBallState(ball: { x?: number; y?: number; vx?: number; vy?: number; serveTimer?: number }): void;
  injectSplat(
    x: number,
    y: number,
    vx: number,
    vy: number,
    rgb?: [number, number, number],
  ): void;
  seedAmbientField(): void;
  setConfig(partial: Partial<RuntimeSimConfig>): void;
  getState(): DebugSnapshot;
  getCapabilities(): GpuCapabilities;
  getGpuErrors(): GpuErrorRecord[];
  getAudioTelemetry(): AudioTelemetry;
  getCanvasMetrics(): Promise<CanvasMetrics>;
  captureFrameDataURL(): Promise<string>;
  resetPerfStats(): void;
  getPerfReport(): PerfReport;
  runBenchmark(frames?: number): Promise<BenchmarkResult>;
}

declare global {
  interface Window {
    __PLASMA_DEBUG__?: PlasmaDebugAPI;
  }
}
