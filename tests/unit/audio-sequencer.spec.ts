import {describe, expect, it} from 'vitest';
import {
  MUSIC_BASE_BPM,
  MUSIC_MAX_BPM,
  musicBpmForLevel,
  pitchMultiplierForLevel,
  semitoneShiftForLevel,
} from '../../src/config';
import {midiToFreq, transposedFreq} from '../../src/audio/MusicSequencer';

describe('Audio sequencer pitch transposition and BPM scaling', () => {
  it('transposes up exactly +1 semitone per level (2^(4/12) between Level 1 and Level 5)', () => {
    expect(semitoneShiftForLevel(1)).toBe(0);
    expect(semitoneShiftForLevel(5)).toBe(4);

    const f1 = transposedFreq(69, 1); // A4 = 440Hz
    const f5 = transposedFreq(69, 5); // C#5
    expect(f1).toBeCloseTo(440, 5);
    expect(f5 / f1).toBeCloseTo(Math.pow(2, 4 / 12), 6);
  });

  it('wraps pitch multiplier cleanly at +12 semitones while preserving semitone shift count', () => {
    expect(semitoneShiftForLevel(13)).toBe(12);
    expect(pitchMultiplierForLevel(13)).toBeCloseTo(1.0, 6);
    expect(midiToFreq(69)).toBeCloseTo(440, 6);
  });

  it('ramps BPM by +2 per level and caps at MUSIC_MAX_BPM', () => {
    expect(musicBpmForLevel(1)).toBe(MUSIC_BASE_BPM);
    expect(musicBpmForLevel(2)).toBe(MUSIC_BASE_BPM + 2);
    expect(musicBpmForLevel(50)).toBe(MUSIC_MAX_BPM);
  });
});
