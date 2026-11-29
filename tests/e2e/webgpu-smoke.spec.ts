import {expect, test} from '@playwright/test';

test('WebGPU fluid simulation compiles cleanly and renders vivid spectral plasma', async ({page}) => {
  await page.goto('/?autotest=1&mode=playing&seed=1337');
  await page.waitForFunction(() => Boolean(window.__PLASMA_DEBUG__));

  const result = await page.evaluate(async () => {
    const dbg = window.__PLASMA_DEBUG__!;
    dbg.setInput(1, {y: 0.48, jet: 1});
    dbg.setInput(2, {y: 0.52, jet: 1});
    const snap = await dbg.step(90);
    const metrics = await dbg.getCanvasMetrics();
    const gpuErrors = dbg.getGpuErrors();
    return {snap, metrics, gpuErrors};
  });

  expect(result.gpuErrors).toEqual([]);
  expect(result.snap.hasNaN).toBe(false);
  expect(result.metrics.nonBlackRatio).toBeGreaterThan(0.12);
  expect(result.metrics.meanSaturation).toBeGreaterThan(0.35);
  expect(result.metrics.clippedWhiteRatio).toBeLessThan(0.15);
});
