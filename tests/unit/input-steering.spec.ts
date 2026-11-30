import {afterEach, describe, expect, it} from 'vitest';
import {InputManager} from '../../src/input/InputManager';

type Listener = (e: unknown) => void;

function createEventTarget() {
  const listeners = new Map<string, Set<Listener>>();
  return {
    addEventListener(type: string, fn: Listener) {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: Listener) {
      listeners.get(type)?.delete(fn);
    },
    emit(type: string, event: Record<string, unknown>) {
      const payload = {preventDefault: () => {}, ...event, type};
      for (const fn of listeners.get(type) ?? []) {
        fn(payload);
      }
    },
  };
}

describe('InputManager keyboard/pointer steering handoff', () => {
  const origWindow = globalThis.window;
  const origDocument = globalThis.document;

  afterEach(() => {
    if (origWindow === undefined) delete (globalThis as {window?: unknown}).window;
    else globalThis.window = origWindow;
    if (origDocument === undefined) delete (globalThis as {document?: unknown}).document;
    else globalThis.document = origDocument;
  });

  it('hands steering to keyboard on move, avoids snap-back on release, keeps mouse buttons independent, and returns steering on real pointer move', () => {
    const win = createEventTarget();
    const doc = {...createEventTarget(), hidden: false};
    const canvasTarget = createEventTarget();
    const canvas = {
      ...canvasTarget,
      getBoundingClientRect: () => ({left: 0, top: 0, width: 1000, height: 500}),
    } as unknown as HTMLCanvasElement;

    (globalThis as {window?: unknown}).window = win;
    (globalThis as {document?: unknown}).document = doc;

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
