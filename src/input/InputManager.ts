import type {ControlScheme, GameMode, PlayerInputState, PlaySubMode} from '../types';

export interface InputCallbacks {
  onFirstUserGesture: () => void;
  onStartFromTitle: () => void;
  onTogglePause: () => void;
  onToggleSandbox: () => void;
  onToggleMute: () => void;
  onCyclePalette: () => void;
  onTogglePerf: () => void;
  onSandboxPointerDown: (x: number, y: number) => void;
  onSandboxPointerMove: (x: number, y: number) => void;
  onSandboxPointerUp: (x: number, y: number) => void;
  getMode: () => GameMode;
  getSubMode: () => PlaySubMode;
}

interface TouchTrack {
  id: number;
  side: 1 | 2;
  anchorX: number;
  currentX: number;
  currentY: number;
  maxSuction: number;
  prevDx: number;
}

interface DebugInputOverride {
  y?: number;
  jet?: number;
  suction?: number;
  blast?: boolean;
}

function emptyInput(): PlayerInputState {
  return {
    targetY: null,
    moveDir: 0,
    jet: 0,
    suction: 0,
    blastTriggered: false,
  };
}

export class InputManager {
  private canvas: HTMLCanvasElement;
  private cb: InputCallbacks;
  private rect: DOMRect;
  private resizeObserver: ResizeObserver | null = null;

  private scheme: ControlScheme = 'gesture';
  private keys = new Set<string>();

  // Mouse state
  private mouseY: number | null = null;
  private mouseLeft = false;
  private mouseRight = false;

  // Touch state (multi-touch ready)
  private touches = new Map<number, TouchTrack>();
  private lastTapTimeP1 = 0;
  private lastTapTimeP2 = 0;
  private pendingBlastP1 = false;
  private pendingBlastP2 = false;

  // Split-thumb buttons (when split-thumb scheme enabled)
  private splitJetHeld = false;
  private splitSuctionHeld = false;

  // Debug bridge overrides
  private debugP1: DebugInputOverride | null = null;
  private debugP2: DebugInputOverride | null = null;

  private boundKeyDown: (e: KeyboardEvent) => void;
  private boundKeyUp: (e: KeyboardEvent) => void;
  private boundBlur: () => void;
  private boundVisChange: () => void;
  private boundPointerDown: (e: PointerEvent) => void;
  private boundPointerMove: (e: PointerEvent) => void;
  private boundPointerUp: (e: PointerEvent) => void;
  private boundContextMenu: (e: MouseEvent) => void;

