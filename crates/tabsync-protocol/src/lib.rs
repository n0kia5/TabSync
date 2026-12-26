//! Shared binary UDP transport protocol between the TabSync VST3 bridge plugin
//! and the TabSync desktop application.
//!
//! Designed for zero-allocation encoding/decoding on both sides so that the audio
//! bridge can transmit Cubase/DAW transport snapshots at 60-120 Hz with sub-millisecond
//! loopback latency.

pub const MAGIC: [u8; 4] = *b"TSYN";
pub const PROTOCOL_VERSION: u16 = 1;
pub const DEFAULT_PORT: u16 = 39281;
pub const DEFAULT_HOST: &str = "127.0.0.1";
pub const PACKET_SIZE: usize = 88;

pub mod flags {
    pub const PLAYING: u16 = 1 << 0;
    pub const RECORDING: u16 = 1 << 1;
    pub const LOOPING: u16 = 1 << 2;
    pub const HAS_POS_BEATS: u16 = 1 << 3;
    pub const HAS_TEMPO: u16 = 1 << 4;
    pub const HAS_TIME_SIG: u16 = 1 << 5;
    pub const HAS_BAR_INFO: u16 = 1 << 6;
    pub const HAS_LOOP_RANGE: u16 = 1 << 7;
    pub const IS_HEARTBEAT: u16 = 1 << 8;
}

/// Snapshot of DAW transport state transmitted from `TabSyncBridge.vst3`.
#[derive(Debug, Clone, Copy, PartialEq)]
#[cfg_attr(feature = "serde", derive(serde::Serialize, serde::Deserialize))]
#[cfg_attr(feature = "serde", serde(rename_all = "camelCase"))]
pub struct TransportPacket {
    pub sequence: u64,
    pub timestamp_us: u64,
    pub playing: bool,
    pub recording: bool,
    pub looping: bool,
    pub is_heartbeat: bool,

    pub has_pos_beats: bool,
    pub pos_beats: f64,

    pub pos_samples: i64,
    pub sample_rate: f64,

    pub has_tempo: bool,
    pub tempo_bpm: f64,

    pub has_bar_info: bool,
    pub bar_number: i32,
    pub bar_start_beats: f64,

    pub has_time_sig: bool,
    pub time_sig_num: u16,
    pub time_sig_den: u16,

    pub has_loop_range: bool,
    pub loop_start_beats: f64,
    pub loop_end_beats: f64,
}

