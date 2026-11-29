//! Agent adapters (plan.md Phase 7). The UI polls `agent_poll` for each
//! running session; the backend finds the agent's transcript, reads what was
//! appended and returns context use, cost and any plan waiting for approval.
//! Prompts go into the per-project history index as they appear.

use crate::error::{IpcError, IpcResult};
use crate::state::AppState;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Manager};
use tergen_core::agents::history::HistoryEntry;
use tergen_core::agents::{now_ms, AgentDirs, AgentKind, AgentStatus, Tracker};
use tergen_core::shell_env;

/// How often a shell session's foreground program is looked up (`ps`).
const FOREGROUND_EVERY: Duration = Duration::from_secs(3);

/// Per terminal session.
pub struct AgentSlot {
    /// Agent the session's profile starts, if any.
    hint: Option<AgentKind>,
    started: SystemTime,
    cwd: PathBuf,
    tracker: Option<Tracker>,
    /// Taken out while a poll reads files, so the lock isn't held.
    busy: bool,
    last_foreground: Option<Instant>,
    persisted_version: u64,
}

impl AgentSlot {
    pub fn new(command: &str, cwd: PathBuf, profile: bool) -> Self {
        let args: Vec<&str> = command.split_whitespace().collect();
        AgentSlot {
            hint: if profile { AgentKind::from_command(&args) } else { None },
            started: SystemTime::now(),
            cwd,
            tracker: None,
            busy: false,
            last_foreground: None,
            persisted_version: 0,
        }
    }
}

fn dirs() -> &'static AgentDirs {
    static DIRS: OnceLock<AgentDirs> = OnceLock::new();
    DIRS.get_or_init(|| {
        let env = shell_env::login_env();
        let home = env
            .get(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
            .map(PathBuf::from)
            .unwrap_or_else(|| PathBuf::from("/"));
        AgentDirs::from_env(env, &home)
    })
}

