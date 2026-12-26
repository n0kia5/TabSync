import { midiToNoteName } from './scoreDocument';

/**
 * TuxGuitar (.tg) parser supporting:
 * - TuxGuitar 1.2 / 1.3 / 1.5 binary streams ("TuxGuitar File Format - 1.x")
 * - TuxGuitar 2.0 ZIP+XML archives ("TuxGuitar_file_format 2.x" / content.xml)
 *
 * Converts the parsed TuxGuitar song model into alphaTex so alphaTab can render,
 * play back, and synchronize `.tg` scores identically to Guitar Pro files.
 */

export interface TgChannel {
  id: number;
  bank: number;
  program: number;
  volume: number;
  name: string;
}

export interface TgMeasureHeader {
  number: number;
  timeSigNum: number;
  timeSigDen: number;
  tempoBpm: number;
  repeatOpen: boolean;
  repeatClose: number;
  repeatAlternative: number;
  marker?: string;
}

export interface TgNoteEffect {
  vibrato?: boolean;
  dead?: boolean;
  slide?: boolean;
  hammer?: boolean;
  ghost?: boolean;
  accentuated?: boolean;
  heavyAccentuated?: boolean;
  palmMute?: boolean;
  staccato?: boolean;
  tapping?: boolean;
  letRing?: boolean;
  harmonicType?: number; // 1=natural, 2=artificial, 3=tapped, 4=pinch, 5=semi
  bendPoints?: Array<{ position: number; value: number }>;
  trillFret?: number;
  tremoloPickingDuration?: number;
}

export interface TgNote {
  value: number; // fret number
  string: number; // 1-based string number (1 = highest string)
  tied: boolean;
  velocity: number;
  effect: TgNoteEffect;
}

export interface TgDuration {
  value: number; // 1, 2, 4, 8, 16, 32, 64
  dotted: boolean;
  doubleDotted: boolean;
  tupletEnters: number;
  tupletTimes: number;
}

export interface TgVoice {
  empty: boolean;
  duration: TgDuration;
  notes: TgNote[];
}

export interface TgBeat {
  chordName?: string;
  text?: string;
  voices: TgVoice[];
}

export interface TgMeasure {
  beats: TgBeat[];
}

export interface TgTrack {
  number: number;
  name: string;
  channelId: number;
  strings: number[]; // MIDI note values high-to-low (string 1..N)
  offset: number; // capo / transpose offset
  measures: TgMeasure[];
}

export interface TgSong {
  formatVersion: string;
  name: string;
  artist: string;
  album: string;
  author: string;
  channels: TgChannel[];
  measureHeaders: TgMeasureHeader[];
  tracks: TgTrack[];
}

// Bitmask constants matching TuxGuitar v1.2 / v1.3 / v1.5 TGStream.java
const TRACK_LYRICS = 0x04;
const MEASURE_HEADER_TIMESIGNATURE = 0x01;
const MEASURE_HEADER_TEMPO = 0x02;
const MEASURE_HEADER_REPEAT_OPEN = 0x04;
const MEASURE_HEADER_REPEAT_CLOSE = 0x08;
const MEASURE_HEADER_REPEAT_ALTERNATIVE = 0x10;
const MEASURE_HEADER_MARKER = 0x20;
const MEASURE_HEADER_TRIPLET_FEEL = 0x40;
const MEASURE_CLEF = 0x01;
const MEASURE_KEYSIGNATURE = 0x02;
const BEAT_HAS_NEXT = 0x01;
const BEAT_HAS_STROKE = 0x02;
const BEAT_HAS_CHORD = 0x04;
const BEAT_HAS_TEXT = 0x08;
const BEAT_HAS_VOICE = 0x10;
const BEAT_HAS_VOICE_CHANGES = 0x20;
const VOICE_HAS_NOTES = 0x01;
const VOICE_NEXT_DURATION = 0x02;
const NOTE_HAS_NEXT = 0x01;
const NOTE_TIED = 0x02;
const NOTE_EFFECT = 0x04;
const NOTE_VELOCITY = 0x08;
const DURATION_DOTTED = 0x01;
const DURATION_DOUBLE_DOTTED = 0x02;
const DURATION_NO_TUPLET = 0x04;

