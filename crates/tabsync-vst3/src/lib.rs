use nih_plug::prelude::*;
use std::net::{Ipv4Addr, SocketAddrV4, UdpSocket};
use std::num::NonZeroU32;
use std::sync::atomic::{AtomicBool, AtomicI32, AtomicI64, AtomicU16, AtomicU32, AtomicU64, Ordering};
use std::sync::Arc;
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};
use tabsync_protocol::{TransportPacket, DEFAULT_PORT};

/// Lock-free atomic snapshot written on the real-time audio thread and polled by
/// the background UDP sender thread. Uses a sequence counter (seqlock) in safe
/// Rust so the audio thread never locks or allocates.
struct AtomicTransportSlot {
    epoch: AtomicU64,
    dirty: AtomicBool,
    enabled: AtomicBool,
    port: AtomicU16,

    playing: AtomicBool,
    recording: AtomicBool,
    looping: AtomicBool,
    has_pos_beats: AtomicBool,
    pos_beats_bits: AtomicU64,
    pos_samples: AtomicI64,
    sample_rate_bits: AtomicU64,
    has_tempo: AtomicBool,
    tempo_bits: AtomicU64,
    has_bar_info: AtomicBool,
    bar_number: AtomicI32,
    bar_start_bits: AtomicU64,
    has_time_sig: AtomicBool,
    time_sig_num: AtomicU32,
    time_sig_den: AtomicU32,
    has_loop_range: AtomicBool,
    loop_start_bits: AtomicU64,
    loop_end_bits: AtomicU64,
}

impl AtomicTransportSlot {
    fn new(port: u16) -> Self {
        Self {
            epoch: AtomicU64::new(0),
            dirty: AtomicBool::new(false),
            enabled: AtomicBool::new(true),
            port: AtomicU16::new(port),
            playing: AtomicBool::new(false),
            recording: AtomicBool::new(false),
            looping: AtomicBool::new(false),
            has_pos_beats: AtomicBool::new(false),
            pos_beats_bits: AtomicU64::new(0.0f64.to_bits()),
            pos_samples: AtomicI64::new(0),
            sample_rate_bits: AtomicU64::new(48_000.0f64.to_bits()),
            has_tempo: AtomicBool::new(true),
            tempo_bits: AtomicU64::new(120.0f64.to_bits()),
            has_bar_info: AtomicBool::new(false),
            bar_number: AtomicI32::new(0),
            bar_start_bits: AtomicU64::new(0.0f64.to_bits()),
            has_time_sig: AtomicBool::new(true),
            time_sig_num: AtomicU32::new(4),
            time_sig_den: AtomicU32::new(4),
            has_loop_range: AtomicBool::new(false),
            loop_start_bits: AtomicU64::new(0.0f64.to_bits()),
            loop_end_bits: AtomicU64::new(0.0f64.to_bits()),
        }
    }

    #[inline]
    fn write(&self, transport: &Transport, enabled: bool, port: u16) {
        self.enabled.store(enabled, Ordering::Relaxed);
        self.port.store(port, Ordering::Relaxed);

        // Begin write: move epoch to an odd number.
        let e = self.epoch.load(Ordering::Relaxed);
        self.epoch.store(e.wrapping_add(1), Ordering::Release);

        self.playing.store(transport.playing, Ordering::Relaxed);
        self.recording.store(transport.recording, Ordering::Relaxed);

        let pos_beats = transport.pos_beats();
        self.has_pos_beats.store(pos_beats.is_some(), Ordering::Relaxed);
        self.pos_beats_bits
            .store(pos_beats.unwrap_or(0.0).to_bits(), Ordering::Relaxed);

        self.pos_samples
            .store(transport.pos_samples().unwrap_or(0), Ordering::Relaxed);
        self.sample_rate_bits
            .store(f64::from(transport.sample_rate).to_bits(), Ordering::Relaxed);

        self.has_tempo
            .store(transport.tempo.is_some(), Ordering::Relaxed);
        self.tempo_bits
            .store(transport.tempo.unwrap_or(120.0).to_bits(), Ordering::Relaxed);

        let bar_number = transport.bar_number();
        let bar_start = transport.bar_start_pos_beats();
        self.has_bar_info
            .store(bar_number.is_some() || bar_start.is_some(), Ordering::Relaxed);
        self.bar_number
            .store(bar_number.unwrap_or(0), Ordering::Relaxed);
        self.bar_start_bits
            .store(bar_start.unwrap_or(0.0).to_bits(), Ordering::Relaxed);

        let has_ts =
            transport.time_sig_numerator.is_some() && transport.time_sig_denominator.is_some();
        self.has_time_sig.store(has_ts, Ordering::Relaxed);
        self.time_sig_num
            .store(transport.time_sig_numerator.unwrap_or(4).max(1) as u32, Ordering::Relaxed);
        self.time_sig_den
            .store(transport.time_sig_denominator.unwrap_or(4).max(1) as u32, Ordering::Relaxed);

        let loop_beats = transport.loop_range_beats();
        let looping = loop_beats.is_some();
        self.looping.store(looping, Ordering::Relaxed);
        self.has_loop_range.store(looping, Ordering::Relaxed);
        if let Some((start, end)) = loop_beats {
            self.loop_start_bits.store(start.to_bits(), Ordering::Relaxed);
            self.loop_end_bits.store(end.to_bits(), Ordering::Relaxed);
        } else {
            self.loop_start_bits.store(0.0f64.to_bits(), Ordering::Relaxed);
            self.loop_end_bits.store(0.0f64.to_bits(), Ordering::Relaxed);
        }

        // Commit write: move epoch to next even number.
        self.epoch.store(e.wrapping_add(2), Ordering::Release);
        self.dirty.store(true, Ordering::Release);
    }

