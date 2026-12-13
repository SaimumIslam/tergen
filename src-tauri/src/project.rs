//! Project commands: open/close, recents, per-project state, explorer file
//! operations, text file read/save, and Quick Open search.
//!
//! All file IO runs on the blocking thread pool, never on the UI thread
//! (features.md §14.2). Paths from the UI are project-relative with `/`.

use crate::error::{IpcError, IpcResult};
use crate::state::{AppState, Project};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;
use tergen_core::file_index::{FileIndex, Match};
use tergen_core::recent::RecentProject;
use tergen_core::workspace::{self, Entry, FileContent, LineEnding};

pub(crate) async fn blocking<T, F>(f: F) -> IpcResult<T>
where
    T: Send + 'static,
    F: FnOnce() -> IpcResult<T> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| IpcError::Internal(format!("background task failed: {e}")))?
}

pub(crate) fn now_ms() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn current(state: &AppState) -> IpcResult<(PathBuf, Arc<Mutex<Option<FileIndex>>>)> {
    state
        .project
        .lock()
        .unwrap()
        .as_ref()
        .map(|p| (p.root.clone(), p.index.clone()))
        .ok_or_else(|| IpcError::Invalid("No project is open.".into()))
}

fn root(state: &AppState) -> IpcResult<PathBuf> {
    current(state).map(|(r, _)| r)
}

// ---------- projects ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectInfo {
    root: String,
    name: String,
    /// Live file sync is running. If not, the UI re-reads on window focus.
    watching: bool,
}

#[tauri::command]
pub async fn project_open(
    path: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> IpcResult<ProjectInfo> {
    let root = blocking(move || {
        let p = std::fs::canonicalize(&path)
            .map(simplify)
            .map_err(|_| IpcError::NotFound(format!("{path} does not exist")))?;
        if !p.is_dir() {
            return Err(IpcError::Invalid(format!("{path} is not a folder")));
        }
        Ok(p)
    })
    .await?;
    let name = root
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| root.to_string_lossy().into_owned());
    {
        let recent = state.recent.clone();
        let r = root.clone();
        // Failing to record a recent is not worth failing the open.
        let _ = blocking(move || Ok(recent.touch(&r, now_ms())?)).await.inspect_err(|e| {
            log::warn!("could not update recent projects: {e}");
        });
    }
    // Stop the previous project's watcher before starting a new one.
    *state.project.lock().unwrap() = None;
    crate::baselines::clear(&state);
    let index = Arc::new(Mutex::new(None));
    let watcher = {
        let (app, root, index) = (app.clone(), root.clone(), index.clone());
        blocking(move || Ok(crate::file_watch::start(app, root, index))).await?
    };
    crate::local_history::prune(&app, root.clone());
    let watching = watcher.is_some();
    *state.project.lock().unwrap() = Some(Project { root: root.clone(), index, _watcher: watcher });
    log::info!("project opened: {} (watching: {watching})", root.display());
    Ok(ProjectInfo { root: root.to_string_lossy().into_owned(), name, watching })
}

/// Windows `canonicalize` returns `\\?\C:\...`; shells and people expect `C:\...`.
fn simplify(p: PathBuf) -> PathBuf {
    if cfg!(windows) {
        let s = p.to_string_lossy();
        if let Some(rest) = s.strip_prefix(r"\\?\") {
            let b = rest.as_bytes();
            if b.len() >= 2 && b[1] == b':' {
                return PathBuf::from(rest);
            }
        }
    }
    p
}

#[tauri::command]
pub fn project_close(state: State<'_, AppState>) {
    let closed = state.project.lock().unwrap().take().map(|p| p.root.clone());
    crate::baselines::clear(&state);
    // Language servers belong to the project: stop its servers (only its own:
    // the next project may already be starting some) off the UI thread.
    let Some(root) = closed else { return };
    let lsp = state.lsp.clone();
    let processes = state.processes.clone();
    std::thread::spawn(move || {
        for pid in lsp.stop(None, Some(&root)) {
            processes.forget(pid);
        }
    });
}

