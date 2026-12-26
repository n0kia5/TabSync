export interface TransportPacket {
  sequence: number;
  timestampUs: number;
  playing: boolean;
  recording: boolean;
  looping: boolean;
  isHeartbeat: boolean;

  hasPosBeats: boolean;
  posBeats: number;

  posSamples: number;
  sampleRate: number;

  hasTempo: boolean;
  tempoBpm: number;

  hasBarInfo: boolean;
  barNumber: number;
  barStartBeats: number;

  hasTimeSig: boolean;
  timeSigNum: number;
  timeSigDen: number;

  hasLoopRange: boolean;
  loopStartBeats: number;
  loopEndBeats: number;
}

export interface UdpStatus {
  listening: boolean;
  port: number;
  connected: boolean;
  bindError: string | null;
  packetsReceived: number;
}

export type SyncSourceMode = 'daw' | 'simulator' | 'standalone';

export type SheetTheme = 'dark' | 'paper';

export type LayoutModeChoice = 'page' | 'horizontal';

export interface SyncSettings {
  /** Which 1-based DAW bar corresponds to TAB Bar 1 (e.g. 3 if Cubase has 2 bars of count-in). */
  tabStartDawBar: number;
  /** Additional beat shift (in quarter notes). Positive delays TAB start. */
  offsetBeats: number;
  /** Fine latency compensation in milliseconds. Positive shifts cursor earlier/ahead. */
  offsetMs: number;
  /** Expand repeat signs & alternate endings when mapping DAW linear beats to TAB bars. */
  expandRepeats: boolean;
  /** Auto-scroll viewport to follow playhead. */
  autoScroll: boolean;
  /** Smooth 60fps cursor interpolation between UDP packets. */
  smoothInterpolation: boolean;
  /** Show Cubase cycle/loop range highlight on TAB bars. */
  showLoopOverlay: boolean;
}

export const DEFAULT_SYNC_SETTINGS: SyncSettings = {
  tabStartDawBar: 1,
  offsetBeats: 0,
  offsetMs: 0,
  expandRepeats: true,
  autoScroll: true,
  smoothInterpolation: true,
  showLoopOverlay: true,
};

export interface SongSyncProfile {
  tabStartDawBar: number;
  offsetBeats: number;
  offsetMs: number;
  expandRepeats: boolean;
  selectedTrackIndices: number[];
  zoom: number;
}

export interface BarDescriptor {
  index: number;
  timeSigNum: number;
  timeSigDen: number;
  tempoBpm: number;
  isRepeatStart: boolean;
  /** Guitar Pro / alphaTab repeat count: 0 means no repeat close; >=2 means total play count. */
  repeatCount: number;
  /** Bitmask for alternate endings (bit 0 = 1st ending, bit 1 = 2nd ending, etc.). 0 = all passes. */
  alternateEndings: number;
  /** Start tick in alphaTab's non-expanded score timeline (960 ticks per quarter note). */
  tickStart: number;
  /** Duration in alphaTab ticks for this bar. */
  tickDuration: number;
  sectionText?: string;
}

export interface TimelineSegment {
  /** Start in linear quarter-note beats from beginning of score (0-based). */
  linearStartBeat: number;
  /** End in linear quarter-note beats (exclusive). */
  linearEndBeat: number;
  /** Duration of this bar in quarter-note beats (e.g. 4.0 for 4/4, 3.5 for 7/8). */
  beatsPerBar: number;
  /** 0-based index into score.masterBars. */
  masterBarIndex: number;
  /** 1-based pass number when inside a repeated section. */
  repeatPass: number;
  timeSigNum: number;
  timeSigDen: number;
  tempoBpm: number;
  tickStart: number;
  tickDuration: number;
}

export interface ResolvedScorePosition {
  /** Linear quarter-note beat relative to TAB start (after applying offsets). */
  scoreLinearBeat: number;
  /** Whether the DAW cursor falls inside the score's duration. */
  inScoreRange: boolean;
  /** 0-based MasterBar index in the score. */
  masterBarIndex: number;
  /** 0-based beat position inside the current bar (in quarter-note units). */
  beatInBar: number;
  /** Normalized 0..1 fraction across the current bar. */
  barFraction: number;
  /** Corresponding alphaTab MIDI tick within the bar (for beat lookup / highlight). */
  alphaTabTick: number;
  /** 1-based bar number for display. */
  displayBar: number;
  /** 1-based beat number (in time-sig denominator units) for display. */
  displayBeat: number;
  /** Sub-beat 16th/tick display (1..4). */
  displaySubBeat: number;
  /** Repeat pass number (1-based). */
  repeatPass: number;
}

export interface TrackSummary {
  index: number;
  name: string;
  shortName: string;
  isPercussion: boolean;
  stringCount: number;
  tuningLabel: string;
  color: string;
}

export interface SectionMarker {
  masterBarIndex: number;
  text: string;
}

export interface LoadedScoreInfo {
  fileKey: string;
  fileName: string;
  format: string;
  title: string;
  artist: string;
  album: string;
  tempoBpm: number;
  barCount: number;
  tracks: TrackSummary[];
  sections: SectionMarker[];
}
