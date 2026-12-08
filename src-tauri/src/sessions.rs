//! Terminal session commands. Output streams to the UI as raw bytes over a
//! per-session channel; exits are broadcast as `session://exit` events.

use crate::agents::AgentSlot;
use crate::error::{IpcError, IpcResult};
use crate::state::AppState;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter, Manager, State};
use tergen_core::process::DEFAULT_GRACE;
use tergen_core::profiles::{self, LaunchError, ProfileInfo};
use tergen_core::pty::{ExitInfo, PtySession, SpawnSpec};
use tergen_core::shell_env;

pub const EXIT_EVENT: &str = "session://exit";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpawnRequest {
    /// Working directory; defaults to the home directory.
    cwd: Option<String>,
    /// Profile id ("shell", "claude", "custom:<name>"); default the shell.
    profile: Option<String>,
    cols: u16,
    rows: u16,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionInfo {
    id: u32,
    pid: Option<u32>,
    /// The exact command line started, for display and error messages.
    command: String,
    cwd: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ExitEvent {
    id: u32,
    #[serde(flatten)]
    info: ExitInfo,
}

/// Variables an agent session sets for its own child processes. Tergen
/// inherits them when it is launched from inside one (e.g. `pnpm tauri dev`
/// run by Claude Code); passed on, a new `claude` in a Tergen terminal thinks
/// it is a child session and stops writing its transcript, so usage and
/// session tracking see nothing.
fn is_inherited_agent_var(key: &str) -> bool {
    matches!(
        key,
        "CLAUDECODE"
            | "CLAUDE_PID"
            | "CLAUDE_EFFORT"
            | "CLAUDE_CODE_ENTRYPOINT"
            | "CLAUDE_CODE_EXECPATH"
            | "CLAUDE_CODE_SESSION_ID"
            | "CLAUDE_CODE_SESSION_ATTENDED"
            | "CLAUDE_CODE_CHILD_SESSION"
            | "CLAUDE_CODE_CHILD_NOTES_DIR"
            | "CLAUDE_CODE_MESSAGING_SOCKET"
            | "CLAUDE_CODE_MESSAGING_TOKEN"
            | "AI_AGENT"
    )
}

fn session_env() -> Vec<(String, String)> {
    let mut env: Vec<(String, String)> = shell_env::login_env()
        .iter()
        .map(|(k, v)| (k.clone(), v.clone()))
        .filter(|(k, _)| !matches!(k.as_str(), "TERM_PROGRAM" | "TERM_PROGRAM_VERSION"))
        .filter(|(k, _)| !is_inherited_agent_var(k))
        .collect();
    env.push(("TERM".into(), "xterm-256color".into()));
    env.push(("COLORTERM".into(), "truecolor".into()));
    env.push(("TERM_PROGRAM".into(), "tergen".into()));
    env.push(("TERM_PROGRAM_VERSION".into(), env!("CARGO_PKG_VERSION").into()));
    if cfg!(unix) && !env.iter().any(|(k, _)| k == "LANG" || k == "LC_ALL") {
        env.push(("LANG".into(), "en_US.UTF-8".into()));
    }
    env
}

fn home_dir() -> PathBuf {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/"))
}

fn get(state: &AppState, id: u32) -> IpcResult<Arc<PtySession>> {
    state
        .sessions
        .lock()
        .unwrap()
        .get(&id)
        .cloned()
        .ok_or_else(|| IpcError::NotFound(format!("session {id} has exited")))
}

/// Start a shell session. Async so resolving the login environment (first
/// call only) never blocks the UI thread.
#[tauri::command]
pub async fn session_spawn(
    app: AppHandle,
    request: SpawnRequest,
    output: Channel<InvokeResponseBody>,
) -> IpcResult<SessionInfo> {
    let state = app.state::<AppState>();
    let settings = state.settings.lock().unwrap().settings().clone();
    let base = request.cwd.map(PathBuf::from).filter(|p| p.is_dir()).unwrap_or_else(home_dir);
    let mut env = tauri::async_runtime::spawn_blocking(session_env)
        .await
        .map_err(|e| IpcError::Internal(e.to_string()))?;

    let profile = request.profile.filter(|p| p != profiles::SHELL_ID);
    let is_profile = profile.is_some();
    let runtime_logs = settings.runtime_logs_enabled && !is_profile;
    let (program, args, cwd, command) = match profile {
        None => {
            let program = shell_env::default_shell(settings.terminal_shell.as_deref());
            let args = shell_env::shell_args(&program);
            let command =
                std::iter::once(program.clone()).chain(args.clone()).collect::<Vec<_>>().join(" ");
            (program, args, base, command)
        }
        Some(id) => {
            // PATH lookup may wait for the login environment.
            let launch = tauri::async_runtime::spawn_blocking(move || {
                profiles::launch(&settings, &id, &base)
            })
            .await
            .map_err(|e| IpcError::Internal(e.to_string()))?
            .map_err(|e| match e {
                LaunchError::NotFound { .. } => IpcError::CommandNotFound(e.to_string()),
                LaunchError::Unknown(_) => IpcError::NotFound(e.to_string()),
            })?;
            if !launch.cwd.is_dir() {
                return Err(IpcError::Spawn(format!(
                    "The profile's folder doesn't exist: {}",
                    launch.cwd.display()
                )));
            }
            for (k, v) in launch.env {
                env.retain(|(ek, _)| ek != &k);
                env.push((k, v));
            }
            (launch.program, launch.args, launch.cwd, launch.display)
        }
    };
    let id = state.next_session_id.fetch_add(1, Ordering::Relaxed) + 1;
    // Plain shells only: never agents (editor-plan.md feature 10).
    if runtime_logs {
        let existing = env.iter().find(|(k, _)| k == "NODE_OPTIONS").map(|(_, v)| v.clone());
        for (k, v) in crate::runtime_logs::session_env(&app, id, existing.as_deref()) {
            env.retain(|(ek, _)| ek != &k);
            env.push((k, v));
        }
    }

    let spec =
        SpawnSpec { program, args, cwd: cwd.clone(), env, cols: request.cols, rows: request.rows };

    let exit_app = app.clone();
    let session = PtySession::spawn(
        spec,
        state.processes.clone(),
        move |bytes| {
            let _ = output.send(InvokeResponseBody::Raw(bytes));
        },
        move |info| {
            if let Some(state) = exit_app.try_state::<AppState>() {
                state.sessions.lock().unwrap().remove(&id);
                state.agents.lock().unwrap().remove(&id);
            }
            crate::runtime_logs::session_ended(id);
            let _ = exit_app.emit(EXIT_EVENT, ExitEvent { id, info });
        },
    )
    .inspect_err(|_| {
        // The exit callback never runs: drop the runtime-logs socket here.
        crate::runtime_logs::session_ended(id);
    })?;
    let pid = session.pid();
    state.sessions.lock().unwrap().insert(id, session);
    state.agents.lock().unwrap().insert(id, AgentSlot::new(&command, cwd.clone(), is_profile));
    log::info!("session {id} started: {command} (pid {pid:?})");
    Ok(SessionInfo { id, pid, command, cwd: cwd.to_string_lossy().into_owned() })
}

/// Keyboard input (`data`, UTF-8) or raw bytes (`bytes`, e.g. mouse reports).
#[tauri::command]
pub fn session_write(
    state: State<'_, AppState>,
    id: u32,
    data: Option<String>,
    bytes: Option<Vec<u8>>,
) -> IpcResult<()> {
    let session = get(&state, id)?;
    if let Some(d) = data {
        session.write(d.as_bytes())?;
    }
    if let Some(b) = bytes {
        session.write(&b)?;
    }
    Ok(())
}

#[tauri::command]
pub fn session_resize(state: State<'_, AppState>, id: u32, cols: u16, rows: u16) -> IpcResult<()> {
    Ok(get(&state, id)?.resize(cols, rows)?)
}

#[tauri::command]
pub fn session_ack(state: State<'_, AppState>, id: u32, bytes: usize) {
    if let Ok(s) = get(&state, id) {
        s.ack(bytes);
    }
}

/// Program running in the foreground, if it is not the shell itself.
#[tauri::command]
pub async fn session_busy(app: AppHandle, id: u32) -> Option<String> {
    let session = get(&app.state::<AppState>(), id).ok()?;
    tauri::async_runtime::spawn_blocking(move || session.foreground_program()).await.ok().flatten()
}

/// A session whose process tree listens on TCP ports (background servers).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionPorts {
    id: u32,
    ports: Vec<u16>,
    /// Foreground program when it isn't the shell ("node"), for display.
    program: Option<String>,
    /// The foreground job is what listens (not one started with `&`).
    foreground: bool,
}

/// Listening ports for each of `ids` that is still running. Polled by the
/// status bar; reads `ps`/`lsof`, never terminal output.
#[tauri::command]
pub async fn session_ports(app: AppHandle, ids: Vec<u32>) -> Vec<SessionPorts> {
    let state = app.state::<AppState>();
    let live: Vec<(u32, Arc<PtySession>)> = {
        let sessions = state.sessions.lock().unwrap();
        ids.iter().filter_map(|id| sessions.get(id).map(|s| (*id, s.clone()))).collect()
    };
    tauri::async_runtime::spawn_blocking(move || {
        let front: HashMap<u32, u32> =
            live.iter().filter_map(|(id, s)| Some((*id, s.foreground_pid()?))).collect();
        let roots: Vec<u32> =
            live.iter().filter_map(|(_, s)| s.pid()).chain(front.values().copied()).collect();
        let ports = tergen_core::ports::listening_ports(&roots);
        live.into_iter()
            .filter_map(|(id, s)| {
                let list = ports.get(&s.pid()?)?.clone();
                (!list.is_empty()).then(|| SessionPorts {
                    id,
                    ports: list,
                    program: s.foreground_program(),
                    foreground: front
                        .get(&id)
                        .is_some_and(|p| ports.get(p).is_some_and(|l| !l.is_empty())),
                })
            })
            .collect()
    })
    .await
    .unwrap_or_default()
}

/// Hang up and stop the session's process tree (force-kill after a grace
/// period). Returns once the processes are gone.
#[tauri::command]
pub async fn session_close(app: AppHandle, id: u32) -> IpcResult<()> {
    app.state::<AppState>().agents.lock().unwrap().remove(&id);
    crate::runtime_logs::session_ended(id);
    let Some(session) = app.state::<AppState>().sessions.lock().unwrap().remove(&id) else {
        return Ok(()); // already exited
    };
    tauri::async_runtime::spawn_blocking(move || session.close(DEFAULT_GRACE))
        .await
        .map_err(|e| IpcError::Internal(e.to_string()))
}

/// Every profile with whether its command is installed (features.md §3.3).
#[tauri::command]
pub async fn profiles_list(app: AppHandle) -> IpcResult<Vec<ProfileInfo>> {
    let settings = app.state::<AppState>().settings.lock().unwrap().settings().clone();
    tauri::async_runtime::spawn_blocking(move || profiles::list(&settings))
        .await
        .map_err(|e| IpcError::Internal(e.to_string()))
}

/// A path printed in terminal output that names a file in the project.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResolvedPath {
    /// Project-relative, `/`-separated.
    path: String,
}

