//! Git review commands (features.md §8). Every call runs git on the blocking
//! pool. Paths are project-relative.

use crate::error::{IpcError, IpcResult};
use crate::project::{blocking, now_ms};
use crate::state::AppState;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::Arc;
use tauri::State;
use tergen_core::discards::{new_id, Discard, DiscardKind, DiscardStore};
use tergen_core::git::remote::{BranchEntry, CommitEntry};
use tergen_core::git::{self, Discarded, FileDiff, Git, GitError, Repo, Status};
use tergen_core::workspace;
use tergen_core::worktree;

/// Untracked files up to this size are copied before going to the trash, so
/// the discard can be undone without digging in the trash.
const KEEP_UNTRACKED_BYTES: u64 = 20 * 1024 * 1024;

pub(crate) struct Ctx {
    pub(crate) root: PathBuf,
    git_path: Option<String>,
    worktree_folder: Option<String>,
    discards: Arc<DiscardStore>,
}

pub(crate) fn ctx(state: &AppState) -> IpcResult<Ctx> {
    let root = state
        .project
        .lock()
        .unwrap()
        .as_ref()
        .map(|p| p.root.clone())
        .ok_or_else(|| IpcError::Invalid("No project is open.".into()))?;
    let (git_path, worktree_folder) = {
        let store = state.settings.lock().unwrap();
        let s = store.settings();
        (s.git_path.clone(), s.git_worktree_folder.clone())
    };
    Ok(Ctx { root, git_path, worktree_folder, discards: state.discards.clone() })
}

impl Ctx {
    fn git(&self) -> Result<Git, GitError> {
        Git::find(self.git_path.as_deref()).ok_or(GitError::Missing)
    }

    pub(crate) fn repo(&self) -> Result<Repo, GitError> {
        Repo::discover(&self.git()?, &self.root)?.ok_or(GitError::NotRepo)
    }
}

// ---------- status ----------

#[derive(Serialize)]
#[serde(tag = "state", rename_all = "camelCase")]
pub enum GitState {
    /// git isn't installed or `git.path` is wrong (design 6a).
    #[serde(rename_all = "camelCase")]
    Missing { configured: Option<String> },
    /// Not inside a repository (design 3c).
    NotRepo,
    /// git failed in a way the user should see (e.g. "dubious ownership").
    Error { message: String },
    #[serde(rename_all = "camelCase")]
    Repo {
        status: Status,
        /// Discards that can be undone.
        discards: Vec<Discard>,
    },
}

#[tauri::command]
pub async fn git_status(state: State<'_, AppState>) -> IpcResult<GitState> {
    let c = ctx(&state)?;
    blocking(move || {
        let repo = match c.repo() {
            Ok(r) => r,
            Err(GitError::Missing) => {
                return Ok(GitState::Missing { configured: c.git_path.clone() })
            }
            Err(GitError::NotRepo) => return Ok(GitState::NotRepo),
            Err(e) => return Ok(GitState::Error { message: e.to_string() }),
        };
        match repo.status() {
            Ok(status) => Ok(GitState::Repo { status, discards: c.discards.list(&c.root) }),
            Err(e) => Ok(GitState::Error { message: e.to_string() }),
        }
    })
    .await
}

#[tauri::command]
pub async fn git_diff(
    path: String,
    staged: bool,
    state: State<'_, AppState>,
) -> IpcResult<FileDiff> {
    let c = ctx(&state)?;
    blocking(move || Ok(c.repo()?.diff(&path, staged)?)).await
}

// ---------- branches, sync, stash, log (status-bar git popover) ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitRemoteInfo {
    outgoing: Vec<CommitEntry>,
    /// Unix seconds; None if never fetched.
    last_fetch: Option<u64>,
}

#[tauri::command]
pub async fn git_remote_info(state: State<'_, AppState>) -> IpcResult<GitRemoteInfo> {
    let c = ctx(&state)?;
    blocking(move || {
        let repo = c.repo()?;
        Ok(GitRemoteInfo { outgoing: repo.outgoing(3)?, last_fetch: repo.last_fetch() })
    })
    .await
}

#[tauri::command]
pub async fn git_branches(state: State<'_, AppState>) -> IpcResult<Vec<BranchEntry>> {
    let c = ctx(&state)?;
    blocking(move || Ok(c.repo()?.branches()?)).await
}

