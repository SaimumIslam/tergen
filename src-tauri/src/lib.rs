mod commands;
mod error;
mod logger;
mod settings_watch;
mod state;

use state::AppState;
use std::sync::Mutex;
use std::time::Instant;
use tauri::{Manager, RunEvent};
use tergen_core::process::DEFAULT_GRACE;
use tergen_core::settings::SettingsStore;

pub fn run() {
    let started = Instant::now();
    logger::init();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(move |app| {
            let config_dir = app.path().app_config_dir()?;
            let settings_path = config_dir.join("settings.json");
            app.manage(AppState {
                started,
                settings: Mutex::new(SettingsStore::new(settings_path.clone())),
                processes: Default::default(),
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