/// Check which of `paths` (as printed, relative to `cwd`) are files inside
/// the open project. Used for clickable terminal links (§3.5).
#[tauri::command]
pub async fn terminal_resolve_paths(
    app: AppHandle,
    cwd: String,
    paths: Vec<String>,
) -> IpcResult<Vec<Option<ResolvedPath>>> {
    let root = app.state::<AppState>().project.lock().unwrap().as_ref().map(|p| p.root.clone());
    let Some(root) = root else { return Ok(paths.iter().map(|_| None).collect()) };
    tauri::async_runtime::spawn_blocking(move || {
        let root = std::fs::canonicalize(&root).unwrap_or(root);
        let home = home_dir();
        Ok(paths
            .iter()
            .take(200)
            .map(|p| {
                let candidate = if let Some(rest) = p.strip_prefix("~/") {
                    home.join(rest)
                } else {
                    PathBuf::from(&cwd).join(p)
                };
                let real = std::fs::canonicalize(&candidate).ok()?;
                if !real.is_file() {
                    return None;
                }
                let rel = tergen_core::workspace::relative(&root, &real)?;
                (!rel.is_empty()).then_some(ResolvedPath { path: rel })
            })
            .collect())
    })
    .await
    .map_err(|e| IpcError::Internal(e.to_string()))?
}

