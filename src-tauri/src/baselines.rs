//! Session baselines (features.md §8.2): what changed since a terminal
//! session started. Baselines live in memory for the window's lifetime;
//! sessions are never restored, so neither are their baselines.

use crate::error::{IpcError, IpcResult};
use crate::git::{discard_tracked, Ctx};
use crate::project::{blocking, now_ms};
use crate::state::AppState;
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::State;
use tergen_core::discards::Discard;
use tergen_core::git::snapshot::FileSnapshot;
use tergen_core::git::{Change, FileDiff, GitError, Repo};
use tergen_core::project_state::project_key;

/// Key for "since the last commit" (git only).
const HEAD_KEY: &str = "head";

#[derive(Clone)]
enum Snapshot {
    Tree(String),
    Files(Arc<FileSnapshot>),
}

#[derive(Clone)]
struct Baseline {
    root: PathBuf,
    at: u64,
    snapshot: Snapshot,
    files: u64,
    bytes: u64,
    truncated: bool,
}

#[derive(Default)]
struct Entry {
    current: Option<Baseline>,
    /// Before the last "Reset baseline", for its Undo.
    previous: Option<Baseline>,
}

pub struct Baselines {
    dir: PathBuf,
    entries: Mutex<HashMap<String, Entry>>,
    /// One private index per project; git can't share it between calls.
    snapshot_lock: Mutex<()>,
}

