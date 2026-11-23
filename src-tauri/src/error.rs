use serde::Serialize;

/// Error returned to the frontend by every command: `{ code, message }`.
#[derive(Debug, thiserror::Error, Serialize)]
#[serde(tag = "code", content = "message", rename_all = "snake_case")]
pub enum IpcError {
    #[error("{0}")]
    Io(String),
    #[error("{0}")]
    Internal(String),
    /// A process could not be started; the message names the exact command.
    #[error("{0}")]
    Spawn(String),
    #[error("{0}")]
    NotFound(String),
    #[error("{0}")]
    Exists(String),
    /// Bad input, e.g. a path outside the project or no project open.
    #[error("{0}")]
    Invalid(String),
    /// The git executable could not be found (design 6a).
    #[error("{0}")]
    GitMissing(String),
    /// The project is not inside a git repository (design 3c).
    #[error("{0}")]
    NotRepo(String),
    /// git refused; the message is git's.
    #[error("{0}")]
    Git(String),
    /// The diff changed under the UI; it should refresh.
    #[error("{0}")]
    Stale(String),
    /// A profile's executable isn't on PATH (design 2e / 6a).
    #[error("{0}")]
    CommandNotFound(String),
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

impl From<tergen_core::pty::PtyError> for IpcError {
    fn from(e: tergen_core::pty::PtyError) -> Self {
        use tergen_core::pty::PtyError;
        match e {
            PtyError::Spawn { .. } => IpcError::Spawn(e.to_string()),
            PtyError::Closed => IpcError::NotFound(e.to_string()),
            PtyError::Io(e) => IpcError::Io(e.to_string()),
            PtyError::Pty(m) => IpcError::Internal(m),
        }
    }
}

impl From<tergen_core::workspace::FsError> for IpcError {
    fn from(e: tergen_core::workspace::FsError) -> Self {
        use tergen_core::workspace::FsError;
        let msg = e.to_string();
        match e {
            FsError::OutsideRoot(_) => IpcError::Invalid(msg),
            FsError::Exists(_) => IpcError::Exists(msg),
            FsError::NotFound(_) => IpcError::NotFound(msg),
            FsError::TooLarge(..) => IpcError::Invalid(msg),
            FsError::Trash(..) | FsError::Io(_) => IpcError::Io(msg),
        }
    }
}

impl From<tergen_core::git::GitError> for IpcError {
    fn from(e: tergen_core::git::GitError) -> Self {
        use tergen_core::git::GitError;
        let msg = e.to_string();
        match e {
            GitError::Missing => IpcError::GitMissing(msg),
            GitError::NotRepo => IpcError::NotRepo(msg),
            GitError::Failed(_) => IpcError::Git(msg),
            GitError::Stale => IpcError::Stale(msg),
            GitError::Invalid(_) => IpcError::Invalid(msg),
            GitError::Io(_) => IpcError::Io(msg),
        }
    }
}

pub type IpcResult<T> = Result<T, IpcError>;
