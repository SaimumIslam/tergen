use std::collections::HashMap;
use std::sync::atomic::AtomicU32;
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tergen_core::process::ProcessRegistry;
use tergen_core::pty::PtySession;
use tergen_core::settings::SettingsStore;

pub struct AppState {
    pub started: Instant,
    pub settings: Mutex<SettingsStore>,
    pub processes: Arc<ProcessRegistry>,
    pub sessions: Mutex<HashMap<u32, Arc<PtySession>>>,
    pub next_session_id: AtomicU32,
}
