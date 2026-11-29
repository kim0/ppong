# Plasma Pong: product and verification spec

Status: v2 design contract. The alpha is a reference implementation, not proof that the requirements below pass. “Plasma Pong” is a working reference to Stephen Taylor's game, not a cleared commercial title.

## 1. The experience

Make a fluid-physics arcade game that is faithful, visually pleasing, and performant, in that order when a choice changes how the game plays. The player wins by shaping a current and reading it before the other player does. The ball must respond to moving fluid, not just direct ability hits. Start from [Taylor's account of the original](https://www.gamedeveloper.com/game-platforms/road-to-the-igf-stephen-taylor-i-plasma-pong-i-): jet, vacuum, shockwave, evolving rallies, and an expressive Sandbox. Recreate those behaviors with original assets, code, music, and presentation; no claim of exact historical tuning.

- **Classic:** horizontal play on a canonical 16:9 logical arena. Keep the original-inspired solo ladder: start at level one, score to advance, lose a life when the AI scores. Start tuning at ten lives. Give AI readable tells and bounded reaction speed; use available game information, not hidden aim correction. Keep seeded, immediate retries and a local best. Couch versus starts at first to seven with symmetric rules and a rematch that swaps sides if requested.
- **First minute:** one visible Play action; short interactive serve teaches Jet, then Vacuum and release, then a counter. Skippable, replayable, no dialog blocking rallies. A new player should voluntarily bend one ball before the first match. Use brief, nonblocking level feedback and an earned change in music. No blanket tutorial completion requirement on return.
- **Look and sound:** true black where the field is empty, spectral currents and a restrained hot core, crisp ball and paddles that stay readable through a two-jet collision. Charge, release, goal, and opponent tells are distinguishable without color or audio alone. Give reduced flash/shake and separate music/SFX controls. Procedural Web Audio after a real gesture, with the rising semitone per level as the signature; smooth restart, pause, and sandbox transitions. All required game content works without third-party visual or audio assets.
- **Sandbox:** a first-class toy. Keep jets, vacuum, pulse, emitters and clear. Prioritize one dye-only brush, one wall tool that redirects flow, and two genuinely distinct render styles over extra color presets. Add undo for discrete edits and a versioned, bounded scene link when validated. Doesn't alter Arcade physics or records.

Reference playtest: a jet bends a center serve; a vacuum capture becomes a charged return; a prepared cross-current beats a straight shot. Give each a no-ability control case and a clear visual signal. Tune the curve, charge, and pacing against this set before adding modes.

## 2. Portrait is a first-class experiment, not stretched Classic

For phone portrait, prototype a top/bottom court. Your horizontal paddle is at the bottom; the AI is at the top. The ball travels mostly up/down, reflecting off the left/right side walls and scoring only beyond a top/bottom goal. Rotate the whole logical court, including velocity vectors, ability directions, goals, AI viewpoints and aiming. Keep Classic rules, 120 Hz tick, proportions and speed in court units; transform input, rendering and flow consistently. Do not infer court dimensions from CSS aspect ratio. Letterbox or use spare space for controls. Keep separate local records until the inputs prove comparable.

- **Default candidate:** a thumb lane below the paddle for relative horizontal drag with no snap on initial contact. A separate large Jet pad and a Vacuum pad: hold to charge, release deliberately to blast. Place pads inside comfortable reach and safe-area insets, minimum 48 CSS px hit targets, mirror for left-handed play. The finger must not cover the paddle or ball.
- **One-thumb candidate:** horizontal drag steers, a deliberate inward motion starts a jet, outward motion charges suction, and deliberate release fires. Use a dead zone and hysteresis; start with an optional lesson rather than requiring the gesture. Test against explicit controls. No essential double-tap, mandatory fullscreen, or dependence on orientation lock.
- Inform the simulation of release versus cancellation explicitly. Cancel, blur, navigation and orientation changes clear held actions without firing or leaking them to the other player. One contact owns its control until release/cancel. Rotation mid-rally pauses and preserves state; switching modes happens between runs. Keep Classic landscape mouse/keyboard and local dual touch. Controller support is valuable after input parity; portrait local versus is not a v1 gate.
- Compare both portrait schemes to landscape on a phone in real hands. Watch first intentional shot, missed taps, accidental blasts and finger occlusion. Keep the simplest scheme that feels good. Verify relative drag, charge/release, cancellation, safe-area fit and rotation with real input plus a physical phone check. Require clean play at compact portrait and landscape viewports, including 390×844 and its reverse.

## 3. Simulation and runtime constraints

- Keep the game model authoritative for abilities, collision, scoring, and modes. Use a fixed 120 Hz tick with bounded catch-up. A late render, hidden tab, or pause does not change the rules or issue a burst of delayed input. WebGPU / WGSL handles the fluid; render and probe scheduling do not define game time. Retain a simple swept ball/paddle test and labeled observability for sampled flow.
- Preserve the current Stable Fluids pass assumptions and shared 176-byte `SimUniforms` ABI until tests justify a change. Retain fixed profiles as baseline inputs (mobile 256×144 / 20 iterations / 2048 particles; desktop 320×180 / 28 / 4096). Do not special-case screen axes inside the core. Start with one input/court transform; add types only where they remove invalid states or branches.
- Never block the live animation loop on GPU readback. Tag probe samples with tick/scene and reject stale or wrong-scene samples. Define a bounded neutral-flow fallback for unusable probes, with measured impact on play and no synthetic input. On device loss, pause, explain, and allow explicit restart or fallback; do not silently change rules mid-rally. The Canvas backend must still demonstrate a playable jet curve, vacuum/release, and correct scoring. Cosmetic quality may step down first. Changes to probe cadence, grid shape, or solver iterations that alter gameplay require a distinct measured profile before scores are compared.
- Support a portable browser build from the checked-in dependency lock, no backend, custom system compiler, API key, or cloud account required to play. AI Studio is a bootstrap/preview option, not the release authority. Keep strict TypeScript, Vite, native WebGPU/WGSL and Web Audio. Use Playwright for the shipped browser artifact and Oxc for lint/format where compatible. Pin one package-manager/runtime path and compatible verification versions. Prefer current stable tooling that solves a concrete problem over framework migrations or version chasing. Release builds do not expose writable debug/score controls; test builds may opt in.

## 4. Proof before release

Record the exact commit, command, device/browser/backend, scenario, and outcome. Use separate result states for skipped, blocked, and passed. No browser or performance claim from a green build or a synthetic timing counter.

| Gate | Pass condition |
| --- | --- |
| Static and domain | Reproducible install, Oxc, strict typecheck, WGSL layout check, unit/property checks for no NaN, bounds, sweep, goals and cancel-versus-release. Keep Playwright browser artifacts separate from the portable player build. |
| Shipped browser and mobile | Build and serve the real artifact. Chromium smoke must positively identify WebGPU, execute user-facing controls through first goal/rematch, and demonstrate the three reference shots with an adjacent control. Independently force Canvas and verify core shots. Check clean boot, device loss/resume, landscape/portrait, and paused input. Record screenshots for black field, bright collision and ability legibility; inspect on real devices, not just emulator sizes. |
| Audio | Offline waveform check for non-silence, no clipping and level transpose, plus real-browser first-gesture unlock and mute/return. Telemetry alone isn't audio proof. |
| Hardware perf | Record a warmed, fixed active-rally scenario on one desktop plus representative iOS and Android phones. Separate live frame intervals, missed frames and CPU work from diagnostic stepped simulation timings. Aim for p95 around 16.7 ms at 60 Hz on the declared supported profile; 8.33 ms at 120 Hz is a stretch on eligible hardware. Record several minutes of sustained play and quality changes. Compare like-for-like on baseline and candidate; investigate >10% regression before promotion. Software rendering is smoke, never hardware certification. |
| Feel | First-time players complete an intentional bend, understand why they missed, and knowingly choose to rematch. A replay from the last failed build or a forced debug goal cannot stand in for this. |

Apply Cursor Pstack pragmatically: experience before architecture, one observable change per small cut, red before green when you have a defect, real-artifact proof, and independent evidence review. Order the work: verification foundation; one polished Classic rally and rematch; portrait input prototype and real-device gate; Sandbox/playtest share loop. No public launch or unrequested changes in this source-review pass.

## 5. Commercial experiment after the rally works

Position it as “Bend the impossible shot. Send it to a friend.” Start with hand-authored **Daily Trick Shots**. A link boots the exact versioned setup, with no login. Measure second attempts, rematches and recipient play starts in an opt-in playtest; don't add public telemetry before setting a privacy plan. Share the challenge recipe or a **Plasma Postcard** (short clip plus playable link), not a claimed exact replay. An exact replay/leaderboard needs a versioned reference evaluator or measured cross-device parity; a seeded GPU simulation alone is not proof. Keep Classic and the browser sampler frictionless. Test willingness to pay for a curated campaign, local-versus extras and the richer Sandbox only after repeat play is evident. No pay-to-win, mid-rally ads, accounts or online matchmaking in the first cut. Choose a distinct title before marketing unless rights are confirmed.

## 6. Independent alpha review lanes

1. Classic fidelity and game feel. Own core game, AI, tuning and the three reference shots.
2. GPU and fallback. Own shader ABI, render/probe cadence, backend behavior, and real hardware budgets.
3. Input, portrait, and accessibility. Own court transform at the boundary, controls, cancel behavior, mobile and onboarding.
4. Audiovisual and Sandbox. Own legibility, actual audio, Sandbox parity and creative controls.
5. Verification and delivery. Own locked tooling, browser path, accurate receipts and the proof matrix.
6. Sharing and launch. Own a small versioned challenge recipe, replay constraints and the launch/playtest experiment.

Each lane cites source lines, separates proven gaps from prototype questions, and proposes the first smallest independent cut with its acceptance witness. Do not assign overlapping implementation files in parallel before the lead resolves ownership.
