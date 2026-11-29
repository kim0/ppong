async (page) => {
  const responses = [];
  const failedRequests = [];
  const consoleErrors = [];
  const pageErrors = [];

  page.on("response", (res) => {
    responses.push({ url: res.url(), status: res.status(), type: res.request().resourceType() });
  });
  page.on("requestfailed", (req) => {
    failedRequests.push({ url: req.url(), error: req.failure()?.errorText || "unknown" });
  });
  page.on("console", (m) => {
    if (m.type() === "error") consoleErrors.push(m.text());
  });
  page.on("pageerror", (e) => pageErrors.push(e.message));

  await page.goto("http://127.0.0.1:4175/ppong/", { waitUntil: "networkidle" });
  await page.waitForTimeout(400);

  const titleCheck = await page.evaluate(() => {
    const dbg = window.__PLASMA_DEBUG__;
    const st = dbg?.getState();
    const caps = dbg?.getCapabilities();
    const gpuErrors = dbg?.getGpuErrors() ?? [];
    const playBtn = document.querySelector("button[data-start=\"true\"]");
    return {
      pathname: window.location.pathname,
      mode: st?.mode,
      playBtnVisible: Boolean(playBtn && playBtn.getBoundingClientRect().width > 0),
      playBtnText: playBtn?.textContent?.trim(),
      caps,
      gpuErrors,
    };
  });

  // Start a real rally by clicking Play Arcade
  await page.getByRole("button", { name: "Play Arcade" }).click();
  await page.waitForTimeout(150);

  const rallyStart = await page.evaluate(() => {
    const st = window.__PLASMA_DEBUG__.getState();
    return { mode: st.mode, frameCount: st.frameCount, ball: st.ball, p1: st.p1 };
  });

  // Move pointer and hold D briefly while ball serves & travels in live rally
  const box = await page.locator("#plasma-canvas").boundingBox();
  await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.45);
  await page.keyboard.down("KeyD");
  await page.waitForTimeout(1100);
  await page.keyboard.up("KeyD");

  const rallyLater = await page.evaluate(() => {
    const st = window.__PLASMA_DEBUG__.getState();
    return {
      mode: st.mode,
      frameCount: st.frameCount,
      ball: st.ball,
      p1: st.p1,
      hasNaN: st.hasNaN,
      gpuErrors: window.__PLASMA_DEBUG__.getGpuErrors(),
    };
  });

  await page.screenshot({ path: ".playwright-cli/ppong-pages-rally.png" });

  const status4xx5xx = responses.filter((r) => r.status >= 400);
  return {
    hostingCheck: {
      url: page.url(),
      totalResponses: responses.length,
      responses,
      status4xx5xx,
      failedRequests,
      consoleErrors,
      pageErrors,
    },
    rallyCheck: {
      titleCheck: {
        pathname: titleCheck.pathname,
        mode: titleCheck.mode,
        playBtnVisible: titleCheck.playBtnVisible,
        playBtnText: titleCheck.playBtnText,
      },
      rallyStart,
      rallyLater,
      ballMoved:
        Math.hypot(
          rallyLater.ball.x - rallyStart.ball.x,
          rallyLater.ball.y - rallyStart.ball.y,
        ) > 0.05,
      framesAdvanced: rallyLater.frameCount - rallyStart.frameCount,
    },
    rendererObserved: {
      backend: titleCheck.caps?.backend,
      adapterName: titleCheck.caps?.adapterName,
      gpuErrors: rallyLater.gpuErrors,
    },
  };
}