const EFFECT_BEND = 0x000001;
const EFFECT_TREMOLO_BAR = 0x000002;
const EFFECT_HARMONIC = 0x000004;
const EFFECT_GRACE = 0x000008;
const EFFECT_TRILL = 0x000010;
const EFFECT_TREMOLO_PICKING = 0x000020;
const EFFECT_VIBRATO = 0x000040;
const EFFECT_DEAD = 0x000080;
const EFFECT_SLIDE = 0x000100;
const EFFECT_HAMMER = 0x000200;
const EFFECT_GHOST = 0x000400;
const EFFECT_ACCENTUATED = 0x000800;
const EFFECT_HEAVY_ACCENTUATED = 0x001000;
const EFFECT_PALM_MUTE = 0x002000;
const EFFECT_STACCATO = 0x004000;
const EFFECT_TAPPING = 0x008000;
const EFFECT_LET_RING = 0x080000;

class BigEndianReader {
  private view: DataView;
  private offset = 0;

  constructor(private bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  }

  get remaining(): number {
    return this.bytes.byteLength - this.offset;
  }

  readU8(): number {
    if (this.offset >= this.bytes.byteLength) return 0;
    return this.bytes[this.offset++];
  }

  readI8(): number {
    if (this.offset >= this.bytes.byteLength) return 0;
    const v = this.view.getInt8(this.offset);
    this.offset += 1;
    return v;
  }

  readI16(): number {
    if (this.offset + 2 > this.bytes.byteLength) return 0;
    const v = this.view.getInt16(this.offset, false);
    this.offset += 2;
    return v;
  }

  readI32(): number {
    if (this.offset + 4 > this.bytes.byteLength) return 0;
    const v = this.view.getInt32(this.offset, false);
    this.offset += 4;
    return v;
  }

  readHeader(byteCount = 1): number {
    let header = 0;
    for (let i = byteCount; i > 0; i--) {
      header += this.readU8() << (8 * i - 8);
    }
    return header;
  }

  readUtf16String(charLen: number): string {
    if (charLen <= 0) return '';
    const safeLen = Math.min(charLen, Math.floor(this.remaining / 2));
    let out = '';
    for (let i = 0; i < safeLen; i++) {
      const code = this.view.getUint16(this.offset, false);
      this.offset += 2;
      out += String.fromCharCode(code);
    }
    return out;
  }

  readUnsignedByteString(): string {
    const len = this.readU8();
    return this.readUtf16String(len);
  }

  readIntegerString(): string {
    const len = this.readI32();
    return this.readUtf16String(len);
  }
}

function cloneDuration(d: TgDuration): TgDuration {
  return { ...d };
}

function defaultDuration(): TgDuration {
  return {
    value: 4,
    dotted: false,
    doubleDotted: false,
    tupletEnters: 1,
    tupletTimes: 1,
  };
}

function readDuration(r: BigEndianReader): TgDuration {
  const header = r.readHeader();
  const dotted = (header & DURATION_DOTTED) !== 0;
  const doubleDotted = (header & DURATION_DOUBLE_DOTTED) !== 0;
  const value = r.readI8() || 4;
  let tupletEnters = 1;
  let tupletTimes = 1;
  if ((header & DURATION_NO_TUPLET) !== 0) {
    tupletEnters = r.readI8() || 1;
    tupletTimes = r.readI8() || 1;
  }
  return { value, dotted, doubleDotted, tupletEnters, tupletTimes };
}

function readNoteEffect(r: BigEndianReader): TgNoteEffect {
  const header = r.readHeader(3);
  const effect: TgNoteEffect = {};

  if ((header & EFFECT_BEND) !== 0) {
    const count = r.readI8();
    const pts: Array<{ position: number; value: number }> = [];
    for (let i = 0; i < count; i++) {
      const position = r.readI8();
      const value = r.readI8();
      pts.push({ position, value });
    }
    effect.bendPoints = pts;
  }
  if ((header & EFFECT_TREMOLO_BAR) !== 0) {
    const count = r.readI8();
    for (let i = 0; i < count; i++) {
      r.readI8(); // position
      r.readI8(); // value
    }
  }
  if ((header & EFFECT_HARMONIC) !== 0) {
    const type = r.readI8();
    if (type !== 1) {
      r.readI8(); // harmonic data
    }
    effect.harmonicType = type;
  }
  if ((header & EFFECT_GRACE) !== 0) {
    r.readHeader(); // grace flags
    r.readI8(); // fret
    r.readI8(); // duration
    r.readI8(); // dynamic
    r.readI8(); // transition
  }
  if ((header & EFFECT_TRILL) !== 0) {
    effect.trillFret = r.readI8();
    r.readI8(); // duration
  }
  if ((header & EFFECT_TREMOLO_PICKING) !== 0) {
    effect.tremoloPickingDuration = r.readI8();
  }

  effect.vibrato = (header & EFFECT_VIBRATO) !== 0;
  effect.dead = (header & EFFECT_DEAD) !== 0;
  effect.slide = (header & EFFECT_SLIDE) !== 0;
  effect.hammer = (header & EFFECT_HAMMER) !== 0;
  effect.ghost = (header & EFFECT_GHOST) !== 0;
  effect.accentuated = (header & EFFECT_ACCENTUATED) !== 0;
  effect.heavyAccentuated = (header & EFFECT_HEAVY_ACCENTUATED) !== 0;
  effect.palmMute = (header & EFFECT_PALM_MUTE) !== 0;
  effect.staccato = (header & EFFECT_STACCATO) !== 0;
  effect.tapping = (header & EFFECT_TAPPING) !== 0;
  effect.letRing = (header & EFFECT_LET_RING) !== 0;

  return effect;
}

