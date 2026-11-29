import {
  PADDLE_MAX_Y,
  PADDLE_MIN_Y,
  SUCTION_RELEASE_THRESHOLD,
  aiMaxSpeedForLevel,
  fluidCouplingForLevel,
} from '../config';
import type {BallState, PaddleState, PlayerInputState, ProbeData} from '../types';

export interface AIDecision {
  targetY: number;
  jet: number;
  suction: number;
  blastTriggered: boolean;
}

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * Progressive Plasma Pong AI using GPU fluid-probe lookahead,
 * level-scaled speed/imperfection, and fluid jet/suction/shockwave tactics.
 */
export class AIController {
  private smoothedTargetY = 0.5;
  private jetCooldown = 0;
  private suctionHoldTimer = 0;
  private wanderPhase = 0;

  reset(): void {
    this.smoothedTargetY = 0.5;
    this.jetCooldown = 0;
    this.suctionHoldTimer = 0;
    this.wanderPhase = 0;
  }

  compute(
    ball: BallState,
    paddle: PaddleState,
    probes: ProbeData,
    level: number,
    dt: number,
    side: 1 | 2 = 2,
  ): PlayerInputState {
    const decision = this.decide(ball, paddle, probes, level, dt, side);
    return {
      targetY: decision.targetY,
      moveDir: 0,
      jet: decision.jet,
      suction: decision.suction,
      blastTriggered: decision.blastTriggered,
    };
  }

  decide(
    ball: BallState,
    paddle: PaddleState,
    probes: ProbeData,
    level: number,
    dt: number,
    side: 1 | 2 = 2,
  ): AIDecision {
    this.wanderPhase += dt * (1.2 + Math.min(level, 10) * 0.14);
    this.jetCooldown = Math.max(0, this.jetCooldown - dt);

    const incoming = side === 2 ? ball.vx > 0 : ball.vx < 0;
    const distX = Math.abs(paddle.x - ball.x);
    const speedX = Math.max(0.18, Math.abs(ball.vx));
    const timeToReach = clamp(distX / speedX, 0, 1.4);

    // Fluid-probe lookahead prediction
    const coupling = fluidCouplingForLevel(level);
    const probeVy =
      (probes.ballVelY * 0.4 +
        probes.aiLookahead[0].y * 0.35 +
        probes.aiLookahead[1].y * 0.25) *
      0.5;

    let desiredY = 0.5 + Math.sin(this.wanderPhase) * 0.16;
    if (incoming) {
      let predY = ball.y + (ball.vy + 0.5 * coupling * probeVy) * timeToReach;
      // Reflect predicted Y across top/bottom walls
      if (predY < 0) predY = -predY;
      if (predY > 1) predY = 2 - predY;
      predY = clamp(predY, PADDLE_MIN_Y, PADDLE_MAX_Y);

      // Deliberate low-level imperfection that tightens with level
      const errorAmp = Math.max(0.012, 0.085 - Math.min(level - 1, 8) * 0.009);
      const offset = Math.sin(this.wanderPhase * 1.7 + level) * errorAmp;
      desiredY = clamp(predY + offset, PADDLE_MIN_Y, PADDLE_MAX_Y);
    }

    // Smooth tracking speed bounded by level-scaled max speed
    const maxStep = aiMaxSpeedForLevel(level) * dt;
    const smoothFactor = clamp(dt * (4.8 + Math.min(level, 10) * 0.65), 0.08, 0.65);
    const lerped = this.smoothedTargetY + (desiredY - this.smoothedTargetY) * smoothFactor;
    const delta = clamp(lerped - paddle.y, -maxStep, maxStep);
    this.smoothedTargetY = clamp(paddle.y + delta, PADDLE_MIN_Y, PADDLE_MAX_Y);

    let jet = 0;
    let suction = 0;
    let blastTriggered = false;

    const ballSpeed = Math.hypot(ball.vx, ball.vy);
    const yAlign = Math.abs(ball.y - paddle.y);

    // Level 2+: Defensive vacuum + shockwave counter on fast incoming shots
    if (level >= 2 && incoming && distX < 0.32 && ballSpeed > 0.72 && yAlign < 0.22) {
      if (distX > 0.12) {
        suction = clamp(0.65 + level * 0.05, 0, 1);
        this.suctionHoldTimer += dt;
      } else if (
        paddle.action.suctionCharge > SUCTION_RELEASE_THRESHOLD ||
        this.suctionHoldTimer > 0.14
      ) {
        blastTriggered = true;
        suction = 0;
        this.suctionHoldTimer = 0;
      }
    } else if (this.suctionHoldTimer > 0) {
      if (paddle.action.suctionCharge > SUCTION_RELEASE_THRESHOLD && distX < 0.25) {
        blastTriggered = true;
      }
      this.suctionHoldTimer = 0;
    }

    // Level 3+: Plasma jets during volleys and sweeping eddies
    if (suction === 0 && !blastTriggered) {
      if (level >= 3 && !incoming && distX < 0.65 && this.jetCooldown <= 0) {
        jet = clamp(0.55 + Math.min(level - 3, 6) * 0.08, 0, 1);
        if (Math.sin(this.wanderPhase * 2.1) < -0.55) {
          this.jetCooldown = 0.5;
        }
      } else if (level === 1 && incoming && distX < 0.28 && yAlign < 0.12) {
        // Gentle scenic plasma puff even on Level 1 so arena always swirls beautifully
        jet = 0.38;
      } else if (level >= 2 && incoming && distX > 0.32 && distX < 0.68 && yAlign < 0.18) {
        jet = clamp(0.45 + level * 0.06, 0, 0.95);
      }
    }

    return {
      targetY: this.smoothedTargetY,
      jet,
      suction,
      blastTriggered,
    };
  }
}
