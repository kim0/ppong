import {afterEach, describe, expect, it} from 'vitest';
import {InputManager} from '../../src/input/InputManager';

interface SyntheticEvent {
  type: string;
  preventDefault: () => void;
  code?: string;
  repeat?: boolean;
  pointerType?: string;
  button?: number;
  clientX?: number;
  clientY?: number;
}

type SyntheticListener = (e: SyntheticEvent) => void;

function createEventTarget() {
  const listeners = new Map<string, Set<SyntheticListener>>();

  return {
    addEventListener(type: string, fn: SyntheticListener) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: SyntheticListener) {
      listeners.get(type)?.delete(fn);
    },
    emit(type: string, event: Omit<SyntheticEvent, 'type' | 'preventDefault'>) {
      const payload: SyntheticEvent = {preventDefault: () => {}, ...event, type};
      for (const fn of listeners.get(type) ?? []) {
        fn(payload);
      }
    },
  };
}

describe('InputManager keyboard/pointer steering handoff', () => {
  const origWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const origDocument = Object.getOwnPropertyDescriptor(globalThis, 'document');

  afterEach(() => {
    if (origWindow) {
      Object.defineProperty(globalThis, 'window', origWindow);
    } else {
      delete (globalThis as {window?: Window}).window;
    }

    if (origDocument) {
      Object.defineProperty(globalThis, 'document', origDocument);
    } else {
      delete (globalThis as {document?: Document}).document;
    }
  });

  it('hands steering to keyboard on move, avoids snap-back on release, keeps mouse buttons independent, and returns steering on real pointer move', () => {
    const win = createEventTarget();
    const doc = {...createEventTarget(), hidden: false};
    const canvasTarget = createEventTarget();

    const partialCanvas: Partial<HTMLCanvasElement> = {
      // SAFETY: Synthetic event listener target handles the pointer/contextmenu events subscribed by InputManager.
      addEventListener: canvasTarget.addEventListener as HTMLCanvasElement['addEventListener'],
      // SAFETY: Synthetic event listener target handles the pointer/contextmenu removals in destroy().
      removeEventListener: canvasTarget.removeEventListener as HTMLCanvasElement['removeEventListener'],
      // SAFETY: Minimal DOMRect fields match screenToNorm() reads.
      getBoundingClientRect: (() => ({left: 0, top: 0, width: 1000, height: 500})) as HTMLCanvasElement['getBoundingClientRect'],
    };

    // SAFETY: Partial stub provides every canvas member accessed by InputManager.
    const canvas = partialCanvas as HTMLCanvasElement;

    Object.defineProperty(globalThis, 'window', {configurable: true, writable: true, value: win});
    Object.defineProperty(globalThis, 'document', {configurable: true, writable: true, value: doc});

    let subMode: '1p' | '2p' = '1p';
    const mgr = new InputManager(canvas, {
      onFirstUserGesture: () => {},
      onStartFromTitle: () => {},
      onTogglePause: () => {},
      onToggleSandbox: () => {},
      onToggleMute: () => {},
      onCyclePalette: () => {},
      onCancelSuction: () => {},
      onTogglePerf: () => {},
      onSandboxPointerDown: () => {},
      onSandboxPointerMove: () => {},
      onSandboxPointerUp: () => {},
      getMode: () => 'playing',
      getSubMode: () => subMode,
    });

    // 1. Park pointer at y = 0.2 (clientY = 100 / 500)
    win.emit('pointermove', {pointerType: 'mouse', clientX: 400, clientY: 100});
    expect(mgr.pollInputs('1p').p1.targetY).toBeCloseTo(0.2);

    // 2. Move with keyboard (KeyS)
    win.emit('keydown', {code: 'KeyS', repeat: false});
    const whileHeld = mgr.pollInputs('1p').p1;
    expect(whileHeld.moveDir).toBe(1);
    expect(whileHeld.targetY).toBeNull();

    // 3. Release keyboard without moving pointer — must NOT snap back to parked mouseY (0.2)
    win.emit('keyup', {code: 'KeyS'});
    const afterRelease = mgr.pollInputs('1p').p1;
    expect(afterRelease.moveDir).toBe(0);
    expect(afterRelease.targetY).toBeNull();

    // 4. Mouse action buttons work independently without snapping steering back
    canvasTarget.emit('pointerdown', {pointerType: 'mouse', button: 0, clientX: 400, clientY: 100});
    const withClick = mgr.pollInputs('1p').p1;
    expect(withClick.jet).toBe(1);
    expect(withClick.targetY).toBeNull();
    win.emit('pointerup', {pointerType: 'mouse', button: 0, clientX: 400, clientY: 100});

    // Duplicate pointermove at the exact same coordinates must not reclaim steering
    win.emit('pointermove', {pointerType: 'mouse', clientX: 400, clientY: 100});
    expect(mgr.pollInputs('1p').p1.targetY).toBeNull();

    // 5. Real pointer movement regains steering control
    win.emit('pointermove', {pointerType: 'mouse', clientX: 405, clientY: 375});
    expect(mgr.pollInputs('1p').p1.targetY).toBeCloseTo(0.75);

    // 6. Verify same handoff for P2 in 2P mode
    subMode = '2p';
    win.emit('keydown', {code: 'ArrowDown', repeat: false});
    expect(mgr.pollInputs('2p').p2?.moveDir).toBe(1);
    expect(mgr.pollInputs('2p').p2?.targetY).toBeNull();
    win.emit('keyup', {code: 'ArrowDown'});
    expect(mgr.pollInputs('2p').p2?.targetY).toBeNull();
    win.emit('pointermove', {pointerType: 'mouse', clientX: 410, clientY: 250});
    expect(mgr.pollInputs('2p').p2?.targetY).toBeCloseTo(0.5);

    mgr.destroy();
  });
});
