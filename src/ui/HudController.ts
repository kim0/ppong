import {PALETTE_NAMES, STARTING_LIVES, SUCTION_RELEASE_THRESHOLD} from '../config';
import type {
  ControlScheme,
  GameMode,
  PaletteId,
  PerfReport,
  PlaySubMode,
  RunStats,
  RuntimeSimConfig,
  SandboxTool,
} from '../types';

export interface HudCallbacks {
  onPlayArcade: () => void;
  onPlayTwoPlayer: () => void;
  onEnterSandbox: () => void;
  onExitSandbox: () => void;
  onResume: () => void;
  onRestart: () => void;
  onReturnTitle: () => void;
  onTogglePause: () => void;
  onToggleMute: () => void;
  onSelectPalette: (paletteId: PaletteId) => void;
  onSelectControlScheme: (scheme: ControlScheme) => void;
  onSelectSandboxTool: (tool: SandboxTool) => void;
  onUpdateSimSlider: (field: 'vorticityStrength' | 'dyeDissipation', value: number) => void;
  onClearFluid: () => void;
  onRestartWebGpu: () => void;
  onFallbackCanvas: () => void;
}

export interface HudViewState {
  mode: GameMode;
  subMode: PlaySubMode;
  level: number;
  lives: number;
  p1Score: number;
  p2Score: number;
  p1Charge: number;
  p2Charge: number;
  p1BlastResidual: number;
  p2BlastResidual: number;
  levelToastTimer: number;
  muted: boolean;
  paletteId: PaletteId;
  controlScheme: ControlScheme;
  sandboxTool: SandboxTool;
  emitterCount: number;
  simConfig: RuntimeSimConfig;
  lastRunStats: RunStats | null;
  showPerf: boolean;
  perfReport: PerfReport | null;
  deviceLostMessage: string | null;
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = '',
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function createBlastMeter(label: string) {
  const row = el(
    'div',
    'flex items-center gap-2 rounded-md border border-white/25 bg-black/75 px-2.5 py-1.5 text-[11px] text-white tabular-nums',
  );
  const title = el('span', 'font-semibold', label);
  const meter = el('meter', 'w-14 sm:w-20 h-2.5');
  meter.max = 1;
  meter.low = SUCTION_RELEASE_THRESHOLD;
  meter.optimum = 1;
  meter.setAttribute('aria-label', label);
  meter.setAttribute('aria-valuetext', 'Empty');
  const status = el('span', 'w-12 text-white/80', 'Empty');
  row.append(title, meter, status);
  return {row, title, meter, status};
}

function svgIcon(pathD: string, viewBox = '0 0 24 24'): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('class', 'w-4 h-4 fill-none stroke-current stroke-2');
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  p.setAttribute('d', pathD);
  p.setAttribute('stroke-linecap', 'round');
  p.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(p);
  return svg;
}

function createTitleSvgEmblem(): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 640 156');
  svg.setAttribute('class', 'w-[min(86vw,540px)] h-auto overflow-visible');
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', 'Plasma Pong');

  const defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
  defs.innerHTML = `
    <linearGradient id="plasma-prism" x1="0%" y1="0%" x2="100%" y2="0%">
      <stop offset="0%" stop-color="#38bdf8" />
      <stop offset="32%" stop-color="#a855f7" />
      <stop offset="66%" stop-color="#f43f5e" />
      <stop offset="100%" stop-color="#facc15" />
    </linearGradient>
    <filter id="plasma-emblem-glow" x="-10%" y="-20%" width="120%" height="140%">
      <feGaussianBlur stdDeviation="4" result="blur" />
      <feMerge>
        <feMergeNode in="blur" />
        <feMergeNode in="SourceGraphic" />
      </feMerge>
    </filter>
  `;
  svg.appendChild(defs);

  // Clean spectral plasma wave underline motif
  const wave = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  wave.setAttribute(
    'd',
    'M 64 128 C 168 112, 240 144, 320 128 C 400 112, 472 144, 576 128',
  );
  wave.setAttribute('fill', 'none');
  wave.setAttribute('stroke', 'url(#plasma-prism)');
  wave.setAttribute('stroke-width', '3.5');
  wave.setAttribute('stroke-linecap', 'round');
  wave.setAttribute('filter', 'url(#plasma-emblem-glow)');
  svg.appendChild(wave);

  // Subtle paddle flanking accents well clear of lettering
  const leftPaddle = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  leftPaddle.setAttribute('x', '10');
  leftPaddle.setAttribute('y', '44');
  leftPaddle.setAttribute('width', '6');
  leftPaddle.setAttribute('height', '54');
  leftPaddle.setAttribute('rx', '3');
  leftPaddle.setAttribute('fill', '#ffffff');
  svg.appendChild(leftPaddle);

  const rightPaddle = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
  rightPaddle.setAttribute('x', '624');
  rightPaddle.setAttribute('y', '44');
  rightPaddle.setAttribute('width', '6');
  rightPaddle.setAttribute('height', '54');
  rightPaddle.setAttribute('rx', '3');
  rightPaddle.setAttribute('fill', '#ffffff');
  svg.appendChild(rightPaddle);

  // Crisp luminous display title
  const shadowText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
  shadowText.setAttribute('x', '320');
  shadowText.setAttribute('y', '94');
  shadowText.setAttribute('text-anchor', 'middle');
  shadowText.setAttribute('fill', 'none');
  shadowText.setAttribute('stroke', '#000000');
  shadowText.setAttribute('stroke-width', '10');
  shadowText.setAttribute('stroke-linejoin', 'round');
  shadowText.setAttribute('font-size', '60');
  shadowText.setAttribute('font-weight', '800');
  shadowText.setAttribute('letter-spacing', '6');
  shadowText.setAttribute('font-family', 'ui-sans-serif, system-ui, sans-serif');
  shadowText.textContent = 'PLASMA PONG';
  svg.appendChild(shadowText);

  const mainText = document.createElementNS('http://www.w3.org/2000/svg', 'text');
  mainText.setAttribute('x', '320');
  mainText.setAttribute('y', '94');
  mainText.setAttribute('text-anchor', 'middle');
  mainText.setAttribute('fill', '#ffffff');
  mainText.setAttribute('font-size', '60');
  mainText.setAttribute('font-weight', '800');
  mainText.setAttribute('letter-spacing', '6');
  mainText.setAttribute('font-family', 'ui-sans-serif, system-ui, sans-serif');
  mainText.setAttribute('filter', 'url(#plasma-emblem-glow)');
  mainText.textContent = 'PLASMA PONG';
  svg.appendChild(mainText);

  return svg;
}

