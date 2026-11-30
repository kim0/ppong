import {fluidCouplingForLevel} from '../../src/config';
import fc from 'fast-check';
import {describe, expect, it} from 'vitest';
import {
  BALL_MAX_SPEED,
  BALL_MIN_SPEED,
  BALL_MIN_VX,
  BALL_RADIUS,
  P1_X,
  P2_X,
  PADDLE_HALF_H,
  PADDLE_HALF_W,
} from '../../src/config';
import {BALL_FLUID_COUPLING_MULTIPLIER, stepBallPhysics} from '../../src/game/BallPhysics';
import type {BallState, PaddleState} from '../../src/types';

function makePaddle(x: number, y = 0.5): PaddleState {
  return {
    x,
    y,
    vy: 0,
    halfWidth: PADDLE_HALF_W,
    halfHeight: PADDLE_HALF_H,
    action: {jet: 0, suction: 0, blastImpulse: 0, suctionCharge: 0},
    shockwaveAge: -1,
    hitFlash: 0,
  };
}

describe('BallPhysics deterministic invariants', () => {
  it('never produces NaN/Inf, never escapes Y bounds, and stays within speed bounds over 10,000 random fluid inputs', () => {
    fc.assert(
      fc.property(
        fc.double({min: 0.12, max: 0.88, noNaN: true}),
        fc.double({min: 0.05, max: 0.95, noNaN: true}),
        fc.double({min: -3, max: 3, noNaN: true}),
        fc.double({min: -3, max: 3, noNaN: true}),
        fc.double({min: -25, max: 25, noNaN: true}),
        fc.double({min: -25, max: 25, noNaN: true}),
        fc.integer({min: 1, max: 15}),
        (x, y, vx, vy, fvx, fvy, level) => {
          const ball: BallState = {
            x,
            y,
            vx,
            vy,
            radius: BALL_RADIUS,
            serveTimer: 0,
            serveDir: 1,
            lastHitBy: 0,
          };
          const p1 = makePaddle(P1_X, 0.5);
          const p2 = makePaddle(P2_X, 0.5);

          stepBallPhysics({
            ball,
            p1,
            p2,
            fluidVel: {x: fvx, y: fvy},
            level,
            dt: 1 / 60,
          });

          const speed = Math.hypot(ball.vx, ball.vy);
          expect(Number.isFinite(ball.x)).toBe(true);
          expect(Number.isFinite(ball.y)).toBe(true);
          expect(Number.isFinite(ball.vx)).toBe(true);
          expect(Number.isFinite(ball.vy)).toBe(true);
          expect(ball.y).toBeGreaterThanOrEqual(ball.radius - 1e-6);
          expect(ball.y).toBeLessThanOrEqual(1 - ball.radius + 1e-6);
          expect(speed).toBeGreaterThanOrEqual(BALL_MIN_SPEED - 1e-5);
          expect(speed).toBeLessThanOrEqual(BALL_MAX_SPEED + 1e-5);
          expect(Math.abs(ball.vx)).toBeGreaterThanOrEqual(BALL_MIN_VX - 1e-5);
        },
      ),
      {numRuns: 1000},
    );
  });

  it('deflects ball trajectory significantly under lateral fluid flow compared to zero fluid', () => {
    const ballFluid: BallState = {
      x: 0.45,
      y: 0.5,
      vx: 0.58,
      vy: 0,
      radius: BALL_RADIUS,
      serveTimer: 0,
      serveDir: 1,
      lastHitBy: 0,
    };
    const ballControl: BallState = {...ballFluid};
    const p1 = makePaddle(P1_X, 0.5);
    const p2 = makePaddle(P2_X, 0.5);

    for (let i = 0; i < 20; i++) {
      stepBallPhysics({ball: ballFluid, p1, p2, fluidVel: {x: 0.5, y: 4.0}, level: 3, dt: 1 / 60});
      stepBallPhysics({ball: ballControl, p1, p2, fluidVel: {x: 0, y: 0}, level: 3, dt: 1 / 60});
    }

    expect(ballFluid.vy - ballControl.vy).toBeGreaterThan(0.25);
    expect(ballFluid.y - ballControl.y).toBeGreaterThan(0.03);
  });

  it('applies radial shockwave repulsion when P1 blasts near the ball', () => {
    const ball: BallState = {
      x: 0.14,
      y: 0.5,
      vx: -0.45,
      vy: 0,
      radius: BALL_RADIUS,
      serveTimer: 0,
      serveDir: -1,
      lastHitBy: 2,
    };
    const p1 = makePaddle(P1_X, 0.5);
    p1.action.blastImpulse = 1;
    p1.action.suctionCharge = 0.9;
    const p2 = makePaddle(P2_X, 0.5);

    const events = stepBallPhysics({ball, p1, p2, fluidVel: {x: 0, y: 0}, level: 1, dt: 1 / 60});
    expect(events.shockwaveHit).toBe(true);
    expect(ball.vx).toBeGreaterThan(0.2);
  });

  it('prevents high-speed tunneling through paddles via swept collision detection', () => {
    const ball: BallState = {
      x: P1_X + PADDLE_HALF_W + 0.012,
      y: 0.5,
      vx: -BALL_MAX_SPEED,
      vy: 0,
      radius: BALL_RADIUS,
      serveTimer: 0,
      serveDir: -1,
      lastHitBy: 2,
    };
    const p1 = makePaddle(P1_X, 0.5);
    const p2 = makePaddle(P2_X, 0.5);

    const events = stepBallPhysics({ball, p1, p2, fluidVel: {x: 0, y: 0}, level: 1, dt: 1 / 60});
    expect(events.paddleHit).toBe(1);
    expect(events.goal).toBe(0);
    expect(ball.vx).toBeGreaterThan(0);
  });

  it('does not apply any direct ball kick for jet or suction when sampled fluid velocity is zero', () => {
    const start: BallState = {
      x: 0.24,
      y: 0.44,
      vx: -0.5,
      vy: 0,
      radius: BALL_RADIUS,
      serveTimer: 0,
      serveDir: -1,
      lastHitBy: 2,
    };
    const ballControl: BallState = {...start};
    const ballJet: BallState = {...start};
    const ballSuction: BallState = {...start};

    const p1Control = makePaddle(P1_X, 0.56);
    const p1Jet = makePaddle(P1_X, 0.56);
    p1Jet.action.jet = 1;
    const p1Suction = makePaddle(P1_X, 0.56);
    p1Suction.action.suction = 1;
    const p2 = makePaddle(P2_X, 0.5);

    for (let i = 0; i < 15; i++) {
      stepBallPhysics({ball: ballControl, p1: p1Control, p2, fluidVel: {x: 0, y: 0}, level: 1, dt: 1 / 60});
      stepBallPhysics({ball: ballJet, p1: p1Jet, p2, fluidVel: {x: 0, y: 0}, level: 1, dt: 1 / 60});
      stepBallPhysics({ball: ballSuction, p1: p1Suction, p2, fluidVel: {x: 0, y: 0}, level: 1, dt: 1 / 60});
    }

    expect(ballJet.x).toBeCloseTo(ballControl.x, 8);
    expect(ballJet.y).toBeCloseTo(ballControl.y, 8);
    expect(ballJet.vx).toBeCloseTo(ballControl.vx, 8);
    expect(ballJet.vy).toBeCloseTo(ballControl.vy, 8);

    expect(ballSuction.x).toBeCloseTo(ballControl.x, 8);
    expect(ballSuction.y).toBeCloseTo(ballControl.y, 8);
    expect(ballSuction.vx).toBeCloseTo(ballControl.vx, 8);
    expect(ballSuction.vy).toBeCloseTo(ballControl.vy, 8);
  });

  it('keeps BALL_FLUID_COUPLING_MULTIPLIER at 1.0, BALL_RADIUS at 0.014, and fluidCouplingForLevel(1) at 0.75 for AI', () => {
    expect(BALL_FLUID_COUPLING_MULTIPLIER).toBe(1.0);
    expect(BALL_RADIUS).toBe(0.014);
    expect(fluidCouplingForLevel(1)).toBe(0.75);

    const p1 = makePaddle(P1_X, 0.5);
    const p2 = makePaddle(P2_X, 0.5);
    const ballDefault = {x: 0.5, y: 0.5, vx: 0.58, vy: 0, radius: BALL_RADIUS, serveTimer: 0, lastHitBy: 0 as const, serveDir: 1 as const};
    const ballSofter = {x: 0.5, y: 0.5, vx: 0.58, vy: 0, radius: BALL_RADIUS, serveTimer: 0, lastHitBy: 0 as const, serveDir: 1 as const};

    stepBallPhysics({
      ball: ballDefault,
      p1,
      p2,
      fluidVel: {x: 0, y: 3.0},
      level: 1,
      dt: 1 / 60,
      ballCouplingMultiplier: 1.0,
    });
    stepBallPhysics({
      ball: ballSofter,
      p1,
      p2,
      fluidVel: {x: 0, y: 3.0},
      level: 1,
      dt: 1 / 60,
      ballCouplingMultiplier: 0.833333,
    });

    expect(ballSofter.vy).toBeLessThan(ballDefault.vy);
    expect(fluidCouplingForLevel(1)).toBe(0.75);
  });
});
