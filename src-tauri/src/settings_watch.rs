//! Reloads `settings.json` when it changes on disk and pushes the new snapshot
//! to the UI. Watches the parent directory, because editors often save by
//! writing a temp file and renaming it over the original.

use crate::state::AppState;
use notify::{RecursiveMode, Watcher};
use std::path::PathBuf;
use std::sync::mpsc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

pub const EVENT: &str = "settings://changed";
pub const KEYBINDINGS_EVENT: &str = "keybindings://changed";
const DEBOUNCE: Duration = Duration::from_millis(80);

pub fn spawn(app: AppHandle, path: PathBuf) -> notify::Result<()> {
    let dir = path.parent().map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."));
    std::fs::create_dir_all(&dir).map_err(notify::Error::io)?;
    let (tx, rx) = mpsc::channel::<bool>();
    let file_name = path.file_name().map(|n| n.to_owned());
    let keys_name = std::ffi::OsString::from(tergen_core::keybindings::FILE_NAME);
    let keys_path = tergen_core::keybindings::path_in(&dir);

    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if let Ok(ev) = res {
            if ev.paths.iter().any(|p| p.file_name() == file_name.as_deref()) {
                let _ = tx.send(false);
            }
            if ev.paths.iter().any(|p| p.file_name() == Some(keys_name.as_os_str())) {
                let _ = tx.send(true);
            }
        }
    })?;
    watcher.watch(&dir, RecursiveMode::NonRecursive)?;

    std::thread::Builder::new()
        .name("settings-watch".into())
        .spawn(move || {
            let _watcher = watcher; // keep alive for the thread's lifetime
            while let Ok(first) = rx.recv() {
                // Collapse a burst of events into one reload per file.
                let (mut settings, mut keys) = (!first, first);
                while let Ok(k) = rx.recv_timeout(DEBOUNCE) {
                    if k {
                        keys = true;
                    } else {
                        settings = true;
                    }
                }
                if settings {
                    let snapshot = app.state::<AppState>().settings.lock().unwrap().reload();
                    if let Some(err) = &snapshot.error {
                        log::warn!("settings.json not applied: {err}");
                    }
                    let _ = app.emit(EVENT, snapshot);
                }
                if keys {
                    let _ = app.emit(KEYBINDINGS_EVENT, tergen_core::keybindings::load(&keys_path));
                }
            }
        })
        .map_err(notify::Error::io)?;
    Ok(())
}
