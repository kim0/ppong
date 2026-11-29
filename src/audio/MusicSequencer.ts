import {SANDBOX_BPM, musicBpmForLevel, pitchMultiplierForLevel, semitoneShiftForLevel} from '../config';

// 8-bar heroic progression in A Minor: Am -> F -> C -> G -> Am -> F -> Dm -> E7
// MIDI notes (A2 = 45, F2 = 41, C3 = 48, G2 = 43, D3 = 50, E2 = 40)
const CHORD_ROOTS = [45, 41, 48, 43, 45, 41, 50, 40] as const;

// Arpeggio intervals in semitones above root
const CHORD_ARPS: readonly (readonly number[])[] = [
  [0, 12, 15, 19], // Am
  [0, 12, 16, 19], // F
  [0, 12, 16, 19], // C
  [0, 12, 16, 19], // G
  [0, 12, 15, 19], // Am
  [0, 12, 16, 19], // F
  [0, 12, 15, 19], // Dm
  [0, 12, 16, 22], // E7
];

// Anthemic 8-bar melody (16th-step offsets within 128-step loop; null = rest)
const LEAD_PATTERN: ReadonlyArray<{step: number; midi: number; durSteps: number}> = [
  {step: 0, midi: 69, durSteps: 6},
  {step: 6, midi: 72, durSteps: 4},
  {step: 10, midi: 76, durSteps: 6},
  {step: 16, midi: 77, durSteps: 6},
  {step: 22, midi: 76, durSteps: 4},
  {step: 26, midi: 72, durSteps: 6},
  {step: 32, midi: 79, durSteps: 8},
  {step: 40, midi: 76, durSteps: 4},
  {step: 44, midi: 74, durSteps: 4},
  {step: 48, midi: 74, durSteps: 6},
  {step: 54, midi: 71, durSteps: 4},
  {step: 58, midi: 67, durSteps: 6},
  {step: 64, midi: 69, durSteps: 6},
  {step: 70, midi: 72, durSteps: 4},
  {step: 74, midi: 76, durSteps: 6},
  {step: 80, midi: 81, durSteps: 6},
  {step: 86, midi: 79, durSteps: 4},
  {step: 90, midi: 77, durSteps: 6},
  {step: 96, midi: 74, durSteps: 6},
  {step: 102, midi: 77, durSteps: 4},
  {step: 106, midi: 76, durSteps: 6},
  {step: 112, midi: 76, durSteps: 6},
  {step: 118, midi: 75, durSteps: 4},
  {step: 122, midi: 71, durSteps: 6},
];

const LEAD_MAP = new Map(LEAD_PATTERN.map((n) => [n.step, n]));

export function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

export function transposedFreq(midi: number, level: number): number {
  return midiToFreq(midi) * pitchMultiplierForLevel(level);
}

export function createNoiseBuffer(ctx: BaseAudioContext, seconds = 1.0): AudioBuffer {
  const len = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
  const ch = buffer.getChannelData(0);
  // Deterministic PRNG noise for reproducible offline audio tests
  let seed = 0x51a5a00d;
  for (let i = 0; i < len; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    ch[i] = (seed / 4294967296) * 2 - 1;
  }
  return buffer;
}

export class MusicSequencer {
  private ctx: BaseAudioContext;
  private musicOut: AudioNode;
  private delaySend: AudioNode;
  private noiseBuffer: AudioBuffer;

  private timerId: number | null = null;
  private running = false;
  private nextStepTime = 0;
  private currentStep = 0;

  private level = 1;
  private sandboxMode = false;
  private kineticEnergy = 0;

  constructor(ctx: BaseAudioContext, musicOut: AudioNode, delaySend: AudioNode) {
    this.ctx = ctx;
    this.musicOut = musicOut;
    this.delaySend = delaySend;
    this.noiseBuffer = createNoiseBuffer(ctx, 1.0);
  }

