import {createNoiseBuffer, transposedFreq} from './MusicSequencer';

export class SfxSynth {
  private ctx: BaseAudioContext;
  private sfxOut: AudioNode;
  private delaySend: AudioNode;
  private noiseBuffer: AudioBuffer;

  // Continuous loop nodes (created lazily on real AudioContext)
  private jetGain: GainNode | null = null;
  private jetFilter: BiquadFilterNode | null = null;
  private jetActive = false;

  private suctionGain: GainNode | null = null;
  private suctionOscA: OscillatorNode | null = null;
  private suctionOscB: OscillatorNode | null = null;
  private suctionActive = false;

  constructor(ctx: BaseAudioContext, sfxOut: AudioNode, delaySend: AudioNode) {
    this.ctx = ctx;
    this.sfxOut = sfxOut;
    this.delaySend = delaySend;
    this.noiseBuffer = createNoiseBuffer(ctx, 1.5);
  }

  getActiveLoops(): {jet: boolean; suction: boolean} {
    return {jet: this.jetActive, suction: this.suctionActive};
  }

  private ensureContinuousLoops(): void {
    if (this.jetGain) return;
    const now = this.ctx.currentTime;

    // 1. Plasma Jet continuous loop
    const jetNoise = this.ctx.createBufferSource();
    jetNoise.buffer = this.noiseBuffer;
    jetNoise.loop = true;

    const jetBp = this.ctx.createBiquadFilter();
    jetBp.type = 'bandpass';
    jetBp.frequency.setValueAtTime(1350, now);
    jetBp.Q.setValueAtTime(1.4, now);

    const jetLfo = this.ctx.createOscillator();
    const jetLfoGain = this.ctx.createGain();
    jetLfo.frequency.setValueAtTime(5.5, now);
    jetLfoGain.gain.setValueAtTime(420, now);
    jetLfo.connect(jetLfoGain);
    jetLfoGain.connect(jetBp.frequency);

    const jetHum = this.ctx.createOscillator();
    jetHum.type = 'sawtooth';
    jetHum.frequency.setValueAtTime(130, now);
    const jetHumGain = this.ctx.createGain();
    jetHumGain.gain.setValueAtTime(0.18, now);

    const jetMaster = this.ctx.createGain();
    jetMaster.gain.setValueAtTime(0.0001, now);

    jetNoise.connect(jetBp);
    jetBp.connect(jetMaster);
    jetHum.connect(jetHumGain);
    jetHumGain.connect(jetMaster);
    jetMaster.connect(this.sfxOut);

    jetNoise.start(now);
    jetLfo.start(now);
    jetHum.start(now);

    this.jetGain = jetMaster;
    this.jetFilter = jetBp;

    // 2. Vacuum Suction continuous loop
    const sucNoise = this.ctx.createBufferSource();
    sucNoise.buffer = this.noiseBuffer;
    sucNoise.loop = true;
    const sucLp = this.ctx.createBiquadFilter();
    sucLp.type = 'lowpass';
    sucLp.frequency.setValueAtTime(640, now);
    sucLp.Q.setValueAtTime(3.2, now);

    const oscA = this.ctx.createOscillator();
    const oscB = this.ctx.createOscillator();
    oscA.type = 'sine';
    oscB.type = 'sine';
    oscA.frequency.setValueAtTime(120, now);
    oscB.frequency.setValueAtTime(124, now);

    const oscMix = this.ctx.createGain();
    oscMix.gain.setValueAtTime(0.35, now);

    const sucMaster = this.ctx.createGain();
    sucMaster.gain.setValueAtTime(0.0001, now);

    sucNoise.connect(sucLp);
    sucLp.connect(sucMaster);
    oscA.connect(oscMix);
    oscB.connect(oscMix);
    oscMix.connect(sucMaster);
    sucMaster.connect(this.sfxOut);

    sucNoise.start(now);
    oscA.start(now);
    oscB.start(now);

    this.suctionGain = sucMaster;
    this.suctionOscA = oscA;
    this.suctionOscB = oscB;
  }

