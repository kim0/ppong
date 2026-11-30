import {describe, expect, it} from 'vitest';
import {P2_X, PADDLE_HALF_H, PADDLE_HALF_W, PADDLE_MAX_Y, PADDLE_MIN_Y, aiMaxSpeedForLevel} from '../../src/config';
import {AIController} from '../../src/game/AIController';
import {emptyProbeData} from '../../src/types';
import type {BallState, PaddleState} from '../../src/types';

function makePaddle(y = 0.5): PaddleState {
  return {
    x: P2_X,
    y,
    vy: 0,
    halfWidth: PADDLE_HALF_W,
    halfHeight: PADDLE_HALF_H,
    action: {jet: 0, suction: 0, blastImpulse: 0, suctionCharge: 0},
    shockwaveAge: -1,
    blastMeterResidual: 0,
    hitFlash: 0,
  };
}

describe('AIController progressive scaling and tactics', () => {
  it('scales max tracking speed upward with level and stays inside arena Y bounds', () => {
    expect(aiMaxSpeedForLevel(6)).toBeGreaterThan(aiMaxSpeedForLevel(1));

    const ai = new AIController();
    const paddle = makePaddle(0.5);
    const ball: BallState = {
      x: 0.7,
      y: 0.99,
      vx: 0.9,
      vy: 0.8,
      radius: 0.014,
      serveTimer: 0,
      serveDir: 1,
      lastHitBy: 1,
    };

    for (let i = 0; i < 60; i++) {
      const dec = ai.decide(ball, paddle, emptyProbeData(), 5, 1 / 60, 2);
      expect(dec.targetY).toBeGreaterThanOrEqual(PADDLE_MIN_Y);
      expect(dec.targetY).toBeLessThanOrEqual(PADDLE_MAX_Y);
      paddle.y = dec.targetY;
    }
  });

  it('pulls on approach then releases at Level 2+ against fast incoming balls', () => {
    const ai = new AIController();
    const paddle = makePaddle(0.5);
    const ball: BallState = {
      x: 0.74,
      y: 0.5,
      vx: 1.25,
      vy: 0,
      radius: 0.014,
      serveTimer: 0,
      serveDir: 1,
      lastHitBy: 1,
    };

    const decFar = ai.decide(ball, paddle, emptyProbeData(), 3, 1 / 60, 2);
    expect(decFar.suction).toBeGreaterThan(0.5);

    paddle.action.suction = decFar.suction;
    ball.x = 0.86;
    const decClose = ai.decide(ball, paddle, emptyProbeData(), 3, 1 / 60, 2);
    expect(decClose.suction).toBe(0);
  });
});