  getBpm(): number {
    return this.sandboxMode ? SANDBOX_BPM : musicBpmForLevel(this.level);
  }

  getSemitoneShift(): number {
    return semitoneShiftForLevel(this.level);
  }

  setLevel(level: number): void {
    this.level = Math.max(1, Math.floor(level));
  }

  setSandboxMode(enabled: boolean): void {
    this.sandboxMode = enabled;
  }

  setKineticEnergy(energy: number): void {
    if (Number.isFinite(energy)) {
      this.kineticEnergy = Math.max(0, Math.min(4, energy));
    }
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.nextStepTime = this.ctx.currentTime + 0.05;
    if (typeof window !== 'undefined') {
      this.timerId = window.setInterval(() => this.schedulerTick(), 25);
    }
  }

  stop(): void {
    this.running = false;
    if (this.timerId !== null && typeof window !== 'undefined') {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  private schedulerTick(): void {
    if (!this.running) return;
    const lookaheadSec = 0.1;
    while (this.nextStepTime < this.ctx.currentTime + lookaheadSec) {
      this.scheduleStep(this.currentStep, this.nextStepTime);
      const stepDur = 60 / this.getBpm() / 4;
      this.nextStepTime += stepDur;
      this.currentStep = (this.currentStep + 1) % 128;
    }
  }

  /**
   * Schedules an entire duration directly on an OfflineAudioContext for deterministic audio verification.
   */
  scheduleOfflineSpan(durationSec: number): void {
    let t = 0.02;
    let step = 0;
    const stepDur = 60 / this.getBpm() / 4;
    while (t < durationSec) {
      this.scheduleStep(step % 128, t);
      t += stepDur;
      step++;
    }
  }

  scheduleStep(step: number, time: number): void {
    const bar = Math.floor(step / 16) % 8;
    const sub = step % 16;
    const root = CHORD_ROOTS[bar];
    const arp = CHORD_ARPS[bar];
    const stepDur = 60 / this.getBpm() / 4;
    const energyNorm = Math.min(1, this.kineticEnergy * 0.45);
    const arpCutoff = 1200 + energyNorm * 3000;

    if (this.sandboxMode) {
      // Dreamy ambient pad on bar downbeat + sparse delay arpeggio
      if (sub === 0) {
        this.triggerAmbientPad(root + 12, time, stepDur * 16);
      }
      if (sub % 4 === 0 || sub === 10) {
        const note = root + arp[(sub + bar) % arp.length] + 12;
        this.triggerArp(note, time, stepDur * 1.9, arpCutoff * 0.75, 0.08);
      }
      return;
    }

    // 1. Driving Bass (octave-jumping 16th pattern)
    const bassOctave = sub % 2 === 1 ? 12 : 0;
    if (sub % 2 === 0 || sub === 7 || sub === 15) {
      this.triggerBass(root + bassOctave, time, stepDur * 0.85);
    }

    // 2. Shimmer Arpeggio (routed to delay bus)
    const arpNote = root + arp[sub % arp.length] + 12;
    this.triggerArp(arpNote, time, stepDur * 0.78, arpCutoff, 0.075);

    // 3. Heroic Lead
    const lead = LEAD_MAP.get(step);
    if (lead) {
      this.triggerLead(lead.midi, time, stepDur * lead.durSteps * 0.92);
    }

    // 4. Synth Drums
    if (sub % 4 === 0) {
      this.triggerKick(time);
    }
    if (sub === 4 || sub === 12) {
      this.triggerSnare(time);
    }
    if (sub % 2 === 1) {
      this.triggerHat(time, sub % 4 === 3 ? 0.065 : 0.04);
    }
  }

  private triggerBass(midi: number, time: number, dur: number): void {
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(transposedFreq(midi, this.level), time);

    filter.type = 'lowpass';
    filter.Q.setValueAtTime(4.5, time);
    filter.frequency.setValueAtTime(1100, time);
    filter.frequency.exponentialRampToValueAtTime(160, time + Math.min(0.14, dur));

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(0.18, time + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicOut);

    osc.start(time);
    osc.stop(time + dur + 0.02);
  }

  private triggerArp(
    midi: number,
    time: number,
    dur: number,
    cutoffHz: number,
    peakGain: number,
  ): void {
    const freq = transposedFreq(midi, this.level);
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(cutoffHz, time);
    filter.Q.setValueAtTime(2.0, time);

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(peakGain, time + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    for (const detune of [-6, 6]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.setValueAtTime(freq, time);
      osc.detune.setValueAtTime(detune, time);
      osc.connect(filter);
      osc.start(time);
      osc.stop(time + dur + 0.02);
    }

    filter.connect(gain);
    gain.connect(this.musicOut);
    gain.connect(this.delaySend);
  }

  private triggerLead(midi: number, time: number, dur: number): void {
    const freq = transposedFreq(midi, this.level);
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(3200, time);
    filter.Q.setValueAtTime(1.2, time);

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(0.095, time + 0.025);
    gain.gain.setValueAtTime(0.085, time + Math.max(0.03, dur - 0.05));
    gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    // 3-voice detuned supersaw
    for (const detune of [-11, 0, 11]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, time);
      osc.detune.setValueAtTime(detune, time);
      osc.connect(filter);
      osc.start(time);
      osc.stop(time + dur + 0.03);
    }

    // Upper shimmer harmonic once semitone shift wraps >= 12
    if (this.getSemitoneShift() >= 12) {
      const shimmer = this.ctx.createOscillator();
      const sGain = this.ctx.createGain();
      shimmer.type = 'triangle';
      shimmer.frequency.setValueAtTime(freq * 2, time);
      sGain.gain.setValueAtTime(0.32, time);
      shimmer.connect(sGain);
      sGain.connect(filter);
      shimmer.start(time);
      shimmer.stop(time + dur + 0.03);
    }

    filter.connect(gain);
    gain.connect(this.musicOut);
    gain.connect(this.delaySend);
  }

  private triggerAmbientPad(midi: number, time: number, dur: number): void {
    const freq = transposedFreq(midi, this.level);
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(950, time);

    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.linearRampToValueAtTime(0.075, time + 0.45);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + dur);

    for (const mult of [1, 1.5]) {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq * mult, time);
      osc.connect(filter);
      osc.start(time);
      osc.stop(time + dur + 0.05);
    }

    filter.connect(gain);
    gain.connect(this.musicOut);
    gain.connect(this.delaySend);
  }

