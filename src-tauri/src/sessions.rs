//! Terminal session commands. Output streams to the UI as raw bytes over a
//! per-session channel; exits are broadcast as `session://exit` events.

use crate::error::{IpcError, IpcResult};
use crate::state::AppState;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Emitter, Manager, State};
use tergen_core::process::DEFAULT_GRACE;
use tergen_core::pty::{ExitInfo, PtySession, SpawnSpec};
use tergen_core::shell_env;

pub const EXIT_EVENT: &str = "session://exit";

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SpawnRequest {
    /// Working directory; defaults to the home directory.
    cwd: Option<String>,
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

fn session_env() -> Vec<(String, String)> {
    let mut env: Vec<(String, String)> = shell_env::login_env()
        .iter()
        .map(|(k, v)| (k.clone(), v.clone()))
        .filter(|(k, _)| !matches!(k.as_str(), "TERM_PROGRAM" | "TERM_PROGRAM_VERSION"))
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
    let shell_override = state.settings.lock().unwrap().settings().terminal_shell.clone();
    let program = shell_env::default_shell(shell_override.as_deref());
    let args = shell_env::shell_args(&program);
    let cwd = request.cwd.map(PathBuf::from).filter(|p| p.is_dir()).unwrap_or_else(home_dir);
    let command =
        std::iter::once(program.clone()).chain(args.clone()).collect::<Vec<_>>().join(" ");
    let id = state.next_session_id.fetch_add(1, Ordering::Relaxed) + 1;

    let spec = SpawnSpec {
        program,
        args,
        cwd: cwd.clone(),
        env: tauri::async_runtime::spawn_blocking(session_env)
            .await
            .map_err(|e| IpcError::Internal(e.to_string()))?,
        cols: request.cols,
        rows: request.rows,
    };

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
            }
            let _ = exit_app.emit(EXIT_EVENT, ExitEvent { id, info });
        },
    )?;
    let pid = session.pid();
    state.sessions.lock().unwrap().insert(id, session);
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

/// Hang up and stop the session's process tree (force-kill after a grace
/// period). Returns once the processes are gone.
#[tauri::command]
pub async fn session_close(app: AppHandle, id: u32) -> IpcResult<()> {
    let Some(session) = app.state::<AppState>().sessions.lock().unwrap().remove(&id) else {
        return Ok(()); // already exited
    };
    tauri::async_runtime::spawn_blocking(move || session.close(DEFAULT_GRACE))
        .await
        .map_err(|e| IpcError::Internal(e.to_string()))
}
