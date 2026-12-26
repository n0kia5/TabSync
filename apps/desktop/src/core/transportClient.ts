import type { TransportPacket, UdpStatus } from './types';

export type TransportListener = (packet: TransportPacket, receivedAtPerfMs: number) => void;
export type ConnectionListener = (status: UdpStatus) => void;

export const INITIAL_TRANSPORT: TransportPacket = {
  sequence: 0,
  timestampUs: 0,
  playing: false,
  recording: false,
  looping: false,
  isHeartbeat: true,
  hasPosBeats: true,
  posBeats: 0,
  posSamples: 0,
  sampleRate: 48000,
  hasTempo: true,
  tempoBpm: 120,
  hasBarInfo: true,
  barNumber: 0,
  barStartBeats: 0,
  hasTimeSig: true,
  timeSigNum: 4,
  timeSigDen: 4,
  hasLoopRange: false,
  loopStartBeats: 0,
  loopEndBeats: 16,
};

export const INITIAL_UDP_STATUS: UdpStatus = {
  listening: false,
  port: 39281,
  connected: false,
  bindError: null,
  packetsReceived: 0,
};

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

/**
 * Connects to the Tauri Rust backend UDP receiver events (`tabsync://transport`, `tabsync://connection`).
 */
export async function subscribeTauriTransport(
  onTransport: TransportListener,
  onConnection: ConnectionListener,
): Promise<() => void> {
  if (!isTauriRuntime()) {
    return () => {};
  }

  const [{ listen }, { invoke }] = await Promise.all([
    import('@tauri-apps/api/event'),
    import('@tauri-apps/api/core'),
  ]);

  try {
    const initial = await invoke<UdpStatus>('get_udp_status');
    onConnection(initial);
  } catch {
    // Ignore if command isn't ready yet.
  }

  const unlistenTransport = await listen<TransportPacket>('tabsync://transport', (event) => {
    onTransport(event.payload, performance.now());
  });

  const unlistenConnection = await listen<UdpStatus>('tabsync://connection', (event) => {
    onConnection(event.payload);
  });

  return () => {
    unlistenTransport();
    unlistenConnection();
  };
}

export async function setBackendUdpPort(port: number): Promise<UdpStatus | null> {
  if (!isTauriRuntime()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<UdpStatus>('set_udp_port', { port });
}

export interface TabFilePayload {
  path: string;
  fileName: string;
  extension: string;
  dataBase64: string;
}

export async function openTabFileDialog(): Promise<TabFilePayload | null> {
  if (!isTauriRuntime()) return null;
  const [{ open }, { invoke }] = await Promise.all([
    import('@tauri-apps/plugin-dialog'),
    import('@tauri-apps/api/core'),
  ]);

  const selected = await open({
    multiple: false,
    title: 'TABファイルを開く (Guitar Pro / TuxGuitar / MusicXML)',
    filters: [
      {
        name: 'TAB Files',
        extensions: ['gp', 'gp3', 'gp4', 'gp5', 'gpx', 'tg', 'xml', 'mxl', 'atex', 'alphatex'],
      },
      { name: 'Guitar Pro', extensions: ['gp', 'gp3', 'gp4', 'gp5', 'gpx'] },
      { name: 'TuxGuitar', extensions: ['tg'] },
      { name: 'MusicXML / alphaTex', extensions: ['xml', 'mxl', 'atex', 'alphatex'] },
    ],
  });

  if (!selected || typeof selected !== 'string') {
    return null;
  }

  return invoke<TabFilePayload>('read_tab_file', { path: selected });
}

export async function readTabFilePath(path: string): Promise<TabFilePayload | null> {
  if (!isTauriRuntime()) return null;
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<TabFilePayload>('read_tab_file', { path });
}

export function base64ToUint8Array(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Built-in Virtual DAW Transport Simulator.
 * Mimics Cubase sending UDP packets at 60 Hz so users can test sync, loops,
 * tempo changes, and offsets even without Cubase running.
 */
export class VirtualDawSimulator {
  private timerId: number | null = null;
  private lastTickPerf = 0;
  private seq = 0;
  private state: TransportPacket = { ...INITIAL_TRANSPORT };
  private listener: TransportListener;

  constructor(listener: TransportListener) {
    this.listener = listener;
  }

  public getState(): TransportPacket {
    return { ...this.state };
  }

  public startLoop(): void {
    if (this.timerId !== null) return;
    this.lastTickPerf = performance.now();
    this.timerId = window.setInterval(() => this.tick(), 16);
  }

  public stopLoop(): void {
    if (this.timerId !== null) {
      window.clearInterval(this.timerId);
      this.timerId = null;
    }
  }

  public setPlaying(playing: boolean): void {
    this.state.playing = playing;
    this.lastTickPerf = performance.now();
    this.emit();
  }

  public togglePlay(): void {
    this.setPlaying(!this.state.playing);
  }

  public stopAndRewind(): void {
    this.state.playing = false;
    this.setBeats(this.state.looping ? this.state.loopStartBeats : 0);
  }

  public setTempo(bpm: number): void {
    this.state.tempoBpm = Math.max(20, Math.min(360, bpm));
    this.state.hasTempo = true;
    this.emit();
  }

  public setLoop(enabled: boolean, startBeats?: number, endBeats?: number): void {
    this.state.looping = enabled;
    this.state.hasLoopRange = enabled;
    if (startBeats !== undefined) this.state.loopStartBeats = Math.max(0, startBeats);
    if (endBeats !== undefined) this.state.loopEndBeats = Math.max(this.state.loopStartBeats + 1, endBeats);
    this.emit();
  }

  public setBeats(beats: number): void {
    const clamped = Math.max(0, beats);
    const beatsPerBar = this.state.timeSigNum * (4 / this.state.timeSigDen);
    this.state.posBeats = clamped;
    this.state.hasPosBeats = true;
    this.state.barNumber = Math.floor(clamped / beatsPerBar);
    this.state.barStartBeats = this.state.barNumber * beatsPerBar;
    this.state.hasBarInfo = true;
    this.state.posSamples = Math.round((clamped / (this.state.tempoBpm / 60)) * this.state.sampleRate);
    this.lastTickPerf = performance.now();
    this.emit();
  }

  private tick(): void {
    const now = performance.now();
    const dtSec = Math.max(0, (now - this.lastTickPerf) / 1000);
    this.lastTickPerf = now;

    if (this.state.playing) {
      let next = this.state.posBeats + dtSec * (this.state.tempoBpm / 60);
      if (
        this.state.looping &&
        this.state.hasLoopRange &&
        this.state.loopEndBeats > this.state.loopStartBeats &&
        next >= this.state.loopEndBeats
      ) {
        next = this.state.loopStartBeats + ((next - this.state.loopStartBeats) % (this.state.loopEndBeats - this.state.loopStartBeats));
      }
      const beatsPerBar = this.state.timeSigNum * (4 / this.state.timeSigDen);
      this.state.posBeats = next;
      this.state.barNumber = Math.floor(next / beatsPerBar);
      this.state.barStartBeats = this.state.barNumber * beatsPerBar;
      this.state.posSamples = Math.round((next / (this.state.tempoBpm / 60)) * this.state.sampleRate);
      this.emit();
    }
  }

  private emit(): void {
    this.seq++;
    this.state.sequence = this.seq;
    this.state.timestampUs = Math.round(performance.now() * 1000);
    this.state.isHeartbeat = !this.state.playing;
    this.listener({ ...this.state }, performance.now());
  }
}