#[tauri::command]
pub async fn git_checkout(name: String, state: State<'_, AppState>) -> IpcResult<()> {
    let c = ctx(&state)?;
    blocking(move || Ok(c.repo()?.checkout(&name)?)).await
}

#[tauri::command]
pub async fn git_create_branch(name: String, state: State<'_, AppState>) -> IpcResult<()> {
    let c = ctx(&state)?;
    blocking(move || Ok(c.repo()?.create_branch(&name)?)).await
}

#[tauri::command]
pub async fn git_fetch(state: State<'_, AppState>) -> IpcResult<()> {
    let c = ctx(&state)?;
    blocking(move || Ok(c.repo()?.fetch()?)).await
}

#[tauri::command]
pub async fn git_sync(
    ahead: bool,
    behind: bool,
    upstream: bool,
    state: State<'_, AppState>,
) -> IpcResult<()> {
    let c = ctx(&state)?;
    blocking(move || Ok(c.repo()?.sync(ahead, behind, upstream)?)).await
}

#[tauri::command]
pub async fn git_stash(state: State<'_, AppState>) -> IpcResult<()> {
    let c = ctx(&state)?;
    blocking(move || Ok(c.repo()?.stash()?)).await
}

#[tauri::command]
pub async fn git_log(
    limit: Option<usize>,
    state: State<'_, AppState>,
) -> IpcResult<Vec<CommitEntry>> {
    let c = ctx(&state)?;
    let limit = limit.unwrap_or(30).clamp(1, 500);
    blocking(move || Ok(c.repo()?.log(limit)?)).await
}

/// Commits that touched one file (explorer: View History).
#[tauri::command]
pub async fn git_file_log(
    path: String,
    limit: Option<usize>,
    state: State<'_, AppState>,
) -> IpcResult<Vec<tergen_core::git::remote::FileCommit>> {
    let c = ctx(&state)?;
    let limit = limit.unwrap_or(200).clamp(1, 1000);
    blocking(move || Ok(c.repo()?.file_log(&path, limit)?)).await
}

/// Web link to lines of a file at HEAD (None without a usable remote).
#[tauri::command]
pub async fn git_permalink(
    path: String,
    start: u32,
    end: u32,
    state: State<'_, AppState>,
) -> IpcResult<Option<String>> {
    let c = ctx(&state)?;
    blocking(move || Ok(c.repo()?.permalink(&path, start, end)?)).await
}

/// What one commit changed in one file.
#[tauri::command]
pub async fn git_commit_file_diff(
    hash: String,
    path: String,
    state: State<'_, AppState>,
) -> IpcResult<FileDiff> {
    let c = ctx(&state)?;
    blocking(move || Ok(c.repo()?.commit_file_diff(&hash, &path)?)).await
}

// ---------- stage / unstage ----------

#[tauri::command]
pub async fn git_stage_hunk(path: String, id: String, state: State<'_, AppState>) -> IpcResult<()> {
    let c = ctx(&state)?;
    blocking(move || Ok(c.repo()?.stage_hunk(&path, &id)?)).await
}

#[tauri::command]
pub async fn git_unstage_hunk(
    path: String,
    id: String,
    state: State<'_, AppState>,
) -> IpcResult<()> {
    let c = ctx(&state)?;
    blocking(move || Ok(c.repo()?.unstage_hunk(&path, &id)?)).await
}

#[tauri::command]
pub async fn git_stage_file(path: String, state: State<'_, AppState>) -> IpcResult<()> {
    let c = ctx(&state)?;
    blocking(move || Ok(c.repo()?.stage_file(&path)?)).await
}

#[tauri::command]
pub async fn git_unstage_file(path: String, state: State<'_, AppState>) -> IpcResult<()> {
    let c = ctx(&state)?;
    blocking(move || Ok(c.repo()?.unstage_file(&path)?)).await
}

// ---------- discard ----------

/// Keep the patch first, then discard: if keeping it fails, nothing is lost.
pub(crate) fn discard_tracked(
    c: &Ctx,
    repo: &Repo,
    path: &str,
    d: Discarded,
) -> IpcResult<Discard> {
    let what = match d.lines {
        Some((a, b)) if a == b => format!("line {a}"),
        Some((a, b)) => format!("lines {a}–{b}"),
        None => "whole file".into(),
    };
    let entry = Discard {
        id: new_id(now_ms()),
        at: now_ms(),
        path: path.to_string(),
        kind: DiscardKind::Patch,
        index: d.index,
        what,
    };
    c.discards.push(&c.root, entry.clone(), &d.patch)?;
    if let Err(e) = repo.apply_discard(&d) {
        let _ = c.discards.remove(&c.root, &entry.id);
        return Err(e.into());
    }
    Ok(entry)
}