export class HudController {
  private root: HTMLElement;
  private cb: HudCallbacks;

  // Persistent DOM containers (updated only on discrete state changes — zero 60Hz rebuilds)
  private titleLayer: HTMLDivElement;
  private playBar: HTMLDivElement;
  private levelValueEl: HTMLSpanElement;
  private livesWrapEl: HTMLDivElement;
  private twoPlayerScoreEl: HTMLDivElement;
  private muteBtn: HTMLButtonElement;
  private levelToastEl: HTMLDivElement;
  private blastBar: HTMLDivElement;
  private p1Blast = createBlastMeter('Blast');
  private p2Blast = createBlastMeter('P2 Blast');

  private pauseModal: HTMLDivElement;
  private pausePaletteRow: HTMLDivElement;
  private pauseSchemeRow: HTMLDivElement;
  private pauseMuteBtn: HTMLButtonElement;

  private gameOverModal: HTMLDivElement;
  private gameOverTitleEl: HTMLHeadingElement;
  private gameOverStatsEl: HTMLDivElement;

  private deviceLostModal: HTMLDivElement;
  private deviceLostDetailEl: HTMLParagraphElement;

  private sandboxBar: HTMLDivElement;
  private sandboxBody: HTMLDivElement;
  private sandboxToolsRow: HTMLDivElement;
  private sandboxPaletteRow: HTMLDivElement;
  private sandboxVortInput: HTMLInputElement;
  private sandboxVortVal: HTMLSpanElement;
  private sandboxDecayInput: HTMLInputElement;
  private sandboxDecayVal: HTMLSpanElement;
  private sandboxEmitterCountEl: HTMLSpanElement;
  private sandboxCollapsed = false;

  private perfOverlay: HTMLDivElement;
  private perfHeaderEl: HTMLDivElement;
  private perfMetricsEl: HTMLDivElement;
  private perfSparkPath: SVGPolylineElement;
  private perfCapsEl: HTMLDivElement;
  private perfPassesEl: HTMLDivElement;
  private lastPerfUpdateAt = 0;

  private lastKey = '';

