import {
  ARENA_ASPECT,
  BALL_RADIUS,
  GOAL_FLASH_DURATION,
  HITSTOP_HEAVY_SEC,
  P1_X,
  P2_X,
  PADDLE_HALF_H,
  PADDLE_HALF_W,
  PADDLE_KEY_SPEED,
  PADDLE_MAX_Y,
  PADDLE_MIN_Y,
  SERVE_DELAY_SEC,
  SHOCKWAVE_VISUAL_DURATION,
  BLAST_METER_DECAY_PER_SEC,
  STARTING_LIVES,
  SUCTION_CHARGE_TIME,
  SUCTION_RELEASE_THRESHOLD,
  TWO_PLAYER_WIN_SCORE,
  SeededRng,
  baseBallSpeedForLevel,
  turbulenceScaleForLevel,
} from '../config';
import type {
  BallState,
  DebugSnapshot,
  GameMode,
  PaddleState,
  PlayerInputState,
  PlaySubMode,
  ProbeData,
  RunStats,
  RuntimeSimConfig,
  SimUniformsData,
} from '../types';
import {emptyProbeData} from '../types';
import {AIController} from './AIController';
import {BALL_FLUID_COUPLING_MULTIPLIER, stepBallPhysics} from './BallPhysics';
import {SandboxTools} from './SandboxTools';

export interface GameEvents {
  onPaddleHit?: (player: 1 | 2, speed: number, exitSpeed: number) => void;
  onGoal?: (scorer: 1 | 2, exitSpeed: number) => void;
  onWallBounce?: () => void;
  onShockwave?: (player: 1 | 2, charge: number) => void;
  onLevelUp?: (newLevel: number) => void;
  onLifeLost?: (livesRemaining: number) => void;
  onGoal2P?: (scorer: 1 | 2, p1Score: number, p2Score: number) => void;
  onModeChange?: (mode: GameMode, subMode: PlaySubMode) => void;
  onGameOver?: (stats: RunStats) => void;
}

const STORAGE_KEY = 'plasma_pong_records_v1';

interface StoredRecords {
  bestLevel: number;
  bestRally: number;
}

function loadRecords(): StoredRecords {
  try {
    if (typeof localStorage === 'undefined') return {bestLevel: 1, bestRally: 0};
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {bestLevel: 1, bestRally: 0};
    const parsed = JSON.parse(raw) as Partial<StoredRecords>;
    return {
      bestLevel: Math.max(1, Number(parsed.bestLevel) || 1),
      bestRally: Math.max(0, Number(parsed.bestRally) || 0),
    };
  } catch {
    return {bestLevel: 1, bestRally: 0};
  }
}

function saveRecords(rec: StoredRecords): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(rec));
  } catch {
    // Ignore storage quota / privacy errors
  }
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function makePaddle(x: number): PaddleState {
  return {
    x,
    y: 0.5,
    vy: 0,
    halfWidth: PADDLE_HALF_W,
    halfHeight: PADDLE_HALF_H,
    action: {jet: 0, suction: 0, blastImpulse: 0, suctionCharge: 0},
    shockwaveAge: -1,
    blastMeterResidual: 0,
    hitFlash: 0,
  };
}

export class GameEngine {
  mode: GameMode = 'title';
  subMode: PlaySubMode = '1p';
  private previousNonSandboxMode: GameMode = 'title';

  level = 1;
  lives = STARTING_LIVES;
  p1Score = 0;
  p2Score = 0;
  rally = 0;
  longestRally = 0;
  peakBallSpeed = 0;
  records: StoredRecords = loadRecords();
  lastRunStats: RunStats | null = null;

  time = 0;
  frameCount = 0;
  goalFlash = 0;
  shakeTrauma = 0;
  hitstopTimer = 0;
  levelToastTimer = 0;
  ballCouplingMultiplier = BALL_FLUID_COUPLING_MULTIPLIER;

  p1: PaddleState = makePaddle(P1_X);
  p2: PaddleState = makePaddle(P2_X);
  ball: BallState = {
    x: 0.5,
    y: 0.5,
    vx: 0.58,
    vy: 0.14,
    radius: BALL_RADIUS,
    serveTimer: 0,
    serveDir: 1,
    lastHitBy: 0,
  };

