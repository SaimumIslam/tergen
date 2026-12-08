//! Language server commands (editor-plan.md feature 9). Off unless
//! `lsp.enabled`; servers start lazily and are stopped when idle, on project
//! close, and with the app (they're tracked like every other child).

use crate::error::{IpcError, IpcResult};
use crate::project::blocking;
use crate::state::AppState;
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::Duration;
use tauri::{Emitter, Manager, State};
use tergen_core::lsp::{
    CompletionItem, Location, LspDiagnostic, LspManager, ServerConfig, ServerInfo,
};

pub const DIAGNOSTICS_EVENT: &str = "lsp://diagnostics";

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct DiagnosticsPayload {
    path: String,
    diagnostics: Vec<LspDiagnostic>,
}

pub fn manager(app: &tauri::AppHandle) -> Arc<LspManager> {
    let handle = app.clone();
    let m = LspManager::new(Arc::new(move |path: PathBuf, diagnostics| {
        let _ = handle.emit(
            DIAGNOSTICS_EVENT,
            DiagnosticsPayload { path: path.to_string_lossy().into_owned(), diagnostics },
        );
    }));
    // Idle shutdown, checked once a minute.
    let weak = Arc::downgrade(&m);
    let app = app.clone();
    let _ = std::thread::Builder::new().name("lsp-reaper".into()).spawn(move || loop {
        std::thread::sleep(Duration::from_secs(60));
        let Some(m) = weak.upgrade() else { break };
        let Some(state) = app.try_state::<AppState>() else { continue };
        let minutes = state.settings.lock().unwrap().settings().lsp_idle_shutdown_minutes;
        for pid in m.reap(Duration::from_secs(minutes as u64 * 60)) {
            state.processes.forget(pid);
        }
    });
    m
}

struct Ctx {
    root: PathBuf,
    enabled: bool,
    overrides: BTreeMap<String, ServerConfig>,
    lsp: Arc<LspManager>,
    processes: Arc<tergen_core::process::ProcessRegistry>,
}

fn ctx(state: &AppState) -> IpcResult<Ctx> {
    let root = state
        .project
        .lock()
        .unwrap()
        .as_ref()
        .map(|p| p.root.clone())
        .ok_or_else(|| IpcError::Invalid("No project is open.".into()))?;
    let s = state.settings.lock().unwrap();
    let st = s.settings();
    Ok(Ctx {
        root,
        enabled: st.lsp_enabled,
        overrides: st
            .lsp_servers
            .iter()
            .map(|(k, v)| {
                (k.clone(), ServerConfig { command: v.command.clone(), args: v.args.clone() })
            })
            .collect(),
        lsp: state.lsp.clone(),
        processes: state.processes.clone(),
    })
}

impl Ctx {
    fn abs(&self, path: &str) -> IpcResult<PathBuf> {
        Ok(tergen_core::workspace::resolve(&self.root, path)?)
    }
}

/// Open (or re-sync) a document. Returns false when no server is installed
/// for the language, so the editor stops asking.
#[tauri::command]
pub async fn lsp_open(
    path: String,
    lang: String,
    text: String,
    state: State<'_, AppState>,
) -> IpcResult<bool> {
    let c = ctx(&state)?;
    if !c.enabled {
        return Ok(false);
    }
    blocking(move || {
        let abs = c.abs(&path)?;
        let ok =
            c.lsp.open(&c.root, &abs, &lang, &text, &c.overrides).map_err(IpcError::Invalid)?;
        let tracked = c.processes.tracked();
        for pid in c.lsp.pids() {
            if !tracked.contains(&pid) {
                let _ = c.processes.track(pid);
            }
        }
        Ok(ok)
    })
    .await
}

#[tauri::command]
pub async fn lsp_change(
    path: String,
    lang: String,
    text: String,
    state: State<'_, AppState>,
) -> IpcResult<bool> {
    let c = ctx(&state)?;
    blocking(move || {
        let abs = c.abs(&path)?;
        c.lsp.change(&c.root, &abs, &lang, &text).map_err(IpcError::Invalid)
    })
    .await
}

#[tauri::command]
pub async fn lsp_saved(path: String, lang: String, state: State<'_, AppState>) -> IpcResult<()> {
    let c = ctx(&state)?;
    blocking(move || {
        c.lsp.saved(&c.root, &c.abs(&path)?, &lang);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn lsp_close(path: String, lang: String, state: State<'_, AppState>) -> IpcResult<()> {
    let c = ctx(&state)?;
    blocking(move || {
        c.lsp.close(&c.root, &c.abs(&path)?, &lang);
        Ok(())
    })
    .await
}

#[tauri::command]
pub async fn lsp_completion(
    path: String,
    lang: String,
    line: u32,
    character: u32,
    state: State<'_, AppState>,
) -> IpcResult<Vec<CompletionItem>> {
    let c = ctx(&state)?;
    blocking(move || {
        c.lsp.completion(&c.root, &c.abs(&path)?, &lang, line, character).map_err(IpcError::Invalid)
    })
    .await
}

#[tauri::command]
pub async fn lsp_hover(
    path: String,
    lang: String,
    line: u32,
    character: u32,
    state: State<'_, AppState>,
) -> IpcResult<Option<String>> {
    let c = ctx(&state)?;
    blocking(move || {
        c.lsp.hover(&c.root, &c.abs(&path)?, &lang, line, character).map_err(IpcError::Invalid)
    })
    .await
}

#[tauri::command]
pub async fn lsp_definition(
    path: String,
    lang: String,
    line: u32,
    character: u32,
    state: State<'_, AppState>,
) -> IpcResult<Vec<Location>> {
    let c = ctx(&state)?;
    blocking(move || {
        c.lsp.definition(&c.root, &c.abs(&path)?, &lang, line, character).map_err(IpcError::Invalid)
    })
    .await
}

#[tauri::command]
pub async fn lsp_references(
    path: String,
    lang: String,
    line: u32,
    character: u32,
    state: State<'_, AppState>,
) -> IpcResult<Vec<Location>> {
    let c = ctx(&state)?;
    blocking(move || {
        c.lsp.references(&c.root, &c.abs(&path)?, &lang, line, character).map_err(IpcError::Invalid)
    })
    .await
}

#[tauri::command]
pub fn lsp_status(state: State<'_, AppState>) -> Vec<ServerInfo> {
    state.lsp.status()
}

/// Stop one server group, or all of them.
#[tauri::command]
pub async fn lsp_stop(group: Option<String>, state: State<'_, AppState>) -> IpcResult<()> {
    let lsp = state.lsp.clone();
    let processes = state.processes.clone();
    blocking(move || {
        for pid in lsp.stop(group.as_deref(), None) {
            processes.forget(pid);
        }
        Ok(())
    })
    .await
}