    fn read_consistent(&self) -> Option<(TransportPacket, bool, u16)> {
        for _ in 0..8 {
            let e1 = self.epoch.load(Ordering::Acquire);
            if e1 & 1 == 1 {
                std::hint::spin_loop();
                continue;
            }

            let enabled = self.enabled.load(Ordering::Relaxed);
            let port = self.port.load(Ordering::Relaxed);
            let packet = TransportPacket {
                sequence: 0,
                timestamp_us: 0,
                playing: self.playing.load(Ordering::Relaxed),
                recording: self.recording.load(Ordering::Relaxed),
                looping: self.looping.load(Ordering::Relaxed),
                is_heartbeat: false,
                has_pos_beats: self.has_pos_beats.load(Ordering::Relaxed),
                pos_beats: f64::from_bits(self.pos_beats_bits.load(Ordering::Relaxed)),
                pos_samples: self.pos_samples.load(Ordering::Relaxed),
                sample_rate: f64::from_bits(self.sample_rate_bits.load(Ordering::Relaxed)),
                has_tempo: self.has_tempo.load(Ordering::Relaxed),
                tempo_bpm: f64::from_bits(self.tempo_bits.load(Ordering::Relaxed)),
                has_bar_info: self.has_bar_info.load(Ordering::Relaxed),
                bar_number: self.bar_number.load(Ordering::Relaxed),
                bar_start_beats: f64::from_bits(self.bar_start_bits.load(Ordering::Relaxed)),
                has_time_sig: self.has_time_sig.load(Ordering::Relaxed),
                time_sig_num: self.time_sig_num.load(Ordering::Relaxed).min(u16::MAX as u32) as u16,
                time_sig_den: self.time_sig_den.load(Ordering::Relaxed).min(u16::MAX as u32) as u16,
                has_loop_range: self.has_loop_range.load(Ordering::Relaxed),
                loop_start_beats: f64::from_bits(self.loop_start_bits.load(Ordering::Relaxed)),
                loop_end_beats: f64::from_bits(self.loop_end_bits.load(Ordering::Relaxed)),
            };

            let e2 = self.epoch.load(Ordering::Acquire);
            if e1 == e2 {
                return Some((packet, enabled, port));
            }
        }
        None
    }
}

#[derive(Params)]
struct TabSyncBridgeParams {
    #[id = "enabled"]
    pub enabled: BoolParam,

    #[id = "port"]
    pub port: IntParam,
}

impl Default for TabSyncBridgeParams {
    fn default() -> Self {
        Self {
            enabled: BoolParam::new("Sync Enabled", true),
            port: IntParam::new(
                "UDP Port",
                i32::from(DEFAULT_PORT),
                IntRange::Linear {
                    min: 1024,
                    max: 65535,
                },
            ),
        }
    }
}

pub struct TabSyncBridge {
    params: Arc<TabSyncBridgeParams>,
    slot: Arc<AtomicTransportSlot>,
    stop_flag: Arc<AtomicBool>,
    sender_thread: Option<JoinHandle<()>>,
}

impl Default for TabSyncBridge {
    fn default() -> Self {
        Self {
            params: Arc::new(TabSyncBridgeParams::default()),
            slot: Arc::new(AtomicTransportSlot::new(DEFAULT_PORT)),
            stop_flag: Arc::new(AtomicBool::new(false)),
            sender_thread: None,
        }
    }
}

impl TabSyncBridge {
    fn ensure_sender_thread(&mut self) {
        if self.sender_thread.is_some() {
            return;
        }
        self.stop_flag.store(false, Ordering::Release);
        let thread_slot = Arc::clone(&self.slot);
        let thread_stop = Arc::clone(&self.stop_flag);
        self.sender_thread = thread::Builder::new()
            .name("tabsync-udp-sender".to_string())
            .spawn(move || run_udp_sender(thread_slot, thread_stop))
            .ok();
    }
}

impl Drop for TabSyncBridge {
    fn drop(&mut self) {
        self.stop_flag.store(true, Ordering::Release);
        if let Some(handle) = self.sender_thread.take() {
            let _ = handle.join();
        }
    }
}

