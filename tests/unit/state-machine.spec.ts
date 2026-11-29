import {describe, expect, it} from 'vitest';
import {STARTING_LIVES, defaultSimConfig} from '../../src/config';
import {GameEngine} from '../../src/game/GameEngine';
import {emptyProbeData} from '../../src/types';

const neutralInput = {
  targetY: null,
  moveDir: 0,
  jet: 0,
  suction: 0,
  blastTriggered: false,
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