/**
 * Parses TuxGuitar 1.2 / 1.3 / 1.5 binary `.tg` files.
 */
function parseTgBinary(bytes: Uint8Array): TgSong {
  const r = new BigEndianReader(bytes);
  const versionStr = r.readUnsignedByteString();
  if (!versionStr.includes('TuxGuitar File Format')) {
    throw new Error(`Not a valid TuxGuitar binary file (header: "${versionStr.slice(0, 32)}")`);
  }

  // Detect minor version: v1.3 / v1.5 have a global channel list; v1.2 embeds channels per track.
  const versionMatch = versionStr.match(/(\d+)\.(\d+)/);
  const major = versionMatch ? Number(versionMatch[1]) : 1;
  const minor = versionMatch ? Number(versionMatch[2]) : 2;
  const hasGlobalChannels = major > 1 || minor >= 3;

  const name = r.readUnsignedByteString();
  const artist = r.readUnsignedByteString();
  const album = r.readUnsignedByteString();
  const author = r.readUnsignedByteString();
  r.readUnsignedByteString(); // date
  r.readUnsignedByteString(); // copyright
  r.readUnsignedByteString(); // writer
  r.readUnsignedByteString(); // transcriber
  r.readIntegerString(); // comments

  const channels: TgChannel[] = [];
  if (hasGlobalChannels) {
    const channelCount = r.readU8();
    for (let i = 0; i < channelCount; i++) {
      const id = r.readI16();
      const bank = r.readU8();
      const program = r.readU8();
      const volume = r.readU8();
      r.readU8(); // balance
      r.readU8(); // chorus
      r.readU8(); // reverb
      r.readU8(); // phaser
      r.readU8(); // tremolo
      const chName = r.readUnsignedByteString();
      const paramCount = r.readI16();
      for (let p = 0; p < paramCount; p++) {
        r.readUnsignedByteString(); // key
        r.readIntegerString(); // value
      }
      channels.push({ id, bank, program, volume, name: chName });
    }
  }

  // Measure headers
  const headerCount = r.readI16();
  const measureHeaders: TgMeasureHeader[] = [];
  let prevNum = 4;
  let prevDen = 4;
  let prevTempo = 120;

  for (let i = 0; i < headerCount; i++) {
    const header = r.readHeader();
    let timeSigNum = prevNum;
    let timeSigDen = prevDen;
    let tempoBpm = prevTempo;

    if ((header & MEASURE_HEADER_TIMESIGNATURE) !== 0) {
      timeSigNum = r.readI8() || 4;
      const denDur = readDuration(r);
      timeSigDen = denDur.value || 4;
      prevNum = timeSigNum;
      prevDen = timeSigDen;
    }

    if ((header & MEASURE_HEADER_TEMPO) !== 0) {
      tempoBpm = r.readI16() || 120;
      prevTempo = tempoBpm;
    }

    const repeatOpen = (header & MEASURE_HEADER_REPEAT_OPEN) !== 0;
    const repeatClose = (header & MEASURE_HEADER_REPEAT_CLOSE) !== 0 ? r.readI16() : 0;
    const repeatAlternative = (header & MEASURE_HEADER_REPEAT_ALTERNATIVE) !== 0 ? r.readU8() : 0;

    let marker: string | undefined;
    if ((header & MEASURE_HEADER_MARKER) !== 0) {
      marker = r.readUnsignedByteString();
      r.readU8(); // R
      r.readU8(); // G
      r.readU8(); // B
    }

    if ((header & MEASURE_HEADER_TRIPLET_FEEL) !== 0) {
      r.readU8(); // triplet feel
    }

    measureHeaders.push({
      number: i + 1,
      timeSigNum,
      timeSigDen,
      tempoBpm,
      repeatOpen,
      repeatClose,
      repeatAlternative,
      marker,
    });
  }

  // Tracks
  const trackCount = r.readU8();
  const tracks: TgTrack[] = [];

  for (let t = 0; t < trackCount; t++) {
    const trackHeader = r.readHeader();
    const trackName = r.readUnsignedByteString();
    let channelId: number;

    if (hasGlobalChannels) {
      channelId = r.readI16();
    } else {
      // v1.2 inline channel block
      const ch1 = r.readU8();
      r.readU8(); // ch2
      const program = r.readU8();
      const volume = r.readU8();
      r.readU8(); // balance
      r.readU8(); // chorus
      r.readU8(); // reverb
      r.readU8(); // phaser
      r.readU8(); // tremolo
      channelId = channels.length + 1;
      channels.push({
        id: channelId,
        bank: ch1 === 9 ? 128 : 0,
        program,
        volume,
        name: trackName,
      });
    }

    const measures: TgMeasure[] = [];
    for (let m = 0; m < headerCount; m++) {
      const mHeader = r.readHeader();
      const beats: TgBeat[] = [];

      // Running voice state within measure (TuxGuitar delta-encodes flags, duration, velocity).
      const voiceState = [
        { flags: 0, duration: defaultDuration(), velocity: 95 },
        { flags: 0, duration: defaultDuration(), velocity: 95 },
      ];

      let beatHeader = BEAT_HAS_NEXT;
      while ((beatHeader & BEAT_HAS_NEXT) !== 0 && r.remaining > 0) {
        beatHeader = r.readHeader();
        const voices: TgVoice[] = [];

        for (let vIdx = 0; vIdx < 2; vIdx++) {
          const shift = vIdx * 2;
          if ((beatHeader & (BEAT_HAS_VOICE << shift)) !== 0) {
            if ((beatHeader & (BEAT_HAS_VOICE_CHANGES << shift)) !== 0) {
              voiceState[vIdx].flags = r.readHeader();
            }
            const vFlags = voiceState[vIdx].flags;
            if ((vFlags & VOICE_NEXT_DURATION) !== 0) {
              voiceState[vIdx].duration = readDuration(r);
            }

            const notes: TgNote[] = [];
            if ((vFlags & VOICE_HAS_NOTES) !== 0) {
              let noteHeader = NOTE_HAS_NEXT;
              while ((noteHeader & NOTE_HAS_NEXT) !== 0 && r.remaining > 0) {
                noteHeader = r.readHeader();
                const value = r.readI8();
                const stringNum = r.readI8();
                const tied = (noteHeader & NOTE_TIED) !== 0;
                if ((noteHeader & NOTE_VELOCITY) !== 0) {
                  voiceState[vIdx].velocity = r.readI8();
                }
                const effect = (noteHeader & NOTE_EFFECT) !== 0 ? readNoteEffect(r) : {};
                notes.push({
                  value,
                  string: stringNum,
                  tied,
                  velocity: voiceState[vIdx].velocity,
                  effect,
                });
              }
            }

            voices.push({
              empty: false,
              duration: cloneDuration(voiceState[vIdx].duration),
              notes,
            });
          } else {
            voices.push({
              empty: true,
              duration: defaultDuration(),
              notes: [],
            });
          }
        }

        if ((beatHeader & BEAT_HAS_STROKE) !== 0) {
          r.readI8(); // direction
          r.readI8(); // value
        }

        let chordName: string | undefined;
        if ((beatHeader & BEAT_HAS_CHORD) !== 0) {
          const chordStrings = r.readU8();
          chordName = r.readUnsignedByteString();
          r.readI8(); // first fret
          for (let s = 0; s < chordStrings; s++) {
            r.readI8(); // fret value
          }
        }

        let text: string | undefined;
        if ((beatHeader & BEAT_HAS_TEXT) !== 0) {
          text = r.readUnsignedByteString();
        }

        beats.push({ chordName, text, voices });
      }

      if ((mHeader & MEASURE_CLEF) !== 0) {
        r.readI8(); // clef
      }
      if ((mHeader & MEASURE_KEYSIGNATURE) !== 0) {
        r.readI8(); // key signature
      }

      measures.push({ beats });
    }

    const stringCount = r.readU8();
    const strings: number[] = [];
    for (let s = 0; s < stringCount; s++) {
      strings.push(r.readU8());
    }

    // Track offset in TuxGuitar is stored as (offset - MIN_OFFSET) where MIN_OFFSET = -24.
    const offset = -24 + r.readI8();
    r.readU8(); // R
    r.readU8(); // G
    r.readU8(); // B

    if ((trackHeader & TRACK_LYRICS) !== 0) {
      r.readI16(); // lyrics from measure
      r.readIntegerString(); // lyrics text
    }

    tracks.push({
      number: t + 1,
      name: trackName || `Track ${t + 1}`,
      channelId,
      strings,
      offset,
      measures,
    });
  }

  return {
    formatVersion: versionStr,
    name,
    artist,
    album,
    author,
    channels,
    measureHeaders,
    tracks,
  };
}

