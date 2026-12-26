use serde::{Deserialize, Serialize};
use std::fs;
use std::net::{Ipv4Addr, SocketAddrV4, UdpSocket};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tabsync_protocol::{TransportPacket, DEFAULT_PORT, PACKET_SIZE};
use tauri::{AppHandle, Emitter, Manager, State};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UdpStatus {
    pub listening: bool,
    pub port: u16,
    pub connected: bool,
    pub bind_error: Option<String>,
    pub packets_received: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TabFilePayload {
    pub path: String,
    pub file_name: String,
    pub extension: String,
    pub data_base64: String,
}

struct UdpSharedState {
    desired_port: AtomicU16,
    rebind_requested: AtomicBool,
    listening: AtomicBool,
    connected: AtomicBool,
    packets_received: AtomicU64,
    bind_error: Mutex<Option<String>>,
}

impl UdpSharedState {
    fn new(port: u16) -> Self {
        Self {
            desired_port: AtomicU16::new(port),
            rebind_requested: AtomicBool::new(false),
            listening: AtomicBool::new(false),
            connected: AtomicBool::new(false),
            packets_received: AtomicU64::new(0),
            bind_error: Mutex::new(None),
        }
    }

    fn snapshot(&self) -> UdpStatus {
        UdpStatus {
            listening: self.listening.load(Ordering::Acquire),
            port: self.desired_port.load(Ordering::Acquire),
            connected: self.connected.load(Ordering::Acquire),
            bind_error: self.bind_error.lock().ok().and_then(|g| g.clone()),
            packets_received: self.packets_received.load(Ordering::Acquire),
        }
    }
}

fn spawn_udp_listener(app: AppHandle, shared: Arc<UdpSharedState>) {
    let _ = thread::Builder::new()
        .name("tabsync-udp-receiver".to_string())
        .spawn(move || {
            let mut active_port = shared.desired_port.load(Ordering::Acquire);
            let mut socket = bind_udp(active_port, &shared);
            let _ = app.emit("tabsync://connection", shared.snapshot());

            let mut buf = [0u8; 512];
            let mut last_seq: u64 = 0;
            let mut last_packet_at: Option<Instant> = None;

            loop {
                if shared.rebind_requested.swap(false, Ordering::AcqRel) {
                    active_port = shared.desired_port.load(Ordering::Acquire);
                    socket = bind_udp(active_port, &shared);
                    shared.connected.store(false, Ordering::Release);
                    last_seq = 0;
                    last_packet_at = None;
                    let _ = app.emit("tabsync://connection", shared.snapshot());
                }

                let Some(ref sock) = socket else {
                    thread::sleep(Duration::from_millis(250));
                    // Retry bind periodically if previous bind failed.
                    socket = bind_udp(active_port, &shared);
                    if socket.is_some() {
                        let _ = app.emit("tabsync://connection", shared.snapshot());
                    }
                    continue;
                };

                match sock.recv_from(&mut buf) {
                    Ok((len, _addr)) if len >= PACKET_SIZE => {
                        if let Ok(packet) = TransportPacket::decode(&buf[..len]) {
                            let now = Instant::now();
                            let stale_gap = last_packet_at
                                .map(|t| now.duration_since(t) > Duration::from_secs(1))
                                .unwrap_or(true);

                            // Accept monotonically newer packets, or handle DAW/plugin restarts
                            // where sequence resets near zero.
                            let accept =
                                packet.sequence > last_seq || packet.sequence <= 5 || stale_gap;

                            if accept {
                                last_seq = packet.sequence;
                                last_packet_at = Some(now);
                                shared.packets_received.fetch_add(1, Ordering::Relaxed);

                                let was_connected = shared.connected.swap(true, Ordering::AcqRel);
                                if !was_connected {
                                    let _ = app.emit("tabsync://connection", shared.snapshot());
                                }
                                let _ = app.emit("tabsync://transport", packet);
                            }
                        }
                    }
                    Ok(_) => {}
                    Err(_) => {
                        // Read timeout: check if DAW heartbeat expired.
                        if let Some(last) = last_packet_at {
                            if last.elapsed() > Duration::from_millis(1200)
                                && shared.connected.swap(false, Ordering::AcqRel)
                            {
                                let _ = app.emit("tabsync://connection", shared.snapshot());
                            }
                        }
                    }
                }
            }
        });
}

fn bind_udp(port: u16, shared: &UdpSharedState) -> Option<UdpSocket> {
    let addr = SocketAddrV4::new(Ipv4Addr::LOCALHOST, port);
    match UdpSocket::bind(addr) {
        Ok(sock) => {
            let _ = sock.set_read_timeout(Some(Duration::from_millis(150)));
            shared.listening.store(true, Ordering::Release);
            if let Ok(mut guard) = shared.bind_error.lock() {
                *guard = None;
            }
            Some(sock)
        }
        Err(err) => {
            shared.listening.store(false, Ordering::Release);
            if let Ok(mut guard) = shared.bind_error.lock() {
                *guard = Some(format!("UDP port {port} bind failed: {err}"));
            }
            None
        }
    }
}

#[tauri::command]
fn get_udp_status(state: State<'_, Arc<UdpSharedState>>) -> UdpStatus {
    state.snapshot()
}

#[tauri::command]
fn set_udp_port(port: u16, state: State<'_, Arc<UdpSharedState>>) -> Result<UdpStatus, String> {
    if port < 1024 {
        return Err("Port must be between 1024 and 65535".to_string());
    }
    state.desired_port.store(port, Ordering::Release);
    state.rebind_requested.store(true, Ordering::Release);
    Ok(state.snapshot())
}

#[tauri::command]
fn read_tab_file(path: String) -> Result<TabFilePayload, String> {
    let path_buf = PathBuf::from(&path);
    let bytes = fs::read(&path_buf).map_err(|e| format!("Failed to read file '{path}': {e}"))?;
    let file_name = path_buf
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Untitled")
        .to_string();
    let extension = path_buf
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_lowercase();

    Ok(TabFilePayload {
        path,
        file_name,
        extension,
        data_base64: encode_base64(&bytes),
    })
}

#[tauri::command]
fn load_sync_profiles(app: AppHandle) -> Result<String, String> {
    let path = profiles_file_path(&app)?;
    if !path.exists() {
        return Ok("{}".to_string());
    }
    fs::read_to_string(&path).map_err(|e| format!("Failed to load sync profiles: {e}"))
}

#[tauri::command]
fn save_sync_profiles(app: AppHandle, json: String) -> Result<(), String> {
    let path = profiles_file_path(&app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed to create config dir: {e}"))?;
    }
    fs::write(&path, json).map_err(|e| format!("Failed to save sync profiles: {e}"))
}

fn profiles_file_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Could not resolve app data dir: {e}"))?;
    Ok(dir.join("sync_profiles.json"))
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;

        out.push(TABLE[((n >> 18) & 63) as usize] as char);
        out.push(TABLE[((n >> 12) & 63) as usize] as char);
        if chunk.len() > 1 {
            out.push(TABLE[((n >> 6) & 63) as usize] as char);
        } else {
            out.push('=');
        }
        if chunk.len() > 2 {
            out.push(TABLE[(n & 63) as usize] as char);
        } else {
            out.push('=');
        }
    }
    out
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let shared = Arc::new(UdpSharedState::new(DEFAULT_PORT));
    let listener_state = Arc::clone(&shared);

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(shared)
        .setup(move |app| {
            spawn_udp_listener(app.handle().clone(), listener_state);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_udp_status,
            set_udp_port,
            read_tab_file,
            load_sync_profiles,
            save_sync_profiles,
        ])
        .run(tauri::generate_context!())
        .expect("error while running TabSync desktop application");
}
