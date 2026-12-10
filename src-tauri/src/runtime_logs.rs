//! Inline runtime logs (editor-plan.md feature 10): one local socket per
//! plain shell session, only while `runtimeLogs.enabled` is on.

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tergen_core::runtime_logs::LogEntry;

pub const LOG_EVENT: &str = "runtime://log";

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Payload {
    session: u32,
    #[serde(flatten)]
    entry: LogEntry,
}

#[cfg(unix)]
static LISTENERS: std::sync::Mutex<
    Option<std::collections::HashMap<u32, tergen_core::runtime_logs::Listener>>,
> = std::sync::Mutex::new(None);

/// Env vars that load the hook for session `id`; empty when unavailable.
#[cfg(unix)]
pub fn session_env(
    app: &AppHandle,
    id: u32,
    existing_node_options: Option<&str>,
) -> Vec<(String, String)> {
    use tergen_core::runtime_logs::{install_hook, node_options, Listener};
    let Ok(dir) = app.path().app_cache_dir() else { return vec![] };
    let hook = match install_hook(&dir) {
        Ok(h) => h,
        Err(e) => {
            log::warn!("runtime logs: could not write the hook: {e}");
            return vec![];
        }
    };
    let sock = std::env::temp_dir().join(format!("tergen-{}-{id}.sock", std::process::id()));
    let handle = app.clone();
    let listener = match Listener::start(&sock, move |entry| {
        let _ = handle.emit(LOG_EVENT, Payload { session: id, entry });
    }) {
        Ok(l) => l,
        Err(e) => {
            log::warn!("runtime logs: could not listen on {}: {e}", sock.display());
            return vec![];
        }
    };
    LISTENERS.lock().unwrap().get_or_insert_with(Default::default).insert(id, listener);
    vec![
        ("NODE_OPTIONS".into(), node_options(existing_node_options, &hook)),
        ("TERGEN_LOG_SOCKET".into(), sock.to_string_lossy().into_owned()),
    ]
}

#[cfg(not(unix))]
pub fn session_env(_app: &AppHandle, _id: u32, _existing: Option<&str>) -> Vec<(String, String)> {
    vec![]
}

/// The session ended: stop listening and remove its socket.
pub fn session_ended(id: u32) {
    #[cfg(unix)]
    if let Some(m) = LISTENERS.lock().unwrap().as_mut() {
        m.remove(&id);
    }
    #[cfg(not(unix))]
    let _ = id;
}
