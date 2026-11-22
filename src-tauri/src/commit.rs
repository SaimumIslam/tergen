//! Commit commands (plan.md Phase 8): commit staged changes and draft the
//! message with the user's agent CLI run headless.

use crate::error::{IpcError, IpcResult};
use crate::git::ctx;
use crate::project::blocking;
use crate::state::AppState;
use std::io::{Read, Write};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, State};
use tergen_core::commit::{self, CommitResult, DraftAgent};
use tergen_core::process::{configure_command, DEFAULT_GRACE};
use tergen_core::{profiles, shell_env};

/// A draft that takes longer than this is stopped.
const DRAFT_TIMEOUT: Duration = Duration::from_secs(180);

/// The draft running now: its pid and a cancel flag.
#[derive(Default)]
pub struct DraftState {
    current: std::sync::Mutex<Option<(u64, Arc<AtomicBool>)>>,
    seq: AtomicU64,
}

#[tauri::command]
pub async fn commit_agents(app: AppHandle) -> IpcResult<Vec<DraftAgent>> {
    let settings = app.state::<AppState>().settings.lock().unwrap().settings().clone();
    blocking(move || Ok(commit::draft_agents_for(&settings))).await
}

#[tauri::command]
pub async fn git_commit(message: String, state: State<'_, AppState>) -> IpcResult<CommitResult> {
    let c = ctx(&state)?;
    blocking(move || Ok(c.repo()?.commit(&message)?)).await
}

/// Stop the running draft, if any.
#[tauri::command]
pub fn commit_draft_cancel(state: State<'_, AppState>) {
    if let Some((_, flag)) = state.drafts.current.lock().unwrap().as_ref() {
        flag.store(true, Ordering::Relaxed);
    }
}

/// Run `agent` headless on the staged diff and return its message.
#[tauri::command]
pub async fn commit_draft(app: AppHandle, agent: String) -> IpcResult<String> {
    let state = app.state::<AppState>();
    let c = ctx(&state)?;
    let settings = state.settings.lock().unwrap().settings().clone();
    let work_root = app.path().app_cache_dir()?.join("drafts");
    let processes = state.processes.clone();
    let cancel = Arc::new(AtomicBool::new(false));
    let id = state.drafts.seq.fetch_add(1, Ordering::Relaxed) + 1;
    {
        let mut cur = state.drafts.current.lock().unwrap();
        if let Some((_, old)) = cur.as_ref() {
            old.store(true, Ordering::Relaxed); // one draft at a time
        }
        *cur = Some((id, cancel.clone()));
    }
    let app2 = app.clone();
    let result = blocking(move || {
        let input = c.repo()?.draft_input()?;
        // One fixed, empty folder: agents keep per-folder state (Claude makes
        // a projects/<folder> entry), so a new folder per draft would pile up.
        let work = work_root;
        std::fs::create_dir_all(&work)?;
        let out = run_draft(&settings, &agent, &input, &work, &processes, &cancel);
        let _ = std::fs::remove_file(work.join("message.txt"));
        out
    })
    .await;
    let st = app2.state::<AppState>();
    let mut cur = st.drafts.current.lock().unwrap();
    if cur.as_ref().is_some_and(|(i, _)| *i == id) {
        *cur = None;
    }
    result
}

fn run_draft(
    settings: &tergen_core::settings::Settings,
    agent: &str,
    input: &commit::DraftInput,
    work: &std::path::Path,
    processes: &tergen_core::process::ProcessRegistry,
    cancel: &AtomicBool,
) -> IpcResult<String> {
    let name = profiles::list(settings)
        .into_iter()
        .find(|p| p.id == agent)
        .map(|p| p.name)
        .unwrap_or_else(|| agent.to_string());
    let plan = commit::draft_command(agent, input, work)
        .ok_or_else(|| IpcError::Invalid(format!("{name} can't draft commit messages.")))?;
    let launch = profiles::launch(settings, agent, work).map_err(|e| match e {
        profiles::LaunchError::NotFound { .. } => {
            IpcError::CommandNotFound(format!("{name} isn't installed: {e}"))
        }
        profiles::LaunchError::Unknown(_) => IpcError::NotFound(e.to_string()),
    })?;

    let mut cmd = Command::new(&launch.program);
    cmd.args(&launch.args)
        .args(&plan.args)
        .current_dir(work)
        .env_clear()
        .envs(shell_env::login_env().iter())
        .envs(&launch.env)
        .env("NO_COLOR", "1")
        .env("TERM", "dumb")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    configure_command(&mut cmd);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(0x0000_0200 | CREATE_NO_WINDOW);
    }
    let mut child = cmd
        .spawn()
        .map_err(|e| IpcError::Spawn(format!("Couldn't start {}: {e}", launch.display)))?;
    let pid = child.id();
    let _ = processes.track(pid);

    let stdin_data = plan.stdin.clone();
    if let Some(mut pipe) = child.stdin.take() {
        std::thread::spawn(move || {
            let _ = pipe.write_all(stdin_data.as_bytes());
        });
    }
    let reader = |pipe: Option<Box<dyn Read + Send>>| {
        std::thread::spawn(move || {
            let mut buf = Vec::new();
            if let Some(p) = pipe {
                let _ = p.take(4 * 1024 * 1024).read_to_end(&mut buf);
            }
            buf
        })
    };
    let out_t = reader(child.stdout.take().map(|p| Box::new(p) as Box<dyn Read + Send>));
    let err_t = reader(child.stderr.take().map(|p| Box::new(p) as Box<dyn Read + Send>));

    let started = Instant::now();
    let status = loop {
        if let Some(s) = child.try_wait()? {
            break Some(s);
        }
        if cancel.load(Ordering::Relaxed) || started.elapsed() > DRAFT_TIMEOUT {
            let _ = processes
                .terminate(pid, DEFAULT_GRACE, || child.try_wait().ok().flatten().is_some());
            let _ = child.wait();
            break None;
        }
        std::thread::sleep(Duration::from_millis(100));
    };
    processes.forget(pid);
    let stdout = out_t.join().unwrap_or_default();
    let stderr = err_t.join().unwrap_or_default();

    let Some(status) = status else {
        return Err(if cancel.load(Ordering::Relaxed) {
            IpcError::Invalid("Draft cancelled.".into())
        } else {
            IpcError::Spawn(format!(
                "{name} took longer than {} s; stopped.",
                DRAFT_TIMEOUT.as_secs()
            ))
        });
    };
    if !status.success() {
        let err = String::from_utf8_lossy(&stderr);
        let tail: Vec<&str> = err.lines().filter(|l| !l.trim().is_empty()).rev().take(6).collect();
        let detail = tail.into_iter().rev().collect::<Vec<_>>().join("\n");
        return Err(IpcError::Spawn(format!(
            "{} exited with code {}{}",
            launch.display,
            status.code().map(|c| c.to_string()).unwrap_or_else(|| "?".into()),
            if detail.is_empty() { String::new() } else { format!(":\n{detail}") }
        )));
    }
    let raw = plan
        .output_file
        .as_ref()
        .and_then(|f| std::fs::read_to_string(f).ok())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| String::from_utf8_lossy(&stdout).into_owned());
    let message = commit::clean_message(&raw);
    if message.is_empty() {
        return Err(IpcError::Spawn(format!("{name} returned no message.")));
    }
    Ok(message)
}
