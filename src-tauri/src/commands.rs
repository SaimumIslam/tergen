use crate::error::{IpcError, IpcResult};
use crate::state::AppState;
use serde::Serialize;
use tauri::Emitter;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;
use tergen_core::settings::Snapshot;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    version: String,
    platform: &'static str,
}

#[tauri::command]
pub fn app_info(app: AppHandle) -> AppInfo {
    AppInfo { version: app.package_info().version.to_string(), platform: std::env::consts::OS }
}

/// Called by the UI after its first paint. Logs cold-start time; with
/// `TERGEN_MEASURE_STARTUP=1` it prints `startup_ms=<n>` and exits, for CI.
#[tauri::command]
pub fn app_ready(app: AppHandle, state: State<'_, AppState>) {
    let ms = state.started.elapsed().as_millis();
    log::info!("startup: first paint after {ms} ms");
    if std::env::var_os("TERGEN_MEASURE_STARTUP").is_some() {
        println!("startup_ms={ms}");
        app.exit(0);
    }
}

#[tauri::command]
pub fn settings_get(state: State<'_, AppState>) -> Snapshot {
    state.settings.lock().unwrap().snapshot()
}

/// Change one setting in `settings.json` (e.g. the theme picker), keeping
/// the file's comments. The new snapshot is pushed like a file edit.
#[tauri::command]
pub fn settings_set(
    app: AppHandle,
    state: State<'_, AppState>,
    key: String,
    value: serde_json::Value,
) -> IpcResult<Snapshot> {
    let snapshot = state.settings.lock().unwrap().set(&key, &value).map_err(IpcError::Invalid)?;
    let _ = app.emit(crate::settings_watch::EVENT, snapshot.clone());
    Ok(snapshot)
}

fn keybindings_path(state: &AppState) -> std::path::PathBuf {
    let store = state.settings.lock().unwrap();
    tergen_core::keybindings::path_in(store.path().parent().unwrap_or(std::path::Path::new(".")))
}

/// `keybindings.json`, parsed (the UI merges it over the defaults).
#[tauri::command]
pub fn keybindings_get(
    state: State<'_, AppState>,
) -> tergen_core::keybindings::KeybindingsSnapshot {
    tergen_core::keybindings::load(&keybindings_path(&state))
}

/// Create the commented default `keybindings.json` if it's missing.
#[tauri::command]
pub fn keybindings_ensure(state: State<'_, AppState>) -> IpcResult<()> {
    Ok(tergen_core::keybindings::ensure(&keybindings_path(&state))?)
}

/// Create `settings.json` with documented defaults if missing, then open it.
/// Until the built-in editor lands (Phase 2) it opens in the system editor.
#[tauri::command]
pub fn settings_open(app: AppHandle, state: State<'_, AppState>) -> IpcResult<String> {
    let path = {
        let store = state.settings.lock().unwrap();
        store.ensure_file()?;
        store.path().to_path_buf()
    };
    let path_str = path.to_string_lossy().into_owned();
    app.opener()
        .open_path(&path_str, None::<&str>)
        .map_err(|e| IpcError::Internal(e.to_string()))?;
    Ok(path_str)
}

/// Frontend errors and logs end up in the same stderr log as the backend's.
#[tauri::command]
pub fn log_frontend(level: String, message: String) {
    let level = match level.as_str() {
        "error" => log::Level::Error,
        "warn" => log::Level::Warn,
        "debug" => log::Level::Debug,
        _ => log::Level::Info,
    };
    log::log!(target: "frontend", level, "{message}");
}
