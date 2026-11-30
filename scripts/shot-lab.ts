#!/usr/bin/env bun
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import type {DebugSnapshot, GpuCapabilities, GpuErrorRecord, PerfReport} from '../src/types';

const SCENARIO_VERSION = 'shot-lab-v1.0';
const VIEWPORT = {width: 1280, height: 720};
const FIXED_DT = 1 / 60;
const PADDLE_REACH = 0.085 + 0.014 * 1.15; // PADDLE_HALF_H + BALL_RADIUS * 1.15 = 0.1011
const P1_FACE_X = 0.045 + 0.011 + 0.014 / (16 / 9);
const P2_FACE_X = 0.955 - 0.011 - 0.014 / (16 / 9);

type ScenarioName = 'jet' | 'suction' | 'blast' | 'rally' | 'ball-readability' | 'all';
type RequestedBackend = 'webgpu' | 'canvas' | 'both';
type Side = 'left' | 'right';
type VerdictStatus = 'PASS' | 'FAIL' | 'BLOCKED';
type AdapterType = 'software' | 'hardware' | 'unknown';

interface LabArgs {
  scenario: ScenarioName;
  backend: RequestedBackend;
  seed: number;
  ballSpeed: number;
  side: Side;
  ballCouplingMult: number | null;
  outDir: string;
  skipBuild: boolean;
}

interface PwPage {
  goto(url: string, opts?: {waitUntil?: string; timeout?: number}): Promise<unknown>;
  waitForFunction(fn: () => unknown, arg?: unknown, opts?: {timeout?: number}): Promise<unknown>;
  waitForTimeout(ms: number): Promise<void>;
  on(event: string, cb: (arg: unknown) => void): void;
  locator(selector: string): {boundingBox(): Promise<{x: number; y: number; width: number; height: number} | null>};
  getByRole(role: string, opts: {name: string}): {click(): Promise<void>};
  mouse: {
    move(x: number, y: number): Promise<void>;
    down(opts?: {button?: 'left' | 'right'}): Promise<void>;
    up(opts?: {button?: 'left' | 'right'}): Promise<void>;
  };
  keyboard: {
    down(key: string): Promise<void>;
    up(key: string): Promise<void>;
  };
  evaluate<T, A = undefined>(fn: (arg: A) => T | Promise<T>, arg?: A): Promise<T>;
  screenshot(opts: {path?: string; clip?: {x: number; y: number; width: number; height: number}}): Promise<Buffer>;
}

interface PwContext {
  newPage(): Promise<PwPage>;
  close(): Promise<void>;
}

interface PwBrowser {
  newContext(opts?: {
    viewport?: {width: number; height: number};
    deviceScaleFactor?: number;
  }): Promise<PwContext>;
  close(): Promise<void>;
}

interface PwChromium {
  launch(opts: {
    headless?: boolean;
    executablePath?: string;
    chromiumSandbox?: boolean;
    ignoreDefaultArgs?: string[];
    args?: string[];
  }): Promise<PwBrowser>;
}

interface FrameSample {
  frame: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  fvx: number;
  fvy: number;
  paddleY: number;
  jet: number;
  suction: number;
  charge: number;
  contacted: boolean;
}

interface ArmResult {
  arm: string;
  inputType: string;
  pointerY: number;
  actualBackend: 'webgpu' | 'cpu-fallback';
  adapterName: string;
  gpuErrors: GpuErrorRecord[];
  consoleErrors: string[];
  pageErrors: string[];
  hasNaN: boolean;
  peakJet: number;
  peakSuction: number;
  peakCharge: number;
  contactedAtFrame: number;
  lastPreContactFrame: number;
  yAtPaddlePlane: number | null;
  withinPaddleReach: boolean;
  paddleContacted: boolean;
  screenshotPath: string | null;
  trace: FrameSample[];
}

interface CheckpointDelta {
  checkpointFrame: number;
  dx: number;
  dy: number;
  dvx: number;
  dvy: number;
  dfvx: number;
  dfvy: number;
  armPoint: FrameSample;
  controlPoint: FrameSample;
}

interface ScenarioReceipt {
  scenario: string;
  scenarioVersion: string;
  timingMode: 'fixed-step' | 'live-raf';
  requestedBackend: 'webgpu' | 'canvas';
  actualBackend: 'webgpu' | 'cpu-fallback' | 'unknown';
  adapterName: string;
  adapterType?: AdapterType;
  status: VerdictStatus;
  reasons: string[];
  effectiveSettings: Record<string, unknown>;
  checkpointFrame?: number;
  deltas?: Record<string, CheckpointDelta>;
  outcomes?: Record<string, unknown>;
  screenshots: string[];
}

interface FullLabReceipt {
  commit: string;
  workspaceDigest: string;
  scenarioVersion: string;
  timestamp: string;
  outDir: string;
  results: ScenarioReceipt[];
}

function parseArgs(argv: string[]): LabArgs {
  let scenario: ScenarioName = 'jet';
  let backend: RequestedBackend = 'webgpu';
  let seed = 1337;
  let ballSpeed = 0.58;
  let side: Side = 'left';
  let ballCouplingMult: number | null = null;
  let outDir = '';
  let skipBuild = false;

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = argv[i + 1];
    if (a === '--scenario' && next) {
      scenario = next as ScenarioName;
      i++;
    } else if (a === '--backend' && next) {
      backend = next as RequestedBackend;
      i++;
    } else if (a === '--seed' && next) {
      seed = Number.parseInt(next, 10) || 1337;
      i++;
    } else if (a === '--ball-speed' && next) {
      ballSpeed = Number.parseFloat(next) || 0.58;
      i++;
    } else if (a === '--side' && next) {
      side = next === 'right' ? 'right' : 'left';
      i++;
    } else if (a === '--ball-coupling-mult' && next) {
      const v = Number.parseFloat(next);
      if (Number.isFinite(v)) ballCouplingMult = v;
      i++;
    } else if (a === '--out' && next) {
      outDir = next;
      i++;
    } else if (a === '--skip-build') {
      skipBuild = true;
    }
  }

  if (!outDir) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    outDir = path.join('.verify', 'lab', `${stamp}-${scenario}-${backend}`);
  }

  return {scenario, backend, seed, ballSpeed, side, ballCouplingMult, outDir, skipBuild};
}

function getCommitAndDigest(rootDir: string): {commit: string; digest: string} {
  const gitRes = spawnSync('git', ['rev-parse', 'HEAD'], {
    cwd: rootDir,
    encoding: 'utf8',
  });
  const commit = gitRes.status === 0 && gitRes.stdout.trim() ? gitRes.stdout.trim() : 'no-git-0a6057b-workspace';

  const hash = crypto.createHash('sha256');
  const walk = (dir: string): void => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir, {withFileTypes: true}).sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
      } else {
        hash.update(path.relative(rootDir, full));
        hash.update(fs.readFileSync(full));
      }
    }
  };
  walk(path.join(rootDir, 'src'));
  return {commit, digest: hash.digest('hex').slice(0, 12)};
}

function loadPlaywrightChromium(): PwChromium {
  const req = createRequire(import.meta.url);
  const candidates = [
    'playwright',
    'playwright-core',
    '/usr/local/share/bun-global/node_modules/playwright-core/index.js',
    '/usr/local/share/bun-global/node_modules/playwright/index.js',
  ];
  for (const mod of candidates) {
    try {
      const loaded = req(mod) as {chromium?: PwChromium};
      if (loaded.chromium) return loaded.chromium;
    } catch {
      // Try next candidate
    }
  }
  throw new Error('Could not resolve playwright or playwright-core.');
}

async function startStaticServer(dir: string): Promise<{url: string; stop: () => void}> {
  const mimeTypes: Record<string, string> = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.json': 'application/json',
    '.wgsl': 'text/plain; charset=utf-8',
  };

  const server = http.createServer((req, res) => {
    const rawUrl = req.url ?? '/';
    const pathname = rawUrl.split('?')[0] ?? '/';
    let relPath = decodeURIComponent(pathname);
    if (relPath === '/favicon.ico') {
      res.writeHead(204);
      res.end();
      return;
    }
    if (relPath === '/' || relPath === '') relPath = '/index.html';
    const safePath = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
    const fullPath = path.join(dir, safePath);
    if (!fullPath.startsWith(dir) || !fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    const ext = path.extname(fullPath);
    res.writeHead(200, {'Content-Type': mimeTypes[ext] ?? 'application/octet-stream'});
    fs.createReadStream(fullPath).pipe(res);
  });

  const requestedHost = process.env.SHOT_LAB_HOST || '127.0.0.1';
  const isLoopback = requestedHost === 'localhost' || /^127(?:\.\d{1,3}){3}$/.test(requestedHost);
  if (!isLoopback) {
    throw new Error(`SHOT_LAB_HOST must be loopback-only (got "${requestedHost}")`);
  }
  const host = requestedHost;
  await new Promise<void>((resolve) => {
    server.listen(0, host, () => resolve());
  });
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;

  return {
    url: `http://${host}:${port}`,
    stop: () => server.close(),
  };
}