/**
 * Minimal ZIP entry extractor for TuxGuitar 2.0 `.tg` archives (`content.xml`)
 * using Web standard `DecompressionStream('deflate-raw')` (no external zip lib required).
 */
async function extractZipEntryText(zipBytes: Uint8Array, targetName: string): Promise<string | null> {
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  let pos = 0;

  while (pos + 30 <= zipBytes.byteLength) {
    const sig = view.getUint32(pos, true);
    if (sig !== 0x04034b50) break; // Local file header signature PK\x03\x04

    const flags = view.getUint16(pos + 6, true);
    const method = view.getUint16(pos + 8, true);
    let compSize = view.getUint32(pos + 18, true);
    const nameLen = view.getUint16(pos + 26, true);
    const extraLen = view.getUint16(pos + 28, true);
    const nameBytes = zipBytes.subarray(pos + 30, pos + 30 + nameLen);
    const entryName = new TextDecoder().decode(nameBytes);
    const dataStart = pos + 30 + nameLen + extraLen;

    // Handle data descriptor (flag bit 3) by scanning Central Directory if compSize == 0.
    if ((flags & 0x08) !== 0 && compSize === 0) {
      compSize = findCompressedSizeInCentralDirectory(zipBytes, entryName) ?? 0;
    }

    const compressed = zipBytes.subarray(dataStart, dataStart + compSize);
    if (entryName === targetName) {
      if (method === 0) {
        return new TextDecoder().decode(compressed);
      }
      if (method === 8) {
        const ds = new DecompressionStream('deflate-raw');
        const writer = ds.writable.getWriter();
        writer.write(new Uint8Array(compressed));
        writer.close();
        const decompressed = await new Response(ds.readable).arrayBuffer();
        return new TextDecoder().decode(decompressed);
      }
      throw new Error(`Unsupported ZIP compression method ${method} in .tg archive`);
    }

    pos = dataStart + compSize;
    if ((flags & 0x08) !== 0) {
      // Skip optional data descriptor (12 or 16 bytes)
      if (pos + 4 <= zipBytes.byteLength && view.getUint32(pos, true) === 0x08074b50) {
        pos += 16;
      } else {
        pos += 12;
      }
    }
  }
  return null;
}

