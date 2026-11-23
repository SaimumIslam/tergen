//! Auto-update (plan.md Phase 9). Only release builds made with
//! `--features updater` (and a signing key) can update; other builds answer
//! that updates aren't available, so the UI stays the same everywhere.

use crate::error::{IpcError, IpcResult};
use serde::Serialize;
use tauri::{AppHandle, Runtime};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    /// False in builds without the updater (dev, CI, distro packages).
    pub supported: bool,
    pub current: String,
    /// The newer version, if there is one.
    pub available: Option<String>,
    pub notes: Option<String>,
}

/// Adds the updater plugin in `updater` builds.
pub fn register<R: Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    #[cfg(feature = "updater")]
    return builder.plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(not(feature = "updater"))]
    builder
}

#[tauri::command]
pub async fn update_check(app: AppHandle) -> IpcResult<UpdateInfo> {
    let current = app.package_info().version.to_string();
    #[cfg(feature = "updater")]
    {
        use tauri_plugin_updater::UpdaterExt;
        let update = app
            .updater()
            .map_err(|e| IpcError::Internal(e.to_string()))?
            .check()
            .await
            .map_err(|e| IpcError::Internal(format!("Couldn't check for updates: {e}")))?;
        Ok(UpdateInfo {
            supported: true,
            current,
            available: update.as_ref().map(|u| u.version.clone()),
            notes: update.and_then(|u| u.body),
        })
    }
    #[cfg(not(feature = "updater"))]
    {
        Ok(UpdateInfo { supported: false, current, available: None, notes: None })
    }
}

/// Download, verify (signature), install, restart.
#[tauri::command]
pub async fn update_install(app: AppHandle) -> IpcResult<()> {
    #[cfg(feature = "updater")]
    {
        use tauri_plugin_updater::UpdaterExt;
        let update = app
            .updater()
            .map_err(|e| IpcError::Internal(e.to_string()))?
            .check()
            .await
            .map_err(|e| IpcError::Internal(e.to_string()))?
            .ok_or_else(|| IpcError::NotFound("No update available.".into()))?;
        update
            .download_and_install(|_, _| {}, || {})
            .await
            .map_err(|e| IpcError::Internal(format!("Update failed: {e}")))?;
        app.restart();
    }
    #[cfg(not(feature = "updater"))]
    {
        let _ = app;
        Err(IpcError::Invalid("This build doesn't update itself.".into()))
    }
}
