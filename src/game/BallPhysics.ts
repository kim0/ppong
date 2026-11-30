import {
  ARENA_ASPECT,
  BALL_MAX_SPEED,
  BALL_MIN_SPEED,
  BALL_MIN_VX,
  PHYSICS_SUBSTEPS,
  SHOCKWAVE_MAX_IMPULSE,
  SHOCKWAVE_MIN_IMPULSE,
  SHOCKWAVE_RADIUS,
  baseBallSpeedForLevel,
  fluidCouplingForLevel,
} from '../config';
import type {BallState, PaddleState, Vec2} from '../types';

export const BALL_FLUID_COUPLING_MULTIPLIER = 1.0;

export interface BallStepInput {
  ball: BallState;
  p1: PaddleState;
  p2: PaddleState;
  fluidVel: Vec2;
  level: number;
  dt: number;
  aspect?: number;
  ballCouplingMultiplier?: number;
}

export interface BallStepEvents {
  paddleHit: 0 | 1 | 2;
  hitSpeed: number;
  paddleExitSpeed: number;
  wallBounce: boolean;
  goal: -1 | 0 | 1; // -1 = left goal (P2 scored), +1 = right goal (P1 scored)
  shockwaveHit: boolean;
}

function finiteOr(v: number, fallback: number): number {
  return Number.isFinite(v) ? v : fallback;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

export function sanitizeAndClampBall(ball: BallState): void {
  ball.x = finiteOr(ball.x, 0.5);
  ball.y = finiteOr(ball.y, 0.5);
  ball.vx = finiteOr(ball.vx, 0.58);
  ball.vy = finiteOr(ball.vy, 0);
  ball.radius = clamp(finiteOr(ball.radius, 0.014), 0.004, 0.08);

  // Clamp Y strictly inside arena walls
  const minY = ball.radius;
  const maxY = 1 - ball.radius;
  if (ball.y < minY) {
    ball.y = minY;
    if (ball.vy < 0) ball.vy = -ball.vy;
  } else if (ball.y > maxY) {
    ball.y = maxY;
    if (ball.vy > 0) ball.vy = -ball.vy;
  }

  // Enforce speed bounds [BALL_MIN_SPEED, BALL_MAX_SPEED]
  let speed = Math.hypot(ball.vx, ball.vy);
  if (!Number.isFinite(speed) || speed < 1e-6) {
    ball.vx = BALL_MIN_SPEED;
    ball.vy = 0;
    speed = BALL_MIN_SPEED;
  }

  if (speed < BALL_MIN_SPEED) {
    const scale = BALL_MIN_SPEED / speed;
    ball.vx *= scale;
    ball.vy *= scale;
    speed = BALL_MIN_SPEED;
  } else if (speed > BALL_MAX_SPEED) {
    const scale = BALL_MAX_SPEED / speed;
    ball.vx *= scale;
    ball.vy *= scale;
    speed = BALL_MAX_SPEED;
  }

  // Prevent vertical fluid traps: gently restore minimum horizontal drift |vx| >= BALL_MIN_VX
  if (Math.abs(ball.vx) < BALL_MIN_VX) {
    const sign = ball.vx < 0 ? -1 : 1;
    ball.vx = sign * BALL_MIN_VX;
    const maxVy = Math.sqrt(Math.max(0, BALL_MAX_SPEED * BALL_MAX_SPEED - ball.vx * ball.vx));
    ball.vy = clamp(ball.vy, -maxVy, maxVy);
    const newSpd = Math.hypot(ball.vx, ball.vy);
    if (newSpd < BALL_MIN_SPEED) {
      ball.vx = sign * BALL_MIN_SPEED;
      ball.vy = 0;
    }
  }
}

function applyDirectPaddleField(
  ball: BallState,
  paddle: PaddleState,
  facingDir: 1 | -1,
  aspect: number,
): boolean {
  const nozzleX = paddle.x + facingDir * (paddle.halfWidth + 0.01);
  const dx = (ball.x - nozzleX) * aspect;
  const dy = ball.y - paddle.y;
  const dist = Math.hypot(dx, dy);
  let shockHit = false;

  // Direct shockwave repulsion on blast trigger frame (Jet & Vacuum act purely through fluid flow)
  if (paddle.action.blastImpulse > 0.01 && dist < SHOCKWAVE_RADIUS) {
    const nd = Math.max(dist, 0.01);
    const falloff = Math.max(0.25, 1 - dist / SHOCKWAVE_RADIUS);
    const charge = clamp(paddle.action.suctionCharge, 0, 1);
    const impulse =
      (SHOCKWAVE_MIN_IMPULSE + (SHOCKWAVE_MAX_IMPULSE - SHOCKWAVE_MIN_IMPULSE) * charge) *
      paddle.action.blastImpulse *
      falloff *
      0.073;
    const ox = (dx / nd) * 0.55 + facingDir * 0.85;
    const oy = (dy / nd) * 0.55;
    const olen = Math.hypot(ox, oy) || 1;
    ball.vx += (ox / olen) * impulse;
    ball.vy += (oy / olen) * impulse;
    shockHit = true;
  }

  return shockHit;
}

/**
 * Pure 120Hz sub-stepped deterministic ball kinematics with fluid velocity coupling,
 * swept paddle collision detection, and strict NaN/bounds invariants.
 */
export function stepBallPhysics(input: BallStepInput): BallStepEvents {
  const {ball, p1, p2, level} = input;
  const aspect = finiteOr(input.aspect ?? ARENA_ASPECT, ARENA_ASPECT);
  const safeDt = clamp(finiteOr(input.dt, 1 / 60), 0, 0.05);

  const events: BallStepEvents = {
    paddleHit: 0,
    hitSpeed: 0,
    paddleExitSpeed: 0,
    wallBounce: false,
    goal: 0,
    shockwaveHit: false,
  };

  if (ball.serveTimer > 0) {
    ball.serveTimer = Math.max(0, ball.serveTimer - safeDt);
    sanitizeAndClampBall(ball);
    return events;
  }

  const fluidVx = clamp(finiteOr(input.fluidVel.x, 0), -18, 18);
  const fluidVy = clamp(finiteOr(input.fluidVel.y, 0), -18, 18);
  const ballCouplingMult = clamp(
    finiteOr(input.ballCouplingMultiplier ?? BALL_FLUID_COUPLING_MULTIPLIER, BALL_FLUID_COUPLING_MULTIPLIER),
    0.1,
    2.0,
  );
  const coupling = fluidCouplingForLevel(level) * ballCouplingMult;
  const subDt = safeDt / PHYSICS_SUBSTEPS;
  const rX = ball.radius / Math.max(0.5, aspect);
  const normalRallySpeed = Math.max(0.8, baseBallSpeedForLevel(level) * 1.25);
  const surplusRetention = Math.exp((-Math.LN2 * subDt) / 1.5);

  for (let s = 0; s < PHYSICS_SUBSTEPS; s++) {
    // Let only speed above ordinary rally pace decay, before the frame's new impulses.
    const speed = Math.hypot(ball.vx, ball.vy);
    if (speed > normalRallySpeed) {
      const speedAfterDrag = normalRallySpeed + (speed - normalRallySpeed) * surplusRetention;
      const scale = speedAfterDrag / speed;
      ball.vx *= scale;
      ball.vy *= scale;
    }

    // 1. Apply direct shockwave blast impulse on trigger frame (Jet & Vacuum couple strictly via fluidVel)
    if (s === 0) {
      if (applyDirectPaddleField(ball, p1, 1, aspect)) {
        events.shockwaveHit = true;
      }
      if (applyDirectPaddleField(ball, p2, -1, aspect)) {
        events.shockwaveHit = true;
      }
    }

    // 2. Fluid velocity coupling (converts sampled fluid current into ball acceleration)
    ball.vx += fluidVx * coupling * subDt * 0.85;
    ball.vy += fluidVy * coupling * subDt * 1.05;

    sanitizeAndClampBall(ball);

    const prevX = ball.x;
    const prevY = ball.y;
    ball.x += ball.vx * subDt;
    ball.y += ball.vy * subDt;

    // 3. Top & Bottom wall collisions
    if (ball.y <= ball.radius) {
      ball.y = ball.radius;
      ball.vy = Math.abs(ball.vy);
      events.wallBounce = true;
    } else if (ball.y >= 1 - ball.radius) {
      ball.y = 1 - ball.radius;
      ball.vy = -Math.abs(ball.vy);
      events.wallBounce = true;
    }

    const previousHit = events.paddleHit;

    // 4. Swept Paddle 1 (left) collision
    const p1FaceX = p1.x + p1.halfWidth + rX;
    if (ball.vx < 0 && prevX >= p1.x - p1.halfWidth && ball.x <= p1FaceX) {
      const t = prevX === ball.x ? 0 : clamp((p1FaceX - prevX) / (ball.x - prevX), 0, 1);
      const hitY = prevY + (ball.y - prevY) * t;
      const dy = hitY - p1.y;
      const reach = p1.halfHeight + ball.radius * 1.15;
      if (Math.abs(dy) <= reach) {
        const rel = clamp(dy / Math.max(0.01, p1.halfHeight), -1, 1);
        const speed = Math.min(BALL_MAX_SPEED, Math.hypot(ball.vx, ball.vy) * 1.045 + 0.03);
        const maxAngle = 1.08; // ~62 deg
        const angle = rel * maxAngle;
        ball.x = p1FaceX + 0.001;
        ball.y = clamp(hitY, ball.radius, 1 - ball.radius);
        ball.vx = Math.abs(Math.cos(angle) * speed);
        ball.vy = Math.sin(angle) * speed + clamp(p1.vy, -1.2, 1.2) * 0.24;
        ball.lastHitBy = 1;
        events.paddleHit = 1;
        events.hitSpeed = speed;
      }
    }

    // 5. Swept Paddle 2 (right) collision
    const p2FaceX = p2.x - p2.halfWidth - rX;
    if (ball.vx > 0 && prevX <= p2.x + p2.halfWidth && ball.x >= p2FaceX) {
      const t = prevX === ball.x ? 0 : clamp((p2FaceX - prevX) / (ball.x - prevX), 0, 1);
      const hitY = prevY + (ball.y - prevY) * t;
      const dy = hitY - p2.y;
      const reach = p2.halfHeight + ball.radius * 1.15;
      if (Math.abs(dy) <= reach) {
        const rel = clamp(dy / Math.max(0.01, p2.halfHeight), -1, 1);
        const speed = Math.min(BALL_MAX_SPEED, Math.hypot(ball.vx, ball.vy) * 1.045 + 0.03);
        const maxAngle = 1.08;
        const angle = rel * maxAngle;
        ball.x = p2FaceX - 0.001;
        ball.y = clamp(hitY, ball.radius, 1 - ball.radius);
        ball.vx = -Math.abs(Math.cos(angle) * speed);
        ball.vy = Math.sin(angle) * speed + clamp(p2.vy, -1.2, 1.2) * 0.24;
        ball.lastHitBy = 2;
        events.paddleHit = 2;
        events.hitSpeed = speed;
      }
    }

    sanitizeAndClampBall(ball);

    if (events.paddleHit !== previousHit) {
      events.paddleExitSpeed = Math.hypot(ball.vx, ball.vy);
    }

    // 6. Goal check
    if (ball.x < -rX * 1.4) {
      events.goal = -1;
      break;
    }
    if (ball.x > 1 + rX * 1.4) {
      events.goal = 1;
      break;
    }
  }

  return events;
}
