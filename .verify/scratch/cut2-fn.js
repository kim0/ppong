async (page) => {
  const errors = [];
  page.on("console", (m) => { if (m.type() === "error") errors.push("console:" + m.text()); });
  page.on("pageerror", (e) => errors.push("pageerror:" + e.message));

  const tag = await page.evaluate(() => window.__PLASMA_DEBUG__.getCapabilities().backend === "webgpu" ? "webgpu" : "canvas");

  const runTrial = async ({ name, ball, pointerY, holdType, frames, shotPath }) => {
    await page.evaluate(() => {
      window.__PLASMA_DEBUG__.reset({ seed: 1337, mode: "playing", subMode: "1p", level: 1 });
    });
    const box = await page.locator("#plasma-canvas").boundingBox();
    const px = box.x + box.width * 0.28;
    const py = box.y + box.height * pointerY;
    await page.mouse.move(px, py);
    await page.evaluate((b) => {
      window.__PLASMA_DEBUG__.setBallState({ ...b, serveTimer: 0 });
    }, ball);

    // Let paddle settle 2 frames before hold
    await page.evaluate(async () => {
      await window.__PLASMA_DEBUG__.step(2, 1/60);
    });
    await page.evaluate((b) => {
      window.__PLASMA_DEBUG__.setBallState({ ...b, serveTimer: 0 });
    }, ball);

    if (holdType === "lclick") await page.mouse.down({ button: "left" });
    if (holdType === "rclick") await page.mouse.down({ button: "right" });
    if (holdType === "KeyD") await page.keyboard.down("KeyD");
    if (holdType === "KeyA") await page.keyboard.down("KeyA");

    let maxFvx = -999, minFvx = 999, maxFvy = -999, minFvy = 999;
    let peakActionJet = 0, peakActionSuction = 0;
    let lastPreContact = null;
    let contactedAtFrame = -1;

    for (let f = 1; f <= frames; f++) {
      const snap = await page.evaluate(async () => {
        return await window.__PLASMA_DEBUG__.step(1, 1/60);
      });
      const fv = snap.probes;
      if (fv.ballVelX > maxFvx) maxFvx = fv.ballVelX;
      if (fv.ballVelX < minFvx) minFvx = fv.ballVelX;
      if (fv.ballVelY > maxFvy) maxFvy = fv.ballVelY;
      if (fv.ballVelY < minFvy) minFvy = fv.ballVelY;
      if (snap.p1.action.jet > peakActionJet) peakActionJet = snap.p1.action.jet;
      if (snap.p1.action.suction > peakActionSuction) peakActionSuction = snap.p1.action.suction;

      if (contactedAtFrame < 0 && snap.ball.vx > 0 && ball.vx < 0 && snap.ball.x < 0.14) {
        contactedAtFrame = f;
      }
      if (contactedAtFrame < 0) {
        lastPreContact = {
          frame: f,
          x: Number(snap.ball.x.toFixed(4)),
          y: Number(snap.ball.y.toFixed(4)),
          vx: Number(snap.ball.vx.toFixed(4)),
          vy: Number(snap.ball.vy.toFixed(4)),
          fvx: Number(fv.ballVelX.toFixed(4)),
          fvy: Number(fv.ballVelY.toFixed(4)),
          p1Y: Number(snap.p1.y.toFixed(4)),
          jet: Number(snap.p1.action.jet.toFixed(2)),
          suction: Number(snap.p1.action.suction.toFixed(2)),
        };
      }
    }

    if (shotPath) {
      await page.screenshot({ path: shotPath });
    }

    if (holdType === "lclick") await page.mouse.up({ button: "left" });
    if (holdType === "rclick") await page.mouse.up({ button: "right" });
    if (holdType === "KeyD") await page.keyboard.up("KeyD");
    if (holdType === "KeyA") await page.keyboard.up("KeyA");

    return {
      name,
      contactedAtFrame,
      end: lastPreContact,
      peakActionJet: Number(peakActionJet.toFixed(2)),
      peakActionSuction: Number(peakActionSuction.toFixed(2)),
      flowRange: {
        minFvx: Number(minFvx.toFixed(3)),
        maxFvx: Number(maxFvx.toFixed(3)),
        minFvy: Number(minFvy.toFixed(3)),
        maxFvy: Number(maxFvy.toFixed(3)),
      },
    };
  };

  const caps = await page.evaluate(() => window.__PLASMA_DEBUG__.getCapabilities());

  const jetBall = { x: 0.72, y: 0.50, vx: -0.58, vy: 0 };
  const jetControl = await runTrial({ name: "jet-control", ball: jetBall, pointerY: 0.56, holdType: "none", frames: 58, shotPath: `.playwright-cli/cut2-${tag}-jet-control.png` });
  const jetLClick = await runTrial({ name: "jet-lclick", ball: jetBall, pointerY: 0.56, holdType: "lclick", frames: 58, shotPath: `.playwright-cli/cut2-${tag}-jet-lclick.png` });
  const jetKeyD = await runTrial({ name: "jet-keyD", ball: jetBall, pointerY: 0.56, holdType: "KeyD", frames: 58, shotPath: `.playwright-cli/cut2-${tag}-jet-keyd.png` });
  const jetUnalignedControl = await runTrial({ name: "jet-unaligned-control", ball: jetBall, pointerY: 0.15, holdType: "none", frames: 58 });
  const jetUnalignedLClick = await runTrial({ name: "jet-unaligned-lclick", ball: jetBall, pointerY: 0.15, holdType: "lclick", frames: 58 });

  const sucBall = { x: 0.44, y: 0.42, vx: -0.46, vy: 0 };
  const sucControl = await runTrial({ name: "suc-control", ball: sucBall, pointerY: 0.56, holdType: "none", frames: 32, shotPath: `.playwright-cli/cut2-${tag}-suc-control.png` });
  const sucRClick = await runTrial({ name: "suc-rclick", ball: sucBall, pointerY: 0.56, holdType: "rclick", frames: 32, shotPath: `.playwright-cli/cut2-${tag}-suc-rclick.png` });
  const sucKeyA = await runTrial({ name: "suc-keyA", ball: sucBall, pointerY: 0.56, holdType: "KeyA", frames: 32, shotPath: `.playwright-cli/cut2-${tag}-suc-keya.png` });

  const farSucBall = { x: 0.82, y: 0.16, vx: -0.46, vy: 0 };
  const sucFarControl = await runTrial({ name: "suc-far-control", ball: farSucBall, pointerY: 0.82, holdType: "none", frames: 32 });
  const sucFarKeyA = await runTrial({ name: "suc-far-keyA", ball: farSucBall, pointerY: 0.82, holdType: "KeyA", frames: 32 });

  const gpuErrors = await page.evaluate(() => window.__PLASMA_DEBUG__.getGpuErrors());
  const delta = (a, b) => ({
    dx: Number((a.end.x - b.end.x).toFixed(4)),
    dy: Number((a.end.y - b.end.y).toFixed(4)),
    dvx: Number((a.end.vx - b.end.vx).toFixed(4)),
    dvy: Number((a.end.vy - b.end.vy).toFixed(4)),
    dfvx: Number((a.end.fvx - b.end.fvx).toFixed(4)),
    dfvy: Number((a.end.fvy - b.end.fvy).toFixed(4)),
    aFrame: a.end.frame,
    bFrame: b.end.frame,
  });

  return {
    caps,
    gpuErrors,
    consoleErrors: errors,
    deltas: {
      jetLClick_vs_ctrl: delta(jetLClick, jetControl),
      jetKeyD_vs_ctrl: delta(jetKeyD, jetControl),
      jetUnaligned_vs_ctrl: delta(jetUnalignedLClick, jetUnalignedControl),
      sucRClick_vs_ctrl: delta(sucRClick, sucControl),
      sucKeyA_vs_ctrl: delta(sucKeyA, sucControl),
      sucFar_vs_ctrl: delta(sucFarKeyA, sucFarControl),
    },
    trials: {
      jetControl, jetLClick, jetKeyD, jetUnalignedControl, jetUnalignedLClick,
      sucControl, sucRClick, sucKeyA, sucFarControl, sucFarKeyA,
    },
  };
}
