import { BALL_MAX_SPEED, BALL_MIN_SPEED, BALL_MIN_VX } from '../config';
import type { PlaySubMode } from '../types';

export interface ShotPreset {
  id: string;
  label: string;
  subMode: PlaySubMode;
  side: 'left' | 'right';
  ball: { x: number; y: number; vx: number; vy: number };
}

export const AB_SHOT_PRESETS: readonly ShotPreset[] = [
  {
    id: 'jet-l58',
    label: 'Jet L58',
    subMode: '1p',
    side: 'left',
    ball: { x: 0.56, y: 0.82, vx: -0.58, vy: 0.2668 },
  },
  {
    id: 'jet-l76',
    label: 'Jet L76',
    subMode: '1p',
    side: 'left',
    ball: { x: 0.56, y: 0.82, vx: -0.76, vy: 0.3496 },
  },
  {
    id: 'jet-r58',
    label: 'Jet R58',
    subMode: '2p',
    side: 'right',
    ball: { x: 0.44, y: 0.82, vx: 0.58, vy: 0.2668 },
  },
  {
    id: 'suction-release',
    label: 'Suction/Release',
    subMode: '1p',
    side: 'left',
    ball: { x: 0.36, y: 0.5, vx: -0.48, vy: 0 },
  },
];

export interface ShotLabOverlayDeps {
  getCouplingMult: () => number;
  setCouplingMult: (mult: number) => void;
  replayShot: (preset: ShotPreset) => void;
  getBallVelocity: () => { vx: number; vy: number };
}

export interface ShotLabOverlayHandle {
  onFrame: () => void;
  onPaddleContact: (player: 1 | 2, speed: number) => void;
  onGoal: (scorer: 1 | 2, speed: number) => void;
}

type ShotOutcome = 'IN FLIGHT' | 'SAVED' | 'MISSED' | 'SCORED';

const BASELINE_MULT = 1.0;
const CANDIDATE_MULT = 0.833333;

const stopProp = (e: Event): void => {
  e.stopPropagation();
};
const makeBtn = (label: string): HTMLButtonElement => {
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = label;
  b.style.cssText = [
    'padding:5px 9px',
    'border-radius:6px',
    'border:1px solid rgba(148,163,184,0.4)',
    'background:rgba(30,41,59,0.85)',
    'color:#f8fafc',
    'font:inherit',
    'cursor:pointer',
    'min-height:30px',
  ].join(';');
  return b;
};

/**
 * Local-only dev/lab playable A/B bar (?ab=1). Tree-shaken out of public production builds.
 */
