import type {GameMode, PaletteId, PlaySubMode, RuntimeSimConfig} from './types';

export const ARENA_ASPECT = 16 / 9;

// Paddle geometry (normalized arena coordinates [0..1])
export const P1_X = 0.045;
export const P2_X = 0.955;
export const PADDLE_HALF_W = 0.011;
export const PADDLE_HALF_H = 0.085;
export const PADDLE_MIN_Y = 0.09;
export const PADDLE_MAX_Y = 0.91;
export const PADDLE_KEY_SPEED = 0.95;

// Ball kinematics (normalized arena widths/sec)
export const BALL_RADIUS = 0.014;
export const BALL_BASE_SPEED = 0.58;
export const BALL_LEVEL_SPEED_GAIN = 0.04;
export const BALL_LEVEL_SPEED_CAP = 1.15;
export const BALL_MIN_SPEED = 0.32;
export const BALL_MIN_VX = 0.18;
export const BALL_MAX_SPEED = 2.2;
export const TARGET_FPS = 120;
export const TARGET_FRAME_MS = 1000 / TARGET_FPS;
export const PHYSICS_HZ = 120;
export const PHYSICS_SUBSTEPS = 2; // 120Hz sub-stepping at 60Hz+ render steps
export const FIXED_DT = 1 / 60;
export const MIN_FRAME_DT = 1 / 240;
export const MAX_FRAME_DT = 0.05;

// Fluid & abilities
export const JET_FORCE = 6.5;
export const SUCTION_STRENGTH = 5.2;
export const SUCTION_RADIUS = 0.34;
export const SUCTION_CHARGE_TIME = 1.7;
export const SUCTION_RELEASE_THRESHOLD = 0.30;
export const SHOCKWAVE_MIN_IMPULSE = 4.0;
export const SHOCKWAVE_MAX_IMPULSE = 14.0;
export const SHOCKWAVE_RADIUS = 0.28;
export const SHOCKWAVE_VISUAL_DURATION = 0.32;
export const BLAST_METER_DECAY_PER_SEC = 0.5;
export const GOAL_FLASH_DURATION = 0.24;

// Gameplay rules
export const STARTING_LIVES = 10;
export const TWO_PLAYER_WIN_SCORE = 7;
export const SERVE_DELAY_SEC = 0.55;
export const HITSTOP_HEAVY_SEC = 0.04;

// Audio constants
export const MUSIC_BASE_BPM = 132;
export const MUSIC_BPM_PER_LEVEL = 2;
export const MUSIC_MAX_BPM = 162;
export const SANDBOX_BPM = 92;

export const PALETTE_NAMES: Record<PaletteId, string> = {
  0: 'Classic Plasma',
  1: 'Thermal',
  2: 'Electric',
  3: 'Acid',
};

export function fluidCouplingForLevel(level: number): number {
  return 0.75 + Math.max(0, level - 1) * 0.14;
}

export function turbulenceScaleForLevel(level: number): number {
  return 1.0 + Math.max(0, level - 1) * 0.08;
}

export function baseBallSpeedForLevel(level: number): number {
  const scaled = BALL_BASE_SPEED * (1 + Math.max(0, level - 1) * BALL_LEVEL_SPEED_GAIN);
  return Math.min(BALL_LEVEL_SPEED_CAP, scaled);
}

export function aiMaxSpeedForLevel(level: number): number {
  return Math.min(1.35, 0.55 + Math.max(1, level) * 0.06);
}

export function musicBpmForLevel(level: number): number {
  return Math.min(MUSIC_MAX_BPM, MUSIC_BASE_BPM + Math.max(0, level - 1) * MUSIC_BPM_PER_LEVEL);
}

export function semitoneShiftForLevel(level: number): number {
  return Math.max(0, Math.floor(level) - 1);
}

export function pitchMultiplierForLevel(level: number): number {
  const shift = semitoneShiftForLevel(level);
  const wrapped = shift % 12;
  return Math.pow(2, wrapped / 12);
}

export function isLikelyMobile(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(pointer: coarse)').matches === true ||
    Math.min(window.innerWidth, window.innerHeight) < 640
  );
}