fn run_udp_sender(slot: Arc<AtomicTransportSlot>, stop_flag: Arc<AtomicBool>) {
    let socket = match UdpSocket::bind(SocketAddrV4::new(Ipv4Addr::LOCALHOST, 0)) {
        Ok(s) => s,
        Err(_) => return,
    };
    let _ = socket.set_nonblocking(true);

    let start = Instant::now();
    let mut seq: u64 = 0;
    let mut last_sent = TransportPacket::default();
    let mut last_send_time = Instant::now() - Duration::from_secs(1);

    // ~125 Hz loop while active; sends immediately on state changes and keeps a
    // 250 ms heartbeat alive while stopped so TabSync shows Cubase as connected.
    const POLL_INTERVAL: Duration = Duration::from_millis(8);
    const HEARTBEAT_INTERVAL: Duration = Duration::from_millis(250);

    while !stop_flag.load(Ordering::Acquire) {
        if let Some((mut packet, enabled, port)) = slot.read_consistent() {
            if enabled {
                let is_dirty = slot.dirty.swap(false, Ordering::AcqRel);
                let changed = packet.transport_changed(&last_sent);
                let elapsed = last_send_time.elapsed();
                let need_heartbeat = elapsed >= HEARTBEAT_INTERVAL;

                if (is_dirty && (packet.playing || changed)) || need_heartbeat {
                    seq = seq.wrapping_add(1);
                    packet.sequence = seq;
                    packet.timestamp_us = start.elapsed().as_micros() as u64;
                    packet.is_heartbeat = !packet.playing && !changed;

                    let raw = packet.encode();
                    let dest = SocketAddrV4::new(Ipv4Addr::LOCALHOST, port);
                    let _ = socket.send_to(&raw, dest);

                    last_sent = packet;
                    last_send_time = Instant::now();
                }
            }
        }
        thread::sleep(POLL_INTERVAL);
    }
}

impl Plugin for TabSyncBridge {
    const NAME: &'static str = "TabSync Bridge";
    const VENDOR: &'static str = "TabSync";
    const URL: &'static str = "https://github.com/tabsync";
    const EMAIL: &'static str = "";
    const VERSION: &'static str = env!("CARGO_PKG_VERSION");

    // Pass-through stereo + mono support so Cubase lets users drop it on any track.
    const AUDIO_IO_LAYOUTS: &'static [AudioIOLayout] = &[
        AudioIOLayout {
            main_input_channels: NonZeroU32::new(2),
            main_output_channels: NonZeroU32::new(2),
            ..AudioIOLayout::const_default()
        },
        AudioIOLayout {
            main_input_channels: NonZeroU32::new(1),
            main_output_channels: NonZeroU32::new(1),
            ..AudioIOLayout::const_default()
        },
    ];

    const MIDI_INPUT: MidiConfig = MidiConfig::None;
    const MIDI_OUTPUT: MidiConfig = MidiConfig::None;
    const SAMPLE_ACCURATE_AUTOMATION: bool = false;

    type SysExMessage = ();
    type BackgroundTask = ();

    fn params(&self) -> Arc<dyn Params> {
        self.params.clone()
    }

    fn initialize(
        &mut self,
        _audio_io_layout: &AudioIOLayout,
        _buffer_config: &BufferConfig,
        _context: &mut impl InitContext<Self>,
    ) -> bool {
        self.ensure_sender_thread();
        true
    }

    fn process(
        &mut self,
        _buffer: &mut Buffer,
        _aux: &mut AuxiliaryBuffers,
        context: &mut impl ProcessContext<Self>,
    ) -> ProcessStatus {
        let transport = context.transport();
        let enabled = self.params.enabled.value();
        let port = self.params.port.value().clamp(1024, 65535) as u16;
        self.slot.write(transport, enabled, port);

        // Transparent audio pass-through; keep receiving callbacks even when silent.
        ProcessStatus::KeepAlive
    }
}

impl Vst3Plugin for TabSyncBridge {
    const VST3_CLASS_ID: [u8; 16] = *b"TabSyncBridgeV01";
    const VST3_SUBCATEGORIES: &'static [Vst3SubCategory] = &[
        Vst3SubCategory::Fx,
        Vst3SubCategory::Tools,
        Vst3SubCategory::Analyzer,
    ];
}

impl ClapPlugin for TabSyncBridge {
    const CLAP_ID: &'static str = "dev.tabsync.bridge";
    const CLAP_DESCRIPTION: Option<&'static str> =
        Some("Streams DAW transport state over localhost UDP to TabSync");
    const CLAP_MANUAL_URL: Option<&'static str> = None;
    const CLAP_SUPPORT_URL: Option<&'static str> = None;
    const CLAP_FEATURES: &'static [ClapFeature] = &[ClapFeature::Utility, ClapFeature::Analyzer];
}

nih_export_vst3!(TabSyncBridge);
nih_export_clap!(TabSyncBridge);