  updateContinuousLoops(jetIntensity: number, suctionIntensity: number, suctionCharge: number): void {
    const j = Math.max(0, Math.min(1, jetIntensity));
    const s = Math.max(0, Math.min(1, suctionIntensity));
    this.jetActive = j > 0.05;
    this.suctionActive = s > 0.05;

    if (!this.jetGain && (this.jetActive || this.suctionActive)) {
      this.ensureContinuousLoops();
    }
    if (!this.jetGain || !this.suctionGain || !this.suctionOscA || !this.suctionOscB) return;

    const now = this.ctx.currentTime;
    this.jetGain.gain.setTargetAtTime(this.jetActive ? 0.14 * j : 0.0001, now, 0.04);
    if (this.jetFilter && this.jetActive) {
      this.jetFilter.frequency.setTargetAtTime(1000 + j * 1100, now, 0.05);
    }

    this.suctionGain.gain.setTargetAtTime(this.suctionActive ? 0.15 * s : 0.0001, now, 0.04);
    const freq = 120 + Math.max(0, Math.min(1, suctionCharge)) * 300;
    this.suctionOscA.frequency.setTargetAtTime(freq, now, 0.04);
    this.suctionOscB.frequency.setTargetAtTime(freq * 1.03, now, 0.04);
  }

  silenceLoops(): void {
    this.updateContinuousLoops(0, 0, 0);
  }

  playPaddleHit(speed: number): void {
    const now = this.ctx.currentTime;
    const norm = Math.max(0, Math.min(1, (speed - 0.3) / 1.5));

    const tri = this.ctx.createOscillator();
    const sine = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    tri.type = 'triangle';
    sine.type = 'sine';
    const startHz = 280 + norm * 80;
    const endHz = 440 + norm * 140;
    tri.frequency.setValueAtTime(startHz, now);
    tri.frequency.exponentialRampToValueAtTime(endHz, now + 0.085);
    sine.frequency.setValueAtTime(startHz * 0.5, now);
    sine.frequency.exponentialRampToValueAtTime(endHz * 0.5, now + 0.085);

    gain.gain.setValueAtTime(0.2 + norm * 0.1, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.09);

    tri.connect(gain);
    sine.connect(gain);
    gain.connect(this.sfxOut);
    tri.start(now);
    sine.start(now);
    tri.stop(now + 0.095);
    sine.stop(now + 0.095);

    // Filtered noise click
    const click = this.ctx.createBufferSource();
    click.buffer = this.noiseBuffer;
    const hp = this.ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(2400, now);
    const cGain = this.ctx.createGain();
    cGain.gain.setValueAtTime(0.09, now);
    cGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.03);
    click.connect(hp);
    hp.connect(cGain);
    cGain.connect(this.sfxOut);
    click.start(now);
    click.stop(now + 0.035);
  }

  playWallBounce(): void {
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(390, now + 0.055);
    gain.gain.setValueAtTime(0.14, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
    osc.connect(gain);
    gain.connect(this.sfxOut);
    osc.start(now);
    osc.stop(now + 0.065);
  }

  playShockwave(charge: number, atTime?: number): void {
    const now = atTime ?? this.ctx.currentTime;
    const c = Math.max(0.15, Math.min(1, charge));

    // Sub-bass pitch drop 190Hz -> 30Hz (260ms)
    const sub = this.ctx.createOscillator();
    const subGain = this.ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(190, now);
    sub.frequency.exponentialRampToValueAtTime(30, now + 0.26);
    subGain.gain.setValueAtTime(0.28 + c * 0.14, now);
    subGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    sub.connect(subGain);
    subGain.connect(this.sfxOut);
    sub.start(now);
    sub.stop(now + 0.3);

    // Wide bandpass noise burst (300ms) + stereo delay splash
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1200 + c * 1400, now);
    bp.frequency.exponentialRampToValueAtTime(320, now + 0.3);
    bp.Q.setValueAtTime(0.7, now);

    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.18 + c * 0.1, now);
    nGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);

    noise.connect(bp);
    bp.connect(nGain);
    nGain.connect(this.sfxOut);
    nGain.connect(this.delaySend);
    noise.start(now);
    noise.stop(now + 0.32);
  }

  playLevelUp(level: number): void {
    const now = this.ctx.currentTime;
    // Ascending 4-note major-9th synth arpeggio (55ms spacing)
    const notes = [69, 73, 76, 83];
    notes.forEach((midi, idx) => {
      const t = now + idx * 0.055;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(transposedFreq(midi, level), t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.17, t + 0.01);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.34);
      osc.connect(gain);
      gain.connect(this.sfxOut);
      gain.connect(this.delaySend);
      osc.start(t);
      osc.stop(t + 0.36);
    });
  }

  playLifeLost(): void {
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(320, now);
    osc.frequency.exponentialRampToValueAtTime(65, now + 0.38);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(1600, now);
    filter.frequency.exponentialRampToValueAtTime(180, now + 0.38);

    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxOut);
    osc.start(now);
    osc.stop(now + 0.42);
  }
}