  constructor(canvas: HTMLCanvasElement, callbacks: InputCallbacks) {
    this.canvas = canvas;
    this.cb = callbacks;
    this.rect = canvas.getBoundingClientRect();

    this.boundKeyDown = (e) => this.onKeyDown(e);
    this.boundKeyUp = (e) => this.onKeyUp(e);
    this.boundBlur = () => this.clearHeld();
    this.boundVisChange = () => {
      if (document.hidden) this.clearHeld();
    };
    this.boundPointerDown = (e) => this.onPointerDown(e);
    this.boundPointerMove = (e) => this.onPointerMove(e);
    this.boundPointerUp = (e) => this.onPointerUp(e);
    this.boundContextMenu = (e) => e.preventDefault();

    window.addEventListener('keydown', this.boundKeyDown);
    window.addEventListener('keyup', this.boundKeyUp);
    window.addEventListener('blur', this.boundBlur);
    document.addEventListener('visibilitychange', this.boundVisChange);

    canvas.addEventListener('pointerdown', this.boundPointerDown);
    window.addEventListener('pointermove', this.boundPointerMove);
    window.addEventListener('pointerup', this.boundPointerUp);
    window.addEventListener('pointercancel', this.boundPointerUp);
    canvas.addEventListener('contextmenu', this.boundContextMenu);

    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => {
        this.rect = this.canvas.getBoundingClientRect();
      });
      this.resizeObserver.observe(canvas);
    }
  }

  setControlScheme(scheme: ControlScheme): void {
    this.scheme = scheme;
    this.splitJetHeld = false;
    this.splitSuctionHeld = false;
  }

  getControlScheme(): ControlScheme {
    return this.scheme;
  }

  setSplitZoneState(zone: 'jet' | 'suction', active: boolean): void {
    this.cb.onFirstUserGesture();
    if (zone === 'jet') {
      this.splitJetHeld = active;
    } else {
      if (this.splitSuctionHeld && !active) {
        this.pendingBlastP1 = true;
      }
      this.splitSuctionHeld = active;
    }
  }

  setDebugInput(player: 1 | 2, input: DebugInputOverride | null): void {
    if (player === 1) {
      this.debugP1 = input ? {...input} : null;
    } else {
      this.debugP2 = input ? {...input} : null;
    }
  }

  clearHeld(): void {
    this.keys.clear();
    this.mouseLeft = false;
    this.mouseRight = false;
    this.touches.clear();
    this.splitJetHeld = false;
    this.splitSuctionHeld = false;
    this.pendingBlastP1 = false;
    this.pendingBlastP2 = false;
  }

  resetForReplay(): void {
    this.clearHeld();
    this.mouseY = null;
    this.lastTapTimeP1 = -Infinity;
    this.lastTapTimeP2 = -Infinity;
    this.debugP1 = null;
    this.debugP2 = null;
  }

  private screenToNorm(clientX: number, clientY: number): {x: number; y: number} {
    const r = this.rect.width > 0 ? this.rect : this.canvas.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - r.left) / Math.max(1, r.width)));
    const y = Math.max(0, Math.min(1, (clientY - r.top) / Math.max(1, r.height)));
    return {x, y};
  }

  private onKeyDown(e: KeyboardEvent): void {
    this.cb.onFirstUserGesture();

    if (e.code === 'F1') {
      e.preventDefault();
      this.cb.onToggleSandbox();
      return;
    }

    const mode = this.cb.getMode();
    if (mode === 'title' && (e.code === 'Enter' || e.code === 'Space')) {
      e.preventDefault();
      this.cb.onStartFromTitle();
      return;
    }

    if (e.code === 'Escape' || (e.code === 'Space' && (mode === 'playing' || mode === 'paused'))) {
      e.preventDefault();
      this.cb.onTogglePause();
      return;
    }

    if (e.code === 'KeyM') {
      this.cb.onToggleMute();
      return;
    }
    if (e.code === 'KeyC') {
      this.cb.onCyclePalette();
      return;
    }
    if (e.code === 'KeyP') {
      this.cb.onTogglePerf();
      return;
    }

    if (
      e.code === 'ArrowUp' ||
      e.code === 'ArrowDown' ||
      e.code === 'ArrowLeft' ||
      e.code === 'ArrowRight'
    ) {
      e.preventDefault();
    }

    if (e.code === 'ShiftLeft' || e.code === 'KeyQ') {
      this.pendingBlastP1 = true;
    }
    if (e.code === 'ShiftRight' || e.code === 'Slash') {
      this.pendingBlastP2 = true;
    }

    this.keys.add(e.code);
  }

  private onKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  private onPointerDown(e: PointerEvent): void {
    this.cb.onFirstUserGesture();
    this.rect = this.canvas.getBoundingClientRect();
    const norm = this.screenToNorm(e.clientX, e.clientY);
    const mode = this.cb.getMode();

    if (mode === 'sandbox') {
      this.canvas.setPointerCapture?.(e.pointerId);
      this.cb.onSandboxPointerDown(norm.x, norm.y);
      return;
    }

    if (e.pointerType === 'mouse') {
      this.mouseY = norm.y;
      if (e.button === 0) this.mouseLeft = true;
      if (e.button === 2) this.mouseRight = true;
      return;
    }

    // Touch / Pen gesture recognizer
    const subMode = this.cb.getSubMode();
    const side: 1 | 2 = subMode === '2p' && norm.x >= 0.5 ? 2 : 1;

    // Quick double-tap -> instant medium shockwave blast
    const now = performance.now();
    if (side === 1) {
      if (now - this.lastTapTimeP1 < 270) {
        this.pendingBlastP1 = true;
      }
      this.lastTapTimeP1 = now;
    } else {
      if (now - this.lastTapTimeP2 < 270) {
        this.pendingBlastP2 = true;
      }
      this.lastTapTimeP2 = now;
    }

    this.touches.set(e.pointerId, {
      id: e.pointerId,
      side,
      anchorX: e.clientX,
      currentX: e.clientX,
      currentY: norm.y,
      maxSuction: 0,
      prevDx: 0,
    });
  }

  private onPointerMove(e: PointerEvent): void {
    const norm = this.screenToNorm(e.clientX, e.clientY);
    const mode = this.cb.getMode();

    if (mode === 'sandbox') {
      this.cb.onSandboxPointerMove(norm.x, norm.y);
      return;
    }

    if (e.pointerType === 'mouse') {
      this.mouseY = norm.y;
      return;
    }

    const track = this.touches.get(e.pointerId);
    if (!track) return;
    const dx = e.clientX - track.anchorX;
    // Detect snap-right (P1) or snap-left (P2) while charged to trigger shockwave
    const facing = track.side === 1 ? 1 : -1;
    const snapDelta = (dx - track.prevDx) * facing;
    if (track.maxSuction > 0.25 && snapDelta > 26) {
      if (track.side === 1) this.pendingBlastP1 = true;
      else this.pendingBlastP2 = true;
      track.maxSuction = 0;
    }
    track.prevDx = dx;
    track.currentX = e.clientX;
    track.currentY = norm.y;
  }

  private onPointerUp(e: PointerEvent): void {
    const norm = this.screenToNorm(e.clientX, e.clientY);
    if (this.cb.getMode() === 'sandbox') {
      this.cb.onSandboxPointerUp(norm.x, norm.y);
    }

    if (e.pointerType === 'mouse') {
      if (e.button === 0) this.mouseLeft = false;
      if (e.button === 2) this.mouseRight = false;
      return;
    }

    this.touches.delete(e.pointerId);
  }

  pollInputs(subMode: PlaySubMode): {p1: PlayerInputState; p2: PlayerInputState | null} {
    const p1 = emptyInput();
    const p2 = subMode === '2p' ? emptyInput() : null;

    // 1. Keyboard controls
    if (this.keys.has('KeyW') || (subMode === '1p' && this.keys.has('ArrowUp'))) {
      p1.moveDir -= 1;
    }
    if (this.keys.has('KeyS') || (subMode === '1p' && this.keys.has('ArrowDown'))) {
      p1.moveDir += 1;
    }
    if (this.keys.has('KeyD') || (subMode === '1p' && this.keys.has('ArrowRight'))) {
      p1.jet = 1;
    }
    if (this.keys.has('KeyA') || (subMode === '1p' && this.keys.has('ArrowLeft'))) {
      p1.suction = 1;
    }

    if (p2) {
      if (this.keys.has('ArrowUp')) p2.moveDir -= 1;
      if (this.keys.has('ArrowDown')) p2.moveDir += 1;
      if (this.keys.has('ArrowLeft')) p2.jet = 1;
      if (this.keys.has('ArrowRight')) p2.suction = 1;
    }

    // 2. Desktop Mouse controls (drives P1 in 1P, or P2 in 2P)
    if (this.mouseY !== null && this.touches.size === 0) {
      if (subMode === '1p') {
        if (p1.moveDir === 0) p1.targetY = this.mouseY;
        if (this.mouseLeft) p1.jet = 1;
        if (this.mouseRight) p1.suction = 1;
      } else if (p2) {
        if (p2.moveDir === 0) p2.targetY = this.mouseY;
        if (this.mouseLeft) p2.jet = 1;
        if (this.mouseRight) p2.suction = 1;
      }
    }

    // 3. Touch controls
    for (const track of this.touches.values()) {
      const target = track.side === 1 ? p1 : p2;
      if (!target) continue;
      target.targetY = track.currentY;

      if (this.scheme === 'gesture' || subMode === '2p') {
        const facing = track.side === 1 ? 1 : -1;
        const pushPx = (track.currentX - track.anchorX) * facing;
        if (pushPx > 24) {
          target.jet = Math.max(target.jet, Math.min(1, (pushPx - 24) / 72));
        } else if (pushPx < -24) {
          const suc = Math.min(1, (-pushPx - 24) / 72);
          target.suction = Math.max(target.suction, suc);
          track.maxSuction = Math.max(track.maxSuction, suc);
        }
      }
    }

    // 4. Split-Thumb mobile zones (1P only)
    if (subMode === '1p' && this.scheme === 'split-thumb') {
      if (this.splitJetHeld) p1.jet = 1;
      if (this.splitSuctionHeld) p1.suction = 1;
    }

    // 5. Edge-triggered blasts
    if (this.pendingBlastP1) {
      p1.blastTriggered = true;
      this.pendingBlastP1 = false;
    }
    if (p2 && this.pendingBlastP2) {
      p2.blastTriggered = true;
      this.pendingBlastP2 = false;
    }

    // 6. Debug overrides take priority for deterministic verification
    if (this.debugP1) {
      if (this.debugP1.y !== undefined) p1.targetY = this.debugP1.y;
      if (this.debugP1.jet !== undefined) p1.jet = this.debugP1.jet;
      if (this.debugP1.suction !== undefined) p1.suction = this.debugP1.suction;
      if (this.debugP1.blast) {
        p1.blastTriggered = true;
        this.debugP1.blast = false;
      }
    }
    if (p2 && this.debugP2) {
      if (this.debugP2.y !== undefined) p2.targetY = this.debugP2.y;
      if (this.debugP2.jet !== undefined) p2.jet = this.debugP2.jet;
      if (this.debugP2.suction !== undefined) p2.suction = this.debugP2.suction;
      if (this.debugP2.blast) {
        p2.blastTriggered = true;
        this.debugP2.blast = false;
      }
    }

    return {p1, p2};
  }

  destroy(): void {
    window.removeEventListener('keydown', this.boundKeyDown);
    window.removeEventListener('keyup', this.boundKeyUp);
    window.removeEventListener('blur', this.boundBlur);
    document.removeEventListener('visibilitychange', this.boundVisChange);
    this.canvas.removeEventListener('pointerdown', this.boundPointerDown);
    window.removeEventListener('pointermove', this.boundPointerMove);
    window.removeEventListener('pointerup', this.boundPointerUp);
    window.removeEventListener('pointercancel', this.boundPointerUp);
    this.canvas.removeEventListener('contextmenu', this.boundContextMenu);
    this.resizeObserver?.disconnect();
  }
}