function findCompressedSizeInCentralDirectory(zipBytes: Uint8Array, targetName: string): number | null {
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  for (let i = zipBytes.byteLength - 22; i >= 0; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      const cdOffset = view.getUint32(i + 16, true);
      const cdCount = view.getUint16(i + 10, true);
      let p = cdOffset;
      for (let e = 0; e < cdCount && p + 46 <= zipBytes.byteLength; e++) {
        if (view.getUint32(p, true) !== 0x02014b50) break;
        const compSize = view.getUint32(p + 20, true);
        const nameLen = view.getUint16(p + 28, true);
        const extraLen = view.getUint16(p + 30, true);
        const commentLen = view.getUint16(p + 32, true);
        const name = new TextDecoder().decode(zipBytes.subarray(p + 46, p + 46 + nameLen));
        if (name === targetName) return compSize;
        p += 46 + nameLen + extraLen + commentLen;
      }
      break;
    }
  }
  return null;
}

/**
 * Parses TuxGuitar 2.0 XML (`content.xml`).
 */
export function parseTg20Xml(xmlText: string): TgSong {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  const songNode = doc.querySelector('TGSong');
  if (!songNode) {
    throw new Error('Invalid TuxGuitar 2.0 XML: missing <TGSong>');
  }

  const directText = (parent: Element, tag: string): string => {
    for (const child of Array.from(parent.children)) {
      if (child.tagName === tag) return child.textContent?.trim() ?? '';
    }
    return '';
  };

  const channels: TgChannel[] = [];
  for (const ch of Array.from(songNode.children).filter((c) => c.tagName === 'TGChannel')) {
    channels.push({
      id: Number(directText(ch, 'id')) || channels.length + 1,
      bank: Number(directText(ch, 'bank')) || 0,
      program: Number(directText(ch, 'program')) || 25,
      volume: Number(directText(ch, 'volume')) || 100,
      name: directText(ch, 'name'),
    });
  }

  const measureHeaders: TgMeasureHeader[] = [];
  let prevNum = 4;
  let prevDen = 4;
  let prevTempo = 120;

  let mNum = 1;
  for (const mh of Array.from(songNode.children).filter((c) => c.tagName === 'TGMeasureHeader')) {
    const tsEl = Array.from(mh.children).find((c) => c.tagName === 'timeSignature');
    if (tsEl) {
      prevNum = Number(tsEl.getAttribute('numerator')) || prevNum;
      prevDen = Number(tsEl.getAttribute('denominator')) || prevDen;
    }
    const tempoEl = Array.from(mh.children).find((c) => c.tagName === 'tempo');
    if (tempoEl) {
      prevTempo = Number(tempoEl.textContent?.trim()) || prevTempo;
    }
    const repeatOpen = Array.from(mh.children).some((c) => c.tagName === 'repeatOpen');
    const repeatCloseEl = Array.from(mh.children).find((c) => c.tagName === 'repeatClose');
    const repeatClose = repeatCloseEl ? Number(repeatCloseEl.textContent?.trim()) || 0 : 0;

    let repeatAlternative = 0;
    const altEl = Array.from(mh.children).find((c) => c.tagName === 'repeatAlternative');
    if (altEl) {
      for (const a of Array.from(altEl.children).filter((c) => c.tagName === 'alternative')) {
        const altNum = Number(a.textContent?.trim()) || 0;
        if (altNum >= 1 && altNum <= 8) repeatAlternative |= 1 << (altNum - 1);
      }
    }

    const markerEl = Array.from(mh.children).find((c) => c.tagName === 'marker');
    measureHeaders.push({
      number: mNum++,
      timeSigNum: prevNum,
      timeSigDen: prevDen,
      tempoBpm: prevTempo,
      repeatOpen,
      repeatClose,
      repeatAlternative,
      marker: markerEl?.textContent?.trim() || undefined,
    });
  }

  const tracks: TgTrack[] = [];
  let tNum = 1;
  for (const tr of Array.from(songNode.children).filter((c) => c.tagName === 'TGTrack')) {
    const strings = Array.from(tr.children)
      .filter((c) => c.tagName === 'TGString')
      .map((c) => Number(c.textContent?.trim()) || 64);

    const measures: TgMeasure[] = [];
    for (const ms of Array.from(tr.children).filter((c) => c.tagName === 'TGMeasure')) {
      const beats: TgBeat[] = [];
      for (const bt of Array.from(ms.children).filter((c) => c.tagName === 'TGBeat')) {
        const chordEl = Array.from(bt.children).find((c) => c.tagName === 'chord');
        const chordName = chordEl ? directText(chordEl, 'name') || undefined : undefined;
        const textEl = Array.from(bt.children).find((c) => c.tagName === 'text');
        const text = textEl?.textContent?.trim() || undefined;

        const voices: TgVoice[] = [];
        for (const vc of Array.from(bt.children).filter((c) => c.tagName === 'voice')) {
          const durEl = Array.from(vc.children).find((c) => c.tagName === 'duration');
          const divEl = durEl ? Array.from(durEl.children).find((c) => c.tagName === 'divisionType') : undefined;
          const dottedAttr = durEl?.getAttribute('dotted') ?? '';
          const duration: TgDuration = {
            value: Number(durEl?.getAttribute('value')) || 4,
            dotted: dottedAttr === 'dotted',
            doubleDotted: dottedAttr === 'doubleDotted',
            tupletEnters: Number(divEl?.getAttribute('enters')) || 1,
            tupletTimes: Number(divEl?.getAttribute('times')) || 1,
          };

          const notes: TgNote[] = [];
          for (const nt of Array.from(vc.children).filter((c) => c.tagName === 'note')) {
            const hasTag = (tag: string) => Array.from(nt.children).some((c) => c.tagName === tag);
            const bendEl = Array.from(nt.children).find((c) => c.tagName === 'bend');
            const bendPoints = bendEl
              ? Array.from(bendEl.children)
                  .filter((c) => c.tagName === 'point')
                  .map((p) => ({
                    position: Number(p.getAttribute('position')) || 0,
                    value: Number(p.getAttribute('value')) || 0,
                  }))
              : undefined;

            notes.push({
              value: Number(nt.getAttribute('value')) || 0,
              string: Number(nt.getAttribute('string')) || 1,
              tied: nt.getAttribute('tiedNote') === 'true',
              velocity: Number(nt.getAttribute('velocity')) || 95,
              effect: {
                vibrato: hasTag('vibrato'),
                dead: hasTag('deadNote'),
                slide: hasTag('slide'),
                hammer: hasTag('hammer'),
                ghost: hasTag('ghostNote'),
                accentuated: hasTag('accentuatedNote'),
                heavyAccentuated: hasTag('heavyAccentuatedNote'),
                palmMute: hasTag('palmMute'),
                staccato: hasTag('staccato'),
                tapping: hasTag('tapping'),
                letRing: hasTag('letRing'),
                bendPoints,
              },
            });
          }

          const emptyAttr = vc.getAttribute('empty');
          voices.push({
            empty: emptyAttr !== null ? emptyAttr === 'true' : notes.length === 0,
            duration,
            notes,
          });
        }

        beats.push({ chordName, text, voices });
      }
      measures.push({ beats });
    }

    tracks.push({
      number: tNum++,
      name: directText(tr, 'name') || `Track ${tNum}`,
      channelId: Number(directText(tr, 'channelId')) || 1,
      strings: strings.length > 0 ? strings : [64, 59, 55, 50, 45, 40],
      offset: Number(directText(tr, 'offset')) || 0,
      measures,
    });
  }

  return {
    formatVersion: 'TuxGuitar 2.0',
    name: directText(songNode, 'name'),
    artist: directText(songNode, 'artist'),
    album: directText(songNode, 'album'),
    author: directText(songNode, 'author'),
    channels,
    measureHeaders,
    tracks,
  };
}

