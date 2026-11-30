import {describe, expect, it} from 'vitest';
import {STARTING_LIVES, SUCTION_CHARGE_TIME, defaultSimConfig} from '../../src/config';
import {GameEngine} from '../../src/game/GameEngine';
import {emptyProbeData} from '../../src/types';

const neutralInput = {
  targetY: null,
  moveDir: 0,
  jet: 0,
  suction: 0,
};

describe('GameEngine state machine invariants', () => {
  it('increments level immediately when player scores past AI in Arcade mode', () => {
    const engine = new GameEngine(42);
    const cfg = defaultSimConfig(false);
    engine.startArcade(1);
    engine.ball.serveTimer = 0;
    engine.ball.x = 0.99;
    engine.ball.vx = 1.5;
    engine.ball.vy = 0;
    engine.p2.y = 0.1; // move AI out of the way

    engine.step(1 / 60, neutralInput, null, emptyProbeData(), cfg);
    expect(engine.level).toBe(2);
    expect(engine.lives).toBe(STARTING_LIVES);
    expect(engine.mode).toBe('playing');
  });

  it('decrements lives on AI goals and transitions to GAMEOVER at 0 lives', () => {
    const engine = new GameEngine(99);
    const cfg = defaultSimConfig(false);
    engine.startArcade(1);

    for (let i = 0; i < STARTING_LIVES; i++) {
      expect(engine.mode).toBe('playing');
      engine.ball.serveTimer = 0;
      engine.ball.x = 0.01;
      engine.ball.vx = -1.5;
      engine.ball.vy = 0;
      engine.p1.y = 0.9;
      engine.step(1 / 60, neutralInput, null, emptyProbeData(), cfg);
    }

    expect(engine.lives).toBe(0);
    expect(engine.mode).toBe('gameover');
    expect(engine.lastRunStats).not.toBeNull();
    expect(engine.lastRunStats?.levelReached).toBe(1);
  });

  it('resets the replay clock and probes while keeping the selected coupling', () => {
    const engine = new GameEngine(1337);
    const probes = { ...emptyProbeData(), ballVelX: 2 };
    engine.ballCouplingMultiplier = 0.833333;
    engine.startArcade();
    engine.step(1 / 60, neutralInput, null, probes, defaultSimConfig(false));

    engine.reset({ seed: 1337, mode: 'playing', resetClock: true });

    const snap = engine.getDebugSnapshot();
    expect(snap.time).toBe(0);
    expect(snap.frameCount).toBe(0);
    expect(snap.probes).toEqual(emptyProbeData());
    expect(engine.ballCouplingMultiplier).toBe(0.833333);
  });

  it('reports contact and goal speeds before a new serve can replace them', () => {
    const contacts: Array<{ player: number; speed: number }> = [];
    const goals: Array<{ scorer: number; speed: number }> = [];
    const engine = new GameEngine(1337, {
      onPaddleHit: (player, _hitSpeed, speed) => contacts.push({ player, speed }),
      onGoal: (scorer, speed) => goals.push({ scorer, speed }),
    });
    engine.startArcade();
    const cfg = defaultSimConfig(false);

    Object.assign(engine.ball, { x: 0.07, y: 0.5, vx: -1, vy: 0, serveTimer: 0 });
    engine.step(1 / 60, neutralInput, null, emptyProbeData(), cfg);
    expect(contacts).toEqual([{ player: 1, speed: expect.closeTo(1.075) }]);
    expect(goals).toHaveLength(0);

    Object.assign(engine.ball, { x: 0.005, y: 0.22, vx: -1.2, vy: 0, serveTimer: 0 });
    engine.step(1 / 60, neutralInput, null, emptyProbeData(), cfg);
    expect(contacts).toHaveLength(1);
    expect(goals).toEqual([{ scorer: 2, speed: expect.closeTo(1.2) }]);
    expect(engine.getDebugSnapshot().ball.speed).toBeCloseTo(0.58);
  });

  it('requires a fresh suction hold for each blast and consumes the release in one frame', () => {
    const releases: number[] = [];
    const engine = new GameEngine(1337, {
      onShockwave: (player, charge) => {
        if (player === 1) releases.push(charge);
      },
    });
    engine.startTwoPlayer();
    const cfg = defaultSimConfig(false);
    const probes = emptyProbeData();
    const step = (input = neutralInput) => engine.step(1 / 60, input, neutralInput, probes, cfg);
    const pull = {...neutralInput, suction: 1};

    for (let i = 0; i < 5; i++) step(pull);
    step();
    expect(releases).toEqual([]);
    expect(engine.p1.action.suctionCharge).toBe(0);

    for (let i = 0; i < Math.ceil(SUCTION_CHARGE_TIME * 60) + 1; i++) step(pull);
    step();
    expect(releases).toEqual([1]);
    expect(engine.p1.action.blastImpulse).toBe(1);
    expect(engine.p1.blastMeterResidual).toBe(1);
    for (let i = 0; i < 60; i++) step();
    expect(engine.p1.blastMeterResidual).toBeCloseTo(0.5);
    expect(engine.p1.action.suctionCharge).toBe(0);
    step(pull);
    expect(engine.p1.blastMeterResidual).toBe(0);
    expect(engine.p1.action.blastImpulse).toBe(0);
    expect(engine.p1.action.suctionCharge).toBeLessThan(0.03);
    step();
    expect(releases).toEqual([1]);

    for (let i = 0; i < 40; i++) step(pull);
    engine.cancelSuction(1);
    step();
    expect(releases).toEqual([1]);
    expect(engine.p1.action.suctionCharge).toBe(0);
    step({...neutralInput, jet: 1});
    expect(engine.p1.action.jet).toBe(1);
  });

  it('toggles pause and sandbox cleanly restoring prior active mode', () => {
    const engine = new GameEngine(7);
    engine.startArcade(2);
    expect(engine.mode).toBe('playing');

    engine.togglePause();
    expect(engine.mode).toBe('paused');
    engine.togglePause();
    expect(engine.mode).toBe('playing');

    engine.toggleSandbox();
    expect(engine.mode).toBe('sandbox');
    engine.toggleSandbox();
    expect(engine.mode).toBe('playing');
  });
});
