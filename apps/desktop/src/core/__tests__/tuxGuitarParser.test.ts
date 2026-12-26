import { describe, expect, it } from 'vitest';
import { convertTuxGuitarToAlphaTex, parseTg20Xml, tgSongToAlphaTex } from '../tuxGuitarParser';

/**
 * Helper to synthesize a valid TuxGuitar 1.2 binary `.tg` stream for testing.
 */
function buildSampleTg12Binary(): Uint8Array {
  const bytes: number[] = [];
  const pushU8 = (v: number) => bytes.push(v & 0xff);
  const pushI16 = (v: number) => {
    bytes.push((v >> 8) & 0xff, v & 0xff);
  };
  const pushI32 = (v: number) => {
    bytes.push((v >> 24) & 0xff, (v >> 16) & 0xff, (v >> 8) & 0xff, v & 0xff);
  };
  const pushU8Str = (s: string) => {
    pushU8(s.length);
    for (let i = 0; i < s.length; i++) pushI16(s.charCodeAt(i));
  };
  const pushI32Str = (s: string) => {
    pushI32(s.length);
    for (let i = 0; i < s.length; i++) pushI16(s.charCodeAt(i));
  };

  // Version header
  pushU8Str('TuxGuitar File Format - 1.2');
  // Song metadata
  pushU8Str('Test Riff'); // name
  pushU8Str('Naoki'); // artist
  pushU8Str('Studio'); // album
  pushU8Str(''); // author
  pushU8Str(''); // date
  pushU8Str(''); // copyright
  pushU8Str(''); // writer
  pushU8Str(''); // transcriber
  pushI32Str(''); // comments

  // 1 measure header (4/4, 140 BPM, repeat open, marker "Intro")
  pushI16(1);
  // header flags: TIMESIG(0x01) | TEMPO(0x02) | REPEAT_OPEN(0x04) | MARKER(0x20)
  pushU8(0x01 | 0x02 | 0x04 | 0x20);
  pushU8(4); // numerator
  pushU8(0); // denominator duration flags
  pushU8(4); // denominator = quarter
  pushI16(140); // tempo 140 BPM
  pushU8Str('Intro'); // marker title
  pushU8(255);
  pushU8(128);
  pushU8(0); // marker RGB

  // 1 track
  pushU8(1);
  pushU8(0); // track flags
  pushU8Str('Distortion Guitar');
  // v1.2 inline channel (9 bytes)
  pushU8(0); // ch1
  pushU8(1); // ch2
  pushU8(30); // GM Distortion Guitar
  pushU8(100); // vol
  pushU8(64); // bal
  pushU8(0);
  pushU8(0);
  pushU8(0);
  pushU8(0);

  // Measure 0
  pushU8(0); // measure flags (default treble, key C)
  // Beat 0: voice 0 present (0x10) | voice 0 changes (0x20), no next beat (0x01 unset)
  pushU8(0x10 | 0x20);
  // Voice 0 flags: HAS_NOTES(0x01) | NEXT_DURATION(0x02)
  pushU8(0x01 | 0x02);
  // Duration: 8th note (value = 8), dotted = false
  pushU8(0);
  pushU8(8);
  // Note 0: no next note, has effect (0x04)
  pushU8(0x04);
  pushU8(7); // fret 7
  pushU8(5); // string 5 (A string)
  // 3-byte effect header: PALM_MUTE (0x002000) | VIBRATO (0x000040)
  pushU8(0x00);
  pushU8(0x20);
  pushU8(0x40);

  // Strings (6 standard guitar strings E4..E2)
  pushU8(6);
  for (const midi of [64, 59, 55, 50, 45, 40]) pushU8(midi);
  pushU8(24); // offset 0 (-24 + 24)
  pushU8(56);
  pushU8(189);
  pushU8(248); // RGB color

  return new Uint8Array(bytes);
}

describe('TuxGuitar (.tg) parser', () => {
  it('parses TuxGuitar 1.2 binary stream and emits valid alphaTex', async () => {
    const raw = buildSampleTg12Binary();
    const { song, alphaTex } = await convertTuxGuitarToAlphaTex(raw);

    expect(song.name).toBe('Test Riff');
    expect(song.artist).toBe('Naoki');
    expect(song.measureHeaders).toHaveLength(1);
    expect(song.measureHeaders[0].tempoBpm).toBe(140);
    expect(song.measureHeaders[0].marker).toBe('Intro');
    expect(song.tracks).toHaveLength(1);
    expect(song.tracks[0].strings).toEqual([64, 59, 55, 50, 45, 40]);

    expect(alphaTex).toContain('\\title "Test Riff"');
    expect(alphaTex).toContain('\\tempo 140');
    expect(alphaTex).toContain('\\tuning E4 B3 G3 D3 A2 E2');
    expect(alphaTex).toContain('\\section "Intro"');
    expect(alphaTex).toContain('\\ro');
    expect(alphaTex).toContain(':8 7.5{v pm}');
  });

  it('converts TuxGuitar 2.0 XML song data into alphaTex', () => {
    // Minimal DOMParser-free check if running in Node vs jsdom; test tgSongToAlphaTex directly
    const xmlCheck = typeof DOMParser !== 'undefined';
    if (xmlCheck) {
      const song = parseTg20Xml(`
        <TuxGuitarFile>
          <TGSong>
            <name>TG2 Song</name>
            <artist>Studio</artist>
            <album></album>
            <author></author>
            <TGChannel><id>1</id><bank>0</bank><program>29</program><volume>100</volume><name>Gtr</name></TGChannel>
            <TGMeasureHeader><timeSignature numerator="4" denominator="4"/><tempo>128</tempo></TGMeasureHeader>
            <TGTrack>
              <name>Lead</name>
              <channelId>1</channelId>
              <TGString>64</TGString><TGString>59</TGString><TGString>55</TGString>
              <TGString>50</TGString><TGString>45</TGString><TGString>40</TGString>
              <TGMeasure>
                <TGBeat>
                  <voice><duration value="4"/><note value="12" string="1"><vibrato/></note></voice>
                </TGBeat>
              </TGMeasure>
            </TGTrack>
          </TGSong>
        </TuxGuitarFile>
      `);
      const tex = tgSongToAlphaTex(song);
      expect(tex).toContain('\\title "TG2 Song"');
      expect(tex).toContain(':4 12.1{v}');
    } else {
      const tex = tgSongToAlphaTex({
        formatVersion: 'TuxGuitar 2.0',
        name: 'TG2 Song',
        artist: 'Studio',
        album: '',
        author: '',
        channels: [{ id: 1, bank: 0, program: 29, volume: 100, name: 'Gtr' }],
        measureHeaders: [
          {
            number: 1,
            timeSigNum: 4,
            timeSigDen: 4,
            tempoBpm: 128,
            repeatOpen: false,
            repeatClose: 0,
            repeatAlternative: 0,
          },
        ],
        tracks: [
          {
            number: 1,
            name: 'Lead',
            channelId: 1,
            strings: [64, 59, 55, 50, 45, 40],
            offset: 0,
            measures: [
              {
                beats: [
                  {
                    voices: [
                      {
                        empty: false,
                        duration: { value: 4, dotted: false, doubleDotted: false, tupletEnters: 1, tupletTimes: 1 },
                        notes: [{ value: 12, string: 1, tied: false, velocity: 95, effect: { vibrato: true } }],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      });
      expect(tex).toContain('\\title "TG2 Song"');
      expect(tex).toContain(':4 12.1{v}');
    }
  });
});