fn ms(t: SystemTime) -> u64 {
    t.duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn history_items(
    tracker: &Tracker,
    root: &Path,
    key: &str,
    label: &str,
    started: u64,
) -> Vec<HistoryEntry> {
    let root = std::fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    let conv = tracker.conversation().unwrap_or("session");
    tracker
        .prompts()
        .map(|p| HistoryEntry {
            id: format!("{conv}:{}", p.id),
            agent: tracker.kind,
            session: label.to_string(),
            session_key: key.to_string(),
            session_started: started,
            at: if p.at == 0 { started } else { p.at },
            text: p.text.clone(),
            files: p
                .files
                .iter()
                .filter_map(|f| {
                    let path = Path::new(f);
                    let real = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
                    tergen_core::workspace::relative(&root, &real).filter(|r| !r.is_empty())
                })
                .collect(),
        })
        .collect()
}

/// Agent status of terminal session `id`, or None when it isn't running an
/// agent we have an adapter for (or the adapter turned itself off).
/// `key`/`label` identify the tab for the history; `cwd` is the shell's
/// current directory (OSC 7), where an agent typed into a shell starts.
#[tauri::command]
pub async fn agent_poll(
    app: AppHandle,
    id: u32,
    key: String,
    label: String,
    cwd: Option<String>,
) -> IpcResult<Option<AgentStatus>> {
    tauri::async_runtime::spawn_blocking(move || poll(&app, id, &key, &label, cwd))
        .await
        .map_err(|e| IpcError::Internal(e.to_string()))
}

fn poll(
    app: &AppHandle,
    id: u32,
    key: &str,
    label: &str,
    cwd: Option<String>,
) -> Option<AgentStatus> {
    let state = app.state::<AppState>();
    let session = state.sessions.lock().unwrap().get(&id).cloned()?;

    // Take the tracker out (or decide to make one) under the lock.
    let (mut tracker, claimed, hint, started, start_cwd, check_fg) = {
        let mut agents = state.agents.lock().unwrap();
        let claimed: HashSet<PathBuf> = agents
            .iter()
            .filter(|(k, _)| **k != id)
            .filter_map(|(_, s)| s.tracker.as_ref()?.file().map(Path::to_path_buf))
            .collect();
        let slot = agents.get_mut(&id)?;
        if slot.busy {
            return slot.tracker.as_ref().filter(|t| !t.disabled()).map(Tracker::status);
        }
        slot.busy = true;
        let check_fg = slot.hint.is_none()
            && slot.last_foreground.is_none_or(|t| t.elapsed() >= FOREGROUND_EVERY);
        if check_fg {
            slot.last_foreground = Some(Instant::now());
        }
        (slot.tracker.take(), claimed, slot.hint, slot.started, slot.cwd.clone(), check_fg)
    };

    let mut fresh = false;
    // A shell session: is an agent running in it now?
    if check_fg {
        let running = session.foreground_command().and_then(|a| AgentKind::from_command(&a));
        match (running, tracker.as_ref().map(|t| t.kind)) {
            (Some(kind), current) if current != Some(kind) => {
                let dir =
                    cwd.map(PathBuf::from).filter(|p| p.is_dir()).unwrap_or(start_cwd.clone());
                tracker = Some(Tracker::new(kind, SystemTime::now(), dir));
                fresh = true;
            }
            // Back at the prompt: its prompts are already in the history.
            (None, Some(_)) => tracker = None,
            _ => {}
        }
    } else if tracker.is_none() {
        if let Some(kind) = hint {
            tracker = Some(Tracker::new(kind, started, start_cwd));
            fresh = true;
        }
    }

    let status = tracker.as_mut().and_then(|t| {
        t.poll(dirs(), &claimed);
        (!t.disabled()).then(|| t.status())
    });

    // New prompts or files → history index.
    let mut persisted = None;
    if let (Some(t), Some(s)) = (tracker.as_ref(), status.as_ref()) {
        let root = state.project.lock().unwrap().as_ref().map(|p| p.root.clone());
        let last = if fresh {
            Some(0)
        } else {
            state.agents.lock().unwrap().get(&id).map(|s| s.persisted_version)
        };
        if let (Some(root), Some(last)) = (root, last) {
            if s.prompts_version != last && s.prompt_count > 0 {
                let items = history_items(t, &root, key, label, ms(started));
                match state.history.upsert(&root, items, now_ms()) {
                    Ok(_) => persisted = Some(s.prompts_version),
                    Err(e) => log::warn!("history not saved: {e}"),
                }
            }
        }
    }

    let mut agents = state.agents.lock().unwrap();
    if let Some(slot) = agents.get_mut(&id) {
        slot.tracker = tracker;
        slot.busy = false;
        if fresh {
            slot.persisted_version = 0;
        }
        if let Some(v) = persisted {
            slot.persisted_version = v;
        }
    }
    status
}

/// Prompt history of the open project, newest first (last 7 days).
#[tauri::command]
pub fn agent_history(state: tauri::State<'_, AppState>) -> Vec<HistoryEntry> {
    let root = state.project.lock().unwrap().as_ref().map(|p| p.root.clone());
    root.map(|r| state.history.list(&r, now_ms())).unwrap_or_default()
}

pub type Agents = HashMap<u32, AgentSlot>;

/// Account usage limits the agents log (Agents view). Codex only: Claude
/// Code doesn't write its plan limits to disk.
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentLimits {
    pub agent: &'static str,
    pub limits: Vec<tergen_core::agents::RateLimit>,
    /// When the transcript holding them was written (ms).
    pub observed_at: u64,
}

#[tauri::command]
pub async fn agent_limits() -> crate::error::IpcResult<Vec<AgentLimits>> {
    crate::project::blocking(|| {
        let mut out = Vec::new();
        if let Some((limits, observed_at)) =
            tergen_core::agents::codex::latest_limits(&dirs().codex)
        {
            out.push(AgentLimits { agent: "Codex", limits, observed_at });
        }
        Ok(out)
    })
    .await
}