function buildLabDist(rootDir: string): void {
  const res = spawnSync('bun', ['run', 'build:lab'], {
    cwd: rootDir,
    stdio: 'pipe',
    encoding: 'utf8',
  });
  if (res.status !== 0) {
    throw new Error(`build:lab failed:\n${res.stdout}\n${res.stderr}`);
  }
}

function launchBrowser(chromium: PwChromium): Promise<PwBrowser> {
  const executablePath = process.env.SHOT_LAB_CHROMIUM_PATH;
  if (executablePath && !fs.existsSync(executablePath)) {
    throw new Error(`SHOT_LAB_CHROMIUM_PATH does not exist: ${executablePath}`);
  }
  return chromium.launch({
    headless: true,
    chromiumSandbox: true,
    executablePath,
    ignoreDefaultArgs: [
      '--disable-client-side-phishing-detection',
      '--disable-ipc-flooding-protection',
      '--disable-popup-blocking',
      '--unsafely-disable-devtools-self-xss-warnings',
    ],
    // Keep Chrome's feature defaults instead of disabling upgrades or storage partitioning.
    args: ['--disable-features='],
  });
}

function round4(n: number): number {
  return Number(n.toFixed(4));
}

function buildUrl(
  baseUrl: string,
  opts: {
    autotest: boolean;
    seed: number;
    mode: 'playing' | 'title';
    subMode: '1p' | '2p';
    backend: 'webgpu' | 'canvas';
    ballCouplingMult: number | null;
  },
): string {
  const params = new URLSearchParams();
  if (opts.autotest) params.set('autotest', '1');
  params.set('seed', String(opts.seed));
  params.set('mode', opts.subMode === '2p' ? '2p' : opts.mode);
  params.set('level', '1');
  if (opts.backend === 'canvas') params.set('backend', 'canvas');
  if (opts.ballCouplingMult !== null) {
    params.set('ballCouplingMult', String(opts.ballCouplingMult));
  }
  return `${baseUrl}/?${params.toString()}`;
}

