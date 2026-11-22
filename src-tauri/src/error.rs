use serde::Serialize;

/// Error returned to the frontend by every command: `{ code, message }`.
#[derive(Debug, thiserror::Error, Serialize)]
#[serde(tag = "code", content = "message", rename_all = "snake_case")]
pub enum IpcError {
    #[error("{0}")]
    Io(String),
    #[error("{0}")]
    Internal(String),
}

impl From<std::io::Error> for IpcError {
    fn from(e: std::io::Error) -> Self {
        IpcError::Io(e.to_string())
    }
}

impl From<tauri::Error> for IpcError {
    fn from(e: tauri::Error) -> Self {
        IpcError::Internal(e.to_string())
    }
}

pub type IpcResult<T> = Result<T, IpcError>;