export function defaultSimConfig(mobile: boolean, aspect = ARENA_ASPECT): RuntimeSimConfig {
  const baseH = mobile ? 144 : 180;
  const rawW = Math.round(baseH * aspect);
  const clampedW = Math.max(224, Math.min(384, rawW));
  const gridW = Math.max(224, Math.min(384, Math.round(clampedW / 8) * 8));
  return {
    gridW,
    gridH: baseH,
    jacobiIters: mobile ? 20 : 28,
    particles: mobile ? 2048 : 4096,
    dpr: mobile ? 1.5 : 2.0,
    velDissipation: 0.994,
    dyeDissipation: 0.994,
    vorticityStrength: 24.0,
    paletteId: 0,
    dynamicGuardrail: true,
  };
}

export interface RuntimeBootParams {
  autotest: boolean;
  autostart: boolean;
  seed: number;
  initialMode: GameMode;
  initialSubMode: PlaySubMode;
  initialLevel: number;
  showPerf: boolean;
  gridOverride: { w: number; h: number } | null;
  jacobiOverride: number | null;
  particlesOverride: number | null;
  backendOverride: 'auto' | 'canvas';
  ballCouplingMultOverride: number | null;
  abLab: boolean;
}

export function parseRuntimeParams(search: string): RuntimeBootParams {
  const params = new URLSearchParams(search);
  const autotest = params.get('autotest') === '1';
  const abLab = params.get('ab') === '1';
  const autostart = params.get('autostart') === '1';
  const seedRaw = Number.parseInt(params.get('seed') ?? '', 10);
  const seed = Number.isFinite(seedRaw) ? seedRaw : autotest ? 1337 : Date.now() & 0x7fffffff;

  const modeParam = params.get('mode');
  let initialMode: GameMode = 'title';
  let initialSubMode: PlaySubMode = '1p';

  if (modeParam === 'playing') {
    initialMode = 'playing';
  } else if (modeParam === '2p') {
    initialMode = 'playing';
    initialSubMode = '2p';
  } else if (modeParam === 'sandbox') {
    initialMode = 'sandbox';
  } else if (modeParam === 'title') {
    initialMode = 'title';
  } else if (autostart) {
    initialMode = 'playing';
  }

  const levelRaw = Number.parseInt(params.get('level') ?? '1', 10);
  const initialLevel = Number.isFinite(levelRaw) && levelRaw >= 1 ? levelRaw : 1;

  const showPerf = params.get('perf') === '1';

  let gridOverride: { w: number; h: number } | null = null;
  const gridStr = params.get('grid');
  if (gridStr && /^\d+x\d+$/.test(gridStr)) {
    const [wStr, hStr] = gridStr.split('x');
    const w = Math.max(64, Math.min(512, Math.round(Number(wStr) / 8) * 8));
    const h = Math.max(48, Math.min(384, Math.round(Number(hStr) / 8) * 8));
    gridOverride = {w, h};
  }

  const jacobiRaw = Number.parseInt(params.get('jacobi') ?? '', 10);
  const jacobiOverride =
    Number.isFinite(jacobiRaw) && jacobiRaw >= 4 && jacobiRaw <= 64 ? jacobiRaw : null;

  const particlesRaw = Number.parseInt(params.get('particles') ?? '', 10);
  const particlesOverride =
    Number.isFinite(particlesRaw) && particlesRaw >= 256 && particlesRaw <= 16384
      ? particlesRaw
      : null;

  const backendParam = params.get('backend');
  const backendOverride: 'auto' | 'canvas' = backendParam === 'canvas' ? 'canvas' : 'auto';

  const multRaw = Number.parseFloat(params.get('ballCouplingMult') ?? '');
  const ballCouplingMultOverride =
    Number.isFinite(multRaw) && multRaw >= 0.1 && multRaw <= 2.0 ? multRaw : null;

  return {
    autotest,
    autostart,
    seed,
    initialMode,
    initialSubMode,
    initialLevel,
    showPerf,
    gridOverride,
    jacobiOverride,
    particlesOverride,
    backendOverride,
    ballCouplingMultOverride,
    abLab,
  };
}

/** Deterministic Mulberry32 PRNG */
export class SeededRng {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0 || 1337;
  }

  reseed(seed: number): void {
    this.state = seed >>> 0 || 1337;
  }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }
}