/// Untracked file → OS trash (features.md §8.4), with a copy kept for undo.
fn discard_untracked(c: &Ctx, path: &str) -> IpcResult<Discard> {
    let abs = workspace::resolve(&c.root, path)?;
    let copy = git::read_for_undo(&abs, KEEP_UNTRACKED_BYTES)?;
    let entry = Discard {
        id: new_id(now_ms()),
        at: now_ms(),
        path: path.to_string(),
        kind: if copy.is_some() { DiscardKind::Untracked } else { DiscardKind::TrashOnly },
        index: false,
        what: "untracked file".into(),
    };
    c.discards.push(&c.root, entry.clone(), copy.as_deref().unwrap_or_default())?;
    if let Err(e) = workspace::trash(&c.root, path) {
        let _ = c.discards.remove(&c.root, &entry.id);
        return Err(e.into());
    }
    Ok(entry)
}

#[tauri::command]
pub async fn git_discard_hunk(
    path: String,
    staged: bool,
    id: String,
    state: State<'_, AppState>,
) -> IpcResult<Discard> {
    let c = ctx(&state)?;
    blocking(move || {
        let repo = c.repo()?;
        if !staged && repo.untracked(&path)? {
            return discard_untracked(&c, &path);
        }
        let d = repo.prepare_hunk_discard(&path, staged, &id)?;
        discard_tracked(&c, &repo, &path, d)
    })
    .await
}

#[tauri::command]
pub async fn git_discard_file(
    path: String,
    staged: bool,
    state: State<'_, AppState>,
) -> IpcResult<Discard> {
    let c = ctx(&state)?;
    blocking(move || {
        let repo = c.repo()?;
        if !staged && repo.untracked(&path)? {
            return discard_untracked(&c, &path);
        }
        let d = repo.prepare_file_discard(&path, staged)?;
        discard_tracked(&c, &repo, &path, d)
    })
    .await
}

#[derive(Serialize)]
#[serde(tag = "outcome", rename_all = "camelCase")]
pub enum UndoOutcome {
    /// Nothing to undo.
    Empty,
    Restored {
        entry: Discard,
    },
    /// The entry stays on the stack; the UI offers other ways out (design 6c).
    Failed {
        entry: Discard,
        reason: String,
    },
}

fn restore(c: &Ctx, entry: &Discard) -> Result<(), String> {
    match entry.kind {
        DiscardKind::Patch => {
            let patch = c.discards.data(&c.root, &entry.id).map_err(|e| e.to_string())?;
            let repo = c.repo().map_err(|e| e.to_string())?;
            repo.restore(&patch, entry.index).map_err(|e| match e {
                GitError::Failed(m) => format!("The file changed since the discard.\n{m}"),
                e => e.to_string(),
            })
        }
        DiscardKind::Untracked => {
            let abs = workspace::resolve(&c.root, &entry.path).map_err(|e| e.to_string())?;
            if abs.symlink_metadata().is_ok() {
                return Err("A new file now exists at that path.".into());
            }
            let bytes = c.discards.data(&c.root, &entry.id).map_err(|e| e.to_string())?;
            if let Some(dir) = abs.parent() {
                std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
            }
            std::fs::write(&abs, bytes).map_err(|e| e.to_string())
        }
        DiscardKind::TrashOnly => {
            Err("The file was too large to keep a copy. It's still in the system Trash.".into())
        }
    }
}

/// `u`: undo the newest discard.
#[tauri::command]
pub async fn git_undo_discard(state: State<'_, AppState>) -> IpcResult<UndoOutcome> {
    let c = ctx(&state)?;
    blocking(move || {
        let Some(entry) = c.discards.list(&c.root).pop() else { return Ok(UndoOutcome::Empty) };
        match restore(&c, &entry) {
            Ok(()) => {
                c.discards.remove(&c.root, &entry.id)?;
                Ok(UndoOutcome::Restored { entry })
            }
            Err(reason) => Ok(UndoOutcome::Failed { entry, reason }),
        }
    })
    .await
}

