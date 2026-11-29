import type {
  AudioTelemetry,
  BenchmarkResult,
  CanvasMetrics,
  DebugSnapshot,
  GameMode,
  GpuCapabilities,
  GpuErrorRecord,
  PerfReport,
  PlasmaDebugAPI,
  PlaySubMode,
  RuntimeSimConfig,
} from '../types';

export interface DebugBridgeDeps {
  setManualPaused: (paused: boolean) => void;
  reset: (opts?: {seed?: number; mode?: GameMode; subMode?: PlaySubMode; level?: number}) => void;
  stepFrames: (frames: number, dt?: number) => Promise<DebugSnapshot>;
  setInput: (
    player: 1 | 2,
    input: {y?: number; jet?: number; suction?: number; blast?: boolean},
  ) => void;
  setBallState: (ball: {
    x?: number;
    y?: number;
    vx?: number;
    vy?: number;
    serveTimer?: number;
  }) => void;
  injectSplat: (
    x: number,
    y: number,
    vx: number,
    vy: number,
    rgb?: [number, number, number],
  ) => void;
  seedAmbientField: () => void;
  setConfig: (partial: Partial<RuntimeSimConfig>) => void;
  getState: () => DebugSnapshot;
  getCapabilities: () => GpuCapabilities;
  getGpuErrors: () => GpuErrorRecord[];
  getAudioTelemetry: () => AudioTelemetry;
  getCanvasMetrics: () => Promise<CanvasMetrics>;
  captureFrameDataURL: () => Promise<string>;
  resetPerfStats: () => void;
  getPerfReport: () => PerfReport;
  runBenchmark: (frames?: number) => Promise<BenchmarkResult>;
}

export function mountDebugBridge(deps: DebugBridgeDeps): PlasmaDebugAPI {
  const api: PlasmaDebugAPI = {
    pause() {
      deps.setManualPaused(true);
    },
    resume() {
      deps.setManualPaused(false);
    },
    reset(opts) {
      deps.reset(opts);
    },
    step(frames: number, dt?: number) {
      return deps.stepFrames(frames, dt);
    },
    setInput(player, input) {
      deps.setInput(player, input);
    },
    setBallState(ball) {
      deps.setBallState(ball);
    },
    injectSplat(x, y, vx, vy, rgb) {
      deps.injectSplat(x, y, vx, vy, rgb);
    },
    seedAmbientField() {
      deps.seedAmbientField();
    },
    setConfig(partial) {
      deps.setConfig(partial);
    },
    getState() {
      return deps.getState();
    },
    getCapabilities() {
      return deps.getCapabilities();
    },
    getGpuErrors() {
      return deps.getGpuErrors();
    },
    getAudioTelemetry() {
      return deps.getAudioTelemetry();
    },
    getCanvasMetrics() {
      return deps.getCanvasMetrics();
    },
    captureFrameDataURL() {
      return deps.captureFrameDataURL();
    },
    resetPerfStats() {
      deps.resetPerfStats();
    },
    getPerfReport() {
      return deps.getPerfReport();
    },
    runBenchmark(frames = 180) {
      return deps.runBenchmark(frames);
    },
  };

  if (typeof window !== 'undefined') {
    window.__PLASMA_DEBUG__ = api;
  }
  return api;
}
