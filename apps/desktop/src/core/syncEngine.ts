import type {
  BarDescriptor,
  ResolvedScorePosition,
  SyncSettings,
  TimelineSegment,
  TransportPacket,
} from './types';

export const ALPHATAB_TICKS_PER_QUARTER = 960;
const MAX_EXPANDED_BARS = 2048;
const MAX_INTERPOLATION_MS = 120;

/**
 * Computes the duration of one bar in quarter-note beats (PPQ).
 * Examples: 4/4 -> 4.0, 3/4 -> 3.0, 6/8 -> 3.0, 7/8 -> 3.5, 5/16 -> 1.25.
 */
export function barDurationInQuarterBeats(timeSigNum: number, timeSigDen: number): number {
  const num = Math.max(1, timeSigNum || 4);
  const den = Math.max(1, timeSigDen || 4);
  return num * (4 / den);
}

/**
 * Builds a linear quarter-note timeline from score master bars, optionally expanding
 * Guitar Pro / TuxGuitar repeat signs (`|: ... :|`) and alternate endings (1st/2nd voltas).
 *
 * DAW timelines always advance linearly in PPQ; this map translates any DAW PPQ beat
 * straight back to the exact rendered MasterBar + beat fraction + alphaTab tick.
 */
export function buildExpandedTimeline(
  bars: BarDescriptor[],
  expandRepeats: boolean,
): TimelineSegment[] {
  if (bars.length === 0) return [];

  const segments: TimelineSegment[] = [];
  let linearBeat = 0;

  if (!expandRepeats) {
    for (const bar of bars) {
      const beatsPerBar = barDurationInQuarterBeats(bar.timeSigNum, bar.timeSigDen);
      segments.push({
        linearStartBeat: linearBeat,
        linearEndBeat: linearBeat + beatsPerBar,
        beatsPerBar,
        masterBarIndex: bar.index,
        repeatPass: 1,
        timeSigNum: bar.timeSigNum,
        timeSigDen: bar.timeSigDen,
        tempoBpm: bar.tempoBpm,
        tickStart: bar.tickStart,
        tickDuration: bar.tickDuration,
      });
      linearBeat += beatsPerBar;
    }
    return segments;
  }

  // Repeat expansion state machine supporting nested/sequential repeats and alternate endings.
  let idx = 0;
  let repeatStartIdx = 0;
  let currentPass = 1;
  // Tracks how many times each repeat-end bar has been triggered in the current cycle.
  const repeatPassByCloseBar = new Map<number, number>();
  let guard = 0;

  while (idx < bars.length && guard < MAX_EXPANDED_BARS) {
    guard++;
    const bar = bars[idx];

    if (bar.isRepeatStart) {
      if (repeatStartIdx !== idx) {
        repeatStartIdx = idx;
        currentPass = 1;
      }
    }

    // Check alternate ending mask (bit 0 = pass 1, bit 1 = pass 2, ...).
    if (bar.alternateEndings !== 0) {
      const passBit = 1 << (currentPass - 1);
      if ((bar.alternateEndings & passBit) === 0) {
        idx++;
        continue;
      }
    }

    const beatsPerBar = barDurationInQuarterBeats(bar.timeSigNum, bar.timeSigDen);
    segments.push({
      linearStartBeat: linearBeat,
      linearEndBeat: linearBeat + beatsPerBar,
      beatsPerBar,
      masterBarIndex: bar.index,
      repeatPass: currentPass,
      timeSigNum: bar.timeSigNum,
      timeSigDen: bar.timeSigDen,
      tempoBpm: bar.tempoBpm,
      tickStart: bar.tickStart,
      tickDuration: bar.tickDuration,
    });
    linearBeat += beatsPerBar;

    // Repeat close bar (`:|`). In Guitar Pro / alphaTab, repeatCount >= 2 means play N times total.
    if (bar.repeatCount >= 2) {
      const playedSoFar = (repeatPassByCloseBar.get(idx) ?? 0) + 1;
      if (playedSoFar < bar.repeatCount) {
        repeatPassByCloseBar.set(idx, playedSoFar);
        currentPass = playedSoFar + 1;
        idx = repeatStartIdx;
        continue;
      } else {
        // Finished all passes of this repeat section.
        repeatPassByCloseBar.delete(idx);
        currentPass = 1;
        repeatStartIdx = idx + 1;
      }
    }

    idx++;
  }

  return segments;
}

/**
 * Predicts smooth quarter-note beat position at `nowPerfMs` between incoming UDP snapshots.
 */