export function mountShotLabOverlay(deps: ShotLabOverlayDeps): ShotLabOverlayHandle {
  let activeArm: 'baseline' | 'candidate' =
    Math.abs(deps.getCouplingMult() - CANDIDATE_MULT) < 0.02 ? 'candidate' : 'baseline';
  let activePreset: ShotPreset = AB_SHOT_PRESETS[0];

  let frame = 0;
  let eventFrame = 0;
  let turnFrame = 0;
  let lastVx = activePreset.ball.vx;
  let contactThisFrame = false;
  let minAbsVx = Infinity;
  let minSpeed = Infinity;
  let maxSpeed = 0;
  let outcome: ShotOutcome = 'IN FLIGHT';
  let exitSpeed = 0;

  const bar = document.createElement('div');
  bar.id = 'plasma-ab-bar';
  bar.style.cssText = [
    'position:fixed',
    'top:8px',
    'left:50%',
    'transform:translateX(-50%)',
    'z-index:50',
    'display:flex',
    'flex-wrap:wrap',
    'align-items:center',
    'justify-content:center',
    'gap:6px',
    'padding:6px 10px',
    'border-radius:10px',
    'background:rgba(8,12,22,0.88)',
    'border:1px solid rgba(148,163,184,0.35)',
    'color:#e2e8f0',
    'font:600 12px/1.2 ui-monospace,SFMono-Regular,Menlo,monospace',
    'backdrop-filter:blur(6px)',
    'touch-action:manipulation',
    'user-select:none',
    'max-width:96vw',
  ].join(';');

  bar.addEventListener('pointerdown', stopProp);
  bar.addEventListener('mousedown', stopProp);
  bar.addEventListener('touchstart', stopProp, { passive: true });

  const btnBase = makeBtn('Baseline (1.0×)');
  const btnCand = makeBtn('Candidate (0.833×)');
  const select = document.createElement('select');
  select.ariaLabel = 'Shot preset';
  select.style.cssText = [
    'padding:5px 7px',
    'border-radius:6px',
    'border:1px solid rgba(148,163,184,0.4)',
    'background:#0f172a',
    'color:#f8fafc',
    'font:inherit',
    'min-height:30px',
  ].join(';');
  for (const p of AB_SHOT_PRESETS) {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.label;
    select.appendChild(opt);
  }
  const btnReplay = makeBtn('Replay Same Shot [R]');
  btnReplay.style.background = '#0284c7';
  btnReplay.style.borderColor = '#38bdf8';

  const statusEl = document.createElement('span');
  statusEl.style.cssText = 'padding:0 6px;color:#93c5fd;white-space:nowrap;';

  const syncButtons = (): void => {
    btnBase.style.background = activeArm === 'baseline' ? '#16a34a' : 'rgba(30,41,59,0.85)';
    btnBase.style.borderColor = activeArm === 'baseline' ? '#4ade80' : 'rgba(148,163,184,0.4)';
    btnCand.style.background = activeArm === 'candidate' ? '#d97706' : 'rgba(30,41,59,0.85)';
    btnCand.style.borderColor = activeArm === 'candidate' ? '#fbbf24' : 'rgba(148,163,184,0.4)';
  };

  const triggerReplay = (): void => {
    deps.setCouplingMult(activeArm === 'baseline' ? BASELINE_MULT : CANDIDATE_MULT);
    deps.replayShot(activePreset);
    frame = 0;
    eventFrame = 0;
    turnFrame = 0;
    lastVx = activePreset.ball.vx;
    contactThisFrame = false;
    minAbsVx = Infinity;
    minSpeed = Infinity;
    maxSpeed = 0;
    outcome = 'IN FLIGHT';
    exitSpeed = Math.hypot(activePreset.ball.vx, activePreset.ball.vy);
    syncButtons();
    renderStatus();
  };

  const renderStatus = (): void => {
    const clampTag =
      minAbsVx <= BALL_MIN_VX + 0.002
        ? 'min_vx'
        : minSpeed <= BALL_MIN_SPEED + 0.002
          ? 'min_speed'
          : maxSpeed >= BALL_MAX_SPEED - 0.002
            ? 'max_speed'
            : 'none';
    const event = eventFrame > 0 ? `event@f${eventFrame}` : 'event:-';
    const turn = turnFrame > 0 ? ` | turn@f${turnFrame}` : '';
    const color =
      outcome === 'IN FLIGHT' ? '#93c5fd' : outcome === 'MISSED' ? '#f87171' : '#4ade80';
    const speedLabel = outcome === 'IN FLIGHT' ? 'spd' : 'exit';
    statusEl.style.color = color;
    statusEl.textContent = `${outcome} | ${event}${turn} | ${speedLabel}=${exitSpeed.toFixed(2)} | clamp=${clampTag}`;
  };

  btnBase.addEventListener('click', () => {
    activeArm = 'baseline';
    triggerReplay();
  });
  btnCand.addEventListener('click', () => {
    activeArm = 'candidate';
    triggerReplay();
  });
  select.addEventListener('change', () => {
    const found = AB_SHOT_PRESETS.find((p) => p.id === select.value);
    if (found) {
      activePreset = found;
      triggerReplay();
    }
  });
  btnReplay.addEventListener('click', () => triggerReplay());

  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.code === 'KeyR' && !e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) {
      triggerReplay();
    }
  };
  window.addEventListener('keydown', onKeyDown);

  bar.append(btnBase, btnCand, select, btnReplay, statusEl);
  document.body.appendChild(bar);
  triggerReplay();

  const defendingPlayer = (): 1 | 2 => (activePreset.side === 'left' ? 1 : 2);
  const finish = (result: Exclude<ShotOutcome, 'IN FLIGHT'>, speed: number): void => {
    if (outcome !== 'IN FLIGHT') return;
    outcome = result;
    eventFrame = frame + 1;
    exitSpeed = speed;
    renderStatus();
  };

  return {
    onFrame: () => {
      if (outcome !== 'IN FLIGHT') return;
      frame++;
      const { vx, vy } = deps.getBallVelocity();
      if (!turnFrame && !contactThisFrame && vx * lastVx < 0 && vx * activePreset.ball.vx < 0) {
        turnFrame = frame;
      }
      if (vx !== 0) lastVx = vx;
      contactThisFrame = false;
      const speed = Math.hypot(vx, vy);
      minAbsVx = Math.min(minAbsVx, Math.abs(vx));
      minSpeed = Math.min(minSpeed, speed);
      maxSpeed = Math.max(maxSpeed, speed);
      exitSpeed = speed;
      renderStatus();
    },
    onPaddleContact: (player, speed) => {
      contactThisFrame = true;
      if (player === defendingPlayer()) finish('SAVED', speed);
    },
    onGoal: (scorer, speed) => {
      finish(scorer === defendingPlayer() ? 'SCORED' : 'MISSED', speed);
    },
  };
}
