//! Local history (editor-plan.md feature 11) and EditorConfig (feature 15)
//! commands. Snapshots are taken on save, on outside writes the watcher
//! reports and on open; all of it on the blocking pool, failing quietly.

use crate::error::{IpcError, IpcResult};
use crate::project::{blocking, now_ms};
use crate::state::AppState;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, State};
use tergen_core::local_history::{Entry, Source};

/// Outside writes larger than this (files per watcher batch) aren't copied.
const MAX_BATCH: usize = 200;

fn root(state: &AppState) -> IpcResult<PathBuf> {
    state
        .project
        .lock()
        .unwrap()
        .as_ref()
        .map(|p| p.root.clone())
        .ok_or_else(|| IpcError::Invalid("No project is open.".into()))
}

/// `Some(days)` when local history is on.
fn enabled(state: &AppState) -> Option<u32> {
    let s = state.settings.lock().unwrap();
    let s = s.settings();
    s.local_history_enabled.then_some(s.local_history_days)
}

/// A recorder to move into a blocking task, or `None` when the feature is off.
pub fn recorder(state: &AppState) -> Option<impl Fn(&Path, &str, &str, Source) + Send + 'static> {
    let days = enabled(state)?;
    let store = state.local_history.clone();
    Some(move |root: &Path, path: &str, text: &str, source: Source| {
        if let Err(e) = store.record(root, path, text, source, now_ms(), days) {
            log::debug!("local history not saved for {path}: {e}");
        }
    })
}

/// Copy files from disk in the background (opened, or written by something else).
pub fn record_files(app: &AppHandle, root: PathBuf, paths: Vec<String>, source: Source) {
    let state = app.state::<AppState>();
    let Some(days) = enabled(&state) else { return };
    // A big batch is a checkout or a generator, not an agent edit: git has
    // those files already, and copying thousands would stall the disk.
    if paths.is_empty() || paths.len() > MAX_BATCH {
        return;
    }
    let store = state.local_history.clone();
    tauri::async_runtime::spawn_blocking(move || {
        for p in paths {
            if let Err(e) = store.record_file(&root, &p, source, now_ms(), days) {
                log::debug!("local history: {p}: {e}");
            }
        }
    });
}

/// Drop old snapshots of a project, in the background.
pub fn prune(app: &AppHandle, root: PathBuf) {
    let state = app.state::<AppState>();
    let days = state.settings.lock().unwrap().settings().local_history_days;
    let store = state.local_history.clone();
    tauri::async_runtime::spawn_blocking(move || store.prune_project(&root, now_ms(), days));
}

/// Snapshots of a project file, newest first.
#[tauri::command]
pub async fn local_history_list(path: String, state: State<'_, AppState>) -> IpcResult<Vec<Entry>> {
    let root = root(&state)?;
    let store = state.local_history.clone();
    blocking(move || Ok(store.list(&root, &path))).await
}

#[tauri::command]
pub async fn local_history_read(
    path: String,
    id: String,
    state: State<'_, AppState>,
) -> IpcResult<String> {
    let root = root(&state)?;
    let store = state.local_history.clone();
    blocking(move || {
        store
            .read(&root, &path, &id)
            .map_err(|e| IpcError::Invalid(format!("That copy is gone ({e}).")))
    })
    .await
}

/// `.editorconfig` properties for a project file; `None` when off or none apply.
#[tauri::command]
pub async fn editorconfig_resolve(
    path: String,
    state: State<'_, AppState>,
) -> IpcResult<Option<tergen_core::editorconfig::EditorConfig>> {
    if !state.settings.lock().unwrap().settings().editor_editor_config {
        return Ok(None);
    }
    let root = root(&state)?;
    blocking(move || {
        let c = tergen_core::editorconfig::resolve(&root, &path);
        Ok((!c.is_empty()).then_some(c))
    })
    .await
}