/// Forget a discard (after a failed undo the user chose to drop it).
#[tauri::command]
pub async fn git_discard_drop(id: String, state: State<'_, AppState>) -> IpcResult<()> {
    let c = ctx(&state)?;
    blocking(move || Ok(c.discards.remove(&c.root, &id)?)).await
}

/// The kept patch as text, for "Copy patch".
#[tauri::command]
pub async fn git_discard_text(id: String, state: State<'_, AppState>) -> IpcResult<String> {
    let c = ctx(&state)?;
    blocking(move || Ok(String::from_utf8_lossy(&c.discards.data(&c.root, &id)?).into_owned()))
        .await
}

/// Write a kept untracked file next to where it was (`name (restored).ext`).
/// Returns the new project path.
#[tauri::command]
pub async fn git_discard_restore_copy(id: String, state: State<'_, AppState>) -> IpcResult<String> {
    let c = ctx(&state)?;
    blocking(move || {
        let entry = c
            .discards
            .get(&c.root, &id)
            .ok_or_else(|| IpcError::NotFound("That discard is no longer kept.".into()))?;
        if entry.kind != DiscardKind::Untracked {
            return Err(IpcError::Invalid(
                "Only untracked files can be restored as a copy.".into(),
            ));
        }
        let bytes = c.discards.data(&c.root, &id)?;
        let (dir, name) = match entry.path.rsplit_once('/') {
            Some((d, n)) => (format!("{d}/"), n.to_string()),
            None => (String::new(), entry.path.clone()),
        };
        let (stem, ext) = match name.rsplit_once('.') {
            Some((s, e)) if !s.is_empty() => (s.to_string(), format!(".{e}")),
            _ => (name.clone(), String::new()),
        };
        for n in 1..100 {
            let suffix =
                if n == 1 { " (restored)".to_string() } else { format!(" (restored {n})") };
            let candidate = format!("{dir}{stem}{suffix}{ext}");
            let abs = workspace::resolve(&c.root, &candidate)?;
            if abs.symlink_metadata().is_err() {
                std::fs::write(&abs, &bytes)?;
                c.discards.remove(&c.root, &id)?;
                return Ok(candidate);
            }
        }
        Err(IpcError::Exists("Too many restored copies already exist.".into()))
    })
    .await
}

// ---------- init ----------

#[tauri::command]
pub async fn git_init(
    branch: String,
    gitignore: Vec<String>,
    commit: bool,
    state: State<'_, AppState>,
) -> IpcResult<()> {
    let c = ctx(&state)?;
    blocking(move || Ok(git::init(&c.git()?, &c.root, &branch, &gitignore, commit)?)).await
}

/// "Install git" (design 6a): the Command Line Tools installer on macOS,
/// the git download page elsewhere.
#[tauri::command]
pub fn git_install_help(app: tauri::AppHandle) -> IpcResult<()> {
    if cfg!(target_os = "macos") {
        std::process::Command::new("/usr/bin/xcode-select")
            .arg("--install")
            .spawn()
            .map(drop)
            .map_err(|e| IpcError::Spawn(format!("xcode-select --install: {e}")))
    } else {
        use tauri_plugin_opener::OpenerExt;
        app.opener()
            .open_url("https://git-scm.com/downloads", None::<&str>)
            .map_err(|e| IpcError::Internal(e.to_string()))
    }
}

// ---------- clone (welcome screen, plan.md Phase 10) ----------

/// Stop flag of the clone in progress (one at a time).
static CLONE_STOP: std::sync::Mutex<Option<Arc<std::sync::atomic::AtomicBool>>> =
    std::sync::Mutex::new(None);

/// Folder name a clone of `url` gets (shown and editable in the form).
#[tauri::command]
pub fn git_clone_name(url: String) -> Option<String> {
    git::clone_dir_name(&url)
}