  private triggerKick(time: number): void {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.11);

    gain.gain.setValueAtTime(0.28, time);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.19);

    osc.connect(gain);
    gain.connect(this.musicOut);
    osc.start(time);
    osc.stop(time + 0.21);
  }

  private triggerSnare(time: number): void {
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1750, time);
    bp.Q.setValueAtTime(0.9, time);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.11, time);
    nGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.13);

    noise.connect(bp);
    bp.connect(nGain);
    nGain.connect(this.musicOut);
    noise.start(time);
    noise.stop(time + 0.14);

    const body = this.ctx.createOscillator();
    const bGain = this.ctx.createGain();
    body.type = 'triangle';
    body.frequency.setValueAtTime(210, time);
    body.frequency.exponentialRampToValueAtTime(120, time + 0.07);
    bGain.gain.setValueAtTime(0.11, time);
    bGain.gain.exponentialRampToValueAtTime(0.0001, time + 0.09);

    body.connect(bGain);
    bGain.connect(this.musicOut);
    body.start(time);
    body.stop(time + 0.1);
  }

  private triggerHat(time: number, peak: number): void {
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.setValueAtTime(6800, time);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(peak, time);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.045);

    noise.connect(hp);
    hp.connect(gain);
    gain.connect(this.musicOut);
    noise.start(time);
    noise.stop(time + 0.05);
  }
}