async function runFixedStepArm(
  browser: PwBrowser,
  baseUrl: string,
  config: {
    arm: string;
    requestedBackend: 'webgpu' | 'canvas';
    seed: number;
    side: Side;
    ballCouplingMult: number | null;
    ball: {x: number; y: number; vx: number; vy: number};
    pointerY: number;
    holdType: 'none' | 'lclick' | 'rclick' | 'KeyD' | 'KeyA' | 'ArrowLeft' | 'ArrowRight';
    releaseAtFrame?: number;
    totalFrames: number;
    screenshotPath: string | null;
    screenshotFrame?: number;
    stopAfterOutcome?: boolean;
  },
): Promise<ArmResult> {
  const ctx = await browser.newContext({viewport: VIEWPORT, deviceScaleFactor: 1});
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  try {
    const page = await ctx.newPage();
    page.on('console', (m) => {
      const msg = m as {type(): string; text(): string};
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (e) => {
      const err = e as Error;
      pageErrors.push(err.message);
    });

    const subMode: '1p' | '2p' = config.side === 'right' ? '2p' : '1p';
    const url = buildUrl(baseUrl, {
      autotest: true,
      seed: config.seed,
      mode: 'playing',
      subMode,
      backend: config.requestedBackend,
      ballCouplingMult: config.ballCouplingMult,
    });
    await page.goto(url, {waitUntil: 'networkidle', timeout: 30000});
    await page.waitForFunction(() => Boolean(window.__PLASMA_DEBUG__), undefined, {timeout: 15000});

    const caps = await page.evaluate<GpuCapabilities>(() => window.__PLASMA_DEBUG__!.getCapabilities());

    const box = await page.locator('#plasma-canvas').boundingBox();
    if (!box) throw new Error('Canvas bounding box missing');

    const px = box.x + box.width * (config.side === 'left' ? 0.25 : 0.75);
    const py = box.y + box.height * config.pointerY;

    // Pause rAF, reset deterministically, settle paddle via real mouse move, then place identical ball
    await page.evaluate(
      (p) => {
        window.__PLASMA_DEBUG__!.pause();
        window.__PLASMA_DEBUG__!.reset({seed: p.seed, mode: 'playing', subMode: p.subMode, level: 1});
      },
      {seed: config.seed, subMode},
    );
    await page.mouse.move(px, py);
    await page.evaluate(
      async (b) => {
        window.__PLASMA_DEBUG__!.setBallState({...b, serveTimer: 0});
        await window.__PLASMA_DEBUG__!.step(2, 1 / 60);
        window.__PLASMA_DEBUG__!.setBallState({...b, serveTimer: 0});
      },
      config.ball,
    );

    const applyHold = async (down: boolean): Promise<void> => {
      if (config.holdType === 'lclick') {
        if (down) await page.mouse.down({button: 'left'});
        else await page.mouse.up({button: 'left'});
      } else if (config.holdType === 'rclick') {
        if (down) await page.mouse.down({button: 'right'});
        else await page.mouse.up({button: 'right'});
      } else if (config.holdType !== 'none') {
        if (down) await page.keyboard.down(config.holdType);
        else await page.keyboard.up(config.holdType);
      }
    };

    await applyHold(true);

    const stepChunk = async (
      startFrame: number,
      count: number,
      side: Side,
      initialVx: number,
      stopAfterOutcome: boolean,
      minFrameBeforeStop: number,
    ): Promise<{samples: FrameSample[]; hasNaN: boolean; endedEarly: boolean}> => {
      return page.evaluate(
        async (p) => {
          const samples: FrameSample[] = [];
          let hasNaN = false;
          let postContactFrames = 0;
          let endedEarly = false;
          for (let i = 0; i < p.count; i++) {
            const snap: DebugSnapshot = await window.__PLASMA_DEBUG__!.step(1, 1 / 60);
            if (snap.hasNaN) hasNaN = true;
            const pad = p.side === 'left' ? snap.p1 : snap.p2;
            const reversedNearPad =
              p.side === 'left'
                ? p.initialVx < 0 && snap.ball.vx > 0 && snap.ball.x < 0.16
                : p.initialVx > 0 && snap.ball.vx < 0 && snap.ball.x > 0.84;
            const frame = p.startFrame + i;
            samples.push({
              frame,
              x: Number(snap.ball.x.toFixed(4)),
              y: Number(snap.ball.y.toFixed(4)),
              vx: Number(snap.ball.vx.toFixed(4)),
              vy: Number(snap.ball.vy.toFixed(4)),
              fvx: Number(snap.probes.ballVelX.toFixed(4)),
              fvy: Number(snap.probes.ballVelY.toFixed(4)),
              paddleY: Number(pad.y.toFixed(4)),
              jet: Number(pad.jet.toFixed(3)),
              suction: Number(pad.suction.toFixed(3)),
              charge: Number(pad.charge.toFixed(3)),
              contacted: reversedNearPad,
            });
            if (reversedNearPad) postContactFrames++;
            if (p.stopAfterOutcome && frame >= p.minFrameBeforeStop) {
              const exitedBehind = p.side === 'left' ? snap.ball.x < 0.032 : snap.ball.x > 0.968;
              if (postContactFrames >= 2 || exitedBehind) {
                endedEarly = true;
                break;
              }
            }
          }
          return {samples, hasNaN, endedEarly};
        },
        {startFrame, count, side, initialVx, stopAfterOutcome, minFrameBeforeStop},
      );
    };

    const trace: FrameSample[] = [];
    let hasNaN = false;
    let released = false;
    let shotSaved: string | null = null;

    const splitPoints = new Set<number>([config.totalFrames]);
    if (config.releaseAtFrame && config.releaseAtFrame < config.totalFrames) {
      splitPoints.add(config.releaseAtFrame);
    }
    if (config.screenshotPath && config.screenshotFrame && config.screenshotFrame < config.totalFrames) {
      splitPoints.add(config.screenshotFrame);
    }
    const sortedSplits = Array.from(splitPoints).sort((a, b) => a - b);
    const minFrameBeforeStop = Math.max(config.screenshotFrame ?? 0, config.releaseAtFrame ?? 0);

    let currentFrame = 0;
    for (const targetFrame of sortedSplits) {
      const count = targetFrame - currentFrame;
      if (count > 0) {
        const res = await stepChunk(
          currentFrame + 1,
          count,
          config.side,
          config.ball.vx,
          Boolean(config.stopAfterOutcome),
          minFrameBeforeStop,
        );
        trace.push(...res.samples);
        if (res.hasNaN) hasNaN = true;
        currentFrame += res.samples.length;
        if (config.screenshotPath && config.screenshotFrame === currentFrame && !shotSaved) {
          await page.screenshot({path: config.screenshotPath});
          shotSaved = config.screenshotPath;
        }
        if (config.releaseAtFrame === currentFrame && !released) {
          await applyHold(false);
          released = true;
        }
        if (res.endedEarly) {
          break;
        }
      }
    }

    if (config.screenshotPath && !shotSaved) {
      await page.screenshot({path: config.screenshotPath});
      shotSaved = config.screenshotPath;
    }

    if (!released) {
      await applyHold(false);
    }

    const gpuErrors = await page.evaluate<GpuErrorRecord[]>(() => window.__PLASMA_DEBUG__!.getGpuErrors());

    let peakJet = 0;
    let peakSuction = 0;
    let peakCharge = 0;
    let contactedAtFrame = -1;
    let yAtPaddlePlane: number | null = null;
    const faceX = config.side === 'left' ? P1_FACE_X : P2_FACE_X;

    for (let i = 0; i < trace.length; i++) {
      const s = trace[i];
      if (s.jet > peakJet) peakJet = s.jet;
      if (s.suction > peakSuction) peakSuction = s.suction;
      if (s.charge > peakCharge) peakCharge = s.charge;
      if (contactedAtFrame < 0 && s.contacted) {
        contactedAtFrame = s.frame;
        yAtPaddlePlane = s.y;
      }
      if (yAtPaddlePlane === null && i > 0) {
        const prev = trace[i - 1];
        const crossed =
          config.side === 'left'
            ? prev.x >= faceX && s.x <= faceX
            : prev.x <= faceX && s.x >= faceX;
        if (crossed) {
          const denom = s.x - prev.x;
          const t = Math.abs(denom) > 1e-6 ? (faceX - prev.x) / denom : 0;
          yAtPaddlePlane = round4(prev.y + (s.y - prev.y) * Math.max(0, Math.min(1, t)));
        }
      }
    }

    // If still approaching paddle plane at end of trace, linearly extrapolate remaining gap for reporting
    if (yAtPaddlePlane === null && trace.length > 0) {
      const last = trace[trace.length - 1];
      const movingToward = config.side === 'left' ? last.vx < -0.05 : last.vx > 0.05;
      if (movingToward) {
        const dtRem = (faceX - last.x) / last.vx;
        if (dtRem >= 0 && dtRem < 1.2) {
          yAtPaddlePlane = round4(Math.max(0.014, Math.min(0.986, last.y + last.vy * dtRem)));
        }
      }
    }

    const lastPreContactFrame = contactedAtFrame > 0 ? Math.max(1, contactedAtFrame - 1) : trace.length;
    const withinPaddleReach =
      contactedAtFrame > 0 ||
      (yAtPaddlePlane !== null && Math.abs(yAtPaddlePlane - config.pointerY) <= PADDLE_REACH);

    return {
      arm: config.arm,
      inputType: config.holdType,
      pointerY: config.pointerY,
      actualBackend: caps.backend,
      adapterName: caps.adapterName,
      gpuErrors,
      consoleErrors,
      pageErrors,
      hasNaN,
      peakJet: round4(peakJet),
      peakSuction: round4(peakSuction),
      peakCharge: round4(peakCharge),
      contactedAtFrame,
      lastPreContactFrame,
      yAtPaddlePlane,
      withinPaddleReach,
      paddleContacted: contactedAtFrame > 0,
      screenshotPath: shotSaved,
      trace,
    };
  } finally {
    await ctx.close();
  }
}

function compareAtCheckpoint(arm: ArmResult, ctrl: ArmResult, checkpointFrame: number): CheckpointDelta {
  const a = arm.trace[Math.min(arm.trace.length, checkpointFrame) - 1];
  const b = ctrl.trace[Math.min(ctrl.trace.length, checkpointFrame) - 1];
  return {
    checkpointFrame,
    dx: round4(a.x - b.x),
    dy: round4(a.y - b.y),
    dvx: round4(a.vx - b.vx),
    dvy: round4(a.vy - b.vy),
    dfvx: round4(a.fvx - b.fvx),
    dfvy: round4(a.fvy - b.fvy),
    armPoint: a,
    controlPoint: b,
  };
}

function checkBackendMatch(
  requested: 'webgpu' | 'canvas',
  arms: ArmResult[],
): {ok: boolean; status: VerdictStatus; reason?: string; actual: 'webgpu' | 'cpu-fallback'; adapter: string} {
  const first = arms[0];
  const actual = first.actualBackend;
  const adapter = first.adapterName;
  if (requested === 'webgpu' && actual !== 'webgpu') {
    return {
      ok: false,
      status: 'BLOCKED',
      reason: `Requested webgpu but got ${actual} (${adapter}); Canvas is never a WebGPU pass.`,
      actual,
      adapter,
    };
  }
  if (requested === 'canvas' && actual !== 'cpu-fallback') {
    return {
      ok: false,
      status: 'FAIL',
      reason: `Requested canvas fallback but got ${actual} (${adapter}).`,
      actual,
      adapter,
    };
  }
  return {ok: true, status: 'PASS', actual, adapter};
}

async function runJetScenario(
  browser: PwBrowser,
  baseUrl: string,
  args: LabArgs,
  requestedBackend: 'webgpu' | 'canvas',
  outDir: string,
): Promise<{receipt: ScenarioReceipt; traces: Record<string, ArmResult>}> {
  const facing = args.side === 'left' ? 1 : -1;
  const speed = args.ballSpeed;
  // Incoming ball enters right through the paddle's jet plume (y~0.82 vs paddleY=0.81) and with
  // no input banks just outside paddle reach (yAtPlane~0.935 vs reach [0.709, 0.911] -> 0.024 near miss).
  // Aimed jet brakes horizontal approach so the bank climbs monotonically into returnable reach.
  const ball = {
    x: args.side === 'left' ? 0.56 : 0.44,
    y: 0.82,
    vx: -facing * speed,
    vy: round4(speed * 0.46),
  };
  const paddleY = args.side === 'left' ? 0.81 : 0.79;
  const missY = 0.18;
  const keyJet = args.side === 'left' ? 'KeyD' : 'ArrowLeft';
  const totalFrames = Math.min(68, Math.max(50, Math.round((0.56 / speed) * 60) + 10));
  const shotFrame = Math.min(totalFrames - 8, Math.round((0.46 / speed) * 60));

  const prefix = `jet-${requestedBackend}-${args.side}-v${Math.round(speed * 100)}`;

  const noInput = await runFixedStepArm(browser, baseUrl, {
    arm: 'no-input',
    requestedBackend,
    seed: args.seed,
    side: args.side,
    ballCouplingMult: args.ballCouplingMult,
    ball,
    pointerY: paddleY,
    holdType: 'none',
    totalFrames,
    screenshotPath: path.join(outDir, `${prefix}-no-input.png`),
    screenshotFrame: shotFrame,
    stopAfterOutcome: true,
  });

  const aimedClick = await runFixedStepArm(browser, baseUrl, {
    arm: 'aimed-click',
    requestedBackend,
    seed: args.seed,
    side: args.side,
    ballCouplingMult: args.ballCouplingMult,
    ball,
    pointerY: paddleY,
    holdType: 'lclick',
    totalFrames,
    screenshotPath: path.join(outDir, `${prefix}-aimed-click.png`),
    screenshotFrame: shotFrame,
    stopAfterOutcome: true,
  });

  const aimedKey = await runFixedStepArm(browser, baseUrl, {
    arm: 'aimed-key',
    requestedBackend,
    seed: args.seed,
    side: args.side,
    ballCouplingMult: args.ballCouplingMult,
    ball,
    pointerY: paddleY,
    holdType: keyJet,
    totalFrames,
    screenshotPath: path.join(outDir, `${prefix}-aimed-key.png`),
    screenshotFrame: shotFrame,
    stopAfterOutcome: true,
  });

  const deliberateMiss = await runFixedStepArm(browser, baseUrl, {
    arm: 'deliberate-miss',
    requestedBackend,
    seed: args.seed,
    side: args.side,
    ballCouplingMult: args.ballCouplingMult,
    ball,
    pointerY: missY,
    holdType: 'lclick',
    totalFrames,
    screenshotPath: path.join(outDir, `${prefix}-deliberate-miss.png`),
    screenshotFrame: shotFrame,
    stopAfterOutcome: true,
  });

  const arms = [noInput, aimedClick, aimedKey, deliberateMiss];
  const backendCheck = checkBackendMatch(requestedBackend, arms);

  // Common pre-contact checkpoint strictly before ANY arm reaches or contacts the paddle plane
  const faceX = args.side === 'left' ? P1_FACE_X : P2_FACE_X;
  const prePlaneFrame = (arm: ArmResult): number => {
    for (const s of arm.trace) {
      const crossed = args.side === 'left' ? s.x <= faceX : s.x >= faceX;
      if (crossed || s.contacted) {
        return Math.max(1, s.frame - 1);
      }
    }
    return arm.lastPreContactFrame;
  };
  const checkpointFrame = Math.min(
    prePlaneFrame(noInput),
    prePlaneFrame(aimedClick),
    prePlaneFrame(aimedKey),
    prePlaneFrame(deliberateMiss),
  );

  const deltas: Record<string, CheckpointDelta> = {
    aimedClick_vs_noInput: compareAtCheckpoint(aimedClick, noInput, checkpointFrame),
    aimedKey_vs_noInput: compareAtCheckpoint(aimedKey, noInput, checkpointFrame),
    deliberateMiss_vs_noInput: compareAtCheckpoint(deliberateMiss, noInput, checkpointFrame),
  };

  const reasons: string[] = [];
  let status: VerdictStatus = 'PASS';

  if (!backendCheck.ok) {
    status = backendCheck.status;
    reasons.push(backendCheck.reason!);
  }

  for (const a of arms) {
    if (a.gpuErrors.length > 0 || a.consoleErrors.length > 0 || a.pageErrors.length > 0 || a.hasNaN) {
      status = 'FAIL';
      reasons.push(`${a.arm}: runtime/GPU/NaN error detected`);
    }
  }

  if (aimedClick.peakJet < 0.9 || aimedKey.peakJet < 0.9) {
    status = 'FAIL';
    reasons.push(`Real jet input did not activate (click=${aimedClick.peakJet}, key=${aimedKey.peakJet})`);
  }

  // Pass criteria:
  // 1) no-input is a near miss (does not hit paddle and misses outside reach)
  if (noInput.withinPaddleReach || noInput.paddleContacted) {
    status = 'FAIL';
    reasons.push(`Control no-input was not a near miss (yAtPlane=${noInput.yAtPaddlePlane}, contacted=${noInput.paddleContacted})`);
  }

  // 2) aimed-click and aimed-key produce noticeable pre-contact bend AND make ball returnable
  const clickBend = Math.hypot(deltas.aimedClick_vs_noInput.dx, deltas.aimedClick_vs_noInput.dy);
  const keyBend = Math.hypot(deltas.aimedKey_vs_noInput.dx, deltas.aimedKey_vs_noInput.dy);
  if (clickBend < 0.025 || !aimedClick.withinPaddleReach) {
    status = 'FAIL';
    reasons.push(
      `Aimed click failed returnable bend (bend=${round4(clickBend)}, yAtPlane=${aimedClick.yAtPaddlePlane}, returnable=${aimedClick.withinPaddleReach})`,
    );
  }
  if (keyBend < 0.025 || !aimedKey.withinPaddleReach) {
    status = 'FAIL';
    reasons.push(
      `Aimed key (${keyJet}) failed returnable bend (bend=${round4(keyBend)}, yAtPlane=${aimedKey.yAtPaddlePlane}, returnable=${aimedKey.withinPaddleReach})`,
    );
  }

  // 3) deliberate miss does NOT bend the ball remotely and STILL misses
  const missBend = Math.hypot(deltas.deliberateMiss_vs_noInput.dx, deltas.deliberateMiss_vs_noInput.dy);
  const missHitsTargetPaddle =
    deliberateMiss.yAtPaddlePlane !== null && Math.abs(deliberateMiss.yAtPaddlePlane - paddleY) <= PADDLE_REACH;
  if (missBend > 0.025 || deliberateMiss.paddleContacted || missHitsTargetPaddle) {
    status = 'FAIL';
    reasons.push(
      `Deliberate miss leaked or became returnable (missBend=${round4(missBend)}, yAtPlane=${deliberateMiss.yAtPaddlePlane})`,
    );
  }

  const receipt: ScenarioReceipt = {
    scenario: 'jet',
    scenarioVersion: SCENARIO_VERSION,
    timingMode: 'fixed-step',
    requestedBackend,
    actualBackend: backendCheck.actual,
    adapterName: backendCheck.adapter,
    status,
    reasons,
    effectiveSettings: {
      seed: args.seed,
      side: args.side,
      ballSpeed: speed,
      ballStart: ball,
      paddleY,
      missY,
      keyJet,
      ballCouplingMult: args.ballCouplingMult ?? 'code-default',
      totalFrames,
    },
    checkpointFrame,
    deltas,
    outcomes: {
      noInput: {yAtPaddlePlane: noInput.yAtPaddlePlane, withinPaddleReach: noInput.withinPaddleReach, contactedAtFrame: noInput.contactedAtFrame},
      aimedClick: {yAtPaddlePlane: aimedClick.yAtPaddlePlane, withinPaddleReach: aimedClick.withinPaddleReach, contactedAtFrame: aimedClick.contactedAtFrame, peakJet: aimedClick.peakJet},
      aimedKey: {yAtPaddlePlane: aimedKey.yAtPaddlePlane, withinPaddleReach: aimedKey.withinPaddleReach, contactedAtFrame: aimedKey.contactedAtFrame, peakJet: aimedKey.peakJet},
      deliberateMiss: {yAtPaddlePlane: deliberateMiss.yAtPaddlePlane, withinPaddleReach: deliberateMiss.withinPaddleReach, contactedAtFrame: deliberateMiss.contactedAtFrame, peakJet: deliberateMiss.peakJet},
    },
    screenshots: arms.map((a) => a.screenshotPath).filter((p): p is string => Boolean(p)),
  };

  return {receipt, traces: {noInput, aimedClick, aimedKey, deliberateMiss}};
}

async function runSuctionScenario(
  browser: PwBrowser,
  baseUrl: string,
  args: LabArgs,
  requestedBackend: 'webgpu' | 'canvas',
  outDir: string,
): Promise<{receipt: ScenarioReceipt; traces: Record<string, ArmResult>}> {
  const facing = args.side === 'left' ? 1 : -1;
  const ball = {
    x: args.side === 'left' ? 0.44 : 0.56,
    y: 0.65,
    vx: -facing * 0.46,
    vy: 0,
  };
  const paddleY = 0.50;
  const missY = 0.10;
  const keySuc = args.side === 'left' ? 'KeyA' : 'ArrowRight';
  const totalFrames = 30;
  const prefix = `suction-${requestedBackend}-${args.side}`;

  const noInput = await runFixedStepArm(browser, baseUrl, {
    arm: 'no-input',
    requestedBackend,
    seed: args.seed,
    side: args.side,
    ballCouplingMult: args.ballCouplingMult,
    ball,
    pointerY: paddleY,
    holdType: 'none',
    totalFrames,
    screenshotPath: path.join(outDir, `${prefix}-no-input.png`),
  });

  const aimedRClick = await runFixedStepArm(browser, baseUrl, {
    arm: 'aimed-rclick',
    requestedBackend,
    seed: args.seed,
    side: args.side,
    ballCouplingMult: args.ballCouplingMult,
    ball,
    pointerY: paddleY,
    holdType: 'rclick',
    totalFrames,
    screenshotPath: path.join(outDir, `${prefix}-aimed-rclick.png`),
  });

  const aimedKey = await runFixedStepArm(browser, baseUrl, {
    arm: 'aimed-key',
    requestedBackend,
    seed: args.seed,
    side: args.side,
    ballCouplingMult: args.ballCouplingMult,
    ball,
    pointerY: paddleY,
    holdType: keySuc,
    totalFrames,
    screenshotPath: path.join(outDir, `${prefix}-aimed-key.png`),
  });

  const deliberateMiss = await runFixedStepArm(browser, baseUrl, {
    arm: 'deliberate-miss',
    requestedBackend,
    seed: args.seed,
    side: args.side,
    ballCouplingMult: args.ballCouplingMult,
    ball,
    pointerY: missY,
    holdType: keySuc,
    totalFrames,
    screenshotPath: path.join(outDir, `${prefix}-deliberate-miss.png`),
  });

  const arms = [noInput, aimedRClick, aimedKey, deliberateMiss];
  const backendCheck = checkBackendMatch(requestedBackend, arms);
  const checkpointFrame = Math.min(
    totalFrames,
    noInput.lastPreContactFrame,
    aimedRClick.lastPreContactFrame,
    aimedKey.lastPreContactFrame,
    deliberateMiss.lastPreContactFrame,
  );

  const deltas: Record<string, CheckpointDelta> = {
    aimedRClick_vs_noInput: compareAtCheckpoint(aimedRClick, noInput, checkpointFrame),
    aimedKey_vs_noInput: compareAtCheckpoint(aimedKey, noInput, checkpointFrame),
    deliberateMiss_vs_noInput: compareAtCheckpoint(deliberateMiss, noInput, checkpointFrame),
  };

  const reasons: string[] = [];
  let status: VerdictStatus = 'PASS';

  if (!backendCheck.ok) {
    status = backendCheck.status;
    reasons.push(backendCheck.reason!);
  }

  for (const a of arms) {
    if (a.gpuErrors.length > 0 || a.consoleErrors.length > 0 || a.pageErrors.length > 0 || a.hasNaN) {
      status = 'FAIL';
      reasons.push(`${a.arm}: runtime/GPU/NaN error detected`);
    }
  }

  if (aimedRClick.peakSuction < 0.9 || aimedKey.peakSuction < 0.9) {
    status = 'FAIL';
    reasons.push(`Real suction input did not activate (rclick=${aimedRClick.peakSuction}, key=${aimedKey.peakSuction})`);
  }

  // Ball should curve noticeably inward toward nozzle (dx*facing < 0 toward paddle, dy < 0 toward y=0.50)
  // AND sampled fluid flow at ball must clearly stream inward
  const missPullMag = Math.hypot(deltas.deliberateMiss_vs_noInput.dx, deltas.deliberateMiss_vs_noInput.dy);
  for (const [label, d] of [
    ['aimedRClick', deltas.aimedRClick_vs_noInput],
    ['aimedKey', deltas.aimedKey_vs_noInput],
  ] as const) {
    const inwardFlowX = d.dfvx * facing;
    const inwardPullX = d.dx * facing;
    const inwardAccelX = d.dvx * facing;
    const aimedPullMag = Math.hypot(d.dx, d.dy);
    if (inwardFlowX > -0.5 || inwardPullX > -0.012 || inwardAccelX > -0.10 || aimedPullMag < missPullMag * 1.8) {
      status = 'FAIL';
      reasons.push(
        `${label} insufficient fluid suction pull (dx=${d.dx}, dy=${d.dy}, dvx=${d.dvx}, dfvx=${d.dfvx}, dfvy=${d.dfvy})`,
      );
    }
  }

  if (missPullMag > 0.028) {
    status = 'FAIL';
    reasons.push(`Deliberate miss suction leaked too far (missPull=${round4(missPullMag)})`);
  }

  const receipt: ScenarioReceipt = {
    scenario: 'suction',
    scenarioVersion: SCENARIO_VERSION,
    timingMode: 'fixed-step',
    requestedBackend,
    actualBackend: backendCheck.actual,
    adapterName: backendCheck.adapter,
    status,
    reasons,
    effectiveSettings: {
      seed: args.seed,
      side: args.side,
      ballStart: ball,
      paddleY,
      missY,
      keySuc,
      ballCouplingMult: args.ballCouplingMult ?? 'code-default',
      totalFrames,
    },
    checkpointFrame,
    deltas,
    outcomes: {
      aimedRClick: {peakSuction: aimedRClick.peakSuction, peakCharge: aimedRClick.peakCharge},
      aimedKey: {peakSuction: aimedKey.peakSuction, peakCharge: aimedKey.peakCharge},
      deliberateMiss: {peakSuction: deliberateMiss.peakSuction, peakCharge: deliberateMiss.peakCharge},
    },
    screenshots: arms.map((a) => a.screenshotPath).filter((p): p is string => Boolean(p)),
  };

  return {receipt, traces: {noInput, aimedRClick, aimedKey, deliberateMiss}};
}

async function runBlastScenario(
  browser: PwBrowser,
  baseUrl: string,
  args: LabArgs,
  requestedBackend: 'webgpu' | 'canvas',
  outDir: string,
): Promise<{receipt: ScenarioReceipt; traces: Record<string, ArmResult>}> {
  const facing = args.side === 'left' ? 1 : -1;
  const ball = {
    x: args.side === 'left' ? 0.36 : 0.64,
    y: 0.50,
    vx: -facing * 0.48,
    vy: 0,
  };
  const paddleY = 0.50;
  const missY = 0.14;
  const keySuc = args.side === 'left' ? 'KeyA' : 'ArrowRight';
  const releaseAtFrame = 20;
  const totalFrames = 32;
  const prefix = `blast-${requestedBackend}-${args.side}`;

  const noInput = await runFixedStepArm(browser, baseUrl, {
    arm: 'no-input',
    requestedBackend,
    seed: args.seed,
    side: args.side,
    ballCouplingMult: args.ballCouplingMult,
    ball,
    pointerY: paddleY,
    holdType: 'none',
    totalFrames,
    screenshotPath: path.join(outDir, `${prefix}-no-input.png`),
    screenshotFrame: releaseAtFrame + 4,
  });

  const chargedRelease = await runFixedStepArm(browser, baseUrl, {
    arm: 'charged-release',
    requestedBackend,
    seed: args.seed,
    side: args.side,
    ballCouplingMult: args.ballCouplingMult,
    ball,
    pointerY: paddleY,
    holdType: keySuc,
    releaseAtFrame,
    totalFrames,
    screenshotPath: path.join(outDir, `${prefix}-charged-release.png`),
    screenshotFrame: releaseAtFrame + 4,
  });

  const deliberateMiss = await runFixedStepArm(browser, baseUrl, {
    arm: 'deliberate-miss',
    requestedBackend,
    seed: args.seed,
    side: args.side,
    ballCouplingMult: args.ballCouplingMult,
    ball,
    pointerY: missY,
    holdType: keySuc,
    releaseAtFrame,
    totalFrames,
    screenshotPath: path.join(outDir, `${prefix}-deliberate-miss.png`),
    screenshotFrame: releaseAtFrame + 4,
  });

  const arms = [noInput, chargedRelease, deliberateMiss];
  const backendCheck = checkBackendMatch(requestedBackend, arms);
  // Compare at frame releaseAtFrame + 10 (after shockwave + advected fluid wavefront reach the ball, before paddle contact)
  const checkpointFrame = Math.min(totalFrames, releaseAtFrame + 10);

  const deltas: Record<string, CheckpointDelta> = {
    chargedRelease_vs_noInput: compareAtCheckpoint(chargedRelease, noInput, checkpointFrame),
    deliberateMiss_vs_noInput: compareAtCheckpoint(deliberateMiss, noInput, checkpointFrame),
  };

  const reasons: string[] = [];
  let status: VerdictStatus = 'PASS';

  if (!backendCheck.ok) {
    status = backendCheck.status;
    reasons.push(backendCheck.reason!);
  }
  for (const a of arms) {
    if (a.gpuErrors.length > 0 || a.consoleErrors.length > 0 || a.pageErrors.length > 0 || a.hasNaN) {
      status = 'FAIL';
      reasons.push(`${a.arm}: runtime/GPU/NaN error detected`);
    }
  }
  if (chargedRelease.peakCharge < 0.4) {
    status = 'FAIL';
    reasons.push(`Charged release did not build sufficient charge (peakCharge=${chargedRelease.peakCharge})`);
  }
  const preReleaseIdx = Math.max(0, releaseAtFrame - 1);
  const postReleaseIdx = Math.min(totalFrames, checkpointFrame) - 1;
  const blastPostDvx = round4(
    (chargedRelease.trace[postReleaseIdx].vx - chargedRelease.trace[preReleaseIdx].vx) * facing,
  );
  const ctrlPostDvx = round4(
    (noInput.trace[postReleaseIdx].vx - noInput.trace[preReleaseIdx].vx) * facing,
  );
  const missPostDvx = round4(
    (deliberateMiss.trace[postReleaseIdx].vx - deliberateMiss.trace[preReleaseIdx].vx) * facing,
  );
  const netReleaseKickVx = round4(blastPostDvx - ctrlPostDvx);
  const netMissKickVx = round4(missPostDvx - ctrlPostDvx);
  const outwardFlowX = round4(deltas.chargedRelease_vs_noInput.dfvx * facing);

  if (netReleaseKickVx < 0.14 || outwardFlowX < 0.6) {
    status = 'FAIL';
    reasons.push(
      `Charged release blast did not produce clear post-release outward kick (netKickVx=${netReleaseKickVx}, dfvx=${outwardFlowX})`,
    );
  }
  if (Math.abs(netMissKickVx) > 0.14) {
    status = 'FAIL';
    reasons.push(`Deliberate miss blast affected off-axis ball (|netMissKickVx|=${round4(Math.abs(netMissKickVx))})`);
  }

  const receipt: ScenarioReceipt = {
    scenario: 'blast',
    scenarioVersion: SCENARIO_VERSION,
    timingMode: 'fixed-step',
    requestedBackend,
    actualBackend: backendCheck.actual,
    adapterName: backendCheck.adapter,
    status,
    reasons,
    effectiveSettings: {
      seed: args.seed,
      side: args.side,
      ballStart: ball,
      paddleY,
      missY,
      keySuc,
      releaseAtFrame,
      totalFrames,
      ballCouplingMult: args.ballCouplingMult ?? 'code-default',
    },
    checkpointFrame,
    deltas,
    outcomes: {
      chargedRelease: {
        peakCharge: chargedRelease.peakCharge,
        preReleaseVx: chargedRelease.trace[preReleaseIdx].vx,
        postReleaseVx: chargedRelease.trace[postReleaseIdx].vx,
        netReleaseKickVx,
        outwardFlowX,
      },
      noInput: {
        preReleaseVx: noInput.trace[preReleaseIdx].vx,
        postReleaseVx: noInput.trace[postReleaseIdx].vx,
      },
      deliberateMiss: {
        peakCharge: deliberateMiss.peakCharge,
        preReleaseVx: deliberateMiss.trace[preReleaseIdx].vx,
        postReleaseVx: deliberateMiss.trace[postReleaseIdx].vx,
        netMissKickVx,
      },
    },
    screenshots: arms.map((a) => a.screenshotPath).filter((p): p is string => Boolean(p)),
  };

  return {receipt, traces: {noInput, chargedRelease, deliberateMiss}};
}

async function runLiveRallyScenario(
  browser: PwBrowser,
  baseUrl: string,
  args: LabArgs,
  requestedBackend: 'webgpu' | 'canvas',
  outDir: string,
): Promise<ScenarioReceipt> {
  const ctx = await browser.newContext({viewport: VIEWPORT, deviceScaleFactor: 1});
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];

  try {
    const page = await ctx.newPage();
    page.on('console', (m) => {
      const msg = m as {type(): string; text(): string};
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (e) => {
      pageErrors.push((e as Error).message);
    });

    const url = buildUrl(baseUrl, {
      autotest: false,
      seed: args.seed,
      mode: 'playing',
      subMode: '1p',
      backend: requestedBackend,
      ballCouplingMult: args.ballCouplingMult,
    });
    await page.goto(url, {waitUntil: 'networkidle', timeout: 30000});
    await page.waitForFunction(() => Boolean(window.__PLASMA_DEBUG__), undefined, {timeout: 15000});

    const caps = await page.evaluate<GpuCapabilities>(() => window.__PLASMA_DEBUG__!.getCapabilities());
    const box = await page.locator('#plasma-canvas').boundingBox();
    if (!box) throw new Error('Canvas missing');

    // Run 3 short live rally sequences with real pointer tracking + real jet/suction actions
    // Tracks ball Y every ~100ms using real mouse.move + alternating jet / suction to test live counterability
    const liveDurationMs = requestedBackend === 'webgpu' ? 3600 : 4500;
    const stepMs = 120;
    const steps = Math.floor(liveDurationMs / stepMs);
    let maxRally = 0;
    let p1Goals = 0;
    let p2Goals = 0;
    let hasNaN = false;
    let jetUsed = false;
    let suctionUsed = false;

    for (let i = 0; i < steps; i++) {
      const snap = await page.evaluate<DebugSnapshot>(() => window.__PLASMA_DEBUG__!.getState());
      if (snap.hasNaN) hasNaN = true;
      if (snap.longestRally > maxRally) maxRally = snap.longestRally;
      p1Goals = snap.p1Score;
      p2Goals = snap.p2Score;

      // Track ball slightly offset so player uses real jet and suction dynamically
      const aimY = Math.max(0.14, Math.min(0.86, snap.ball.y + (i % 2 === 0 ? 0.04 : -0.04)));
      await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * aimY);

      if (snap.ball.vx < 0 && snap.ball.x < 0.62 && snap.ball.x > 0.22) {
        if (i % 6 < 3) {
          await page.keyboard.down('KeyD');
          await page.keyboard.up('KeyA');
          jetUsed = true;
        } else {
          await page.keyboard.up('KeyD');
          await page.keyboard.down('KeyA');
          suctionUsed = true;
        }
      } else {
        await page.keyboard.up('KeyD');
        await page.keyboard.up('KeyA');
      }
      await page.waitForTimeout(stepMs);
    }

    await page.keyboard.up('KeyD');
    await page.keyboard.up('KeyA');

    const finalSnap = await page.evaluate<DebugSnapshot>(() => window.__PLASMA_DEBUG__!.getState());
    const perfReport = await page.evaluate<PerfReport>(() => window.__PLASMA_DEBUG__!.getPerfReport());
    const gpuErrors = await page.evaluate<GpuErrorRecord[]>(() => window.__PLASMA_DEBUG__!.getGpuErrors());
    const shotPath = path.join(outDir, `rally-live-${requestedBackend}.png`);
    await page.screenshot({path: shotPath});

    const reasons: string[] = [];
    let status: VerdictStatus = 'PASS';

    if (requestedBackend === 'webgpu' && caps.backend !== 'webgpu') {
      status = 'BLOCKED';
      reasons.push(`Requested webgpu but got ${caps.backend} (${caps.adapterName}).`);
    }
    if (gpuErrors.length > 0 || consoleErrors.length > 0 || pageErrors.length > 0 || hasNaN) {
      status = 'FAIL';
      reasons.push('Runtime/GPU/NaN error during live rally.');
    }
    if (finalSnap.frameCount < 10) {
      status = 'FAIL';
      reasons.push(`Live rAF loop stalled (frameCount=${finalSnap.frameCount}).`);
    }
    // Counterability check: AI should not get instant-swept 3-0 within 4 seconds
    if (p1Goals >= 3 && maxRally === 0) {
      status = 'FAIL';
      reasons.push(`Rally appeared uncounterable (p1Goals=${p1Goals}, maxRally=${maxRally}).`);
    }

    return {
      scenario: 'rally',
      scenarioVersion: SCENARIO_VERSION,
      timingMode: 'live-raf',
      requestedBackend,
      actualBackend: caps.backend,
      adapterName: caps.adapterName,
      status,
      reasons,
      effectiveSettings: {
        seed: args.seed,
        ballCouplingMult: args.ballCouplingMult ?? 'code-default',
        liveDurationMs,
      },
      outcomes: {
        framesRendered: finalSnap.frameCount,
        maxRally,
        p1Goals,
        p2Goals,
        jetUsed,
        suctionUsed,
        liveFpsAvg: Number(perfReport.fpsAvg.toFixed(1)),
        liveFrameMsP50: Number(perfReport.frameMs.p50.toFixed(2)),
        liveFrameMsP95: Number(perfReport.frameMs.p95.toFixed(2)),
        note: 'Live frame pacing recorded separately from fixed-step shot evidence; SwiftShader is software WebGPU, not hardware FPS certification.',
      },
      screenshots: [shotPath],
    };
  } finally {
    await ctx.close();
  }
}

