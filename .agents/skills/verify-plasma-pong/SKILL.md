---
name: verify-plasma-pong
description: Project-local pstack verification workflow and feature map for Plasma Pong.
---

# Verify Plasma Pong

## Deterministic URL Parameters
- `?autotest=1` — Fixed-step mode, deterministic PRNG, disables dynamic quality downgrade.
- `?seed=<int>` — PRNG seed (default `1337` in autotest).
- `?mode=title|playing|sandbox|2p` — Boot directly into a target mode.
- `?autostart=1` — Boot directly into playing mode.
- `?level=<int>` — Start at level N.
- `?perf=1` — Toggle live minimal perf overlay.
- `?grid=256x144&jacobi=20&particles=2048` — Override fluid simulation profile.

## Gate Sequence
1. `npm run check:wgsl`
2. `npm run typecheck`
3. `npm run test:unit`
4. `npm run build`
5. Browser verification via `window.__PLASMA_DEBUG__`:
   - `getGpuErrors().length === 0`
   - `getState().hasNaN === false`
   - `getCanvasMetrics()` confirms `nonBlackRatio > 0.12`, `meanSaturation > 0.35`, `clippedWhiteRatio < 0.15`
   - Fluid-ball coupling deflection and shockwave repulsion verified via deterministic `step()`
   - Level-up increments `level` and `getAudioTelemetry().semitoneShift`