  readonly aiP1 = new AIController();
  readonly aiP2 = new AIController();
  readonly sandbox = new SandboxTools();
  readonly rng: SeededRng;

  private events: GameEvents;
  private latestProbes: ProbeData = emptyProbeData();

  constructor(seed = 1337, events: GameEvents = {}) {
    this.rng = new SeededRng(seed);
    this.events = events;
    this.serveBall(1, false);
  }

  setEvents(events: GameEvents): void {
    this.events = events;
  }

  reset(opts?: {
    seed?: number;
    mode?: GameMode;
    subMode?: PlaySubMode;
    level?: number;
    resetClock?: boolean;
  }): void {
    if (opts?.resetClock) {
      this.time = 0;
      this.frameCount = 0;
      this.latestProbes = emptyProbeData();
    }
    if (opts?.seed !== undefined) {
      this.rng.reseed(opts.seed);
    }
    this.subMode = opts?.subMode ?? this.subMode;
    this.level = Math.max(1, Math.floor(opts?.level ?? 1));
    this.lives = STARTING_LIVES;
    this.p1Score = 0;
    this.p2Score = 0;
    this.rally = 0;
    this.longestRally = 0;
    this.peakBallSpeed = 0;
    this.goalFlash = 0;
    this.shakeTrauma = 0;
    this.hitstopTimer = 0;
    this.levelToastTimer = 0;
    this.lastRunStats = null;
    this.p1 = makePaddle(P1_X);
    this.p2 = makePaddle(P2_X);
    this.aiP1.reset();
    this.aiP2.reset();

    const targetMode = opts?.mode ?? 'playing';
    this.setMode(targetMode);
    this.serveBall(1, targetMode === 'playing');
  }

  startArcade(level = 1): void {
    this.reset({mode: 'playing', subMode: '1p', level});
  }

  startTwoPlayer(): void {
    this.reset({mode: 'playing', subMode: '2p', level: 1});
  }

  setMode(mode: GameMode): void {
    if (this.mode === 'playing' && mode !== 'playing') this.cancelSuction();
    if (mode === 'sandbox' && this.mode !== 'sandbox') {
      this.previousNonSandboxMode = this.mode === 'gameover' ? 'title' : this.mode;
    }
    this.mode = mode;
    this.syncBodyState();
    this.events.onModeChange?.(this.mode, this.subMode);
  }

  toggleSandbox(): void {
    if (this.mode === 'sandbox') {
      this.setMode(this.previousNonSandboxMode === 'paused' ? 'playing' : this.previousNonSandboxMode);
    } else {
      this.setMode('sandbox');
    }
  }

  togglePause(): void {
    if (this.mode === 'playing') {
      this.setMode('paused');
    } else if (this.mode === 'paused') {
      this.setMode('playing');
    }
  }

  private syncBodyState(): void {
    if (typeof document !== 'undefined' && document.body) {
      document.body.dataset.state = this.mode;
    }
  }

  serveBall(dir: -1 | 1, withDelay = true): void {
    const speed = baseBallSpeedForLevel(this.level);
    const angle = this.rng.range(-0.34, 0.34);
    this.ball = {
      x: 0.5,
      y: 0.5 + this.rng.range(-0.12, 0.12),
      vx: Math.cos(angle) * speed * dir,
      vy: Math.sin(angle) * speed,
      radius: BALL_RADIUS,
      serveTimer: withDelay ? SERVE_DELAY_SEC : 0,
      serveDir: dir,
      lastHitBy: 0,
    };
    this.rally = 0;
  }

  cancelSuction(player?: 1 | 2): void {
    if (player !== 2) {
      this.p1.action.suction = 0;
      this.p1.action.suctionCharge = 0;
      this.p1.blastMeterResidual = 0;
    }
    if (player !== 1) {
      this.p2.action.suction = 0;
      this.p2.action.suctionCharge = 0;
      this.p2.blastMeterResidual = 0;
    }
  }

