use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::AtomicU32;
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tergen_core::discards::DiscardStore;
use tergen_core::file_index::FileIndex;
use tergen_core::process::ProcessRegistry;
use tergen_core::project_state::ProjectStateStore;
use tergen_core::pty::PtySession;
use tergen_core::recent::RecentStore;
use tergen_core::settings::SettingsStore;
use tergen_core::watcher::{ProjectWatcher, SelfWrites};

/// The project open in this window.
pub struct Project {
    pub root: PathBuf,
    /// Quick Open file list, built on first use.
    pub index: Arc<Mutex<Option<FileIndex>>>,
    /// Live file sync; None if the OS watcher could not start.
    pub _watcher: Option<ProjectWatcher>,
}

pub struct AppState {
    pub started: Instant,
    pub settings: Mutex<SettingsStore>,
    pub processes: Arc<ProcessRegistry>,
    pub sessions: Mutex<HashMap<u32, Arc<PtySession>>>,
    pub next_session_id: AtomicU32,
    pub project: Mutex<Option<Project>>,
    pub recent: Arc<RecentStore>,
    pub project_state: Arc<ProjectStateStore>,
    /// Saves made by tergen, so the watcher doesn't report them back.
    pub self_writes: Arc<SelfWrites>,
    /// Discard undo stacks, per project (features.md §8.4).
    pub discards: Arc<DiscardStore>,
    /// Session baselines (features.md §8.2).
    pub baselines: Arc<crate::baselines::Baselines>,
    /// Agent transcript trackers per terminal session (plan.md Phase 7).
    pub agents: Mutex<crate::agents::Agents>,
    /// Prompt history index, per project.
    pub history: Arc<tergen_core::agents::history::HistoryStore>,
    /// Commit message draft in progress (plan.md Phase 8).
    pub drafts: crate::commit::DraftState,
    /// Local history snapshots (editor-plan.md feature 11).
    pub local_history: Arc<tergen_core::local_history::LocalHistory>,
    /// Language servers (editor-plan.md feature 9), opt-in.
    pub lsp: Arc<tergen_core::lsp::LspManager>,
}
