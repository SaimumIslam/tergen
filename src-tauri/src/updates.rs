//! Auto-update (plan.md Phases 9–10). Only release builds made with
//! `--features updater` (and a signing key) can update; other builds answer
//! that updates aren't available, so the UI stays the same everywhere.
//!
//! Two steps, like the title-bar popover: `update_download` fetches and
//! verifies the package in the background while sessions keep running;
//! `update_install` installs it and restarts when the user is ready.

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
    /// The available version is downloaded and ready to install.
    pub downloaded: bool,
}

#[cfg(feature = "updater")]
mod pending {
    use std::sync::Mutex;
    use tauri_plugin_updater::Update;

    /// The last update found, and its verified package once downloaded.
    pub static PENDING: Mutex<Option<(Update, Option<Vec<u8>>)>> = Mutex::new(None);
}

/// Adds the updater plugin in `updater` builds.
pub fn register<R: Runtime>(builder: tauri::Builder<R>) -> tauri::Builder<R> {
    #[cfg(feature = "updater")]
    return builder.plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(not(feature = "updater"))]
    builder
}

#[cfg(feature = "updater")]
async fn find(app: &AppHandle) -> IpcResult<Option<tauri_plugin_updater::Update>> {
    use tauri_plugin_updater::UpdaterExt;
    app.updater()
        .map_err(|e| IpcError::Internal(e.to_string()))?
        .check()
        .await
        .map_err(|e| IpcError::Internal(format!("Couldn't check for updates: {e}")))
}

#[tauri::command]
pub async fn update_check(app: AppHandle) -> IpcResult<UpdateInfo> {
    let current = app.package_info().version.to_string();
    #[cfg(feature = "updater")]
    {
        let update = find(&app).await?;
        let mut pending = pending::PENDING.lock().unwrap();
        // Keep a finished download of the same version.
        let downloaded = match (&*pending, &update) {
            (Some((old, Some(_))), Some(new)) => old.version == new.version,
            _ => false,
        };
        let info = UpdateInfo {
            supported: true,
            current,
            available: update.as_ref().map(|u| u.version.clone()),
            notes: update.as_ref().and_then(|u| u.body.clone()),
            downloaded,
        };
        if !downloaded {
            *pending = update.map(|u| (u, None));
        }
        Ok(info)
    }
    #[cfg(not(feature = "updater"))]
    {
        Ok(UpdateInfo {
            supported: false,
            current,
            available: None,
            notes: None,
            downloaded: false,
        })
    }
}

/// Download and verify (signature) the update found by the last check.
#[tauri::command]
pub async fn update_download(app: AppHandle) -> IpcResult<()> {
    #[cfg(feature = "updater")]
    {
        let update = match pending::PENDING.lock().unwrap().as_ref() {
            Some((_, Some(_))) => return Ok(()),
            Some((u, None)) => Some(u.clone()),
            None => None,
        };
        let update = match update {
            Some(u) => u,
            None => find(&app)
                .await?
                .ok_or_else(|| IpcError::NotFound("No update available.".into()))?,
        };
        let bytes = update
            .download(|_, _| {}, || {})
            .await
            .map_err(|e| IpcError::Internal(format!("Download failed: {e}")))?;
        *pending::PENDING.lock().unwrap() = Some((update, Some(bytes)));
        Ok(())
    }
    #[cfg(not(feature = "updater"))]
    {
        let _ = app;
        Err(IpcError::Invalid("This build doesn't update itself.".into()))
    }
}

/// Install the downloaded update (downloading first if needed) and restart.
#[tauri::command]
pub async fn update_install(app: AppHandle) -> IpcResult<()> {
    #[cfg(feature = "updater")]
    {
        let ready = matches!(pending::PENDING.lock().unwrap().as_ref(), Some((_, Some(_))));
        if !ready {
            update_download(app.clone()).await?;
        }
        let Some((update, Some(bytes))) = pending::PENDING.lock().unwrap().take() else {
            return Err(IpcError::NotFound("No update available.".into()));
        };
        update.install(&bytes).map_err(|e| IpcError::Internal(format!("Update failed: {e}")))?;
        app.restart();
    }
    #[cfg(not(feature = "updater"))]
    {
        let _ = app;
        Err(IpcError::Invalid("This build doesn't update itself.".into()))
    }
}