export function interpolateTransportBeats(
  packet: TransportPacket,
  receivedAtPerfMs: number,
  nowPerfMs: number,
  smoothInterpolation: boolean,
): number {
  const baseBeats = packet.hasPosBeats
    ? packet.posBeats
    : packet.sampleRate > 0 && packet.tempoBpm > 0
      ? (packet.posSamples / packet.sampleRate) * (packet.tempoBpm / 60)
      : 0;

  if (!packet.playing || !smoothInterpolation) {
    return baseBeats;
  }

  const bpm = packet.hasTempo && packet.tempoBpm > 1 ? packet.tempoBpm : 120;
  const elapsedMs = Math.max(0, Math.min(MAX_INTERPOLATION_MS, nowPerfMs - receivedAtPerfMs));
  let predicted = baseBeats + (elapsedMs / 1000) * (bpm / 60);

  // Respect Cubase cycle wrap-around during interpolation so cursor doesn't overshoot loop end.
  if (
    packet.looping &&
    packet.hasLoopRange &&
    packet.loopEndBeats > packet.loopStartBeats &&
    predicted >= packet.loopEndBeats
  ) {
    const loopLen = packet.loopEndBeats - packet.loopStartBeats;
    predicted = packet.loopStartBeats + ((predicted - packet.loopStartBeats) % loopLen);
  }

  return predicted;
}

/**
 * Converts a DAW quarter-note beat position (PPQ) into an exact score position
 * (MasterBar index, normalized bar fraction, alphaTab tick, and Cubase-style bar:beat:sub display).
 */
export function resolveDawBeatToScore(
  dawBeats: number,
  dawTempoBpm: number,
  dawTimeSigNum: number,
  dawTimeSigDen: number,
  settings: SyncSettings,
  timeline: TimelineSegment[],
): ResolvedScorePosition {
  const refBarBeats =
    timeline.length > 0
      ? timeline[0].beatsPerBar
      : barDurationInQuarterBeats(dawTimeSigNum, dawTimeSigDen);

  const startBarOffsetBeats = (Math.max(1, settings.tabStartDawBar) - 1) * refBarBeats;
  const bpm = dawTempoBpm > 1 ? dawTempoBpm : 120;
  const msOffsetBeats = (settings.offsetMs / 1000) * (bpm / 60);

  // Positive offsetMs advances the visual cursor slightly ahead to compensate display/audio latency.
  const scoreLinearBeat = dawBeats - startBarOffsetBeats - settings.offsetBeats + msOffsetBeats;

  if (timeline.length === 0) {
    return {
      scoreLinearBeat,
      inScoreRange: false,
      masterBarIndex: 0,
      beatInBar: 0,
      barFraction: 0,
      alphaTabTick: 0,
      displayBar: 1,
      displayBeat: 1,
      displaySubBeat: 1,
      repeatPass: 1,
    };
  }

  const totalBeats = timeline[timeline.length - 1].linearEndBeat;
  if (scoreLinearBeat < 0) {
    const first = timeline[0];
    return {
      scoreLinearBeat,
      inScoreRange: false,
      masterBarIndex: first.masterBarIndex,
      beatInBar: 0,
      barFraction: 0,
      alphaTabTick: first.tickStart,
      displayBar: first.masterBarIndex + 1,
      displayBeat: 1,
      displaySubBeat: 1,
      repeatPass: 1,
    };
  }

  if (scoreLinearBeat >= totalBeats) {
    const last = timeline[timeline.length - 1];
    return {
      scoreLinearBeat,
      inScoreRange: false,
      masterBarIndex: last.masterBarIndex,
      beatInBar: last.beatsPerBar,
      barFraction: 1,
      alphaTabTick: last.tickStart + last.tickDuration,
      displayBar: last.masterBarIndex + 1,
      displayBeat: last.timeSigNum,
      displaySubBeat: 4,
      repeatPass: last.repeatPass,
    };
  }

  // Binary search in expanded linear timeline (O(log N)).
  let lo = 0;
  let hi = timeline.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const seg = timeline[mid];
    if (scoreLinearBeat < seg.linearStartBeat) {
      hi = mid - 1;
    } else if (scoreLinearBeat >= seg.linearEndBeat) {
      lo = mid + 1;
    } else {
      const beatInBar = scoreLinearBeat - seg.linearStartBeat;
      const barFraction = seg.beatsPerBar > 0 ? Math.min(1, Math.max(0, beatInBar / seg.beatsPerBar)) : 0;
      const alphaTabTick = Math.round(seg.tickStart + barFraction * seg.tickDuration);

      // Beat display in terms of the bar's time signature denominator (e.g. 1..7 for 7/8).
      const beatUnitQuarter = 4 / Math.max(1, seg.timeSigDen);
      const exactTsBeat = beatInBar / beatUnitQuarter;
      const displayBeat = Math.min(seg.timeSigNum, Math.floor(exactTsBeat) + 1);
      const displaySubBeat = Math.min(4, Math.floor((exactTsBeat % 1) * 4) + 1);

      return {
        scoreLinearBeat,
        inScoreRange: true,
        masterBarIndex: seg.masterBarIndex,
        beatInBar,
        barFraction,
        alphaTabTick,
        displayBar: seg.masterBarIndex + 1,
        displayBeat,
        displaySubBeat,
        repeatPass: seg.repeatPass,
      };
    }
  }

  const fallback = timeline[timeline.length - 1];
  return {
    scoreLinearBeat,
    inScoreRange: false,
    masterBarIndex: fallback.masterBarIndex,
    beatInBar: 0,
    barFraction: 0,
    alphaTabTick: fallback.tickStart,
    displayBar: fallback.masterBarIndex + 1,
    displayBeat: 1,
    displaySubBeat: 1,
    repeatPass: fallback.repeatPass,
  };
}

