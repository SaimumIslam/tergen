//! Backend for the editor assists (editor-plan.md): todo scan, blame,
//! linters, formatters, import cost, spelling. Everything runs on the
//! blocking pool and fails quietly: a missing tool is reported as `None`.

use crate::error::{IpcError, IpcResult};
use crate::git::ctx;
use crate::project::blocking;
use crate::state::AppState;
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex};
use tauri::State;
use tergen_core::git::blame::Blame;

fn root(state: &AppState) -> IpcResult<PathBuf> {
    state
        .project
        .lock()
        .unwrap()
        .as_ref()
        .map(|p| p.root.clone())
        .ok_or_else(|| IpcError::Invalid("No project is open.".into()))
}

// ---------- todos ----------

static TODO_STOP: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);

/// TODO-style tags in comments: the whole project, or only `paths`.
#[tauri::command]
pub async fn todo_scan(
    paths: Option<Vec<String>>,
    state: State<'_, AppState>,
) -> IpcResult<tergen_core::todo::TodoScan> {
    let root = root(&state)?;
    let (tags, exclude) = {
        let s = state.settings.lock().unwrap();
        (s.settings().todo_tags.clone(), s.settings().watcher_exclude.clone())
    };
    let stop = Arc::new(AtomicBool::new(false));
    if paths.is_none() {
        if let Some(prev) = TODO_STOP.lock().unwrap().replace(stop.clone()) {
            prev.store(true, std::sync::atomic::Ordering::SeqCst);
        }
    }
    blocking(move || {
        tergen_core::todo::scan(&root, &tags, paths.as_deref(), &exclude, &stop)
            .map_err(IpcError::Invalid)
    })
    .await
}

// ---------- blame and the change gutter ----------

type BlameKey = (String, String, u128);
static BLAME_CACHE: Mutex<Option<HashMap<BlameKey, Arc<Blame>>>> = Mutex::new(None);
const BLAME_CACHE_MAX: usize = 64;

/// Line blame of a project file, cached by path + HEAD + mtime.
#[tauri::command]
pub async fn git_blame(path: String, state: State<'_, AppState>) -> IpcResult<Arc<Blame>> {
    let c = ctx(&state)?;
    blocking(move || {
        let Ok(repo) = c.repo() else { return Ok(Arc::new(Blame::default())) };
        let head = repo.head_oid().unwrap_or_default();
        let mtime = std::fs::metadata(c.root.join(&path))
            .and_then(|m| m.modified())
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map(|d| d.as_nanos())
            .unwrap_or(0);
        let key = (path.clone(), head, mtime);
        if let Some(hit) = BLAME_CACHE.lock().unwrap().as_ref().and_then(|m| m.get(&key)) {
            return Ok(hit.clone());
        }
        let b = Arc::new(repo.blame(&path)?);
        let mut cache = BLAME_CACHE.lock().unwrap();
        let map = cache.get_or_insert_with(HashMap::new);
        if map.len() >= BLAME_CACHE_MAX {
            map.clear();
        }
        map.insert(key, b.clone());
        Ok(b)
    })
    .await
}

/// The file as staged in the index; None when untracked or not a repo.
#[tauri::command]
pub async fn git_index_text(path: String, state: State<'_, AppState>) -> IpcResult<Option<String>> {
    let c = ctx(&state)?;
    blocking(move || {
        let Ok(repo) = c.repo() else { return Ok(None) };
        Ok(repo.index_text(&path).and_then(|b| String::from_utf8(b).ok()))
    })
    .await
}

// ---------- linters ----------

/// Run the project's linter on a saved file. None: lint is off or no linter
/// for this file is installed.
#[tauri::command]
pub async fn lint_file(
    path: String,
    state: State<'_, AppState>,
) -> IpcResult<Option<tergen_core::lint::LintResult>> {
    let root = root(&state)?;
    let (mode, tools) = {
        let s = state.settings.lock().unwrap();
        (s.settings().lint_on_save, s.settings().lint_tools.clone())
    };
    if mode == tergen_core::settings::LintOnSave::Off {
        return Ok(None);
    }
    blocking(move || match tergen_core::lint::lint(&root, &path, &tools) {
        None => Ok(None),
        Some(Ok(r)) => Ok(Some(r)),
        Some(Err(e)) => {
            log::info!("lint {path}: {e}");
            Err(IpcError::Invalid(e))
        }
    })
    .await
}

// ---------- formatter ----------

#[tauri::command]
pub async fn format_text(
    path: String,
    lang: String,
    lang_name: String,
    text: String,
    state: State<'_, AppState>,
) -> IpcResult<tergen_core::format::FormatResult> {
    let root = root(&state)?;
    let (prefer, timeout) = {
        let s = state.settings.lock().unwrap();
        (s.settings().format_prefer.clone(), s.settings().format_timeout_ms)
    };
    blocking(move || {
        tergen_core::format::format(
            &root,
            &path,
            &lang,
            &lang_name,
            &text,
            &prefer,
            std::time::Duration::from_millis(timeout as u64),
        )
        .map_err(IpcError::Invalid)
    })
    .await
}

// ---------- import cost ----------

static IMPORT_CACHE: std::sync::OnceLock<tergen_core::import_cost::Cache> =
    std::sync::OnceLock::new();

/// Sizes of a file's package imports. None when the project has no esbuild.
#[tauri::command]
pub async fn import_cost(
    path: String,
    requests: Vec<tergen_core::import_cost::ImportRequest>,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> IpcResult<Option<Vec<tergen_core::import_cost::ImportCost>>> {
    use tauri::Manager;
    let root = root(&state)?;
    let file = app.path().app_cache_dir().ok().map(|d| d.join("import-cost.json"));
    let cache = IMPORT_CACHE.get_or_init(|| tergen_core::import_cost::Cache::new(file));
    blocking(move || Ok(tergen_core::import_cost::measure(&root, &path, requests, cache))).await
}

// ---------- spelling ----------

fn user_words(app: &tauri::AppHandle) -> PathBuf {
    use tauri::Manager;
    app.path()
        .app_config_dir()
        .map(|d| d.join("words.txt"))
        .unwrap_or_else(|_| PathBuf::from("words.txt"))
}

fn project_root(state: &AppState) -> Option<PathBuf> {
    state.project.lock().unwrap().as_ref().map(|p| p.root.clone())
}

#[tauri::command]
pub async fn spell_check(
    words: Vec<String>,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> IpcResult<Vec<tergen_core::spell::Misspelling>> {
    let project = project_root(&state);
    let user = user_words(&app);
    blocking(move || {
        tergen_core::spell::check(project.as_deref(), &user, &words).map_err(IpcError::Invalid)
    })
    .await
}

#[tauri::command]
pub async fn spell_add_word(
    word: String,
    project: bool,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> IpcResult<()> {
    let root = project_root(&state);
    let user = user_words(&app);
    blocking(move || {
        tergen_core::spell::add_word(root.as_deref(), &user, &word, project)
            .map_err(IpcError::Invalid)
    })
    .await
}