/**
 * Top-level TuxGuitar `.tg` parser: auto-detects v2.0 (ZIP/XML) vs v1.2/1.3/1.5 (binary).
 */
export async function parseTuxGuitarBytes(bytes: Uint8Array): Promise<TgSong> {
  // Check for ZIP magic (TuxGuitar 2.0+)
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04) {
    const xml = await extractZipEntryText(bytes, 'content.xml');
    if (!xml) {
      throw new Error('TuxGuitar 2.0 archive is missing content.xml');
    }
    return parseTg20Xml(xml);
  }

  // Plain XML fallback
  if (bytes.length > 10 && bytes[0] === 0x3c) {
    return parseTg20Xml(new TextDecoder().decode(bytes));
  }

  return parseTgBinary(bytes);
}

function escapeTexString(input: string): string {
  return (input || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ');
}

function formatNoteEffects(note: TgNote): string {
  const fx: string[] = [];
  const e = note.effect;
  if (e.dead) fx.push('x');
  if (e.ghost) fx.push('g');
  if (e.hammer) fx.push('h');
  if (e.slide) fx.push('sl');
  if (e.vibrato) fx.push('v');
  if (e.palmMute) fx.push('pm');
  if (e.staccato) fx.push('st');
  if (e.letRing) fx.push('lr');
  if (e.accentuated) fx.push('ac');
  if (e.heavyAccentuated) fx.push('hac');
  if (e.harmonicType === 1) fx.push('nh');
  else if (e.harmonicType === 2) fx.push('ah');
  else if (e.harmonicType === 3) fx.push('th');
  else if (e.harmonicType === 4) fx.push('ph');
  else if (e.harmonicType === 5) fx.push('sh');

  if (e.bendPoints && e.bendPoints.length >= 2) {
    // TuxGuitar bend values are in quarter-tones (2 = half step, 4 = full step),
    // which matches alphaTex bend point units directly!
    const vals = e.bendPoints.map((p) => Math.max(0, Math.min(12, Math.round(p.value)))).join(' ');
    fx.push(`b (${vals})`);
  }

  return fx.length > 0 ? `{${fx.join(' ')}}` : '';
}

function formatBeatEffects(beat: TgBeat, dur: TgDuration): string {
  const fx: string[] = [];
  if (dur.dotted) fx.push('d');
  if (dur.doubleDotted) fx.push('dd');
  if (dur.tupletEnters > 1 && dur.tupletEnters !== dur.tupletTimes) {
    fx.push(`tu ${dur.tupletEnters}`);
  }
  if (beat.chordName) {
    fx.push(`ch "${escapeTexString(beat.chordName)}"`);
  }
  if (beat.text) {
    fx.push(`txt "${escapeTexString(beat.text)}"`);
  }
  return fx.length > 0 ? `{${fx.join(' ')}}` : '';
}

/**
 * Converts a parsed TuxGuitar `TgSong` into valid alphaTex for alphaTab rendering & playback.
 */
export function tgSongToAlphaTex(song: TgSong): string {
  const lines: string[] = [];
  const initialTempo = song.measureHeaders[0]?.tempoBpm || 120;

  lines.push(`\\title "${escapeTexString(song.name || 'Untitled TuxGuitar Song')}"`);
  if (song.artist) lines.push(`\\artist "${escapeTexString(song.artist)}"`);
  if (song.album) lines.push(`\\album "${escapeTexString(song.album)}"`);
  lines.push(`\\tempo ${Math.max(20, Math.min(360, initialTempo))}`);
  lines.push('.');

  for (const track of song.tracks) {
    const channel = song.channels.find((c) => c.id === track.channelId);
    const isPercussion = channel?.bank === 128;

    const shortName = track.name.slice(0, 8) || `T${track.number}`;
    lines.push(`\\track "${escapeTexString(track.name)}" "${escapeTexString(shortName)}"`);

    if (isPercussion) {
      lines.push('\\staff {score}');
      lines.push('\\instrument percussion');
    } else {
      lines.push('\\staff {score tabs}');
      const tuningStrings = track.strings.length > 0 ? track.strings : [64, 59, 55, 50, 45, 40];
      // alphaTex \tuning expects strings from highest (string 1) to lowest (string N).
      lines.push(`\\tuning ${tuningStrings.map((m) => midiToNoteName(m)).join(' ')}`);
      if (track.offset > 0) {
        lines.push(`\\capo ${track.offset}`);
      }
      if (channel && channel.program >= 0 && channel.program <= 127) {
        lines.push(`\\instrument ${channel.program}`);
      }
    }

    let lastNum = -1;
    let lastDen = -1;
    let lastTempo = initialTempo;

    for (let mIdx = 0; mIdx < song.measureHeaders.length; mIdx++) {
      const hdr = song.measureHeaders[mIdx];
      const measure = track.measures[mIdx];
      const tokens: string[] = [];

      if (hdr.marker) {
        tokens.push(`\\section "${escapeTexString(hdr.marker)}"`);
      }
      if (hdr.timeSigNum !== lastNum || hdr.timeSigDen !== lastDen) {
        tokens.push(`\\ts ${hdr.timeSigNum} ${hdr.timeSigDen}`);
        lastNum = hdr.timeSigNum;
        lastDen = hdr.timeSigDen;
      }
      if (mIdx > 0 && hdr.tempoBpm !== lastTempo) {
        tokens.push(`\\tempo ${Math.max(20, Math.min(360, hdr.tempoBpm))}`);
        lastTempo = hdr.tempoBpm;
      }
      if (hdr.repeatOpen) {
        tokens.push('\\ro');
      }
      if (hdr.repeatAlternative > 0) {
        const endings: number[] = [];
        for (let b = 0; b < 8; b++) {
          if ((hdr.repeatAlternative & (1 << b)) !== 0) endings.push(b + 1);
        }
        if (endings.length > 0) {
          tokens.push(`\\ae (${endings.join(' ')})`);
        }
      }

      // Render primary voice (voice 0) beats
      const beats = measure?.beats ?? [];
      let emittedBeat = false;
      for (const beat of beats) {
        const v0 = beat.voices[0];
        if (!v0 || v0.empty) continue;

        const durVal = [1, 2, 4, 8, 16, 32, 64].includes(v0.duration.value) ? v0.duration.value : 4;
        const beatFx = formatBeatEffects(beat, v0.duration);

        if (v0.notes.length === 0) {
          tokens.push(`:${durVal} r${beatFx}`);
        } else if (v0.notes.length === 1) {
          const n = v0.notes[0];
          const fretTok = n.tied ? '-' : n.effect.dead ? 'x' : String(Math.max(0, n.value));
          const strNum = Math.max(1, n.string);
          const noteFx = formatNoteEffects(n);
          tokens.push(`:${durVal} ${fretTok}.${strNum}${noteFx}${beatFx}`);
        } else {
          const inner = v0.notes
            .map((n) => {
              const fretTok = n.tied ? '-' : n.effect.dead ? 'x' : String(Math.max(0, n.value));
              const strNum = Math.max(1, n.string);
              const noteFx = formatNoteEffects(n);
              return `${fretTok}.${strNum}${noteFx}`;
            })
            .join(' ');
          tokens.push(`:${durVal} (${inner})${beatFx}`);
        }
        emittedBeat = true;
      }

      if (!emittedBeat) {
        tokens.push(':1 r');
      }

      if (hdr.repeatClose > 0) {
        // TuxGuitar stores repeatClose as the number of *extra* repeats (1 = play twice total),
        // whereas alphaTex \rc expects total play count (>= 2).
        tokens.push(`\\rc ${Math.max(2, hdr.repeatClose + 1)}`);
      }

      lines.push(`${tokens.join(' ')} |`);
    }
  }

  return lines.join('\n');
}

export async function convertTuxGuitarToAlphaTex(bytes: Uint8Array): Promise<{ song: TgSong; alphaTex: string }> {
  const song = await parseTuxGuitarBytes(bytes);
  const alphaTex = tgSongToAlphaTex(song);
  return { song, alphaTex };
}