/**
 * Resolves a DAW loop range (in PPQ beats) to the set of 0-based MasterBar indices
 * that overlap the active loop region so TabViewport can highlight them in Cubase orange.
 */
export function resolveLoopMasterBars(
  loopStartBeats: number,
  loopEndBeats: number,
  dawTempoBpm: number,
  dawTimeSigNum: number,
  dawTimeSigDen: number,
  settings: SyncSettings,
  timeline: TimelineSegment[],
): Set<number> {
  const activeBars = new Set<number>();
  if (timeline.length === 0 || loopEndBeats <= loopStartBeats) {
    return activeBars;
  }

  const refBarBeats = timeline[0].beatsPerBar || barDurationInQuarterBeats(dawTimeSigNum, dawTimeSigDen);
  const startBarOffsetBeats = (Math.max(1, settings.tabStartDawBar) - 1) * refBarBeats;
  const bpm = dawTempoBpm > 1 ? dawTempoBpm : 120;
  const msOffsetBeats = (settings.offsetMs / 1000) * (bpm / 60);
  const shift = -startBarOffsetBeats - settings.offsetBeats + msOffsetBeats;

  const scoreLoopStart = loopStartBeats + shift;
  const scoreLoopEnd = loopEndBeats + shift;

  for (const seg of timeline) {
    // Include bar if its linear span overlaps [scoreLoopStart, scoreLoopEnd)
    if (seg.linearEndBeat > scoreLoopStart + 1e-4 && seg.linearStartBeat < scoreLoopEnd - 1e-4) {
      activeBars.add(seg.masterBarIndex);
    }
  }

  return activeBars;
}

/**
 * Formats a DAW PPQ beat position into Cubase-style Bars.Beats.Sixteenths string.
 */
export function formatDawBarBeat(packet: TransportPacket, interpolatedBeats: number): string {
  const num = packet.hasTimeSig && packet.timeSigNum > 0 ? packet.timeSigNum : 4;
  const den = packet.hasTimeSig && packet.timeSigDen > 0 ? packet.timeSigDen : 4;
  const beatUnitQuarter = 4 / den;

  if (packet.hasBarInfo) {
    const deltaQuarter = Math.max(0, interpolatedBeats - packet.barStartBeats);
    const beatInBar = deltaQuarter / beatUnitQuarter;
    const bar1 = Math.max(1, packet.barNumber + 1);
    const beat1 = Math.min(num, Math.floor(beatInBar) + 1);
    const sub1 = Math.min(4, Math.floor((beatInBar % 1) * 4) + 1);
    return `${String(bar1).padStart(3, '0')}.${beat1}.${sub1}`;
  }

  const beatsPerBar = barDurationInQuarterBeats(num, den);
  const safeBeats = Math.max(0, interpolatedBeats);
  const bar1 = Math.floor(safeBeats / beatsPerBar) + 1;
  const remQuarter = safeBeats % beatsPerBar;
  const exactBeat = remQuarter / beatUnitQuarter;
  const beat1 = Math.min(num, Math.floor(exactBeat) + 1);
  const sub1 = Math.min(4, Math.floor((exactBeat % 1) * 4) + 1);
  return `${String(bar1).padStart(3, '0')}.${beat1}.${sub1}`;
}