impl Baselines {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir, entries: Mutex::default(), snapshot_lock: Mutex::default() }
    }

    fn index_file(&self, root: &Path) -> PathBuf {
        self.dir.join(project_key(root)).join("work.index")
    }

    /// A tree of the work tree right now.
    fn tree_now(&self, repo: &Repo, root: &Path) -> Result<String, GitError> {
        let _guard = self.snapshot_lock.lock().unwrap();
        repo.snapshot(&self.index_file(root))
    }

    fn get(&self, key: &str, root: &Path) -> IpcResult<Baseline> {
        self.entries
            .lock()
            .unwrap()
            .get(key)
            .and_then(|e| e.current.clone())
            .filter(|b| b.root == root)
            .ok_or_else(|| IpcError::NotFound("This session has no baseline.".into()))
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BaselineInfo {
    key: String,
    at: u64,
    /// "git" (diffs available) or "files" (list only, design 3b).
    kind: &'static str,
    files: u64,
    bytes: u64,
    truncated: bool,
    /// A reset can be undone.
    can_undo: bool,
}

fn info(key: &str, b: &Baseline, can_undo: bool) -> BaselineInfo {
    BaselineInfo {
        key: key.into(),
        at: b.at,
        kind: match b.snapshot {
            Snapshot::Tree(_) => "git",
            Snapshot::Files(_) => "files",
        },
        files: b.files,
        bytes: b.bytes,
        truncated: b.truncated,
        can_undo,
    }
}

fn excludes(state: &AppState) -> Vec<String> {
    state.settings.lock().unwrap().settings().watcher_exclude.clone()
}

fn take(c: &Ctx, baselines: &Baselines, exclude: &[String]) -> IpcResult<Baseline> {
    let at = now_ms();
    match c.repo() {
        Ok(repo) => {
            let tree = baselines.tree_now(&repo, &c.root)?;
            let (files, bytes) = repo.tree_size(&tree).unwrap_or((0, 0));
            Ok(Baseline {
                root: c.root.clone(),
                at,
                snapshot: Snapshot::Tree(tree),
                files,
                bytes,
                truncated: false,
            })
        }
        Err(GitError::NotRepo | GitError::Missing) => {
            let snap = FileSnapshot::take(&c.root, exclude);
            Ok(Baseline {
                root: c.root.clone(),
                at,
                files: snap.len() as u64,
                bytes: snap.bytes,
                truncated: snap.truncated,
                snapshot: Snapshot::Files(Arc::new(snap)),
            })
        }
        Err(e) => Err(e.into()),
    }
}

/// Record a baseline for `key` (a terminal session). With `reset`, the old
/// one is kept so the reset can be undone.
#[tauri::command]
pub async fn baseline_take(
    key: String,
    reset: bool,
    state: State<'_, AppState>,
) -> IpcResult<BaselineInfo> {
    let c = crate::git::ctx(&state)?;
    let baselines = state.baselines.clone();
    let exclude = excludes(&state);
    blocking(move || {
        let b = take(&c, &baselines, &exclude)?;
        let mut map = baselines.entries.lock().unwrap();
        let entry = map.entry(key.clone()).or_default();
        let old = entry.current.replace(b.clone());
        entry.previous = if reset { old.filter(|o| o.root == b.root) } else { None };
        Ok(info(&key, &b, entry.previous.is_some()))
    })
    .await
}

/// Put back the baseline from before the last reset.
#[tauri::command]
pub fn baseline_undo_reset(key: String, state: State<'_, AppState>) -> IpcResult<BaselineInfo> {
    let mut map = state.baselines.entries.lock().unwrap();
    let entry = map.get_mut(&key).ok_or_else(|| IpcError::NotFound("No baseline.".into()))?;
    let prev = entry.previous.take().ok_or_else(|| IpcError::Invalid("Nothing to undo.".into()))?;
    entry.current = Some(prev.clone());
    Ok(info(&key, &prev, false))
}

#[tauri::command]
pub fn baseline_drop(key: String, state: State<'_, AppState>) {
    state.baselines.entries.lock().unwrap().remove(&key);
}

/// Forget every baseline (the project closed).
pub fn clear(state: &AppState) {
    state.baselines.entries.lock().unwrap().clear();
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BaselineChanges {
    kind: &'static str,
    changes: Vec<Change>,
}

/// Resolve `key` into (repo, base tree) for git baselines.
fn git_base(c: &Ctx, baselines: &Baselines, key: &str) -> IpcResult<(Repo, String)> {
    let repo = c.repo()?;
    if key == HEAD_KEY {
        let head = repo.head_tree()?;
        return Ok((repo, head));
    }
    match baselines.get(key, &c.root)?.snapshot {
        Snapshot::Tree(t) => Ok((repo, t)),
        Snapshot::Files(_) => Err(IpcError::Invalid("This session has no git baseline.".into())),
    }
}

/// Files changed since the baseline.
#[tauri::command]
pub async fn baseline_changes(
    key: String,
    state: State<'_, AppState>,
) -> IpcResult<BaselineChanges> {
    let c = crate::git::ctx(&state)?;
    let baselines = state.baselines.clone();
    let exclude = excludes(&state);
    blocking(move || {
        if key != HEAD_KEY {
            if let Snapshot::Files(snap) = baselines.get(&key, &c.root)?.snapshot {
                let now = FileSnapshot::take(&c.root, &exclude);
                return Ok(BaselineChanges { kind: "files", changes: snap.changes(&now) });
            }
        }
        let (repo, base) = git_base(&c, &baselines, &key)?;
        let now = baselines.tree_now(&repo, &c.root)?;
        Ok(BaselineChanges { kind: "git", changes: repo.changes_between(&base, &now)? })
    })
    .await
}

#[tauri::command]
pub async fn baseline_diff(
    key: String,
    path: String,
    state: State<'_, AppState>,
) -> IpcResult<FileDiff> {
    let c = crate::git::ctx(&state)?;
    let baselines = state.baselines.clone();
    blocking(move || {
        let (repo, base) = git_base(&c, &baselines, &key)?;
        let now = baselines.tree_now(&repo, &c.root)?;
        Ok(repo.diff_between(&base, &now, &path)?)
    })
    .await
}

/// Revert one hunk to the baseline in the work tree; undoable like any discard.
#[tauri::command]
pub async fn baseline_discard_hunk(
    key: String,
    path: String,
    id: String,
    state: State<'_, AppState>,
) -> IpcResult<Discard> {
    let c = crate::git::ctx(&state)?;
    let baselines = state.baselines.clone();
    blocking(move || {
        let (repo, base) = git_base(&c, &baselines, &key)?;
        let now = baselines.tree_now(&repo, &c.root)?;
        let d = repo.prepare_hunk_revert(&base, &now, &path, &id)?;
        discard_tracked(&c, &repo, &path, d)
    })
    .await
}

/// Revert a whole file to its baseline content.
#[tauri::command]
pub async fn baseline_discard_file(
    key: String,
    path: String,
    state: State<'_, AppState>,
) -> IpcResult<Discard> {
    let c = crate::git::ctx(&state)?;
    let baselines = state.baselines.clone();
    blocking(move || {
        let (repo, base) = git_base(&c, &baselines, &key)?;
        let now = baselines.tree_now(&repo, &c.root)?;
        let d = repo.prepare_file_revert(&base, &now, &path)?;
        discard_tracked(&c, &repo, &path, d)
    })
    .await
}
