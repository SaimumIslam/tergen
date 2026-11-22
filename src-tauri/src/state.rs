use std::sync::Mutex;
use std::time::Instant;
use tergen_core::process::ProcessRegistry;
use tergen_core::settings::SettingsStore;

pub struct AppState {
    pub started: Instant,
    pub settings: Mutex<SettingsStore>,
    pub processes: ProcessRegistry,
}