interface AdapterEvidence {
  vendor: string;
  architecture: string;
  description: string;
  fallback: boolean | null;
}

function classifyAdapter(caps: GpuCapabilities, evidence: AdapterEvidence | null): AdapterType {
  const names = `${caps.adapterName} ${evidence?.description ?? ''}`;
  if (
    caps.backend === 'cpu-fallback' ||
    evidence?.fallback === true ||
    /swiftshader|llvmpipe|software|warp/i.test(names)
  ) {
    return 'software';
  }
  const hardwareVendor = /^(apple|amd|intel|nvidia|qualcomm|arm|imagination)$/i;
  if (
    evidence?.fallback === false &&
    hardwareVendor.test(evidence.vendor) &&
    evidence.architecture
  ) {
    return 'hardware';
  }
  return 'unknown';
}

interface OutlineAudit {
  actualBackend: 'webgpu' | 'cpu-fallback';
  adapterName: string;
  adapterType: AdapterType;
  adapterEvidence: AdapterEvidence | null;
  ballPx: {x: number; y: number; r: number};
  coreCenterLuma: number;
  coreMaxLuma: number;
  ringSampleCount: number;
  ringBrightAngles: number;
  ringContinuousRatio: number;
  ringMinLuma: number;
  ringMeanLuma: number;
  ringMaxLuma: number;
  bgSampleMeanLuma: number;
  bgSampleMaxLuma: number;
  ringOverBgContrast: number;
  bgOverCoreContrast: number;
}