  constructor(host: HTMLElement, callbacks: HudCallbacks) {
    this.root = host;
    this.cb = callbacks;
    this.root.innerHTML = '';

    // 1. TITLE OVERLAY (calm center/upper space, live fluid visible across full canvas)
    this.titleLayer = el(
      'div',
      'fixed inset-0 flex flex-col items-center justify-between py-10 px-6 pointer-events-none',
    );

    const titleTop = el('div', 'flex-1 flex flex-col items-center justify-center gap-7');
    titleTop.appendChild(createTitleSvgEmblem());

    const ctaGroup = el('div', 'flex flex-wrap items-center justify-center gap-3 pointer-events-auto');

    const playBtn = el(
      'button',
      'px-8 py-3 rounded-lg bg-white text-black font-bold text-base tracking-wide hover:bg-neutral-200 active:scale-[0.98] transition-all whitespace-nowrap shrink-0 shadow-[0_0_28px_rgba(255,255,255,0.35)]',
      'Play Arcade',
    );
    playBtn.type = 'button';
    playBtn.dataset.start = 'true';
    playBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.cb.onPlayArcade();
    });

    const twoPBtn = el(
      'button',
      'px-5 py-3 rounded-lg bg-black/80 border border-white/25 text-white font-semibold text-sm hover:bg-white/10 active:scale-[0.98] transition-all whitespace-nowrap shrink-0',
      '2-Player',
    );
    twoPBtn.type = 'button';
    twoPBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.cb.onPlayTwoPlayer();
    });

    const sandboxBtn = el(
      'button',
      'px-5 py-3 rounded-lg bg-black/80 border border-white/25 text-white font-semibold text-sm hover:bg-white/10 active:scale-[0.98] transition-all whitespace-nowrap shrink-0',
      'Sandbox',
    );
    sandboxBtn.type = 'button';
    sandboxBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.cb.onEnterSandbox();
    });

    ctaGroup.append(playBtn, twoPBtn, sandboxBtn);
    titleTop.appendChild(ctaGroup);

    const hintLine = el(
      'p',
      'text-xs text-white/65 tracking-wide hud-text-shadow text-center max-w-full truncate',
      'Move: Mouse · Jet: Left-click or D · Hold Right-click or A to pull, release to blast · F1 Sandbox · Space Pause',
    );

    this.titleLayer.append(titleTop, hintLine);

    // 2. PLAYING TOP HUD (ultra-minimal perimeter clusters, >= 90% viewport unobstructed)
    this.playBar = el(
      'div',
      'hidden fixed top-0 inset-x-0 flex items-start justify-between px-5 py-4 pointer-events-none',
    );

    const leftCluster = el('div', 'flex items-center gap-6');
    const levelBox = el('div', 'flex items-baseline gap-2 hud-text-shadow');
    levelBox.appendChild(el('span', 'text-[11px] font-semibold tracking-widest uppercase text-white/60', 'Level'));
    this.levelValueEl = el('span', 'text-2xl font-bold tabular-nums text-white hud-stroke-text', '1');
    this.levelValueEl.dataset.testid = 'hud-level';
    levelBox.appendChild(this.levelValueEl);

    this.livesWrapEl = el('div', 'flex items-center gap-1.5');
    this.livesWrapEl.setAttribute('role', 'status');
    this.livesWrapEl.dataset.testid = 'hud-lives';

    this.twoPlayerScoreEl = el(
      'div',
      'hidden flex items-baseline gap-3 text-xl font-bold tabular-nums text-white hud-text-shadow',
    );
    this.twoPlayerScoreEl.dataset.testid = 'hud-2p-score';

    leftCluster.append(levelBox, this.livesWrapEl, this.twoPlayerScoreEl);

    const rightCluster = el('div', 'flex items-center gap-2 pointer-events-auto');

    this.muteBtn = this.makeIconButton('Toggle Sound', 'M11 5L6 9H2v6h4l5 4V5zM19.07 4.93a10 10 0 010 14.14M15.54 8.46a5 5 0 010 7.07', () =>
      this.cb.onToggleMute(),
    );
    const sbToggleBtn = this.makeIconButton(
      'Open Fluid Sandbox',
      'M12 3v3m0 12v3M3 12h3m12 0h3M5.6 5.6l2.1 2.1m8.6 8.6l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1',
      () => this.cb.onEnterSandbox(),
    );
    const pauseBtn = this.makeIconButton('Pause Game', 'M9 5v14M15 5v14', () =>
      this.cb.onTogglePause(),
    );

    rightCluster.append(this.muteBtn, sbToggleBtn, pauseBtn);
    this.playBar.append(leftCluster, rightCluster);

    this.blastBar = el(
      'div',
      'hidden fixed bottom-3 left-1/2 -translate-x-1/2 flex gap-2 pointer-events-none whitespace-nowrap',
    );
    this.blastBar.append(this.p1Blast.row, this.p2Blast.row);

    // Non-blocking Level Up Toast
    this.levelToastEl = el(
      'div',
      'hidden fixed top-16 left-1/2 -translate-x-1/2 text-3xl font-extrabold tracking-[0.22em] text-white hud-text-shadow pointer-events-none transition-opacity duration-300',
      'LEVEL 2',
    );

    // 3. PAUSE MODAL
    this.pauseModal = el(
      'div',
      'hidden fixed inset-0 flex items-center justify-center bg-black/70 pointer-events-auto p-4',
    );
    const pauseCard = el(
      'div',
      'w-full max-w-sm rounded-xl bg-[#090a0f] border border-white/15 p-6 flex flex-col gap-5',
    );
    pauseCard.setAttribute('role', 'dialog');
    pauseCard.setAttribute('aria-label', 'Game Paused');
    pauseCard.appendChild(el('h2', 'text-xl font-bold tracking-wide text-white', 'Paused'));

    const pauseActions = el('div', 'flex items-center gap-2');
    const resumeBtn = el(
      'button',
      'flex-1 py-2.5 px-4 rounded-lg bg-white text-black font-semibold text-sm hover:bg-neutral-200 whitespace-nowrap',
      'Resume',
    );
    resumeBtn.type = 'button';
    resumeBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.cb.onResume();
    });
    const restartBtn = el(
      'button',
      'py-2.5 px-4 rounded-lg bg-white/10 text-white font-medium text-sm hover:bg-white/20 whitespace-nowrap',
      'Restart',
    );
    restartBtn.type = 'button';
    restartBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.cb.onRestart();
    });
    const titleBtn = el(
      'button',
      'py-2.5 px-4 rounded-lg bg-white/10 text-white font-medium text-sm hover:bg-white/20 whitespace-nowrap',
      'Title',
    );
    titleBtn.type = 'button';
    titleBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.cb.onReturnTitle();
    });
    pauseActions.append(resumeBtn, restartBtn, titleBtn);
    pauseCard.appendChild(pauseActions);

    const palGroup = el('div', 'flex flex-col gap-2');
    palGroup.appendChild(el('span', 'text-xs text-white/60', 'Plasma Palette'));
    this.pausePaletteRow = el('div', 'grid grid-cols-2 gap-1.5');
    palGroup.appendChild(this.pausePaletteRow);
    pauseCard.appendChild(palGroup);

    const schemeGroup = el('div', 'flex flex-col gap-2');
    schemeGroup.appendChild(el('span', 'text-xs text-white/60', 'Touch Control Layout'));
    this.pauseSchemeRow = el('div', 'grid grid-cols-2 gap-1.5');
    schemeGroup.appendChild(this.pauseSchemeRow);
    pauseCard.appendChild(schemeGroup);

    this.pauseMuteBtn = el(
      'button',
      'w-full py-2 px-4 rounded-lg border border-white/15 text-sm text-white/90 hover:bg-white/10 transition-colors',
      'Sound: On',
    );
    this.pauseMuteBtn.type = 'button';
    this.pauseMuteBtn.addEventListener('click', () => this.cb.onToggleMute());
    pauseCard.appendChild(this.pauseMuteBtn);

    this.pauseModal.appendChild(pauseCard);

    // 4. GAME OVER MODAL
    this.gameOverModal = el(
      'div',
      'hidden fixed inset-0 flex items-center justify-center bg-black/75 pointer-events-auto p-4',
    );
    const goCard = el(
      'div',
      'w-full max-w-sm rounded-xl bg-[#090a0f] border border-white/15 p-6 flex flex-col gap-5',
    );
    goCard.setAttribute('role', 'dialog');
    goCard.setAttribute('aria-label', 'Game Over');
    this.gameOverTitleEl = el('h2', 'text-2xl font-bold tracking-wide text-white', 'Game Over');
    this.gameOverStatsEl = el('div', 'grid grid-cols-2 gap-3');

    const goActions = el('div', 'flex items-center gap-2');
    const playAgainBtn = el(
      'button',
      'flex-1 py-2.5 px-4 rounded-lg bg-white text-black font-bold text-sm hover:bg-neutral-200 whitespace-nowrap',
      'Play Again',
    );
    playAgainBtn.type = 'button';
    playAgainBtn.dataset.start = 'true';
    playAgainBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.cb.onRestart();
    });
    const goTitleBtn = el(
      'button',
      'py-2.5 px-4 rounded-lg bg-white/10 text-white font-medium text-sm hover:bg-white/20 whitespace-nowrap',
      'Title',
    );
    goTitleBtn.type = 'button';
    goTitleBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.cb.onReturnTitle();
    });
    goActions.append(playAgainBtn, goTitleBtn);
    goCard.append(this.gameOverTitleEl, this.gameOverStatsEl, goActions);
    this.gameOverModal.appendChild(goCard);

    // 5. SANDBOX DRAWER (minimal collapsible dock at bottom)
    this.sandboxBar = el(
      'div',
      'hidden fixed bottom-4 left-1/2 -translate-x-1/2 w-[min(94vw,680px)] rounded-xl bg-[#090a0f]/92 border border-white/15 pointer-events-auto text-white',
    );
    const sbHeader = el('div', 'flex items-center justify-between px-4 py-2.5 border-b border-white/10');
    const sbTitleWrap = el('div', 'flex items-center gap-3');
    sbTitleWrap.appendChild(el('span', 'text-sm font-semibold tracking-wide', 'Fluid Sandbox'));
    this.sandboxEmitterCountEl = el('span', 'text-xs text-white/55 tabular-nums', '0 emitters');
    sbTitleWrap.appendChild(this.sandboxEmitterCountEl);

    const sbHeaderBtns = el('div', 'flex items-center gap-2');
    const clearBtn = el(
      'button',
      'px-3 py-1 rounded-md bg-white/10 hover:bg-white/20 text-xs font-medium whitespace-nowrap',
      'Clear Fluid',
    );
    clearBtn.type = 'button';
    clearBtn.addEventListener('click', () => this.cb.onClearFluid());

    const collapseBtn = el(
      'button',
      'px-3 py-1 rounded-md bg-white/10 hover:bg-white/20 text-xs font-medium whitespace-nowrap',
      'Hide',
    );
    collapseBtn.type = 'button';
    collapseBtn.addEventListener('click', () => {
      this.sandboxCollapsed = !this.sandboxCollapsed;
      this.sandboxBody.classList.toggle('hidden', this.sandboxCollapsed);
      collapseBtn.textContent = this.sandboxCollapsed ? 'Tools' : 'Hide';
    });

    const exitSbBtn = el(
      'button',
      'px-3 py-1 rounded-md bg-white text-black hover:bg-neutral-200 text-xs font-semibold whitespace-nowrap',
      'Back',
    );
    exitSbBtn.type = 'button';
    exitSbBtn.addEventListener('click', () => this.cb.onExitSandbox());

    sbHeaderBtns.append(clearBtn, collapseBtn, exitSbBtn);
    sbHeader.append(sbTitleWrap, sbHeaderBtns);

    this.sandboxBody = el('div', 'p-4 flex flex-col gap-3');
    this.sandboxToolsRow = el('div', 'flex flex-wrap items-center gap-1.5');
    this.sandboxPaletteRow = el('div', 'flex flex-wrap items-center gap-1.5');

    const slidersRow = el('div', 'grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs');
    const vortWrap = el('label', 'flex flex-col gap-1 text-white/75');
    const vortTop = el('div', 'flex justify-between');
    vortTop.appendChild(el('span', '', 'Vorticity'));
    this.sandboxVortVal = el('span', 'tabular-nums text-white', '24');
    vortTop.appendChild(this.sandboxVortVal);
    this.sandboxVortInput = el('input', 'w-full accent-white');
    this.sandboxVortInput.type = 'range';
    this.sandboxVortInput.min = '4';
    this.sandboxVortInput.max = '48';
    this.sandboxVortInput.step = '1';
    this.sandboxVortInput.value = '24';
    this.sandboxVortInput.addEventListener('input', () => {
      const val = Number(this.sandboxVortInput.value);
      this.sandboxVortVal.textContent = String(val);
      this.cb.onUpdateSimSlider('vorticityStrength', val);
    });
    vortWrap.append(vortTop, this.sandboxVortInput);

    const decWrap = el('label', 'flex flex-col gap-1 text-white/75');
    const decTop = el('div', 'flex justify-between');
    decTop.appendChild(el('span', '', 'Dye Persistence'));
    this.sandboxDecayVal = el('span', 'tabular-nums text-white', '0.994');
    decTop.appendChild(this.sandboxDecayVal);
    this.sandboxDecayInput = el('input', 'w-full accent-white');
    this.sandboxDecayInput.type = 'range';
    this.sandboxDecayInput.min = '0.960';
    this.sandboxDecayInput.max = '0.998';
    this.sandboxDecayInput.step = '0.002';
    this.sandboxDecayInput.value = '0.994';
    this.sandboxDecayInput.addEventListener('input', () => {
      const val = Number(this.sandboxDecayInput.value);
      this.sandboxDecayVal.textContent = val.toFixed(3);
      this.cb.onUpdateSimSlider('dyeDissipation', val);
    });
    decWrap.append(decTop, this.sandboxDecayInput);

    slidersRow.append(vortWrap, decWrap);
    this.sandboxBody.append(this.sandboxToolsRow, this.sandboxPaletteRow, slidersRow);
    this.sandboxBar.append(sbHeader, this.sandboxBody);

    // 6. OPTIONAL 120Hz PERF & GPU TELEMETRY HUD (hidden unless ?perf=1 or [P])
    this.perfOverlay = el(
      'div',
      'hidden fixed bottom-3 left-3 w-72 p-3 rounded-lg bg-[#07080d]/92 border border-white/15 font-mono text-[11px] leading-snug text-white/85 tabular-nums pointer-events-none flex flex-col gap-2',
    );
    this.perfOverlay.dataset.testid = 'perf-hud';

    this.perfHeaderEl = el('div', 'flex items-center justify-between text-white font-semibold');
    this.perfMetricsEl = el('div', 'grid grid-cols-3 gap-1.5 text-[10px] text-white/75');

    // Inline SVG 60-frame sparkline with 8.33ms (120 FPS) dashed target line
    const sparkSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    sparkSvg.setAttribute('viewBox', '0 0 240 42');
    sparkSvg.setAttribute('class', 'w-full h-10 rounded bg-white/[0.04]');
    const budgetY = 42 - (8.33 / 20) * 38;
    const budgetLine = document.createElementNS('http://www.w3.org/2000/svg', 'line');
    budgetLine.setAttribute('x1', '0');
    budgetLine.setAttribute('x2', '240');
    budgetLine.setAttribute('y1', budgetY.toFixed(1));
    budgetLine.setAttribute('y2', budgetY.toFixed(1));
    budgetLine.setAttribute('stroke', 'rgba(56, 189, 248, 0.55)');
    budgetLine.setAttribute('stroke-width', '1');
    budgetLine.setAttribute('stroke-dasharray', '3 3');
    sparkSvg.appendChild(budgetLine);

    this.perfSparkPath = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    this.perfSparkPath.setAttribute('fill', 'none');
    this.perfSparkPath.setAttribute('stroke', '#38bdf8');
    this.perfSparkPath.setAttribute('stroke-width', '1.6');
    this.perfSparkPath.setAttribute('stroke-linejoin', 'round');
    this.perfSparkPath.setAttribute('points', '');
    sparkSvg.appendChild(this.perfSparkPath);

    this.perfCapsEl = el('div', 'text-[10px] text-white/60 truncate');
    this.perfPassesEl = el('div', 'hidden text-[10px] text-white/65 border-t border-white/10 pt-1.5');

    this.perfOverlay.append(
      this.perfHeaderEl,
      sparkSvg,
      this.perfMetricsEl,
      this.perfCapsEl,
      this.perfPassesEl,
    );

    // 7. WEBGPU DEVICE-LOST RECOVERY MODAL
    this.deviceLostModal = el(
      'div',
      'hidden fixed inset-0 z-30 flex items-center justify-center bg-black/80 pointer-events-auto p-4',
    );
    this.deviceLostModal.dataset.testid = 'device-lost-modal';
    const lostCard = el(
      'div',
      'w-full max-w-sm rounded-xl bg-[#090a0f] border border-white/20 p-6 flex flex-col gap-4',
    );
    lostCard.setAttribute('role', 'dialog');
    lostCard.setAttribute('aria-label', 'WebGPU Context Lost');
    const lostTitle = el('h2', 'text-lg font-bold tracking-wide text-white', 'WebGPU Context Lost');
    const lostLead = el(
      'p',
      'text-xs text-white/75 leading-relaxed',
      'The graphics device stopped and the rally was paused. Choose how to restart.',
    );
    this.deviceLostDetailEl = el('p', 'text-[11px] font-mono text-white/60 break-words', '');
    const lostActions = el('div', 'flex flex-col gap-2');
    const restartGpuBtn = el(
      'button',
      'w-full py-2.5 px-4 rounded-lg bg-white text-black font-bold text-sm hover:bg-neutral-200',
      'Restart WebGPU',
    );
    restartGpuBtn.type = 'button';
    restartGpuBtn.dataset.action = 'restart-webgpu';
    restartGpuBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.cb.onRestartWebGpu();
    });
    const fallbackCanvasBtn = el(
      'button',
      'w-full py-2.5 px-4 rounded-lg bg-white/10 text-white font-medium text-sm hover:bg-white/20',
      'Use Canvas Fallback',
    );
    fallbackCanvasBtn.type = 'button';
    fallbackCanvasBtn.dataset.action = 'fallback-canvas';
    fallbackCanvasBtn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      this.cb.onFallbackCanvas();
    });
    lostActions.append(restartGpuBtn, fallbackCanvasBtn);
    lostCard.append(lostTitle, lostLead, this.deviceLostDetailEl, lostActions);
    this.deviceLostModal.appendChild(lostCard);

    this.root.append(
      this.titleLayer,
      this.playBar,
      this.blastBar,
      this.levelToastEl,
      this.pauseModal,
      this.gameOverModal,
      this.deviceLostModal,
      this.sandboxBar,
      this.perfOverlay,
    );
  }

  private makeIconButton(label: string, svgPath: string, onClick: () => void): HTMLButtonElement {
    const btn = el(
      'button',
      'w-9 h-9 rounded-lg bg-black/65 border border-white/20 text-white/90 hover:bg-white/15 flex items-center justify-center transition-colors',
    );
    btn.type = 'button';
    btn.tabIndex = -1;
    btn.setAttribute('aria-label', label);
    btn.appendChild(svgIcon(svgPath));
    btn.addEventListener('click', (e) => {
      (e.currentTarget as HTMLButtonElement).blur();
      onClick();
    });
    return btn;
  }

  render(state: HudViewState): void {
    // Update lightweight 120Hz perf telemetry card (throttled to ~10Hz DOM writes when visible)
    this.perfOverlay.classList.toggle('hidden', !state.showPerf);
    if (state.showPerf && state.perfReport) {
      const now = performance.now();
      if (now - this.lastPerfUpdateAt > 90 || this.perfHeaderEl.textContent === '') {
        this.lastPerfUpdateAt = now;
        const r = state.perfReport;
        const caps = r.capabilities;
        const backendLabel = r.backend === 'webgpu' ? 'WebGPU' : 'CPU Fallback';
        const hitTarget = r.frameMs.p95 <= 8.5;
        this.perfHeaderEl.innerHTML = '';
        this.perfHeaderEl.append(
          el('span', '', `${backendLabel} · ${r.fpsAvg.toFixed(0)} / ${r.targetFps} FPS`),
          el('span', hitTarget ? 'text-emerald-400' : 'text-sky-300', `p95 ${r.frameMs.p95.toFixed(1)}ms`),
        );

        this.perfMetricsEl.innerHTML = '';
        const items: Array<[string, string]> = [
          ['p50', `${r.frameMs.p50.toFixed(1)}ms`],
          ['p99', `${r.frameMs.p99.toFixed(1)}ms`],
          ['CPU', `${r.cpuStepMs.p95.toFixed(1)}ms`],
        ];
        for (const [k, v] of items) {
          this.perfMetricsEl.appendChild(el('span', '', `${k} ${v}`));
        }

        const samples = r.recentFrameMs;
        if (samples.length > 1) {
          const pts: string[] = [];
          const dx = 240 / Math.max(1, samples.length - 1);
          for (let i = 0; i < samples.length; i++) {
            const clamped = Math.min(20, Math.max(0.5, samples[i]));
            const y = 42 - (clamped / 20) * 38;
            pts.push(`${(i * dx).toFixed(1)},${y.toFixed(1)}`);
          }
          this.perfSparkPath.setAttribute('points', pts.join(' '));
        }

        const flags: string[] = [];
        if (caps.sharedWorkgroupTiling) flags.push('wg-tile');
        if (caps.timestampQuery) flags.push('ts');
        if (caps.shaderF16) flags.push('f16');
        if (caps.subgroups) flags.push('sg');
        const flagStr = flags.length > 0 ? ` · ${flags.join(' ')}` : '';
        this.perfCapsEl.textContent = `${r.config.gridW}x${r.config.gridH} · J${r.config.jacobiIters} · ${r.config.particles}p${flagStr}`;

        const topPasses = Object.entries(r.gpuPassesMs)
          .sort((a, b) => b[1].p95 - a[1].p95)
          .slice(0, 3);
        if (topPasses.length > 0) {
          this.perfPassesEl.classList.remove('hidden');
          this.perfPassesEl.textContent =
            'GPU: ' + topPasses.map(([k, v]) => `${k} ${v.p95.toFixed(2)}ms`).join(' · ');
        } else {
          this.perfPassesEl.classList.add('hidden');
        }
      }
    }

    // Level-up toast fade
    if (state.mode === 'playing' && state.levelToastTimer > 0) {
      this.levelToastEl.classList.remove('hidden');
      this.levelToastEl.textContent = `LEVEL ${state.level}`;
      this.levelToastEl.style.opacity = String(Math.min(1, state.levelToastTimer * 1.4));
    } else {
      this.levelToastEl.classList.add('hidden');
    }

    if (state.mode === 'playing') {
      this.updateBlastMeter(this.p1Blast, state.p1Charge, state.p1BlastResidual);
      if (state.subMode === '2p') {
        this.updateBlastMeter(this.p2Blast, state.p2Charge, state.p2BlastResidual);
      }
    }

    // Dirty-key check so DOM only updates on discrete state transitions
    const key = [
      state.mode,
      state.subMode,
      state.level,
      state.lives,
      state.p1Score,
      state.p2Score,
      state.muted ? 1 : 0,
      state.paletteId,
      state.controlScheme,
      state.sandboxTool,
      state.emitterCount,
      Math.round(state.simConfig.vorticityStrength),
      state.simConfig.dyeDissipation.toFixed(3),
      state.deviceLostMessage ?? '',
    ].join('|');
    if (key === this.lastKey) return;
    this.lastKey = key;

    this.titleLayer.classList.toggle('hidden', state.mode !== 'title');
    this.playBar.classList.toggle('hidden', state.mode !== 'playing' && state.mode !== 'paused');
    this.blastBar.classList.toggle('hidden', state.mode !== 'playing');
    this.p2Blast.row.classList.toggle('hidden', state.subMode !== '2p');
    const p1BlastLabel = state.subMode === '2p' ? 'P1 Blast' : 'Blast';
    this.p1Blast.title.textContent = p1BlastLabel;
    this.p1Blast.meter.setAttribute('aria-label', p1BlastLabel);
    const lost = state.deviceLostMessage !== null;
    this.deviceLostModal.classList.toggle('hidden', !lost);
    this.deviceLostDetailEl.textContent = state.deviceLostMessage ?? '';
    this.pauseModal.classList.toggle('hidden', lost || state.mode !== 'paused');
    this.gameOverModal.classList.toggle('hidden', state.mode !== 'gameover');
    this.sandboxBar.classList.toggle('hidden', state.mode !== 'sandbox');

    // Update playing HUD counters
    this.levelValueEl.textContent = String(state.level);
    this.muteBtn.setAttribute('aria-label', state.muted ? 'Unmute Sound' : 'Mute Sound');
    this.muteBtn.classList.toggle('opacity-50', state.muted);

    if (state.subMode === '1p') {
      this.livesWrapEl.classList.remove('hidden');
      this.twoPlayerScoreEl.classList.add('hidden');
      this.livesWrapEl.setAttribute('aria-label', `Lives remaining: ${state.lives}`);
      this.livesWrapEl.innerHTML = '';
      for (let i = 0; i < STARTING_LIVES; i++) {
        const pip = el(
          'span',
          i < state.lives
            ? 'w-2 h-4 rounded-sm bg-white shadow-[0_0_8px_rgba(255,255,255,0.65)]'
            : 'w-2 h-4 rounded-sm border border-white/40 bg-black/60',
        );
        this.livesWrapEl.appendChild(pip);
      }
    } else {
      this.livesWrapEl.classList.add('hidden');
      this.twoPlayerScoreEl.classList.remove('hidden');
      this.twoPlayerScoreEl.textContent = `P1 ${state.p1Score} — ${state.p2Score} P2`;
    }

    // Update Pause settings controls
    if (state.mode === 'paused') {
      this.pauseMuteBtn.textContent = state.muted ? 'Sound: Off' : 'Sound: On';
      this.renderPaletteButtons(this.pausePaletteRow, state.paletteId);
      this.renderSchemeButtons(this.pauseSchemeRow, state.controlScheme);
    }

    // Update Game Over summary
    if (state.mode === 'gameover' && state.lastRunStats) {
      const st = state.lastRunStats;
      this.gameOverTitleEl.textContent =
        state.subMode === '2p'
          ? st.winner === 1
            ? 'Player 1 Wins'
            : 'Player 2 Wins'
          : 'Game Over';
      this.gameOverStatsEl.innerHTML = '';
      const tiles: Array<[string, string]> =
        state.subMode === '2p'
          ? [
              ['Score', `${st.p1Score} – ${st.p2Score}`],
              ['Longest Rally', String(st.longestRally)],
              ['Peak Speed', `${Math.round(st.peakBallSpeed * 100)}`],
              ['Mode', '2-Player'],
            ]
          : [
              ['Level Reached', String(st.levelReached)],
              ['Best Level', String(st.bestLevel)],
              ['Longest Rally', String(st.longestRally)],
              ['Peak Speed', `${Math.round(st.peakBallSpeed * 100)}`],
            ];
      for (const [label, val] of tiles) {
        const tile = el('div', 'rounded-lg bg-white/5 border border-white/10 p-3 flex flex-col gap-0.5');
        tile.appendChild(el('span', 'text-[11px] text-white/55', label));
        tile.appendChild(el('span', 'text-lg font-bold tabular-nums text-white', val));
        this.gameOverStatsEl.appendChild(tile);
      }
    }

    // Update Sandbox drawer controls
    if (state.mode === 'sandbox') {
      this.sandboxEmitterCountEl.textContent = `${state.emitterCount} ${state.emitterCount === 1 ? 'emitter' : 'emitters'}`;
      this.sandboxVortInput.value = String(Math.round(state.simConfig.vorticityStrength));
      this.sandboxVortVal.textContent = String(Math.round(state.simConfig.vorticityStrength));
      this.sandboxDecayInput.value = state.simConfig.dyeDissipation.toFixed(3);
      this.sandboxDecayVal.textContent = state.simConfig.dyeDissipation.toFixed(3);

      this.sandboxToolsRow.innerHTML = '';
      const tools: Array<[SandboxTool, string]> = [
        ['jet', 'Jet Brush'],
        ['vortex', 'Suction Vortex'],
        ['blast', 'Shockwave Tap'],
        ['emitter', 'Place Emitter'],
      ];
      for (const [toolId, label] of tools) {
        const active = state.sandboxTool === toolId;
        const btn = el(
          'button',
          `px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
            active
              ? 'bg-white text-black font-semibold'
              : 'bg-white/10 text-white/80 hover:bg-white/15'
          }`,
          label,
        );
        btn.type = 'button';
        btn.addEventListener('click', () => this.cb.onSelectSandboxTool(toolId));
        this.sandboxToolsRow.appendChild(btn);
      }

      this.renderPaletteButtons(this.sandboxPaletteRow, state.paletteId);
    }
  }

  private updateBlastMeter(
    blast: ReturnType<typeof createBlastMeter>,
    charge: number,
    residual: number,
  ): void {
    const value = charge || residual;
    if (blast.meter.value !== value) blast.meter.value = value;
    const status = charge >= SUCTION_RELEASE_THRESHOLD
      ? 'Ready'
      : charge > 0 ? 'Charging' : residual > 0 ? 'Spent' : 'Empty';
    if (blast.status.textContent !== status) {
      blast.status.textContent = status;
      blast.meter.setAttribute('aria-valuetext', status);
      blast.meter.classList.toggle('grayscale', status === 'Spent');
    }
  }

  private renderPaletteButtons(container: HTMLElement, activeId: PaletteId): void {
    container.innerHTML = '';
    ([0, 1, 2, 3] as const).forEach((id) => {
      const active = activeId === id;
      const btn = el(
        'button',
        `px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
          active
            ? 'bg-white text-black font-semibold'
            : 'bg-white/10 text-white/80 hover:bg-white/15'
        }`,
        PALETTE_NAMES[id],
      );
      btn.type = 'button';
      btn.addEventListener('click', () => this.cb.onSelectPalette(id));
      container.appendChild(btn);
    });
  }

  private renderSchemeButtons(container: HTMLElement, activeScheme: ControlScheme): void {
    container.innerHTML = '';
    const schemes: Array<[ControlScheme, string]> = [
      ['gesture', 'Fluid Gesture'],
      ['split-thumb', 'Split-Thumb'],
    ];
    for (const [id, label] of schemes) {
      const active = activeScheme === id;
      const btn = el(
        'button',
        `px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap transition-colors ${
          active
            ? 'bg-white text-black font-semibold'
            : 'bg-white/10 text-white/80 hover:bg-white/15'
        }`,
        label,
      );
      btn.type = 'button';
      btn.addEventListener('click', () => this.cb.onSelectControlScheme(id));
      container.appendChild(btn);
    }
  }
}