/// Clone `url` into `parent/name`; progress lines arrive on `progress`.
/// Returns the new folder, which the UI then opens as the project.
#[tauri::command]
pub async fn git_clone(
    url: String,
    parent: String,
    name: String,
    progress: tauri::ipc::Channel<String>,
    state: State<'_, AppState>,
) -> IpcResult<String> {
    let git_path = state.settings.lock().unwrap().settings().git_path.clone();
    let processes = state.processes.clone();
    let stop = Arc::new(std::sync::atomic::AtomicBool::new(false));
    {
        let mut cur = CLONE_STOP.lock().unwrap();
        if cur.is_some() {
            return Err(IpcError::Invalid("A clone is already running.".into()));
        }
        *cur = Some(stop.clone());
    }
    let result = blocking(move || {
        let git = Git::find(git_path.as_deref()).ok_or(GitError::Missing)?;
        let mut last = std::time::Instant::now() - std::time::Duration::from_secs(1);
        let dest = git::clone(
            &git,
            &url,
            PathBuf::from(&parent).as_path(),
            &name,
            &processes,
            &stop,
            |l| {
                // Progress redraws come fast; ~10 updates a second is plenty.
                if last.elapsed() >= std::time::Duration::from_millis(100) || !l.contains('%') {
                    last = std::time::Instant::now();
                    let _ = progress.send(l.to_string());
                }
            },
        )?;
        Ok(dest.to_string_lossy().into_owned())
    })
    .await;
    *CLONE_STOP.lock().unwrap() = None;
    result
}

#[tauri::command]
pub fn git_clone_cancel() {
    if let Some(stop) = CLONE_STOP.lock().unwrap().as_ref() {
        stop.store(true, std::sync::atomic::Ordering::Relaxed);
    }
}

// ---------- worktree sessions (Phase 11) ----------

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeList {
    worktrees: Vec<worktree::Worktree>,
    /// Folder new worktrees go in.
    parent: String,
    /// Current branch, for "based on".
    branch: Option<String>,
}

#[tauri::command]
pub async fn worktree_list(state: State<'_, AppState>) -> IpcResult<WorktreeList> {
    let c = ctx(&state)?;
    blocking(move || {
        let repo = c.repo()?;
        let parent = worktree::default_parent(&repo, c.worktree_folder.as_deref());
        let branch = repo.status().ok().and_then(|s| s.branch.head);
        Ok(WorktreeList {
            worktrees: worktree::list(&repo)?,
            parent: parent.to_string_lossy().to_string(),
            branch,
        })
    })
    .await
}

/// A free name for a new worktree, from a wish like the session's name.
#[tauri::command]
pub async fn worktree_suggest(name: String, state: State<'_, AppState>) -> IpcResult<String> {
    let c = ctx(&state)?;
    blocking(move || {
        let repo = c.repo()?;
        let parent = worktree::default_parent(&repo, c.worktree_folder.as_deref());
        Ok(worktree::unique_name(&repo, &parent, &name))
    })
    .await
}

#[tauri::command]
pub async fn worktree_create(
    name: String,
    state: State<'_, AppState>,
) -> IpcResult<worktree::Worktree> {
    let c = ctx(&state)?;
    blocking(move || {
        let repo = c.repo()?;
        let parent = worktree::default_parent(&repo, c.worktree_folder.as_deref());
        Ok(worktree::create(&repo, &parent, &name)?)
    })
    .await
}

#[tauri::command]
pub async fn worktree_status(
    path: String,
    state: State<'_, AppState>,
) -> IpcResult<worktree::WorktreeStatus> {
    let c = ctx(&state)?;
    blocking(move || Ok(worktree::status(&c.repo()?, &path)?)).await
}

#[tauri::command]
pub async fn worktree_bring(
    path: String,
    state: State<'_, AppState>,
) -> IpcResult<worktree::BringResult> {
    let c = ctx(&state)?;
    blocking(move || Ok(worktree::bring(&c.repo()?, &path)?)).await
}

#[tauri::command]
pub async fn worktree_remove(
    path: String,
    force: bool,
    delete_branch: bool,
    state: State<'_, AppState>,
) -> IpcResult<()> {
    let c = ctx(&state)?;
    blocking(move || Ok(worktree::remove(&c.repo()?, &path, force, delete_branch)?)).await
}

/// Show a tergen worktree's folder in the file manager (only paths git lists).
#[tauri::command]
pub async fn worktree_reveal(
    path: String,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> IpcResult<()> {
    use tauri_plugin_opener::OpenerExt;
    let c = ctx(&state)?;
    let known = blocking(move || {
        let repo = c.repo()?;
        Ok(worktree::list(&repo)?.into_iter().find(|w| w.path == path && !w.missing))
    })
    .await?;
    let w = known.ok_or_else(|| IpcError::NotFound("That worktree no longer exists.".into()))?;
    app.opener().reveal_item_in_dir(w.path).map_err(|e| IpcError::Internal(e.to_string()))
}
