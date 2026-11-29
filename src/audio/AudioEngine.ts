import {SANDBOX_BPM, musicBpmForLevel, semitoneShiftForLevel} from '../config';
import type {AudioTelemetry} from '../types';
import {MusicSequencer} from './MusicSequencer';
import {SfxSynth} from './SfxSynth';

export function buildAudioGraph(ctx: BaseAudioContext): {
  musicBus: GainNode;
  sfxBus: GainNode;
  delaySend: GainNode;
  compressor: DynamicsCompressorNode;
  analyser: AnalyserNode | null;
  masterGain: GainNode;
} {
  const musicBus = ctx.createGain();
  musicBus.gain.value = 0.65;

  const sfxBus = ctx.createGain();
  sfxBus.gain.value = 0.85;

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -12;
  compressor.knee.value = 12;
  compressor.ratio.value = 6;
  compressor.attack.value = 0.003;
  compressor.release.value = 0.15;

  const masterGain = ctx.createGain();
  masterGain.gain.value = 0.85;

  // Shared Stereo Ping-Pong Delay Bus (180ms / 240ms, LP 2400Hz, feedback 0.28)
  const delaySend = ctx.createGain();
  delaySend.gain.value = 0.32;

  const delayL = ctx.createDelay(1.0);
  delayL.delayTime.value = 0.18;
  const delayR = ctx.createDelay(1.0);
  delayR.delayTime.value = 0.24;

  const delayFilter = ctx.createBiquadFilter();
  delayFilter.type = 'lowpass';
  delayFilter.frequency.value = 2400;

  const feedback = ctx.createGain();
  feedback.gain.value = 0.28;

  const merger = ctx.createChannelMerger(2);

  delaySend.connect(delayFilter);
  delayFilter.connect(delayL);
  delayL.connect(delayR);
  delayR.connect(feedback);
  feedback.connect(delayFilter);

  delayL.connect(merger, 0, 0);
  delayR.connect(merger, 0, 1);
  merger.connect(compressor);

  musicBus.connect(compressor);
  sfxBus.connect(compressor);

  let analyser: AnalyserNode | null = null;
  if ('createAnalyser' in ctx && typeof ctx.createAnalyser === 'function') {
    analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    compressor.connect(analyser);
    analyser.connect(masterGain);
  } else {
    compressor.connect(masterGain);
  }

  masterGain.connect(ctx.destination);

  return {musicBus, sfxBus, delaySend, compressor, analyser, masterGain};
}

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private analyser: AnalyserNode | null = null;
  private analyserBuf = new Float32Array(256);

  private music: MusicSequencer | null = null;
  private sfx: SfxSynth | null = null;

  private muted = false;
  private level = 1;
  private sandboxMode = false;
  private musicShouldPlay = false;

  unlock(): void {
    if (typeof window === 'undefined') return;
    const Ctor =
      window.AudioContext ||
      (window as unknown as {webkitAudioContext?: typeof AudioContext}).webkitAudioContext;
    if (!Ctor) return;

    if (!this.ctx) {
      this.ctx = new Ctor();
      const graph = buildAudioGraph(this.ctx);
      this.masterGain = graph.masterGain;
      this.analyser = graph.analyser;
      this.masterGain.gain.value = this.muted ? 0 : 0.85;

      this.music = new MusicSequencer(this.ctx, graph.musicBus, graph.delaySend);
      this.sfx = new SfxSynth(this.ctx, graph.sfxBus, graph.delaySend);
      this.music.setLevel(this.level);
      this.music.setSandboxMode(this.sandboxMode);
      if (this.musicShouldPlay) {
        this.music.start();
      }
    }

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(muted ? 0 : 0.85, this.ctx.currentTime, 0.02);
    }
  }

  toggleMute(): boolean {
    this.setMuted(!this.muted);
    return this.muted;
  }

  setLevel(level: number): void {
    this.level = Math.max(1, Math.floor(level));
    this.music?.setLevel(this.level);
  }

  setSandboxMode(sandbox: boolean): void {
    this.sandboxMode = sandbox;
    this.music?.setSandboxMode(sandbox);
  }

  setMusicActive(active: boolean): void {
    this.musicShouldPlay = active;
    if (!this.music) return;
    if (active) {
      this.music.start();
    } else {
      this.music.stop();
    }
  }

  updateFluidTelemetry(
    kineticEnergy: number,
    jetIntensity: number,
    suctionIntensity: number,
    suctionCharge: number,
  ): void {
    this.music?.setKineticEnergy(kineticEnergy);
    this.sfx?.updateContinuousLoops(jetIntensity, suctionIntensity, suctionCharge);
  }

  silenceLoops(): void {
    this.sfx?.silenceLoops();
  }

  playPaddleHit(speed: number): void {
    this.sfx?.playPaddleHit(speed);
  }

  playWallBounce(): void {
    this.sfx?.playWallBounce();
  }

  playShockwave(charge: number): void {
    this.sfx?.playShockwave(charge);
  }

  playLevelUp(level: number): void {
    this.setLevel(level);
    this.sfx?.playLevelUp(level);
  }

  playLifeLost(): void {
    this.sfx?.playLifeLost();
  }

  getTelemetry(): AudioTelemetry {
    let peakDbfs = -100;
    if (this.analyser) {
      this.analyser.getFloatTimeDomainData(this.analyserBuf);
      let maxAbs = 0;
      for (let i = 0; i < this.analyserBuf.length; i++) {
        const a = Math.abs(this.analyserBuf[i]);
        if (a > maxAbs) maxAbs = a;
      }
      if (maxAbs > 1e-5) {
        peakDbfs = 20 * Math.log10(maxAbs);
      }
    }

    return {
      state: this.ctx ? this.ctx.state : 'uninitialized',
      bpm: this.sandboxMode ? SANDBOX_BPM : musicBpmForLevel(this.level),
      semitoneShift: semitoneShiftForLevel(this.level),
      peakDbfs,
      activeLoops: this.sfx ? this.sfx.getActiveLoops() : {jet: false, suction: false},
    };
  }

  destroy(): void {
    this.music?.stop();
    this.sfx?.silenceLoops();
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
  }
}
