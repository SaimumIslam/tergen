//! Containers view commands (docker CLI).

use crate::error::{IpcError, IpcResult};
use crate::project::blocking;

#[tauri::command]
pub async fn docker_snapshot() -> IpcResult<tergen_core::docker::Snapshot> {
    blocking(|| Ok(tergen_core::docker::snapshot())).await
}

#[tauri::command]
pub async fn docker_action(kind: String, verb: String, id: String) -> IpcResult<()> {
    blocking(move || tergen_core::docker::action(&kind, &verb, &id).map_err(IpcError::Invalid))
        .await
}

#[tauri::command]
pub async fn docker_prune(kind: String) -> IpcResult<String> {
    blocking(move || tergen_core::docker::prune(&kind).map_err(IpcError::Invalid)).await
}
