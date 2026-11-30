import './index.css';

import {
  FIXED_DT,
  MAX_FRAME_DT,
  MIN_FRAME_DT,
  TARGET_FRAME_MS,
  defaultSimConfig,
  isLikelyMobile,
  parseRuntimeParams,
} from './config';
import { AudioEngine } from './audio/AudioEngine';
import { PerfTracker } from './debug/PerfTracker';
import type { ShotLabOverlayHandle } from './debug/ShotLabOverlay';
import { GameEngine } from './game/GameEngine';
import { CanvasFluidFallback } from './gpu/CanvasFluidFallback';
import { FluidRenderer } from './gpu/FluidRenderer';
import { InputManager } from './input/InputManager';
import { TouchOverlay } from './input/TouchOverlay';
import { HudController } from './ui/HudController';
import type { IFluidSimulation, PaletteId, RuntimeSimConfig } from './types';

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('plasma-canvas') as HTMLCanvasElement | null;
  const hudRoot = document.getElementById('hud-root');
  if (!canvas || !hudRoot) {
    throw new Error('Missing #plasma-canvas or #hud-root in index.html');
  }

  const boot = parseRuntimeParams(window.location.search);
  const aspect = Math.max(1.2, Math.min(2.4, window.innerWidth / Math.max(1, window.innerHeight)));
  const mobile = isLikelyMobile();
  const simConfig: RuntimeSimConfig = defaultSimConfig(mobile, aspect);

  const autotestActive = __PLASMA_LAB_BRIDGE__ && boot.autotest;
  const shotLabActive = __PLASMA_LAB_BRIDGE__ && boot.abLab;

  if (boot.gridOverride) {
    simConfig.gridW = boot.gridOverride.w;
    simConfig.gridH = boot.gridOverride.h;
  }
  if (boot.jacobiOverride !== null) {
    simConfig.jacobiIters = boot.jacobiOverride;
  }
  if (boot.particlesOverride !== null) {
    simConfig.particles = boot.particlesOverride;
  }
  if (autotestActive || shotLabActive) {
    simConfig.dynamicGuardrail = false;
  }

  let activeCanvas: HTMLCanvasElement = canvas;
  let fluid: IFluidSimulation;
  let deviceLostMessage: string | null = null;
  let recoveringBackend = false;
  let onDeviceLostReady: ((info: {reason: string; message: string}) => void) | null = null;
  const handleDeviceLost = (info: {reason: string; message: string}): void => {
    const detail = info.message ? `${info.reason}: ${info.message}` : info.reason || 'unknown';
    deviceLostMessage = detail;
    onDeviceLostReady?.(info);
  };
  const webgpu =
    boot.backendOverride === 'canvas'
      ? null
      : await FluidRenderer.create(activeCanvas, simConfig, handleDeviceLost);
  if (webgpu) {
    fluid = webgpu;
  } else {
    // Once getContext('webgpu') is called on a canvas, getContext('2d') is permanently locked out
    // on that element; swap in a fresh canvas before initializing the 2D fallback.
    const freshCanvas = activeCanvas.cloneNode(false) as HTMLCanvasElement;
    activeCanvas.replaceWith(freshCanvas);
    activeCanvas = freshCanvas;
    fluid = new CanvasFluidFallback(activeCanvas, simConfig);
  }

  const updateCanvasSize = (): void => {
    fluid.resize(window.innerWidth, window.innerHeight, window.devicePixelRatio || 1);
  };
  updateCanvasSize();
  window.addEventListener('resize', updateCanvasSize);

  const audio = new AudioEngine();
  const perf = new PerfTracker();
  let showPerf = boot.showPerf;
  let manualPaused = autotestActive;
  let steppingLock = false;
  let pendingGuardrailPatch: Partial<RuntimeSimConfig> | null = null;
  const applyPendingGuardrail = (): void => {
    if (!pendingGuardrailPatch) return;
    fluid.updateConfig(pendingGuardrailPatch);
    pendingGuardrailPatch = null;
    perf.reset();
  };

  const game = new GameEngine(boot.seed);
  if (__PLASMA_LAB_BRIDGE__ && boot.ballCouplingMultOverride !== null) {
    game.ballCouplingMultiplier = boot.ballCouplingMultOverride;
  }
  game.reset({
    seed: boot.seed,
    mode: boot.initialMode,
    subMode: boot.initialSubMode,
    level: boot.initialLevel,
  });

  let abOverlay: ShotLabOverlayHandle | null = null;
  let lastTs = performance.now();

  if (boot.initialMode === 'sandbox') {
    game.sandbox.seedShowcaseEmitters();
  }

  // Layer lively opposing plasma streams on top of the full-canvas ambient swirl on Title
  if (!shotLabActive && boot.initialMode === 'title') {
    fluid.queueSplat({x: 0.22, y: 0.42, vx: 4.5, vy: 1.4, rgb: [0.2, 0.75, 1.0], radius: 0.07});
    fluid.queueSplat({x: 0.78, y: 0.58, vx: -4.5, vy: -1.4, rgb: [1.0, 0.25, 0.65], radius: 0.07});
  }

  audio.setLevel(game.level);
  audio.setSandboxMode(game.mode === 'sandbox');

  const input = new InputManager(activeCanvas, {
    onFirstUserGesture: () => {
      audio.unlock();
      if (game.mode === 'playing' || game.mode === 'sandbox') {
        audio.setMusicActive(true);
      }
    },
    onStartFromTitle: () => {
      audio.unlock();
      game.startArcade(1);
      fluid.clearFluid(true);
      input.clearHeld();
      audio.setLevel(game.level);
      audio.setSandboxMode(false);
      audio.setMusicActive(true);
    },
    onTogglePause: () => {
      if (deviceLostMessage !== null) return;
      game.togglePause();
      if (game.mode === 'paused') {
        audio.silenceLoops();
        audio.setMusicActive(false);
      } else if (game.mode === 'playing') {
        input.clearHeld();
        audio.setMusicActive(true);
      }
    },
    onToggleSandbox: () => {
      game.toggleSandbox();
      audio.setSandboxMode(game.mode === 'sandbox');
      if (game.mode === 'sandbox') {
        audio.silenceLoops();
        if (game.sandbox.getEmitters().length === 0) {
          game.sandbox.seedShowcaseEmitters();
        }
        audio.setMusicActive(true);
      } else {
        input.clearHeld();
      }
    },
    onToggleMute: () => {
      audio.toggleMute();
    },
    onCancelSuction: (player) => game.cancelSuction(player),
    onCyclePalette: () => {
      const next = ((fluid.getConfig().paletteId + 1) % 4) as PaletteId;
      fluid.updateConfig({paletteId: next});
    },
    onTogglePerf: () => {
      showPerf = !showPerf;
    },
    onSandboxPointerDown: (x, y) => game.sandbox.onPointerDown(x, y),
    onSandboxPointerMove: (x, y) => game.sandbox.onPointerMove(x, y),
    onSandboxPointerUp: (x, y) => game.sandbox.onPointerUp(x, y),
    getMode: () => game.mode,
    getSubMode: () => game.subMode,
  });

  game.setEvents({
    onPaddleHit: (player, speed, exitSpeed) => {
      abOverlay?.onPaddleContact(player, exitSpeed);
      audio.playPaddleHit(speed);
    },
    onGoal: (scorer, exitSpeed) => abOverlay?.onGoal(scorer, exitSpeed),
    onWallBounce: () => audio.playWallBounce(),
    onShockwave: (_player, charge) => audio.playShockwave(charge),
    onLevelUp: (newLevel) => {
      audio.playLevelUp(newLevel);
    },
    onLifeLost: () => audio.playLifeLost(),
    onGoal2P: () => audio.playLevelUp(game.level),
    onModeChange: (mode) => {
      audio.setSandboxMode(mode === 'sandbox');
      if (mode !== 'playing') {
        applyPendingGuardrail();
      }
      if (mode === 'paused' || mode === 'gameover' || mode === 'title') {
        audio.silenceLoops();
      }
      if (mode === 'gameover' || mode === 'paused') {
        audio.setMusicActive(false);
      }
    },
  });

  if (shotLabActive) {
    const { mountShotLabOverlay } = await import('./debug/ShotLabOverlay');
    abOverlay = mountShotLabOverlay({
      getCouplingMult: () => game.ballCouplingMultiplier,
      setCouplingMult: (mult) => {
        game.ballCouplingMultiplier = mult;
      },
      replayShot: (preset) => {
        input.resetForReplay();
        fluid.clearFluid(true);
        game.reset({
          seed: boot.seed,
          mode: 'playing',
          subMode: preset.subMode,
          level: 1,
          resetClock: true,
        });
        Object.assign(game.ball, preset.ball, { serveTimer: 0 });
        lastTs = performance.now();
      },
      getBallVelocity: () => game.ball,
    });
  }

  const hud = new HudController(hudRoot, {
    onPlayArcade: () => {
      audio.unlock();
      game.startArcade(1);
      fluid.clearFluid(true);
      input.clearHeld();
      audio.setLevel(1);
      audio.setSandboxMode(false);
      audio.setMusicActive(true);
    },
    onPlayTwoPlayer: () => {
      audio.unlock();
      game.startTwoPlayer();
      fluid.clearFluid(true);
      input.clearHeld();
      audio.setLevel(1);
      audio.setSandboxMode(false);
      audio.setMusicActive(true);
    },
    onEnterSandbox: () => {
      audio.unlock();
      game.setMode('sandbox');
      if (game.sandbox.getEmitters().length === 0) {
        game.sandbox.seedShowcaseEmitters();
      }
      audio.setSandboxMode(true);
      audio.setMusicActive(true);
    },
    onExitSandbox: () => {
      game.toggleSandbox();
      audio.setSandboxMode(false);
      input.clearHeld();
    },
    onResume: () => {
      game.setMode('playing');
      input.clearHeld();
      audio.setMusicActive(true);
    },
    onRestart: () => {
      audio.unlock();
      if (game.subMode === '2p') {
        game.startTwoPlayer();
      } else {
        game.startArcade(1);
      }
      fluid.clearFluid(true);
      input.clearHeld();
      audio.setLevel(1);
      audio.setSandboxMode(false);
      audio.setMusicActive(true);
    },
    onReturnTitle: () => {
      game.reset({mode: 'title', subMode: '1p', level: 1});
      fluid.clearFluid(true);
      input.clearHeld();
      audio.setLevel(1);
      audio.setSandboxMode(false);
      audio.setMusicActive(false);
    },
    onTogglePause: () => {
      game.togglePause();
      if (game.mode === 'paused') {
        audio.silenceLoops();
        audio.setMusicActive(false);
      } else if (game.mode === 'playing') {
        input.clearHeld();
        audio.setMusicActive(true);
      }
    },
    onToggleMute: () => {
      audio.unlock();
      audio.toggleMute();
    },
    onSelectPalette: (paletteId) => {
      fluid.updateConfig({paletteId});
    },
    onSelectControlScheme: (scheme) => {
      input.setControlScheme(scheme);
    },
    onSelectSandboxTool: (tool) => {
      game.sandbox.setTool(tool);
    },
    onUpdateSimSlider: (field, value) => {
      fluid.updateConfig({[field]: value});
    },
    onClearFluid: () => {
      fluid.clearFluid();
      game.sandbox.clearEmitters();
    },
    onRestartWebGpu: () => {
      void recoverRenderer(false);
    },
    onFallbackCanvas: () => {
      void recoverRenderer(true);
    },
  });

  const recoverRenderer = async (preferCanvas: boolean): Promise<void> => {
    if (recoveringBackend) return;
    recoveringBackend = true;
    try {
      const prevCfg = fluid.getConfig();
      const targetSubMode = game.subMode;
      const targetMode = game.mode === 'sandbox' ? 'sandbox' : 'playing';
      fluid.destroy();

      const freshCanvas = activeCanvas.cloneNode(false) as HTMLCanvasElement;
      activeCanvas.replaceWith(freshCanvas);
      activeCanvas = freshCanvas;
      input.rebindCanvas(activeCanvas);

      if (preferCanvas) {
        fluid = new CanvasFluidFallback(activeCanvas, prevCfg);
      } else {
        const nextWebGpu = await FluidRenderer.create(activeCanvas, prevCfg, handleDeviceLost);
        if (!nextWebGpu) {
          deviceLostMessage = 'WebGPU restart unavailable. Choose Canvas Fallback to continue.';
          renderHud();
          return;
        }
        fluid = nextWebGpu;
      }

      updateCanvasSize();
      deviceLostMessage = null;
      pendingGuardrailPatch = null;
      perf.reset();
      input.resetForReplay();
      fluid.clearFluid(true);
      game.reset({
        seed: boot.seed,
        mode: targetMode,
        subMode: targetSubMode,
        level: 1,
        resetClock: true,
      });
      if (targetMode === 'sandbox' && game.sandbox.getEmitters().length === 0) {
        game.sandbox.seedShowcaseEmitters();
      }
      audio.setLevel(1);
      audio.setSandboxMode(targetMode === 'sandbox');
      audio.setMusicActive(true);
      lastTs = performance.now();
      renderHud();
    } finally {
      recoveringBackend = false;
    }
  };

  onDeviceLostReady = () => {
    input.clearHeld();
    audio.silenceLoops();
    audio.setMusicActive(false);
    if (game.mode === 'playing') {
      game.setMode('paused');
    }
    renderHud();
  };

  const touchOverlay = new TouchOverlay(hudRoot, {
    onSplitZone: (zone, active, cancelled) => input.setSplitZoneState(zone, active, cancelled),
  });

  const renderHud = (): void => {
    const cfg = fluid.getConfig();
    hud.render({
      mode: game.mode,
      subMode: game.subMode,
      level: game.level,
      lives: game.lives,
      p1Score: game.p1Score,
      p2Score: game.p2Score,
      p1Charge: game.p1.action.suction > 0 ? game.p1.action.suctionCharge : 0,
      p2Charge: game.p2.action.suction > 0 ? game.p2.action.suctionCharge : 0,
      p1BlastResidual: game.p1.blastMeterResidual,
      p2BlastResidual: game.p2.blastMeterResidual,
      levelToastTimer: game.levelToastTimer,
      muted: audio.isMuted(),
      paletteId: cfg.paletteId,
      controlScheme: input.getControlScheme(),
      sandboxTool: game.sandbox.getTool(),
      emitterCount: game.sandbox.getEmitters().length,
      simConfig: cfg,
      lastRunStats: game.lastRunStats,
      showPerf,
      perfReport: showPerf ? perf.getReport(fluid.getCapabilities(), cfg) : null,
      deviceLostMessage,
    });
    touchOverlay.update(game.mode, game.subMode, input.getControlScheme());
  };

  const stepSingleFrame = async (
    dt: number,
    syncReadback: boolean,
    measuredFrameMs?: number,
  ): Promise<void> => {
    const cpuStart = performance.now();
    const currentAspect = Math.max(
      1.1,
      Math.min(2.4, activeCanvas.clientWidth / Math.max(1, activeCanvas.clientHeight)),
    );
    const polled = input.pollInputs(game.subMode);
    const cfg = fluid.getConfig();
    const probes = fluid.getLatestProbes();

    const uniforms = game.step(dt, polled.p1, polled.p2, probes, cfg, currentAspect);
    abOverlay?.onFrame();

    const newProbes = await fluid.step(uniforms, game.sandbox.getEmitters(), syncReadback);
    const cpuStepMs = performance.now() - cpuStart;

    if (game.mode === 'playing') {
      const jetMax = Math.max(game.p1.action.jet, game.p2.action.jet * 0.5);
      const sucMax = Math.max(game.p1.action.suction, game.p2.action.suction * 0.5);
      const chgMax = Math.max(game.p1.action.suctionCharge, game.p2.action.suctionCharge * 0.5);
      audio.updateFluidTelemetry(newProbes.kineticEnergy, jetMax, sucMax, chgMax);
    } else if (game.mode === 'sandbox') {
      audio.updateFluidTelemetry(newProbes.kineticEnergy, 0, 0, 0);
    }

    const effectiveFrameMs =
      measuredFrameMs !== undefined ? Math.max(measuredFrameMs, cpuStepMs) : Math.max(dt * 1000, cpuStepMs);
    perf.record(effectiveFrameMs, cpuStepMs, fluid.getLastGpuPassTimings());
    const guardrailPatch = perf.evaluateGuardrail(cfg, fluid.backend, mobile);
    if (guardrailPatch) {
      pendingGuardrailPatch = guardrailPatch;
    }
    if (pendingGuardrailPatch && game.mode !== 'playing') {
      applyPendingGuardrail();
    }

    renderHud();
  };

  if (__PLASMA_LAB_BRIDGE__) {
    const {mountDebugBridge} = await import('./debug/DebugBridge');
    mountDebugBridge({
    setManualPaused: (paused) => {
      manualPaused = paused;
    },
    reset: (opts) => {
      input.clearHeld();
      input.setDebugInput(1, null);
      input.setDebugInput(2, null);
      fluid.clearFluid(true);
      game.reset(opts);
      audio.setLevel(game.level);
      audio.setSandboxMode(game.mode === 'sandbox');
      renderHud();
    },
    stepFrames: async (frames, dt = FIXED_DT) => {
      const prevPaused = manualPaused;
      manualPaused = true;
      steppingLock = true;
      try {
        const count = Math.max(1, Math.floor(frames));
        for (let i = 0; i < count; i++) {
          await stepSingleFrame(dt, true);
        }
      } finally {
        steppingLock = false;
        manualPaused = prevPaused;
      }
      return game.getDebugSnapshot();
    },
    setInput: (player, inp) => {
      input.setDebugInput(player, inp);
    },
    setBallState: (b) => {
      if (b.x !== undefined) game.ball.x = b.x;
      if (b.y !== undefined) game.ball.y = b.y;
      if (b.vx !== undefined) game.ball.vx = b.vx;
      if (b.vy !== undefined) game.ball.vy = b.vy;
      if (b.serveTimer !== undefined) game.ball.serveTimer = b.serveTimer;
    },
    injectSplat: (x, y, vx, vy, rgb) => {
      fluid.queueSplat({x, y, vx, vy, rgb: rgb ?? [0.9, 0.3, 1.0]});
    },
    seedAmbientField: () => {
      fluid.seedAmbientPlasma(fluid.getConfig().paletteId);
    },
    setConfig: (partial) => {
      fluid.updateConfig(partial);
      renderHud();
    },
    getState: () => game.getDebugSnapshot(),
    getCapabilities: () => fluid.getCapabilities(),
    getGpuErrors: () => fluid.getGpuErrors(),
    getAudioTelemetry: () => audio.getTelemetry(),
    getCanvasMetrics: () => fluid.getCanvasMetrics(),
    captureFrameDataURL: () => fluid.captureFrameDataURL(),
    resetPerfStats: () => perf.reset(),
    getPerfReport: () => perf.getReport(fluid.getCapabilities(), fluid.getConfig()),
    runBenchmark: async (frames = 180) => {
      const count = Math.max(10, Math.min(600, Math.floor(frames)));
      const prevPaused = manualPaused;
      manualPaused = true;
      steppingLock = true;
      perf.reset();
      const t0 = performance.now();
      try {
        const stepDt = 1 / 120;
        for (let i = 0; i < count; i++) {
          await stepSingleFrame(stepDt, i === count - 1, 0);
          if (i === 0) {
            perf.reset();
          }
        }
      } finally {
        steppingLock = false;
        manualPaused = prevPaused;
      }
      const elapsedMs = Number((performance.now() - t0).toFixed(2));
      const report = perf.getReport(fluid.getCapabilities(), fluid.getConfig());
      const budgetFrameMsP95 = Number(TARGET_FRAME_MS.toFixed(2));
      return {
        frames: count,
        elapsedMs,
        budgetFrameMsP95,
        passed120FpsBudget: report.frameMs.p95 <= budgetFrameMsP95,
        report,
      };
    },
    });
  }

  // Render initial HUD immediately
  renderHud();

  let frameInFlight = false;
  let lastRenderedMode = game.mode;

  const scheduleNext = (): void => {
    if (fluid.backend === 'cpu-fallback') {
      window.setTimeout(() => requestAnimationFrame(loop), 6);
    } else {
      // Native high-refresh 120Hz+ rAF pacing for WebGPU
      requestAnimationFrame(loop);
    }
  };

  const loop = (now: number): void => {
    const rawDt = (now - lastTs) / 1000;
    lastTs = now;
    const clampedDt = Math.min(Math.max(rawDt, MIN_FRAME_DT), MAX_FRAME_DT);

    const frozenState = game.mode === 'paused' || game.mode === 'gameover' || deviceLostMessage !== null;
    const needsFrozenRedraw = frozenState && lastRenderedMode !== game.mode;

    if (!manualPaused && !steppingLock && !frameInFlight && (!frozenState || needsFrozenRedraw)) {
      frameInFlight = true;
      lastRenderedMode = game.mode;
      void stepSingleFrame(
        autotestActive ? FIXED_DT : clampedDt,
        shotLabActive,
        rawDt * 1000,
      ).finally(() => {
        frameInFlight = false;
        scheduleNext();
      });
      return;
    }

    if (frozenState) {
      renderHud();
    }
    scheduleNext();
  };

  // Run one immediate deterministic frame so first paint is immediately lush swirling plasma
  await stepSingleFrame(FIXED_DT, autotestActive || shotLabActive);
  if (autotestActive) {
    manualPaused = true;
  }
  scheduleNext();
}

void bootstrap().catch((err) => {
  console.error('[Plasma Pong] Bootstrap failed:', err);
  const hudRoot = document.getElementById('hud-root');
  if (hudRoot) {
    hudRoot.innerHTML = '';
    const box = document.createElement('div');
    box.className =
      'fixed inset-0 flex items-center justify-center bg-black text-white p-6 pointer-events-auto';
    const card = document.createElement('div');
    card.className = 'max-w-md rounded-xl border border-white/20 bg-white/5 p-5 flex flex-col gap-2';
    const title = document.createElement('h1');
    title.className = 'text-base font-bold';
    title.textContent = 'Plasma Pong could not initialize';
    const msg = document.createElement('p');
    msg.className = 'text-xs text-white/75 font-mono break-words';
    msg.textContent = err instanceof Error ? err.message : String(err);
    card.append(title, msg);
    box.appendChild(card);
    hudRoot.appendChild(box);
  }
});