  private updatePaddle(
    paddle: PaddleState,
    input: PlayerInputState,
    dt: number,
    playerNum: 1 | 2,
  ): void {
    const prevY = paddle.y;
    if (input.targetY !== null && Number.isFinite(input.targetY)) {
      const clamped = clamp(input.targetY, PADDLE_MIN_Y, PADDLE_MAX_Y);
      // Responsive 1:1 tracking with tiny smoothing against jitter
      paddle.y += (clamped - paddle.y) * Math.min(1, dt * 36);
    } else if (input.moveDir !== 0) {
      paddle.y = clamp(paddle.y + input.moveDir * PADDLE_KEY_SPEED * dt, PADDLE_MIN_Y, PADDLE_MAX_Y);
    }
    paddle.vy = dt > 1e-4 ? (paddle.y - prevY) / dt : 0;

    const action = paddle.action;
    const heldCharge = action.suction > 0 ? action.suctionCharge : 0;
    const suctionActive = input.suction > 0.05;

    action.jet = !suctionActive && input.jet > 0.05 ? clamp(input.jet, 0, 1) : 0;
    action.suction = suctionActive ? clamp(input.suction, 0, 1) : 0;
    action.suctionCharge = 0;

    if (suctionActive) {
      paddle.blastMeterResidual = 0;
      action.suctionCharge = clamp(heldCharge + (dt * action.suction) / SUCTION_CHARGE_TIME, 0, 1);
    } else if (heldCharge >= SUCTION_RELEASE_THRESHOLD) {
      // The fluid and ball use the released charge this frame. A new hold starts empty.
      action.blastImpulse = heldCharge;
      paddle.blastMeterResidual = heldCharge;
      action.suctionCharge = heldCharge;
      paddle.shockwaveAge = 0;
      this.shakeTrauma = Math.min(1, this.shakeTrauma + heldCharge * 0.7);
      this.events.onShockwave?.(playerNum, heldCharge);
    }

    if (paddle.shockwaveAge >= 0) {
      paddle.shockwaveAge += dt;
      if (paddle.shockwaveAge >= SHOCKWAVE_VISUAL_DURATION) {
        paddle.shockwaveAge = -1;
      }
    }
    paddle.hitFlash = Math.max(0, paddle.hitFlash - dt * 8);
  }

  private handleGoal(scorer: -1 | 1): void {
    this.goalFlash = scorer === 1 ? 1.0 : -1.0;
    this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.65);

    if (this.mode === 'title') {
      this.serveBall(scorer === 1 ? -1 : 1, false);
      return;
    }

    if (this.subMode === '2p') {
      if (scorer === 1) {
        this.p1Score++;
      } else {
        this.p2Score++;
      }
      this.events.onGoal2P?.(scorer === 1 ? 1 : 2, this.p1Score, this.p2Score);

      if (this.p1Score >= TWO_PLAYER_WIN_SCORE || this.p2Score >= TWO_PLAYER_WIN_SCORE) {
        this.finishRun(this.p1Score >= TWO_PLAYER_WIN_SCORE ? 1 : 2);
      } else {
        this.serveBall(scorer === 1 ? -1 : 1, true);
      }
      return;
    }

