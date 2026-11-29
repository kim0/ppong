# AGENTS.md — Plasma Pong Engineering Rules

## Architecture & Code Areas
Keep changes scoped to one area per commit/PR with Conventional Commit titles:
- `area/fluid-gpu`: `src/gpu/` — WGSL shaders, WebGPU pipelines, storage buffers, probe readback, timestamp profiling, fallback renderer.
- `area/physics-game`: `src/game/` — 120Hz `BallPhysics`, fluid coupling, `AIController`, `GameEngine`, `SandboxTools`.
- `area/audio-synth`: `src/audio/` — Procedural Web Audio engine, 4-track `MusicSequencer` (+1 semitone/level), `SfxSynth`.
- `area/input-hud`: `src/input/`, `src/ui/` — Mobile Fluid Gesture & Split-Thumb controls, desktop input, minimal HUD & Sandbox drawer.
- `area/verify-perf`: `src/debug/`, `scripts/`, `tests/`, `bench/` — `window.__PLASMA_DEBUG__`, `scripts/verify.mjs`, unit/property/E2E tests.

## Canonical Contracts
- `SimUniforms` in `src/gpu/shaders/common.wgsl` and `SIM_UNIFORMS_BYTES = 176` in `src/types.ts` MUST stay byte-for-byte aligned. Run `npm run check:wgsl` after any uniform change.
- `BallPhysics.step()` is pure and deterministic: zero NaN/Inf, arena Y bounds clamped, speed clamped to `[BALL_MIN_SPEED, BALL_MAX_SPEED]`.
- Zero external image, font, or audio assets.

## Verification Commands
- `npm run check:wgsl` — Static WGSL uniform offset & shader structural validation.
- `npm run typecheck` — Strict TypeScript verification (`tsc --noEmit`).
- `npm run test:unit` — Vitest + `fast-check` property & unit tests.
- `npm run verify:preflight` — Fast non-destructive preflight (writes `.verify/scratch/preflight.json`).
- `npm run verify` — Full verification gate (writes `.verify/receipts/latest.json`).
- `npm run verify:bench` — Performance benchmark comparison against `bench/baseline.json`.