impl Default for TransportPacket {
    fn default() -> Self {
        Self {
            sequence: 0,
            timestamp_us: 0,
            playing: false,
            recording: false,
            looping: false,
            is_heartbeat: false,
            has_pos_beats: false,
            pos_beats: 0.0,
            pos_samples: 0,
            sample_rate: 48_000.0,
            has_tempo: true,
            tempo_bpm: 120.0,
            has_bar_info: false,
            bar_number: 0,
            bar_start_beats: 0.0,
            has_time_sig: true,
            time_sig_num: 4,
            time_sig_den: 4,
            has_loop_range: false,
            loop_start_beats: 0.0,
            loop_end_beats: 0.0,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DecodeError {
    InvalidLength(usize),
    InvalidMagic([u8; 4]),
    UnsupportedVersion(u16),
}

impl core::fmt::Display for DecodeError {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        match self {
            Self::InvalidLength(len) => write!(f, "expected {PACKET_SIZE} bytes, got {len}"),
            Self::InvalidMagic(m) => write!(f, "invalid packet magic: {m:?}"),
            Self::UnsupportedVersion(v) => write!(f, "unsupported protocol version: {v}"),
        }
    }
}

impl std::error::Error for DecodeError {}

impl TransportPacket {
    /// Encode this packet into a fixed 88-byte little-endian buffer without allocating.
    pub fn encode(&self) -> [u8; PACKET_SIZE] {
        let mut buf = [0u8; PACKET_SIZE];

        let mut f = 0u16;
        if self.playing {
            f |= flags::PLAYING;
        }
        if self.recording {
            f |= flags::RECORDING;
        }
        if self.looping {
            f |= flags::LOOPING;
        }
        if self.has_pos_beats {
            f |= flags::HAS_POS_BEATS;
        }
        if self.has_tempo {
            f |= flags::HAS_TEMPO;
        }
        if self.has_time_sig {
            f |= flags::HAS_TIME_SIG;
        }
        if self.has_bar_info {
            f |= flags::HAS_BAR_INFO;
        }
        if self.has_loop_range {
            f |= flags::HAS_LOOP_RANGE;
        }
        if self.is_heartbeat {
            f |= flags::IS_HEARTBEAT;
        }

        buf[0..4].copy_from_slice(&MAGIC);
        buf[4..6].copy_from_slice(&PROTOCOL_VERSION.to_le_bytes());
        buf[6..8].copy_from_slice(&f.to_le_bytes());
        buf[8..16].copy_from_slice(&self.sequence.to_le_bytes());
        buf[16..24].copy_from_slice(&self.timestamp_us.to_le_bytes());
        buf[24..32].copy_from_slice(&self.pos_beats.to_le_bytes());
        buf[32..40].copy_from_slice(&self.pos_samples.to_le_bytes());
        buf[40..48].copy_from_slice(&self.sample_rate.to_le_bytes());
        buf[48..56].copy_from_slice(&self.tempo_bpm.to_le_bytes());
        buf[56..64].copy_from_slice(&self.bar_start_beats.to_le_bytes());
        buf[64..72].copy_from_slice(&self.loop_start_beats.to_le_bytes());
        buf[72..80].copy_from_slice(&self.loop_end_beats.to_le_bytes());
        buf[80..84].copy_from_slice(&self.bar_number.to_le_bytes());
        buf[84..86].copy_from_slice(&self.time_sig_num.to_le_bytes());
        buf[86..88].copy_from_slice(&self.time_sig_den.to_le_bytes());

        buf
    }

    /// Decode a packet from raw UDP bytes.
    pub fn decode(bytes: &[u8]) -> Result<Self, DecodeError> {
        if bytes.len() < PACKET_SIZE {
            return Err(DecodeError::InvalidLength(bytes.len()));
        }

        let magic: [u8; 4] = bytes[0..4].try_into().unwrap();
        if magic != MAGIC {
            return Err(DecodeError::InvalidMagic(magic));
        }

        let version = u16::from_le_bytes(bytes[4..6].try_into().unwrap());
        if version != PROTOCOL_VERSION {
            return Err(DecodeError::UnsupportedVersion(version));
        }

        let f = u16::from_le_bytes(bytes[6..8].try_into().unwrap());

        Ok(Self {
            sequence: u64::from_le_bytes(bytes[8..16].try_into().unwrap()),
            timestamp_us: u64::from_le_bytes(bytes[16..24].try_into().unwrap()),
            playing: (f & flags::PLAYING) != 0,
            recording: (f & flags::RECORDING) != 0,
            looping: (f & flags::LOOPING) != 0,
            is_heartbeat: (f & flags::IS_HEARTBEAT) != 0,
            has_pos_beats: (f & flags::HAS_POS_BEATS) != 0,
            pos_beats: f64::from_le_bytes(bytes[24..32].try_into().unwrap()),
            pos_samples: i64::from_le_bytes(bytes[32..40].try_into().unwrap()),
            sample_rate: f64::from_le_bytes(bytes[40..48].try_into().unwrap()),
            has_tempo: (f & flags::HAS_TEMPO) != 0,
            tempo_bpm: f64::from_le_bytes(bytes[48..56].try_into().unwrap()),
            has_bar_info: (f & flags::HAS_BAR_INFO) != 0,
            bar_start_beats: f64::from_le_bytes(bytes[56..64].try_into().unwrap()),
            has_loop_range: (f & flags::HAS_LOOP_RANGE) != 0,
            loop_start_beats: f64::from_le_bytes(bytes[64..72].try_into().unwrap()),
            loop_end_beats: f64::from_le_bytes(bytes[72..80].try_into().unwrap()),
            bar_number: i32::from_le_bytes(bytes[80..84].try_into().unwrap()),
            has_time_sig: (f & flags::HAS_TIME_SIG) != 0,
            time_sig_num: u16::from_le_bytes(bytes[84..86].try_into().unwrap()),
            time_sig_den: u16::from_le_bytes(bytes[86..88].try_into().unwrap()),
        })
    }

    /// True if transport fields that affect synchronization changed meaningfully.
    pub fn transport_changed(&self, other: &Self) -> bool {
        self.playing != other.playing
            || self.recording != other.recording
            || self.looping != other.looping
            || self.bar_number != other.bar_number
            || self.time_sig_num != other.time_sig_num
            || self.time_sig_den != other.time_sig_den
            || (self.pos_beats - other.pos_beats).abs() > 1e-4
            || (self.tempo_bpm - other.tempo_bpm).abs() > 1e-3
            || (self.loop_start_beats - other.loop_start_beats).abs() > 1e-4
            || (self.loop_end_beats - other.loop_end_beats).abs() > 1e-4
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_transport_packet() {
        let packet = TransportPacket {
            sequence: 42,
            timestamp_us: 1_234_567,
            playing: true,
            recording: false,
            looping: true,
            is_heartbeat: false,
            has_pos_beats: true,
            pos_beats: 17.375,
            pos_samples: 441_000,
            sample_rate: 48_000.0,
            has_tempo: true,
            tempo_bpm: 138.5,
            has_bar_info: true,
            bar_number: 4,
            bar_start_beats: 16.0,
            has_time_sig: true,
            time_sig_num: 7,
            time_sig_den: 8,
            has_loop_range: true,
            loop_start_beats: 16.0,
            loop_end_beats: 32.0,
        };

        let raw = packet.encode();
        assert_eq!(raw.len(), PACKET_SIZE);
        let decoded = TransportPacket::decode(&raw).expect("valid packet should decode");
        assert_eq!(decoded, packet);
    }

    #[test]
    fn rejects_invalid_magic_and_short_buffer() {
        assert_eq!(
            TransportPacket::decode(&[0u8; 10]),
            Err(DecodeError::InvalidLength(10))
        );
        let mut raw = TransportPacket::default().encode();
        raw[0] = b'X';
        assert_eq!(
            TransportPacket::decode(&raw),
            Err(DecodeError::InvalidMagic(*b"XSYN"))
        );
    }
}
