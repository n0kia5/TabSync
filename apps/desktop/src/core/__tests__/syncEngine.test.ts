import { describe, expect, it } from 'vitest';
import {
  ALPHATAB_TICKS_PER_QUARTER,
  barDurationInQuarterBeats,
  buildExpandedTimeline,
  interpolateTransportBeats,
  resolveDawBeatToScore,
  resolveLoopMasterBars,
} from '../syncEngine';
import { DEFAULT_SYNC_SETTINGS, type BarDescriptor, type TransportPacket } from '../types';

function makeBar(index: number, overrides: Partial<BarDescriptor> = {}): BarDescriptor {
  const num = overrides.timeSigNum ?? 4;
  const den = overrides.timeSigDen ?? 4;
  const beats = barDurationInQuarterBeats(num, den);
  return {
    index,
    timeSigNum: num,
    timeSigDen: den,
    tempoBpm: 120,
    isRepeatStart: false,
    repeatCount: 0,
    alternateEndings: 0,
    tickStart: index * beats * ALPHATAB_TICKS_PER_QUARTER,
    tickDuration: beats * ALPHATAB_TICKS_PER_QUARTER,
    ...overrides,
  };
}

describe('SyncEngine', () => {
  it('computes quarter-note bar durations across odd and compound meters', () => {
    expect(barDurationInQuarterBeats(4, 4)).toBe(4);
    expect(barDurationInQuarterBeats(3, 4)).toBe(3);
    expect(barDurationInQuarterBeats(6, 8)).toBe(3);
    expect(barDurationInQuarterBeats(7, 8)).toBe(3.5);
    expect(barDurationInQuarterBeats(5, 16)).toBe(1.25);
  });

  it('expands repeats and alternate endings into linear DAW PPQ timeline', () => {
    // Bar 0 (repeat open), Bar 1 (1st ending, repeat close x2), Bar 2 (2nd ending), Bar 3 (outro)
    const bars: BarDescriptor[] = [
      makeBar(0, { isRepeatStart: true }),
      makeBar(1, { repeatCount: 2, alternateEndings: 0b01 }),
      makeBar(2, { alternateEndings: 0b10 }),
      makeBar(3),
    ];

    const expanded = buildExpandedTimeline(bars, true);
    expect(expanded.map((s) => s.masterBarIndex)).toEqual([0, 1, 0, 2, 3]);
    expect(expanded[2].repeatPass).toBe(2);
    expect(expanded[2].linearStartBeat).toBe(8);
    expect(expanded[3].linearStartBeat).toBe(12);
    expect(expanded[4].linearStartBeat).toBe(16);

    // Non-expanded mode plays bars linearly 0, 1, 2, 3
    const flat = buildExpandedTimeline(bars, false);
    expect(flat.map((s) => s.masterBarIndex)).toEqual([0, 1, 2, 3]);
  });

  it('resolves DAW beats with odd meter + count-in offset + ms compensation', () => {
    // Bar 0: 4/4 (4 beats), Bar 1: 7/8 (3.5 beats), Bar 2: 4/4 (4 beats)
    const bars: BarDescriptor[] = [
      makeBar(0, { timeSigNum: 4, timeSigDen: 4, tickStart: 0, tickDuration: 3840 }),
      makeBar(1, { timeSigNum: 7, timeSigDen: 8, tickStart: 3840, tickDuration: 3360 }),
      makeBar(2, { timeSigNum: 4, timeSigDen: 4, tickStart: 7200, tickDuration: 3840 }),
    ];
    const timeline = buildExpandedTimeline(bars, true);

    // Cubase has 2 bars of 4/4 count-in -> TAB starts on DAW Bar 3 (beat 8.0)
    const settings = { ...DEFAULT_SYNC_SETTINGS, tabStartDawBar: 3 };

    // DAW beat 4.0 (DAW bar 2) is before TAB start -> clamped to bar 0, inScoreRange = false
    const pre = resolveDawBeatToScore(4.0, 120, 4, 4, settings, timeline);
    expect(pre.inScoreRange).toBe(false);
    expect(pre.masterBarIndex).toBe(0);

    // DAW beat 13.75 -> TAB linear beat 5.75 -> Bar 1 (starts at 4.0, length 3.5), beatInBar = 1.75 (50%)
    const mid = resolveDawBeatToScore(13.75, 120, 4, 4, settings, timeline);
    expect(mid.inScoreRange).toBe(true);
    expect(mid.masterBarIndex).toBe(1);
    expect(mid.barFraction).toBeCloseTo(0.5, 5);
    expect(mid.alphaTabTick).toBe(3840 + 1680);
  });

  it('interpolates transport position smoothly and wraps on Cubase loop end', () => {
    const pkt: TransportPacket = {
      sequence: 10,
      timestampUs: 0,
      playing: true,
      recording: false,
      looping: true,
      isHeartbeat: false,
      hasPosBeats: true,
      posBeats: 15.95,
      posSamples: 0,
      sampleRate: 48000,
      hasTempo: true,
      tempoBpm: 120, // 2 beats/sec -> 50ms = 0.1 beats -> 16.05 -> wraps to 8.05
      hasBarInfo: true,
      barNumber: 3,
      barStartBeats: 12,
      hasTimeSig: true,
      timeSigNum: 4,
      timeSigDen: 4,
      hasLoopRange: true,
      loopStartBeats: 8.0,
      loopEndBeats: 16.0,
    };

    const predicted = interpolateTransportBeats(pkt, 1000, 1050, true);
    expect(predicted).toBeCloseTo(8.05, 5);
  });

  it('maps Cubase loop range to active TAB master bars', () => {
    const bars = [makeBar(0), makeBar(1), makeBar(2), makeBar(3)];
    const timeline = buildExpandedTimeline(bars, false);
    const active = resolveLoopMasterBars(4, 12, 120, 4, 4, DEFAULT_SYNC_SETTINGS, timeline);
    expect(Array.from(active)).toEqual([1, 2]);
  });
});
