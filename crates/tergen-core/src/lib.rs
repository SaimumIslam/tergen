//! tergen-core: logic that does not depend on Tauri, so it can be unit-tested
//! headless on every platform.

pub mod jsonc;
pub mod process;
pub mod pty;
pub mod settings;
pub mod shell_env;