async function runBallReadabilityScenario(
  browser: PwBrowser,
  baseUrl: string,
  args: LabArgs,
  requestedBackend: 'webgpu' | 'canvas',
  outDir: string,
): Promise<ScenarioReceipt> {
  const captureCase = async (
    label: 'bright-plume' | 'dark-control' | 'goal-flash',
  ): Promise<{
    caps: GpuCapabilities;
    gpuErrors: GpuErrorRecord[];
    consoleErrors: string[];
    pageErrors: string[];
    fullShot: string;
    cropShot: string;
    audit: OutlineAudit;
  }> => {
    const ctx = await browser.newContext({viewport: VIEWPORT, deviceScaleFactor: 1});
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    try {
      const page = await ctx.newPage();
      page.on('console', (m) => {
        const msg = m as {type(): string; text(): string};
        if (msg.type() === 'error') consoleErrors.push(msg.text());
      });
      page.on('pageerror', (e) => pageErrors.push((e as Error).message));

      const url = buildUrl(baseUrl, {
        autotest: true,
        seed: args.seed,
        mode: 'playing',
        subMode: '1p',
        backend: requestedBackend,
        ballCouplingMult: args.ballCouplingMult,
      });
      await page.goto(url, {waitUntil: 'networkidle', timeout: 30000});
      await page.waitForFunction(() => Boolean(window.__PLASMA_DEBUG__), undefined, {timeout: 15000});
      const caps = await page.evaluate<GpuCapabilities>(() => window.__PLASMA_DEBUG__!.getCapabilities());
      const adapterEvidence =
        caps.backend === 'webgpu'
          ? await page.evaluate<AdapterEvidence | null>(async () => {
              const gpu = navigator.gpu;
              const adapter =
                (await gpu?.requestAdapter({ powerPreference: 'high-performance' })) ??
                (await gpu?.requestAdapter());
              if (!adapter) return null;
              const info = adapter.info as GPUAdapterInfo & { isFallbackAdapter?: boolean };
              return {
                vendor: info.vendor,
                architecture: info.architecture,
                description: info.description,
                fallback: info.isFallbackAdapter ?? null,
              };
            })
          : null;
      const box = await page.locator('#plasma-canvas').boundingBox();
      if (!box) throw new Error('Canvas missing');

      await page.evaluate(
        (s) => {
          window.__PLASMA_DEBUG__!.reset({seed: s, mode: 'playing', subMode: '1p', level: 1});
        },
        args.seed,
      );

      if (label === 'bright-plume') {
        // Build a bright incandescent plasma plume using real Left-Click jet (no splats!)
        await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.5);
        await page.evaluate(() => {
          window.__PLASMA_DEBUG__!.setBallState({x: 0.56, y: 0.5, vx: -0.78, vy: 0.04, serveTimer: 0});
        });
        await page.mouse.down({button: 'left'});
        await page.evaluate(async () => {
          await window.__PLASMA_DEBUG__!.step(26, 1 / 60);
        });
        await page.mouse.up({button: 'left'});
      } else if (label === 'goal-flash') {
        // Trigger real left-edge goalFlash via ball scoring into left goal, then place moving ball inside the flashing edge
        await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.88);
        await page.evaluate(async () => {
          window.__PLASMA_DEBUG__!.setBallState({x: 0.01, y: 0.22, vx: -1.2, vy: 0, serveTimer: 0});
          const scored = await window.__PLASMA_DEBUG__!.step(2, 1 / 60);
          if (scored.p2Score !== 1 || scored.lives !== 9) {
            throw new Error('Goal-flash fixture did not score a left goal.');
          }
          window.__PLASMA_DEBUG__!.setBallState({
            x: 0.028,
            y: 0.44,
            vx: 0.62,
            vy: 0.05,
            serveTimer: 0,
          });
          await window.__PLASMA_DEBUG__!.step(1, 1 / 60);
        });
      } else {
        // Dark control: low dye persistence cleared field with moving ball away from paddles
        await page.mouse.move(box.x + box.width * 0.25, box.y + box.height * 0.85);
        await page.evaluate(async () => {
          window.__PLASMA_DEBUG__!.setConfig({dyeDissipation: 0.01});
          window.__PLASMA_DEBUG__!.setBallState({x: 0.62, y: 0.34, vx: -0.65, vy: 0.08, serveTimer: 0});
          await window.__PLASMA_DEBUG__!.step(6, 1 / 60);
        });
      }

      const snap = await page.evaluate<DebugSnapshot>(() => window.__PLASMA_DEBUG__!.getState());
      const bx = Math.round(snap.ball.x * VIEWPORT.width);
      const by = Math.round(snap.ball.y * VIEWPORT.height);
      const cropSize = 96;
      const clipX = Math.max(0, Math.min(VIEWPORT.width - cropSize, bx - Math.floor(cropSize / 2)));
      const clipY = Math.max(0, Math.min(VIEWPORT.height - cropSize, by - Math.floor(cropSize / 2)));

      const fullShot = path.join(outDir, `ball-readability-${requestedBackend}-${label}-full.png`);
      const cropShot = path.join(outDir, `ball-readability-${requestedBackend}-${label}-crop.png`);

      const fullBuf = await page.screenshot({path: fullShot});
      await page.screenshot({
        path: cropShot,
        clip: {x: clipX, y: clipY, width: cropSize, height: cropSize},
      });

      // Decode the exact full-res PNG screenshot inside Chromium Canvas2D to audit outline ring continuity pixel-by-pixel
      const b64 = fullBuf.toString('base64');
      const metrics = await page.evaluate<
        Omit<OutlineAudit, 'actualBackend' | 'adapterName' | 'adapterType' | 'adapterEvidence'>,
        { b64: string; bx: number; by: number; br: number }
      >(
        async ({b64: dataB64, bx: cx, by: cy, br}) => {
          const img = new Image();
          img.src = `data:image/png;base64,${dataB64}`;
          await new Promise<void>((resolve, reject) => {
            img.onload = () => resolve();
            img.onerror = () => reject(new Error('Image decode failed'));
          });
          const c = document.createElement('canvas');
          c.width = img.width;
          c.height = img.height;
          const g = c.getContext('2d')!;
          g.drawImage(img, 0, 0);
          const pixels = g.getImageData(0, 0, c.width, c.height).data;

          const lumaAt = (x: number, y: number): number => {
            const ix = Math.max(0, Math.min(c.width - 1, Math.round(x)));
            const iy = Math.max(0, Math.min(c.height - 1, Math.round(y)));
            const off = (iy * c.width + ix) * 4;
            return (0.2126 * pixels[off] + 0.7152 * pixels[off + 1] + 0.0722 * pixels[off + 2]) / 255;
          };

          const coreCenterLuma = lumaAt(cx, cy);
          let coreMaxLuma = coreCenterLuma;
          const innerR = br * 0.45;
          for (let k = 0; k < 8; k++) {
            const ang = (k / 8) * Math.PI * 2;
            const l = lumaAt(cx + Math.cos(ang) * innerR, cy + Math.sin(ang) * innerR);
            if (l > coreMaxLuma) coreMaxLuma = l;
          }

          // Sample 36 radial directions around the ball perimeter; for each angle find the brightest outline pixel in [br - 1.5, br + 3.5]
          const angles = 36;
          let brightAngles = 0;
          let minL = 1;
          let maxL = 0;
          let sumL = 0;
          let bgSum = 0;
          let bgMax = 0;

          for (let k = 0; k < angles; k++) {
            const ang = (k / angles) * Math.PI * 2;
            const dx = Math.cos(ang);
            const dy = Math.sin(ang);
            let bestRingLuma = 0;
            for (let dr = -1.5; dr <= 3.5; dr += 0.5) {
              const l = lumaAt(cx + dx * (br + dr), cy + dy * (br + dr));
              if (l > bestRingLuma) bestRingLuma = l;
            }
            if (bestRingLuma >= 0.82) brightAngles++;
            if (bestRingLuma < minL) minL = bestRingLuma;
            if (bestRingLuma > maxL) maxL = bestRingLuma;
            sumL += bestRingLuma;

            const bgL = lumaAt(cx + dx * (br + 14), cy + dy * (br + 14));
            bgSum += bgL;
            if (bgL > bgMax) bgMax = bgL;
          }

          const bgMean = bgSum / angles;
          return {
            ballPx: {x: cx, y: cy, r: Number(br.toFixed(2))},
            coreCenterLuma: Number(coreCenterLuma.toFixed(4)),
            coreMaxLuma: Number(coreMaxLuma.toFixed(4)),
            ringSampleCount: angles,
            ringBrightAngles: brightAngles,
            ringContinuousRatio: Number((brightAngles / angles).toFixed(4)),
            ringMinLuma: Number(minL.toFixed(4)),
            ringMeanLuma: Number((sumL / angles).toFixed(4)),
            ringMaxLuma: Number(maxL.toFixed(4)),
            bgSampleMeanLuma: Number(bgMean.toFixed(4)),
            bgSampleMaxLuma: Number(bgMax.toFixed(4)),
            ringOverBgContrast: Number((minL - bgMax).toFixed(4)),
            bgOverCoreContrast: Number((bgMean - coreMaxLuma).toFixed(4)),
          };
        },
        {b64, bx, by, br: 0.014 * VIEWPORT.height},
      );

      const gpuErrors = await page.evaluate<GpuErrorRecord[]>(() => window.__PLASMA_DEBUG__!.getGpuErrors());
      const audit: OutlineAudit = {
        ...metrics,
        actualBackend: caps.backend,
        adapterName: caps.adapterName,
        adapterType: classifyAdapter(caps, adapterEvidence),
        adapterEvidence,
      };
      return {caps, gpuErrors, consoleErrors, pageErrors, fullShot, cropShot, audit};
    } finally {
      await ctx.close();
    }
  };

  const bright = await captureCase('bright-plume');
  const dark = await captureCase('dark-control');
  const flash = await captureCase('goal-flash');

  const reasons: string[] = [];
  let status: VerdictStatus = 'PASS';

  const allCases = [
    ['bright-plume', bright],
    ['dark-control', dark],
    ['goal-flash', flash],
  ] as const;

  for (const [name, c] of allCases) {
    if (requestedBackend === 'webgpu' && c.caps.backend !== 'webgpu') {
      if (status !== 'FAIL') status = 'BLOCKED';
      reasons.push(
        `${name}: requested webgpu but got ${c.caps.backend} (${c.caps.adapterName}); Canvas is never a WebGPU pass.`,
      );
    } else if (requestedBackend === 'webgpu' && c.audit.adapterType !== 'hardware') {
      if (status !== 'FAIL') status = 'BLOCKED';
      reasons.push(
        `${name}: hardware WebGPU was not verified (${c.audit.adapterType}, ${c.audit.adapterName}).`,
      );
    } else if (requestedBackend === 'canvas' && c.caps.backend !== 'cpu-fallback') {
      status = 'FAIL';
      reasons.push(
        `${name}: requested canvas fallback but got ${c.caps.backend} (${c.caps.adapterName}).`,
      );
    }
    if (c.gpuErrors.length > 0 || c.consoleErrors.length > 0 || c.pageErrors.length > 0) {
      status = 'FAIL';
      reasons.push(`${name}: runtime or GPU error during ball readability capture.`);
    }

    if (name === 'dark-control') {
      // Dark control proves a continuous bright ring against an actually dark local background
      if (c.audit.bgSampleMeanLuma > 0.22 || c.audit.bgSampleMaxLuma > 0.3) {
        status = 'FAIL';
        reasons.push(
          `${name}: local background is not dark enough to test bright ring (bgMean=${c.audit.bgSampleMeanLuma}, bgMax=${c.audit.bgSampleMaxLuma})`,
        );
      }
      if (
        c.audit.ringContinuousRatio < 0.95 ||
        c.audit.ringMinLuma < 0.78 ||
        c.audit.ringOverBgContrast < 0.55
      ) {
        status = 'FAIL';
        reasons.push(
          `${name}: bright outline failed against dark background (brightAngles=${c.audit.ringBrightAngles}/${c.audit.ringSampleCount}, minRingLuma=${c.audit.ringMinLuma}, contrast=${c.audit.ringOverBgContrast})`,
        );
      }
      if (c.audit.coreCenterLuma > 0.08 || c.audit.coreMaxLuma > 0.1) {
        status = 'FAIL';
        reasons.push(
          `${name}: dark core not opaque dark (center=${c.audit.coreCenterLuma}, max=${c.audit.coreMaxLuma})`,
        );
      }
    } else {
      // Bright plume and goal flash prove an opaque dark core against an actually bright local background
      // (deliberately NOT counting white background pixels as bright-ring evidence)
      if (c.audit.bgSampleMeanLuma < 0.3 || c.audit.bgSampleMaxLuma < 0.38) {
        status = 'FAIL';
        reasons.push(
          `${name}: local background is not bright enough to test dark core (bgMean=${c.audit.bgSampleMeanLuma}, bgMax=${c.audit.bgSampleMaxLuma})`,
        );
      }
      if (
        c.audit.coreCenterLuma > 0.08 ||
        c.audit.coreMaxLuma > 0.1 ||
        c.audit.bgOverCoreContrast < 0.25
      ) {
        status = 'FAIL';
        reasons.push(
          `${name}: dark core washed out against bright background (center=${c.audit.coreCenterLuma}, max=${c.audit.coreMaxLuma}, bgMean=${c.audit.bgSampleMeanLuma}, contrast=${c.audit.bgOverCoreContrast})`,
        );
      }
    }
  }

  return {
    scenario: 'ball-readability',
    scenarioVersion: SCENARIO_VERSION,
    timingMode: 'fixed-step',
    requestedBackend,
    actualBackend: bright.caps.backend,
    adapterName: bright.audit.adapterName,
    adapterType: bright.audit.adapterType,
    status,
    reasons,
    effectiveSettings: {
      viewport: VIEWPORT,
      ballRadiusUv: 0.014,
      seed: args.seed,
    },
    outcomes: {
      brightPlume: bright.audit,
      darkControl: dark.audit,
      goalFlash: flash.audit,
    },
    screenshots: [
      bright.fullShot,
      bright.cropShot,
      dark.fullShot,
      dark.cropShot,
      flash.fullShot,
      flash.cropShot,
    ],
  };
}

