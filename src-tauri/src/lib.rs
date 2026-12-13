mod agents;
mod assists;
mod baselines;
mod commands;
mod commit;
mod docker;
mod error;
mod file_watch;
mod git;
mod local_history;
mod logger;
mod lsp;
mod project;
mod runtime_logs;
mod sessions;
mod settings_watch;
mod state;
mod updates;

use state::AppState;
use std::sync::atomic::AtomicU32;
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::{Manager, RunEvent};
use tergen_core::discards::DiscardStore;
use tergen_core::process::ProcessRegistry;
use tergen_core::process::DEFAULT_GRACE;
use tergen_core::project_state::ProjectStateStore;
use tergen_core::recent::RecentStore;
use tergen_core::settings::SettingsStore;
use tergen_core::shell_env;

pub fn run() {
    let started = Instant::now();
    logger::init();
    shell_env::prewarm();

    let app = updates::register(tauri::Builder::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .setup(move |app| {
            let config_dir = app.path().app_config_dir()?;
            let settings_path = config_dir.join("settings.json");
            let data_dir = app.path().app_data_dir()?;
            app.manage(AppState {
                started,
                settings: Mutex::new(SettingsStore::new(settings_path.clone())),
                processes: Arc::new(ProcessRegistry::new()),
                sessions: Mutex::new(Default::default()),
                next_session_id: AtomicU32::new(0),
                project: Mutex::new(None),
                recent: Arc::new(RecentStore::new(data_dir.join("recent.json"))),
                project_state: Arc::new(ProjectStateStore::new(data_dir.join("projects"))),
                self_writes: Arc::new(Default::default()),
                discards: Arc::new(DiscardStore::new(data_dir.join("discards"))),
                baselines: Arc::new(baselines::Baselines::new(
                    app.path().app_cache_dir()?.join("snapshots"),
                )),
                agents: Mutex::new(Default::default()),
                history: Arc::new(tergen_core::agents::history::HistoryStore::new(
                    data_dir.join("history"),
                )),
                drafts: Default::default(),
                local_history: Arc::new(tergen_core::local_history::LocalHistory::new(
                    data_dir.join("local-history"),
                )),
                lsp: lsp::manager(app.handle()),
            });
            if let Err(e) = settings_watch::spawn(app.handle().clone(), settings_path) {
                log::error!("settings watcher failed to start: {e}");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::app_ready,
            commands::log_frontend,
            commands::settings_get,
            commands::settings_open,
            commands::settings_set,
            updates::update_check,
            updates::update_download,
            updates::update_install,
            commands::keybindings_get,
            commands::keybindings_ensure,
            sessions::session_spawn,
            sessions::session_write,
            sessions::session_resize,
            sessions::session_ack,
            sessions::session_busy,
            sessions::session_ports,
            docker::docker_snapshot,
            agents::agent_limits,
            docker::docker_action,
            docker::docker_prune,
            sessions::session_close,
            sessions::profiles_list,
            sessions::terminal_resolve_paths,
            sessions::clipboard_paste_kind,
            sessions::open_url,
            agents::agent_poll,
            agents::agent_history,
            baselines::baseline_take,
            baselines::baseline_undo_reset,
            baselines::baseline_drop,
            baselines::baseline_changes,
            baselines::baseline_diff,
            baselines::baseline_discard_hunk,
            baselines::baseline_discard_file,
            project::project_open,
            project::project_close,
            project::project_launch_path,
            project::recent_list,
            project::recent_remove,
            project::project_create,
            project::project_state_get,
            project::project_state_set,
            project::fs_list_dir,
            project::fs_create_file,
            project::fs_create_dir,
            project::fs_rename,
            project::fs_trash,
            project::fs_copy,
            project::fs_absolute,
            project::fs_file_exists,
            project::fs_reveal,
            project::fs_open_external,
            project::fs_read_text,
            project::fs_read_bytes,
            project::fs_write_text,
            project::quick_open_search,
            project::search_text,
            project::search_cancel,
            project::search_replace,
            git::git_status,
            git::git_diff,
            git::git_remote_info,
            git::git_branches,
            git::git_checkout,
            git::git_create_branch,
            git::git_fetch,
            git::git_sync,
            git::git_stash,
            git::git_log,
            git::git_file_log,
            git::git_commit_file_diff,
            git::git_permalink,
            git::git_stage_hunk,
            git::git_unstage_hunk,
            git::git_stage_file,
            git::git_unstage_file,
            git::git_discard_hunk,
            git::git_discard_file,
            git::git_undo_discard,
            git::git_discard_drop,
            git::git_discard_text,
            git::git_discard_restore_copy,
            git::git_init,
            commit::commit_agents,
            commit::commit_draft,
            commit::commit_draft_cancel,
            commit::git_commit,
            git::git_install_help,
            git::git_clone_name,
            git::git_clone,
            git::git_clone_cancel,
            git::worktree_list,
            git::worktree_suggest,
            git::worktree_create,
            git::worktree_status,
            git::worktree_bring,
            git::worktree_remove,
            git::worktree_reveal,
            assists::todo_scan,
            local_history::local_history_list,
            local_history::local_history_read,
            local_history::editorconfig_resolve,
            assists::git_blame,
            assists::git_index_text,
            assists::lint_file,
            assists::format_text,
            assists::import_cost,
            assists::spell_check,
            assists::spell_add_word,
            lsp::lsp_open,
            lsp::lsp_change,
            lsp::lsp_saved,
            lsp::lsp_close,
            lsp::lsp_completion,
            lsp::lsp_hover,
            lsp::lsp_definition,
            lsp::lsp_references,
            lsp::lsp_status,
            lsp::lsp_stop,
        ])
        .build(tauri::generate_context!())
        .expect("failed to build tergen");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            // Kill every process tree we started (sessions, git, ...).
            if let Some(state) = handle.try_state::<AppState>() {
                state.processes.shutdown_all(DEFAULT_GRACE);
            }
        }
    });
}
