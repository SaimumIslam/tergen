//! tergen-core: logic that does not depend on Tauri, so it can be unit-tested
//! headless on every platform.

pub mod agents;
pub mod commit;
pub mod discards;
pub mod docker;
pub mod editorconfig;
pub mod file_index;
pub mod format;
pub mod git;
pub mod import_cost;
pub mod jsonc;
pub mod keybindings;
pub mod lint;
pub mod local_history;
pub mod lsp;
pub mod ports;
pub mod process;
pub mod profiles;
pub mod project_state;
pub mod pty;
pub mod recent;
pub mod runtime_logs;
pub mod search;
pub mod settings;
pub mod shell_env;
pub mod spell;
pub mod todo;
pub mod tools;
pub mod watcher;
pub mod workspace;
pub mod worktree;
