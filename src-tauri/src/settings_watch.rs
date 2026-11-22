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
const DEBOUNCE: Duration = Duration::from_millis(80);

pub fn spawn(app: AppHandle, path: PathBuf) -> notify::Result<()> {
    let dir = path.parent().map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."));
    std::fs::create_dir_all(&dir).map_err(notify::Error::io)?;
    let (tx, rx) = mpsc::channel::<()>();
    let file_name = path.file_name().map(|n| n.to_owned());

    let mut watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
        if let Ok(ev) = res {
            if ev.paths.iter().any(|p| p.file_name() == file_name.as_deref()) {
                let _ = tx.send(());
            }
        }
    })?;
    watcher.watch(&dir, RecursiveMode::NonRecursive)?;

    std::thread::Builder::new()
        .name("settings-watch".into())
        .spawn(move || {
            let _watcher = watcher; // keep alive for the thread's lifetime
            while rx.recv().is_ok() {
                // Collapse a burst of events into one reload.
                while rx.recv_timeout(DEBOUNCE).is_ok() {}
                let snapshot = app.state::<AppState>().settings.lock().unwrap().reload();
                if let Some(err) = &snapshot.error {
                    log::warn!("settings.json not applied: {err}");
                }
                let _ = app.emit(EVENT, snapshot);
            }
        })
        .map_err(notify::Error::io)?;
    Ok(())
}