    // 1P Arcade Mode
    if (scorer === 1) {
      this.level++;
      this.p1Score++;
      this.levelToastTimer = 1.8;
      if (this.level > this.records.bestLevel) {
        this.records.bestLevel = this.level;
        saveRecords(this.records);
      }
      this.events.onLevelUp?.(this.level);
      this.serveBall(-1, true);
    } else {
      this.lives = Math.max(0, this.lives - 1);
      this.p2Score++;
      this.events.onLifeLost?.(this.lives);
      if (this.lives <= 0) {
        this.finishRun(2);
      } else {
        this.serveBall(1, true);
      }
    }
  }

  private finishRun(winner: 0 | 1 | 2): void {
    if (this.level > this.records.bestLevel) {
      this.records.bestLevel = this.level;
    }
    if (this.longestRally > this.records.bestRally) {
      this.records.bestRally = this.longestRally;
    }
    saveRecords(this.records);

    this.lastRunStats = {
      levelReached: this.level,
      bestLevel: this.records.bestLevel,
      longestRally: this.longestRally,
      bestRally: this.records.bestRally,
      peakBallSpeed: this.peakBallSpeed,
      p1Score: this.p1Score,
      p2Score: this.p2Score,
      winner,
    };
    this.setMode('gameover');
    this.events.onGameOver?.(this.lastRunStats);
  }

  step(
    dt: number,
    p1Input: PlayerInputState,
    p2Input: PlayerInputState | null,
    probes: ProbeData,
    simConfig: RuntimeSimConfig,
    aspect = ARENA_ASPECT,
  ): SimUniformsData {
    this.latestProbes = probes;
    const safeDt = clamp(Number.isFinite(dt) ? dt : 1 / 60, 0, 0.05);
    for (const paddle of [this.p1, this.p2]) {
      // The fluid still steps during hitstop. Never resend a release.
      if (paddle.action.blastImpulse > 0) paddle.action.suctionCharge = 0;
      paddle.action.blastImpulse = 0;
      if (paddle.blastMeterResidual > 0) {
        paddle.blastMeterResidual = Math.max(0, paddle.blastMeterResidual - safeDt * BLAST_METER_DECAY_PER_SEC);
      }
    }

    if (this.mode !== 'paused' && this.mode !== 'gameover') {
      this.time += safeDt;
      this.frameCount++;
    }

    // Decay UI / camera timers in real dt even during hitstop
    this.goalFlash =
      this.goalFlash > 0
        ? Math.max(0, this.goalFlash - safeDt / GOAL_FLASH_DURATION)
        : Math.min(0, this.goalFlash + safeDt / GOAL_FLASH_DURATION);
    this.shakeTrauma = Math.max(0, this.shakeTrauma - safeDt * 3.2);
    this.levelToastTimer = Math.max(0, this.levelToastTimer - safeDt);

    if (this.mode === 'playing' || this.mode === 'title') {
      const inHitstop = this.hitstopTimer > 0;
      if (inHitstop) {
        this.hitstopTimer = Math.max(0, this.hitstopTimer - safeDt);
      } else {
        let effP1 = p1Input;
        let effP2: PlayerInputState;

        if (this.mode === 'title') {
          // Live attract-mode spectral plasma duel behind the title lockup
          effP1 = this.aiP1.compute(this.ball, this.p1, probes, 4, safeDt, 1);
          effP2 = this.aiP2.compute(this.ball, this.p2, probes, 4, safeDt, 2);
          // Encourage vivid swirling plumes in attract mode
          if (Math.sin(this.time * 1.4) > -0.25) effP1.jet = Math.max(effP1.jet, 0.72);
          if (Math.cos(this.time * 1.2) > -0.25) effP2.jet = Math.max(effP2.jet, 0.72);
        } else if (this.subMode === '2p' && p2Input) {
          effP2 = p2Input;
        } else {
          effP2 = this.aiP2.compute(this.ball, this.p2, probes, this.level, safeDt, 2);
        }

        this.updatePaddle(this.p1, effP1, safeDt, 1);
        this.updatePaddle(this.p2, effP2, safeDt, 2);

        const physEvents = stepBallPhysics({
          ball: this.ball,
          p1: this.p1,
          p2: this.p2,
          fluidVel: {x: probes.ballVelX, y: probes.ballVelY},
          level: this.mode === 'title' ? 3 : this.level,
          dt: safeDt,
          aspect,
          ballCouplingMultiplier: this.ballCouplingMultiplier,
        });

        const spd = Math.hypot(this.ball.vx, this.ball.vy);
        if (this.mode === 'playing' && spd > this.peakBallSpeed) {
          this.peakBallSpeed = spd;
        }

        if (physEvents.paddleHit === 1 || physEvents.paddleHit === 2) {
          this.rally++;
          if (this.mode === 'playing' && this.rally > this.longestRally) {
            this.longestRally = this.rally;
          }
          if (physEvents.paddleHit === 1) this.p1.hitFlash = 1;
          else this.p2.hitFlash = 1;

          if (physEvents.hitSpeed > 1.15) {
            this.hitstopTimer = HITSTOP_HEAVY_SEC;
            this.shakeTrauma = Math.min(1, this.shakeTrauma + 0.3);
          }
          if (this.mode === 'playing') {
            this.events.onPaddleHit?.(
              physEvents.paddleHit,
              physEvents.hitSpeed,
              physEvents.paddleExitSpeed,
            );
          }
        }

        if (physEvents.wallBounce && this.mode === 'playing') {
          this.events.onWallBounce?.();
        }

        if (physEvents.goal !== 0) {
          if (this.mode === 'playing') {
            this.events.onGoal?.(physEvents.goal === 1 ? 1 : 2, spd);
          }
          this.handleGoal(physEvents.goal);
        }
      }
    }

    const shakeMag = this.shakeTrauma * this.shakeTrauma * 0.0045;
    const shakeOffset =
      shakeMag > 0.0001
        ? {
            x: Math.sin(this.time * 93.7) * shakeMag,
            y: Math.cos(this.time * 111.3) * shakeMag,
          }
        : {x: 0, y: 0};

    const ptr =
      this.mode === 'sandbox'
        ? this.sandbox.consumePointerState()
        : {active: false, pos: {x: 0.5, y: 0.5}, delta: {x: 0, y: 0}, mode: 0 as const};

    const simActive = this.mode !== 'paused' && this.mode !== 'gameover';
    return {
      gridW: simConfig.gridW,
      gridH: simConfig.gridH,
      dt: simActive ? safeDt : 0,
      time: this.time,
      velDissipation: simConfig.velDissipation,
      dyeDissipation: simConfig.dyeDissipation,
      vorticityStrength: simConfig.vorticityStrength,
      turbulenceScale: turbulenceScaleForLevel(this.mode === 'sandbox' ? 2 : this.level),
      aspect,
      level: this.level,
      p1Pos: {x: this.p1.x, y: this.p1.y},
      p2Pos: {x: this.p2.x, y: this.p2.y},
      paddleHalfSize: {x: this.p1.halfWidth, y: this.p1.halfHeight},
      ballPos: {x: this.ball.x, y: this.ball.y},
      ballVel: {x: this.ball.vx, y: this.ball.vy},
      ballRadius: this.ball.radius,
      shockwaveAgeP1: this.p1.shockwaveAge,
      p1Action: {...this.p1.action},
      p2Action: {...this.p2.action},
      pointerPos: ptr.pos,
      pointerDelta: ptr.delta,
      shockwaveAgeP2: this.p2.shockwaveAge,
      goalFlash: this.goalFlash,
      sandboxMode: this.mode === 'sandbox',
      paletteId: simConfig.paletteId,
      pointerMode: ptr.mode,
      emitterCount: this.mode === 'sandbox' ? this.sandbox.getEmitters().length : 0,
      shakeOffset,
    };
  }

  getDebugSnapshot(): DebugSnapshot {
    const speed = Math.hypot(this.ball.vx, this.ball.vy);
    const hasNaN =
      this.latestProbes.gpuHasNaN ||
      !Number.isFinite(this.ball.x) ||
      !Number.isFinite(this.ball.y) ||
      !Number.isFinite(this.ball.vx) ||
      !Number.isFinite(this.ball.vy) ||
      !Number.isFinite(this.p1.y) ||
      !Number.isFinite(this.p2.y);

    return {
      mode: this.mode,
      subMode: this.subMode,
      level: this.level,
      lives: this.lives,
      p1Score: this.p1Score,
      p2Score: this.p2Score,
      rally: this.rally,
      longestRally: this.longestRally,
      peakBallSpeed: this.peakBallSpeed,
      ball: {
        x: this.ball.x,
        y: this.ball.y,
        vx: this.ball.vx,
        vy: this.ball.vy,
        speed,
      },
      p1: {
        x: this.p1.x,
        y: this.p1.y,
        jet: this.p1.action.jet,
        suction: this.p1.action.suction,
        charge: this.p1.action.suctionCharge,
      },
      p2: {
        x: this.p2.x,
        y: this.p2.y,
        jet: this.p2.action.jet,
        suction: this.p2.action.suction,
        charge: this.p2.action.suctionCharge,
      },
      probes: this.latestProbes,
      hasNaN,
      frameCount: this.frameCount,
      time: this.time,
    };
  }
}
