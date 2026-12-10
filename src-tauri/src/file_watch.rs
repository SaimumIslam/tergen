//! Project file watcher → Quick Open cache + `fs://changed` events for the UI
//! (features.md §6).

use crate::state::AppState;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager};
use tergen_core::file_index::FileIndex;
use tergen_core::watcher::{Batch, ProjectWatcher};

pub const EVENT: &str = "fs://changed";

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct Payload {
    /// Project the batch belongs to; the UI ignores batches for a project it
    /// has already closed.
    root: String,
    #[serde(flatten)]
    batch: Batch,
}

fn exclude(app: &AppHandle) -> Vec<String> {
    app.state::<AppState>().settings.lock().unwrap().settings().watcher_exclude.clone()
}

pub fn start(
    app: AppHandle,
    root: PathBuf,
    index: Arc<Mutex<Option<FileIndex>>>,
) -> Option<ProjectWatcher> {
    let own = app.state::<AppState>().self_writes.clone();
    let exclude_fn = {
        let app = app.clone();
        Arc::new(move || exclude(&app))
    };
    let root_str = root.to_string_lossy().into_owned();
    let root_path = root.clone();
    let on_batch = move |batch: Batch| {
        {
            let mut guard = index.lock().unwrap();
            if let Some(idx) = guard.as_mut() {
                if !idx.apply(&batch, &exclude(&app)) {
                    *guard = None; // rebuilt on next Quick Open
                }
            }
        }
        log::debug!(
            "fs changed: {} changed, {} removed{}",
            batch.changed.len(),
            batch.removed.len(),
            if batch.rescan { ", rescan" } else { "" }
        );
        // Local history: keep what something else (an agent, a tool) just wrote.
        let written: Vec<String> = batch
            .changed
            .iter()
            .filter(|c| matches!(c.kind, tergen_core::watcher::PathKind::File))
            .map(|c| c.path.clone())
            .collect();
        crate::local_history::record_files(
            &app,
            root_path.clone(),
            written,
            tergen_core::local_history::Source::External,
        );
        let _ = app.emit(EVENT, Payload { root: root_str.clone(), batch });
    };
    match ProjectWatcher::start(root, exclude_fn, own, on_batch) {
        Ok(w) => Some(w),
        Err(e) => {
            log::error!("file watcher failed to start: {e}");
            None
        }
    }
}
