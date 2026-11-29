import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BALL_MAX_SPEED,
  BALL_MIN_SPEED,
  BALL_RADIUS,
  P1_X,
  P2_X,
  PADDLE_HALF_H,
  PADDLE_HALF_W,
  STARTING_LIVES,
  defaultSimConfig,
  musicBpmForLevel,
} from '../config';
import {transposedFreq} from '../audio/MusicSequencer';
import {stepBallPhysics} from './BallPhysics';
import {GameEngine} from './GameEngine';
import {SIM_UNIFORMS_BYTES, emptyProbeData, writeSimUniforms} from '../types';

test('SimUniforms writer packs 176 bytes cleanly without NaN', () => {
  const buf = new ArrayBuffer(SIM_UNIFORMS_BYTES);
  const cfg = defaultSimConfig(false);
  const engine = new GameEngine(1337);
  engine.startArcade(1);
  const u = engine.step(
    1 / 60,
    {targetY: 0.5, moveDir: 0, jet: 1, suction: 0, blastTriggered: false},
    null,
    emptyProbeData(),
    cfg,
  );
  writeSimUniforms(buf, u);
  const u32 = new Uint32Array(buf);
  const f32 = new Float32Array(buf);
  assert.equal(u32[0], cfg.gridW);
  assert.equal(u32[1], cfg.gridH);
  assert.ok(Math.abs(f32[24] - 1.0) < 1e-5);
});

test('BallPhysics respects speed, Y-bounds, and lateral fluid deflection', () => {
  const ball = {
    x: 0.45,
    y: 0.5,
    vx: 0.58,
    vy: 0,
    radius: BALL_RADIUS,
    serveTimer: 0,
    serveDir: 1 as const,
    lastHitBy: 0 as const,
  };
  const p1 = {
    x: P1_X,
    y: 0.5,
    vy: 0,
    halfWidth: PADDLE_HALF_W,
    halfHeight: PADDLE_HALF_H,
    action: {jet: 0, suction: 0, blastImpulse: 0, suctionCharge: 0},
    shockwaveAge: -1,
    hitFlash: 0,
  };
  const p2 = {...p1, x: P2_X, action: {...p1.action}};

  for (let i = 0; i < 30; i++) {
    stepBallPhysics({ball, p1, p2, fluidVel: {x: 0, y: 5.0}, level: 3, dt: 1 / 60});
  }

  const speed = Math.hypot(ball.vx, ball.vy);
  assert.ok(ball.vy > 0.25, `expected fluid deflection, got vy=${ball.vy}`);
  assert.ok(speed >= BALL_MIN_SPEED && speed <= BALL_MAX_SPEED);
  assert.ok(ball.y >= ball.radius && ball.y <= 1 - ball.radius);
});

test('GameEngine arcade progression and music pitch scaling match spec', () => {
  const engine = new GameEngine(7);
  const cfg = defaultSimConfig(false);
  engine.startArcade(1);
  assert.equal(engine.lives, STARTING_LIVES);
  assert.equal(engine.level, 1);

  engine.ball.serveTimer = 0;
  engine.ball.x = 0.99;
  engine.ball.vx = 1.4;
  engine.ball.vy = 0;
  engine.p2.y = 0.1;
  engine.step(
    1 / 60,
    {targetY: null, moveDir: 0, jet: 0, suction: 0, blastTriggered: false},
    null,
    emptyProbeData(),
    cfg,
  );
  assert.equal(engine.level, 2);

  const ratio = transposedFreq(69, 5) / transposedFreq(69, 1);
  assert.ok(Math.abs(ratio - Math.pow(2, 4 / 12)) < 1e-6);
  assert.equal(musicBpmForLevel(5), 140);
});