/// Folder given on the command line (`tergen .`), if any.
#[tauri::command]
pub fn project_launch_path() -> Option<String> {
    std::env::args_os()
        .skip(1)
        .filter(|a| !a.to_string_lossy().starts_with('-'))
        .map(PathBuf::from)
        .find(|p| p.is_dir())
        .map(|p| p.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn recent_list(state: State<'_, AppState>) -> IpcResult<Vec<RecentProject>> {
    let recent = state.recent.clone();
    let saved = state.project_state.clone();
    blocking(move || {
        let mut list = recent.list();
        for p in list.iter_mut().filter(|p| p.exists) {
            p.sessions = saved.get(Path::new(&p.path)).map_or(0, |v| agent_sessions(&v));
        }
        Ok(list)
    })
    .await
}

/// Agent sessions (anything but a plain shell) in a project's saved state.
fn agent_sessions(state: &serde_json::Value) -> u32 {
    state["sessions"]["list"].as_array().map_or(0, |l| {
        l.iter().filter(|s| s["profile"].as_str().is_some_and(|p| p != "shell")).count()
    }) as u32
}

/// New empty project: create the folder (it must not exist yet, or be empty).
#[tauri::command]
pub async fn project_create(path: String) -> IpcResult<()> {
    blocking(move || {
        let dir = PathBuf::from(&path);
        if !dir.is_absolute() {
            return Err(IpcError::Invalid("Choose a full path for the new project.".into()));
        }
        if dir.exists() {
            let empty = dir.is_dir() && std::fs::read_dir(&dir)?.next().is_none();
            if !empty {
                return Err(IpcError::Exists(format!("{path} already exists.")));
            }
            return Ok(());
        }
        std::fs::create_dir_all(&dir)?;
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn recent_remove(path: String, state: State<'_, AppState>) -> IpcResult<()> {
    let recent = state.recent.clone();
    blocking(move || Ok(recent.remove(&path)?)).await
}

#[tauri::command]
pub async fn project_state_get(state: State<'_, AppState>) -> IpcResult<Option<serde_json::Value>> {
    let root = root(&state)?;
    let store = state.project_state.clone();
    blocking(move || Ok(store.get(&root))).await
}

#[tauri::command]
pub async fn project_state_set(
    value: serde_json::Value,
    state: State<'_, AppState>,
) -> IpcResult<()> {
    let root = root(&state)?;
    let store = state.project_state.clone();
    blocking(move || Ok(store.set(&root, &value)?)).await
}

// ---------- explorer ----------

#[tauri::command]
pub async fn fs_list_dir(path: String, state: State<'_, AppState>) -> IpcResult<Vec<Entry>> {
    let root = root(&state)?;
    blocking(move || Ok(workspace::list_dir(&root, &path)?)).await
}

/// Keep the Quick Open cache in step with our own file operations right
/// away. (The watcher reports them too, a moment later.)
fn with_index(index: &Mutex<Option<FileIndex>>, f: impl FnOnce(&mut FileIndex)) {
    if let Some(idx) = index.lock().unwrap().as_mut() {
        f(idx);
    }
}

#[tauri::command]
pub async fn fs_create_file(path: String, state: State<'_, AppState>) -> IpcResult<()> {
    let (root, index) = current(&state)?;
    blocking(move || {
        workspace::create_file(&root, &path)?;
        with_index(&index, |i| i.insert(&path));
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn fs_create_dir(path: String, state: State<'_, AppState>) -> IpcResult<()> {
    let root = root(&state)?;
    blocking(move || Ok(workspace::create_dir(&root, &path)?)).await
}

#[tauri::command]
pub async fn fs_rename(from: String, to: String, state: State<'_, AppState>) -> IpcResult<()> {
    let (root, index) = current(&state)?;
    blocking(move || {
        let was_dir = workspace::resolve(&root, &from)?.is_dir();
        workspace::rename(&root, &from, &to)?;
        if was_dir {
            // Rebuilt on next use; cheaper than re-walking here.
            *index.lock().unwrap() = None;
        } else {
            with_index(&index, |i| {
                i.remove(&from);
                i.insert(&to);
            });
        }
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn fs_trash(path: String, state: State<'_, AppState>) -> IpcResult<()> {
    let (root, index) = current(&state)?;
    blocking(move || {
        workspace::trash(&root, &path)?;
        with_index(&index, |i| i.remove(&path));
        Ok(())
    })
    .await
}

/// Copy a file or folder inside the project (Duplicate, Copy + Paste).
/// With `auto_name`, a taken target becomes "… copy". Returns the new path.
#[tauri::command]
pub async fn fs_copy(
    from: String,
    to: String,
    auto_name: bool,
    state: State<'_, AppState>,
) -> IpcResult<String> {
    let (root, index) = current(&state)?;
    blocking(move || {
        let made = workspace::copy(&root, &from, &to, auto_name)?;
        if workspace::resolve(&root, &made)?.is_dir() {
            *index.lock().unwrap() = None;
        } else {
            with_index(&index, |i| i.insert(&made));
        }
        Ok(made)
    })
    .await
}

/// Absolute OS path, for "Copy Path".
#[tauri::command]
pub fn fs_absolute(path: String, state: State<'_, AppState>) -> IpcResult<String> {
    Ok(workspace::resolve(&root(&state)?, &path)?.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn fs_reveal(path: String, app: AppHandle, state: State<'_, AppState>) -> IpcResult<()> {
    let abs = workspace::resolve(&root(&state)?, &path)?;
    app.opener().reveal_item_in_dir(abs).map_err(|e| IpcError::Internal(e.to_string()))
}

/// Whether a project path is (still) a file, for viewers that don't read text.
#[tauri::command]
pub async fn fs_file_exists(path: String, state: State<'_, AppState>) -> IpcResult<bool> {
    let abs = workspace::resolve(&root(&state)?, &path)?;
    blocking(move || Ok(abs.is_file())).await
}

/// Open with the OS default app (binary or too-large files).
#[tauri::command]
pub fn fs_open_external(path: String, app: AppHandle, state: State<'_, AppState>) -> IpcResult<()> {
    let abs = workspace::resolve(&root(&state)?, &path)?;
    app.opener()
        .open_path(abs.to_string_lossy(), None::<&str>)
        .map_err(|e| IpcError::Internal(e.to_string()))
}

// ---------- text files ----------

/// Where a file lives: the open project, or tergen's own config folder
/// (settings.json opened in the editor).
#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum FileSource {
    Project,
    Config,
}

fn source_root(source: FileSource, state: &AppState) -> IpcResult<PathBuf> {
    match source {
        FileSource::Project => root(state),
        FileSource::Config => {
            let store = state.settings.lock().unwrap();
            Ok(store.path().parent().map(Path::to_path_buf).unwrap_or_default())
        }
    }
}

#[tauri::command]
pub async fn fs_read_text(
    source: FileSource,
    path: String,
    state: State<'_, AppState>,
) -> IpcResult<FileContent> {
    let root = source_root(source, &state)?;
    if matches!(source, FileSource::Config) {
        state.settings.lock().unwrap().ensure_file()?;
    }
    // Local history: the text as opened, so the first outside write has a "before".
    let record = match source {
        FileSource::Project => crate::local_history::recorder(&state),
        FileSource::Config => None,
    };
    blocking(move || {
        let content = workspace::read_text(&root, &path)?;
        if let (Some(record), FileContent::Text { content: text, .. }) = (record, &content) {
            record(&root, &path, text, tergen_core::local_history::Source::Open);
        }
        Ok(content)
    })
    .await
}

/// Raw bytes of a project file for the image viewer, sent as a binary IPC
/// response (no JSON array of numbers).
#[tauri::command]
pub async fn fs_read_bytes(
    path: String,
    state: State<'_, AppState>,
) -> IpcResult<tauri::ipc::Response> {
    let root = root(&state)?;
    let bytes = blocking(move || Ok(workspace::read_bytes(&root, &path)?)).await?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteRequest {
    source: FileSource,
    path: String,
    content: String,
    line_ending: LineEnding,
    bom: bool,
}

#[tauri::command]
pub async fn fs_write_text(request: WriteRequest, state: State<'_, AppState>) -> IpcResult<()> {
    let root = source_root(request.source, &state)?;
    let index = match request.source {
        FileSource::Project => Some(current(&state)?.1),
        FileSource::Config => None,
    };
    let own = state.self_writes.clone();
    let record = index.as_ref().and_then(|_| crate::local_history::recorder(&state));
    blocking(move || {
        let bytes = workspace::encode_text(&request.content, request.line_ending, request.bom);
        // Recorded first, so the watcher's echo of this save is recognised.
        own.record(&workspace::resolve(&root, &request.path)?, &bytes);
        own.record(&workspace::write_target(&root, &request.path)?, &bytes);
        workspace::write_bytes(&root, &request.path, &bytes)?;
        // Saving can re-create a file deleted on disk.
        if let Some(index) = index {
            with_index(&index, |i| i.insert(&request.path));
        }
        if let Some(record) = record {
            record(
                &root,
                &request.path,
                &request.content,
                tergen_core::local_history::Source::Save,
            );
        }
        Ok(())
    })
    .await
}

// ---------- Quick Open ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    matches: Vec<Match>,
    /// Total files listed.
    total: usize,
    /// The project has more files than Quick Open lists.
    truncated: bool,
}

/// Fuzzy file search. The file list is built on first use (not at startup)
/// and cached for the project.
#[tauri::command]
pub async fn quick_open_search(
    query: String,
    limit: usize,
    state: State<'_, AppState>,
) -> IpcResult<SearchResult> {
    let (root, index) = current(&state)?;
    let exclude = state.settings.lock().unwrap().settings().watcher_exclude.clone();
    blocking(move || {
        let mut guard = index.lock().unwrap();
        let idx = guard.get_or_insert_with(|| {
            let started = std::time::Instant::now();
            let idx = FileIndex::build(&root, &exclude);
            log::info!("quick open: listed {} files in {:?}", idx.len(), started.elapsed());
            idx
        });
        Ok(SearchResult {
            matches: idx.search(&query, limit.min(500)),
            total: idx.len(),
            truncated: idx.truncated,
        })
    })
    .await
}

// ---------- project search ----------

/// Stop flag of the search in flight; a new search (or cancel) sets it.
static SEARCH_STOP: Mutex<Option<Arc<std::sync::atomic::AtomicBool>>> = Mutex::new(None);

fn replace_search(next: Option<Arc<std::sync::atomic::AtomicBool>>) {
    let prev = std::mem::replace(&mut *SEARCH_STOP.lock().unwrap(), next);
    if let Some(p) = prev {
        p.store(true, std::sync::atomic::Ordering::SeqCst);
    }
}

/// Text search across the project (Files tab, ⇧⌘F). A newer call cancels this one.
#[tauri::command]
pub async fn search_text(
    query: tergen_core::search::Query,
    state: State<'_, AppState>,
) -> IpcResult<tergen_core::search::SearchResult> {
    let root = root(&state)?;
    let exclude = state.settings.lock().unwrap().settings().watcher_exclude.clone();
    let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
    replace_search(Some(stop.clone()));
    blocking(move || {
        let started = std::time::Instant::now();
        let r =
            tergen_core::search::run(&root, &query, &exclude, &stop).map_err(IpcError::Invalid)?;
        log::debug!("search: {} matches in {:?}", r.matches, started.elapsed());
        Ok(r)
    })
    .await
}

/// Replace matches in files from the search panel. Open tabs reload through the
/// file watcher like any other external edit.
#[tauri::command]
pub async fn search_replace(
    request: tergen_core::search::Replace,
    state: State<'_, AppState>,
) -> IpcResult<tergen_core::search::ReplaceResult> {
    let root = root(&state)?;
    blocking(move || tergen_core::search::replace(&root, &request).map_err(IpcError::Invalid)).await
}

#[tauri::command]
pub fn search_cancel() {
    replace_search(None);
}