/// Open an http(s) link from terminal output in the system browser.
#[tauri::command]
pub fn open_url(app: AppHandle, url: String) -> IpcResult<()> {
    use tauri_plugin_opener::OpenerExt;
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err(IpcError::Invalid("Only web links can be opened.".into()));
    }
    app.opener().open_url(url, None::<&str>).map_err(|e| IpcError::Internal(e.to_string()))
}

/// What a terminal paste should do with the clipboard.
#[derive(Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ClipboardPaste {
    /// Copied files (Finder/Explorer): insert their paths.
    Files { paths: Vec<String> },
    /// A bitmap and no text: hand the program an empty bracketed paste so an
    /// agent reads the image from the clipboard itself (as in VS Code).
    Image,
    /// Paste the text as usual.
    Text,
}

#[tauri::command]
pub async fn clipboard_paste_kind() -> IpcResult<ClipboardPaste> {
    tauri::async_runtime::spawn_blocking(|| {
        let Ok(mut cb) = arboard::Clipboard::new() else { return ClipboardPaste::Text };
        if let Ok(files) = cb.get().file_list() {
            if !files.is_empty() {
                let paths = files.iter().map(|p| p.to_string_lossy().into_owned()).collect();
                return ClipboardPaste::Files { paths };
            }
        }
        if cb.get_text().is_ok_and(|t| !t.is_empty()) {
            return ClipboardPaste::Text;
        }
        if cb.get_image().is_ok() {
            ClipboardPaste::Image
        } else {
            ClipboardPaste::Text
        }
    })
    .await
    .map_err(|e| IpcError::Internal(e.to_string()))
}
