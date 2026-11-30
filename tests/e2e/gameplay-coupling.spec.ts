import {expect, test} from '@playwright/test';

test('Fluid jet deflects ball trajectory, shockwave repels, and level-up shifts audio pitch', async ({
  page,
}) => {
  await page.goto('/?autotest=1&mode=playing&seed=1337&level=3');
  await page.waitForFunction(() => Boolean(window.__PLASMA_DEBUG__));

  const coupling = await page.evaluate(async () => {
    const dbg = window.__PLASMA_DEBUG__!;

    // 1. Control run with zero fluid
    dbg.reset({seed: 1337, mode: 'playing', level: 3});
    dbg.setBallState({x: 0.4, y: 0.5, vx: 0.4, vy: 0, serveTimer: 0});
    const controlSnap = await dbg.step(25);

    // 2. Active fluid swirl above center
    dbg.reset({seed: 1337, mode: 'playing', level: 3});
    dbg.injectSplat(0.42, 0.5, 0.5, 6.5, [0.2, 0.8, 1.0]);
    dbg.setBallState({x: 0.4, y: 0.5, vx: 0.4, vy: 0, serveTimer: 0});
    const fluidSnap = await dbg.step(25);

    // 3. P1 repulsion from a fully charged release
    dbg.reset({seed: 1337, mode: 'playing', level: 1});
    dbg.setInput(1, {y: 0.5, suction: 1});
    const fullCharge = (await dbg.step(104)).p1.charge;
    dbg.setBallState({x: 0.12, y: 0.5, vx: -0.35, vy: 0, serveTimer: 0});
    dbg.setInput(1, {y: 0.5, suction: 0});
    const blastSnap = await dbg.step(4);

    // 4. Level-Up + Audio semitone shift
    dbg.reset({seed: 1337, mode: 'playing', level: 1});
    dbg.setBallState({x: 0.99, y: 0.1, vx: 1.5, vy: 0, serveTimer: 0});
    const lvlSnap = await dbg.step(4);
    const audio = dbg.getAudioTelemetry();

    return {controlSnap, fluidSnap, fullCharge, blastSnap, lvlSnap, audio};
  });

  expect(Math.abs(coupling.fluidSnap.ball.vy - coupling.controlSnap.ball.vy)).toBeGreaterThan(0.05);
  expect(coupling.fullCharge).toBe(1);
  expect(coupling.blastSnap.ball.vx).toBeGreaterThan(0.1);
  expect(coupling.lvlSnap.level).toBe(2);
  expect(coupling.audio.semitoneShift).toBe(1);
});
