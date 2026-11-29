import {MAX_EMITTERS} from '../types';
import type {Emitter, SandboxTool, Vec2} from '../types';

export interface SandboxPointerState {
  active: boolean;
  pos: Vec2;
  delta: Vec2;
  mode: 0 | 1 | 2 | 3;
}

export class SandboxTools {
  private tool: SandboxTool = 'jet';
  private emitters: Emitter[] = [];
  private pointerActive = false;
  private pointerPos: Vec2 = {x: 0.5, y: 0.5};
  private prevPointerPos: Vec2 = {x: 0.5, y: 0.5};
  private pointerDelta: Vec2 = {x: 0, y: 0};
  private pendingTapBlast = false;
  private emitterDragStart: Vec2 | null = null;

  getTool(): SandboxTool {
    return this.tool;
  }

  setTool(tool: SandboxTool): void {
    this.tool = tool;
    this.emitterDragStart = null;
  }

  getEmitters(): readonly Emitter[] {
    return this.emitters;
  }

  clearEmitters(): void {
    this.emitters = [];
  }

  addEmitter(pos: Vec2, dir: Vec2, mode: 1 | 2 | 3 = 1, strength = 6.0): void {
    if (this.emitters.length >= MAX_EMITTERS) {
      this.emitters.shift();
    }
    const len = Math.hypot(dir.x, dir.y);
    const nx = len > 0.001 ? dir.x / len : 1;
    const ny = len > 0.001 ? dir.y / len : 0;
    this.emitters.push({
      pos: {x: pos.x, y: pos.y},
      dir: {x: nx, y: ny},
      mode,
      strength,
      hueOffset: (this.emitters.length * 0.19) % 1,
      active: true,
    });
  }

  onPointerDown(x: number, y: number): void {
    this.pointerActive = true;
    this.pointerPos = {x, y};
    this.prevPointerPos = {x, y};
    this.pointerDelta = {x: 0, y: 0};

    if (this.tool === 'blast') {
      this.pendingTapBlast = true;
    } else if (this.tool === 'emitter') {
      this.emitterDragStart = {x, y};
    }
  }

  onPointerMove(x: number, y: number): void {
    this.prevPointerPos = {...this.pointerPos};
    this.pointerPos = {x, y};
    if (this.pointerActive) {
      this.pointerDelta = {
        x: this.pointerPos.x - this.prevPointerPos.x,
        y: this.pointerPos.y - this.prevPointerPos.y,
      };
    }
  }

  onPointerUp(x: number, y: number): void {
    if (this.tool === 'emitter' && this.emitterDragStart) {
      const dx = x - this.emitterDragStart.x;
      const dy = y - this.emitterDragStart.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 0.015) {
        this.addEmitter(this.emitterDragStart, {x: dx, y: dy}, 1, 6.2);
      } else {
        // Click without drag places a swirling vortex emitter
        this.addEmitter(this.emitterDragStart, {x: 1, y: 0}, 2, 5.8);
      }
      this.emitterDragStart = null;
    }
    this.pointerActive = false;
    this.pointerDelta = {x: 0, y: 0};
  }

  consumePointerState(): SandboxPointerState {
    if (this.pendingTapBlast) {
      this.pendingTapBlast = false;
      return {
        active: true,
        pos: {...this.pointerPos},
        delta: {x: 0, y: 0},
        mode: 3,
      };
    }

    if (!this.pointerActive) {
      return {
        active: false,
        pos: {...this.pointerPos},
        delta: {x: 0, y: 0},
        mode: 0,
      };
    }

    const mode: 0 | 1 | 2 | 3 =
      this.tool === 'jet' ? 1 : this.tool === 'vortex' ? 2 : 0;
    const out: SandboxPointerState = {
      active: true,
      pos: {...this.pointerPos},
      delta: {...this.pointerDelta},
      mode,
    };
    this.pointerDelta = {x: this.pointerDelta.x * 0.5, y: this.pointerDelta.y * 0.5};
    return out;
  }

  seedShowcaseEmitters(): void {
    this.emitters = [
      {pos: {x: 0.16, y: 0.32}, dir: {x: 0.94, y: 0.34}, mode: 1, strength: 5.5, hueOffset: 0.0, active: true},
      {pos: {x: 0.84, y: 0.68}, dir: {x: -0.94, y: -0.34}, mode: 1, strength: 5.5, hueOffset: 0.5, active: true},
    ];
  }
}