async function main(): Promise<void> {
  const rootDir = process.cwd();
  const args = parseArgs(process.argv.slice(2));
  const outDir = path.resolve(rootDir, args.outDir);
  fs.mkdirSync(outDir, {recursive: true});

  if (!args.skipBuild) {
    buildLabDist(rootDir);
  }

  const distLabDir = path.join(rootDir, 'dist-lab');
  if (!fs.existsSync(path.join(distLabDir, 'index.html'))) {
    throw new Error('dist-lab/index.html missing; run without --skip-build first.');
  }

  const {commit, digest} = getCommitAndDigest(rootDir);
  const chromium = loadPlaywrightChromium();
  const server = await startStaticServer(distLabDir);

  const backends: Array<'webgpu' | 'canvas'> =
    args.backend === 'both' ? ['webgpu', 'canvas'] : [args.backend];
  const scenarios: Array<Exclude<ScenarioName, 'all'>> =
    args.scenario === 'all' ? ['jet', 'suction', 'blast'] : [args.scenario];

  const allResults: ScenarioReceipt[] = [];
  const allTraces: Record<string, unknown> = {};

  let activeBrowser: PwBrowser | null = null;
  const cleanupAndExit = async (): Promise<void> => {
    try {
      if (activeBrowser) await activeBrowser.close();
    } catch {
      // ignore close errors during signal teardown
    }
    server.stop();
    process.exit(130);
  };
  process.once('SIGINT', () => void cleanupAndExit());
  process.once('SIGTERM', () => void cleanupAndExit());

  try {
    for (const backend of backends) {
      const browser = await launchBrowser(chromium);
      activeBrowser = browser;
      try {
        for (const sc of scenarios) {
          if (sc === 'jet') {
            const {receipt, traces} = await runJetScenario(browser, server.url, args, backend, outDir);
            allResults.push(receipt);
            allTraces[`jet-${backend}`] = traces;
          } else if (sc === 'suction') {
            const {receipt, traces} = await runSuctionScenario(browser, server.url, args, backend, outDir);
            allResults.push(receipt);
            allTraces[`suction-${backend}`] = traces;
          } else if (sc === 'blast') {
            const {receipt, traces} = await runBlastScenario(browser, server.url, args, backend, outDir);
            allResults.push(receipt);
            allTraces[`blast-${backend}`] = traces;
          } else if (sc === 'rally') {
            const receipt = await runLiveRallyScenario(browser, server.url, args, backend, outDir);
            allResults.push(receipt);
          } else if (sc === 'ball-readability') {
            const receipt = await runBallReadabilityScenario(browser, server.url, args, backend, outDir);
            allResults.push(receipt);
          }
        }
      } finally {
        activeBrowser = null;
        await browser.close();
      }
    }
  } finally {
    server.stop();
  }

  const receiptDoc: FullLabReceipt = {
    commit,
    workspaceDigest: digest,
    scenarioVersion: SCENARIO_VERSION,
    timestamp: new Date().toISOString(),
    outDir: path.relative(rootDir, outDir),
    results: allResults,
  };

  const receiptPath = path.join(outDir, 'receipt.json');
  const tracesPath = path.join(outDir, 'traces.json');
  fs.writeFileSync(receiptPath, JSON.stringify(receiptDoc, null, 2));
  fs.writeFileSync(tracesPath, JSON.stringify(allTraces, null, 2));

  console.log(`\n=== SHOT LAB RECEIPT (${SCENARIO_VERSION}) ===`);
  console.log(`Commit: ${commit} | Digest: ${digest} | Out: ${path.relative(rootDir, outDir)}`);
  let hasFail = false;
  let hasBlocked = false;
  for (const r of allResults) {
    if (r.status === 'FAIL') hasFail = true;
    if (r.status === 'BLOCKED') hasBlocked = true;
    console.log(
      `[${r.status}] scenario=${r.scenario} (${r.timingMode}) req=${r.requestedBackend} actual=${r.actualBackend} (${r.adapterName})`,
    );
    if (r.checkpointFrame !== undefined && r.deltas) {
      for (const [k, d] of Object.entries(r.deltas)) {
        console.log(
          `   @${r.checkpointFrame} ${k}: dx=${d.dx}, dy=${d.dy}, dvx=${d.dvx}, dvy=${d.dvy}, dfvx=${d.dfvx}, dfvy=${d.dfvy}`,
        );
      }
    }
    if (r.outcomes) {
      console.log(`   outcomes: ${JSON.stringify(r.outcomes)}`);
    }
    if (r.reasons.length > 0) {
      console.log(`   reasons: ${r.reasons.join(' | ')}`);
    }
  }
  console.log(`Saved: ${path.relative(rootDir, receiptPath)} & ${path.relative(rootDir, tracesPath)}\n`);

  if (hasFail) process.exit(1);
  if (hasBlocked) process.exit(2);
}

main().catch((err) => {
  console.error('[shot-lab] fatal:', err);
  process.exit(1);
});
