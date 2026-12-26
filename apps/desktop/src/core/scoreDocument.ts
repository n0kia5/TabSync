import type { BarDescriptor, LoadedScoreInfo, SectionMarker, SongSyncProfile, TrackSummary } from './types';
import { ALPHATAB_TICKS_PER_QUARTER, barDurationInQuarterBeats } from './syncEngine';
import { isTauriRuntime } from './transportClient';

const MIDI_NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const TRACK_COLORS = [
  '#38bdf8', // Cubase cyan
  '#f59e0b', // Amber
  '#a78bfa', // Violet
  '#34d399', // Emerald
  '#fb7185', // Rose
  '#60a5fa', // Blue
];

export function midiToNoteName(midi: number): string {
  const pc = ((midi % 12) + 12) % 12;
  const oct = Math.floor(midi / 12) - 1;
  return `${MIDI_NOTE_NAMES[pc]}${oct}`;
}

/**
 * Extracts normalized BarDescriptor[] from an alphaTab Score model so SyncEngine
 * stays completely decoupled from alphaTab internals (and ready for Phase 3 editing).
 */
export function extractBarDescriptors(score: any): BarDescriptor[] {
  if (!score || !Array.isArray(score.masterBars)) return [];

  const result: BarDescriptor[] = [];
  let runningTempo = typeof score.tempo === 'number' && score.tempo > 0 ? score.tempo : 120;
  let runningTick = 0;

  for (let i = 0; i < score.masterBars.length; i++) {
    const mb = score.masterBars[i];
    const timeSigNum = Number(mb.timeSignatureNumerator) || 4;
    const timeSigDen = Number(mb.timeSignatureDenominator) || 4;

    if (mb.tempoAutomation && typeof mb.tempoAutomation.value === 'number' && mb.tempoAutomation.value > 0) {
      runningTempo = mb.tempoAutomation.value;
    } else if (Array.isArray(mb.tempoAutomations) && mb.tempoAutomations.length > 0) {
      const firstTempo = mb.tempoAutomations[0];
      if (firstTempo && typeof firstTempo.value === 'number' && firstTempo.value > 0) {
        runningTempo = firstTempo.value;
      }
    }

    const beatsPerBar = barDurationInQuarterBeats(timeSigNum, timeSigDen);
    const tickStart = typeof mb.start === 'number' ? mb.start : runningTick;
    const tickDuration =
      typeof mb.calculateDuration === 'function'
        ? mb.calculateDuration()
        : Math.round(beatsPerBar * ALPHATAB_TICKS_PER_QUARTER);

    result.push({
      index: i,
      timeSigNum,
      timeSigDen,
      tempoBpm: runningTempo,
      isRepeatStart: Boolean(mb.isRepeatStart),
      repeatCount: Number(mb.repeatCount) || 0,
      alternateEndings: Number(mb.alternateEndings) || 0,
      tickStart,
      tickDuration,
      sectionText: mb.section?.text || mb.section?.marker || undefined,
    });

    runningTick = tickStart + tickDuration;
  }

  return result;
}

/**
 * Extracts user-facing score metadata, tracks, tunings, and section markers from alphaTab Score.
 */
export function extractScoreInfo(score: any, fileKey: string, fileName: string, format: string): LoadedScoreInfo {
  const tracks: TrackSummary[] = (score?.tracks ?? []).map((t: any, idx: number) => {
    const primaryStaff = Array.isArray(t.staves) && t.staves.length > 0 ? t.staves[0] : null;
    const tuningArr: number[] = Array.isArray(primaryStaff?.tuning) ? primaryStaff.tuning : [];
    const isPercussion = Boolean(primaryStaff?.isPercussion || t.playbackInfo?.program === 128);

    // alphaTab stores string tunings high-to-low (index 0 = string 1 / high E).
    // Display low-to-high (E A D G B E) as guitarists expect.
    const tuningLabel = isPercussion
      ? 'Percussion'
      : tuningArr.length > 0
        ? [...tuningArr]
            .reverse()
            .map((m) => midiToNoteName(m))
            .join(' ')
        : 'Standard';

    return {
      index: idx,
      name: t.name || `Track ${idx + 1}`,
      shortName: t.shortName || `T${idx + 1}`,
      isPercussion,
      stringCount: tuningArr.length || 6,
      tuningLabel,
      color: TRACK_COLORS[idx % TRACK_COLORS.length],
    };
  });

  const sections: SectionMarker[] = [];
  if (Array.isArray(score?.masterBars)) {
    score.masterBars.forEach((mb: any, idx: number) => {
      const label = mb.section?.text || mb.section?.marker;
      if (label && String(label).trim().length > 0) {
        sections.push({
          masterBarIndex: idx,
          text: String(label).trim(),
        });
      }
    });
  }

  return {
    fileKey,
    fileName,
    format,
    title: score?.title || fileName.replace(/\.[^.]+$/, ''),
    artist: score?.artist || 'Unknown Artist',
    album: score?.album || '',
    tempoBpm: Number(score?.tempo) || 120,
    barCount: Array.isArray(score?.masterBars) ? score.masterBars.length : 0,
    tracks,
    sections,
  };
}

/**
 * Persistence layer for per-song sync profiles (offsets, selected tracks, zoom).
 * Uses Tauri app data directory in desktop mode and localStorage in browser dev mode.
 */
const LOCAL_STORAGE_KEY = 'tabsync.profiles.v1';

export async function loadAllSyncProfiles(): Promise<Record<string, SongSyncProfile>> {
  try {
    if (isTauriRuntime()) {
      const { invoke } = await import('@tauri-apps/api/core');
      const raw = await invoke<string>('load_sync_profiles');
      return JSON.parse(raw || '{}');
    }
    const raw = window.localStorage.getItem(LOCAL_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

export async function saveAllSyncProfiles(profiles: Record<string, SongSyncProfile>): Promise<void> {
  const json = JSON.stringify(profiles, null, 2);
  try {
    if (isTauriRuntime()) {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('save_sync_profiles', { json });
    } else {
      window.localStorage.setItem(LOCAL_STORAGE_KEY, json);
    }
  } catch {
    // Non-fatal persistence error.
  }
}
