import {expect, test} from '@playwright/test';

test('300-frame deterministic active-combat benchmark stays error-free and reports perf stats', async ({
  page,
}) => {
  await page.goto('/?autotest=1&mode=playing&seed=1337&grid=256x144&jacobi=20&particles=2048');
  await page.waitForFunction(() => Boolean(window.__PLASMA_DEBUG__));

  const bench = await page.evaluate(async () => {
    const dbg = window.__PLASMA_DEBUG__!;
    dbg.resetPerfStats();
    for (let i = 0; i < 6; i++) {
      dbg.setInput(1, {y: 0.3 + (i % 3) * 0.2, jet: i % 2 === 0 ? 1 : 0, suction: i % 2 === 1 ? 1 : 0});
      await dbg.step(50);
    }
    return {
      report: dbg.getPerfReport(),
      gpuErrors: dbg.getGpuErrors(),
      state: dbg.getState(),
    };
  });

  expect(bench.gpuErrors).toEqual([]);
  expect(bench.state.hasNaN).toBe(false);
  expect(bench.report.samples).toBeGreaterThanOrEqual(200);
});
