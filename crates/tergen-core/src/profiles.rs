//! Session profiles (features.md §3.3): the plain shell, agent CLIs found on
//! PATH, and custom profiles from settings.json.
//!
//! Agents are started directly in the PTY (not through a shell), with the
//! login shell's environment, so the session ends when the agent exits and
//! its exit code is the session's.

use crate::settings::{Profile, Settings};
use crate::shell_env;
use serde::Serialize;
use std::collections::BTreeMap;
use std::ffi::OsStr;
use std::path::{Path, PathBuf};

pub const SHELL_ID: &str = "shell";

struct Builtin {
    id: &'static str,
    name: &'static str,
    command: &'static str,
    install: &'static str,
    /// Has a non-interactive mode (used for commit messages in Phase 8).
    headless: bool,
}

const BUILTINS: &[Builtin] = &[
    Builtin {
        id: "claude",
        name: "Claude Code",
        command: "claude",
        install: "npm install -g @anthropic-ai/claude-code",
        headless: true,
    },
    Builtin {
        id: "codex",
        name: "Codex",
        command: "codex",
        install: "npm install -g @openai/codex",
        headless: true,
    },
    Builtin {
        id: "gemini",
        name: "Gemini CLI",
        command: "gemini",
        install: "npm install -g @google/gemini-cli",
        headless: true,
    },
    Builtin {
        id: "opencode",
        name: "OpenCode",
        command: "opencode",
        install: "npm install -g opencode-ai",
        headless: true,
    },
    Builtin {
        id: "aider",
        name: "Aider",
        command: "aider",
        install: "python -m pip install aider-install && aider-install",
        headless: false,
    },
];

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ProfileKind {
    Shell,
    Agent,
    Custom,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ProfileInfo {
    /// Stable id: "shell", a built-in agent id, or "custom:<name>".
    pub id: String,
    pub name: String,
    pub kind: ProfileKind,
    /// Program as configured ("claude"); empty for the shell.
    pub command: String,
    pub args: Vec<String>,
    /// The command line as the user would type it, for display and errors.
    pub display: String,
    /// Executable found on PATH.
    pub available: bool,
    pub resolved: Option<String>,
    /// How to install a missing built-in agent (design 6a).
    pub install: Option<String>,
    pub headless: bool,
    /// Opens when a project opens and on New Session.
    pub is_default: bool,
}

/// Quote an argument for display, POSIX-style.
fn shell_word(s: &str) -> String {
    if !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || "-_./=:@%+,".contains(c)) {
        s.to_string()
    } else {
        format!("'{}'", s.replace('\'', "'\\''"))
    }
}

fn display(command: &str, args: &[String]) -> String {
    std::iter::once(command.to_string())
        .chain(args.iter().map(|a| shell_word(a)))
        .collect::<Vec<_>>()
        .join(" ")
}

fn login_path() -> Option<String> {
    shell_env::login_env().get("PATH").cloned()
}

fn which(command: &str, path: Option<&str>) -> Option<PathBuf> {
    shell_env::which(command, path.map(OsStr::new))
}

pub fn custom_id(name: &str) -> String {
    format!("custom:{name}")
}

/// Every profile: shell first, then built-in agents (installed or not), then
/// custom ones. `agent.defaultProfile` may name a profile by id or name.
pub fn list(settings: &Settings) -> Vec<ProfileInfo> {
    let path = login_path();
    let default = settings.agent_default_profile.trim().to_lowercase();
    let is_default =
        |id: &str, name: &str| default == id.to_lowercase() || default == name.to_lowercase();

    let shell = shell_env::default_shell(settings.terminal_shell.as_deref());
    let mut out = vec![ProfileInfo {
        id: SHELL_ID.into(),
        name: "Shell".into(),
        kind: ProfileKind::Shell,
        command: String::new(),
        args: vec![],
        display: shell,
        available: true,
        resolved: None,
        install: None,
        headless: false,
        is_default: false,
    }];
    for b in BUILTINS {
        let resolved = which(b.command, path.as_deref());
        out.push(ProfileInfo {
            id: b.id.into(),
            name: b.name.into(),
            kind: ProfileKind::Agent,
            command: b.command.into(),
            args: vec![],
            display: b.command.into(),
            available: resolved.is_some(),
            resolved: resolved.map(|p| p.to_string_lossy().into_owned()),
            install: Some(b.install.into()),
            headless: b.headless,
            is_default: is_default(b.id, b.name),
        });
    }
    for p in &settings.profiles {
        if p.name.trim().is_empty() || p.command.trim().is_empty() {
            continue;
        }
        let resolved = which(p.command.trim(), path.as_deref());
        let id = custom_id(&p.name);
        // A custom profile running a known agent inherits its install hint.
        let builtin = BUILTINS.iter().find(|b| {
            Path::new(p.command.trim()).file_stem().and_then(OsStr::to_str) == Some(b.command)
        });
        out.push(ProfileInfo {
            is_default: is_default(&id, &p.name),
            id,
            name: p.name.clone(),
            kind: ProfileKind::Custom,
            command: p.command.trim().into(),
            args: p.args.clone(),
            display: display(p.command.trim(), &p.args),
            available: resolved.is_some(),
            resolved: resolved.map(|p| p.to_string_lossy().into_owned()),
            install: builtin.map(|b| b.install.into()),
            headless: builtin.is_some_and(|b| b.headless),
        });
    }
    // Nothing matched the setting: the shell is the default. A matching
    // profile that isn't installed stays the default, so opening a project
    // shows why it didn't start (design 6a).
    if !out.iter().any(|p| p.is_default) {
        out[0].is_default = true;
    }
    out
}

/// What to start for a profile session.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Launch {
    pub program: String,
    pub args: Vec<String>,
    pub cwd: PathBuf,
    pub env: BTreeMap<String, String>,
    /// Command line shown to the user.
    pub display: String,
}

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum LaunchError {
    #[error("No profile named \"{0}\".")]
    Unknown(String),
    #[error("The command wasn't found on your PATH.")]
    NotFound { display: String },
}

/// Resolve an agent or custom profile into a program to run. `base` is the
/// session's directory (the project root); a profile `cwd` is relative to it.
pub fn launch(settings: &Settings, id: &str, base: &Path) -> Result<Launch, LaunchError> {
    let (command, args, env, cwd): (String, Vec<String>, BTreeMap<String, String>, Option<String>) =
        if let Some(name) = id.strip_prefix("custom:") {
            let p: &Profile = settings
                .profiles
                .iter()
                .find(|p| p.name == name)
                .ok_or_else(|| LaunchError::Unknown(name.into()))?;
            (p.command.trim().into(), p.args.clone(), p.env.clone(), p.cwd.clone())
        } else {
            let b = BUILTINS
                .iter()
                .find(|b| b.id == id)
                .ok_or_else(|| LaunchError::Unknown(id.into()))?;
            (b.command.into(), vec![], BTreeMap::new(), None)
        };
    let shown = display(&command, &args);
    let resolved = which(&command, login_path().as_deref())
        .ok_or_else(|| LaunchError::NotFound { display: shown.clone() })?;
    let cwd = match cwd.as_deref().map(str::trim).filter(|c| !c.is_empty()) {
        Some(c) if Path::new(c).is_absolute() => PathBuf::from(c),
        Some(c) => base.join(c),
        None => base.to_path_buf(),
    };
    let (program, args) = wrap_script(resolved, args);
    Ok(Launch { program, args, cwd, env, display: shown })
}

/// Windows can't start `.cmd`/`.bat` files (npm's shims) directly.
fn wrap_script(resolved: PathBuf, args: Vec<String>) -> (String, Vec<String>) {
    let ext = resolved.extension().and_then(OsStr::to_str).map(str::to_ascii_lowercase);
    let path = resolved.to_string_lossy().into_owned();
    if cfg!(windows) && matches!(ext.as_deref(), Some("cmd" | "bat")) {
        let mut a = vec!["/d".into(), "/s".into(), "/c".into(), path];
        a.extend(args);
        ("cmd.exe".into(), a)
    } else {
        (path, args)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shell_is_first_and_default_when_nothing_matches() {
        let s = Settings { agent_default_profile: "nope".into(), ..Default::default() };
        let list = list(&s);
        assert_eq!(list[0].id, SHELL_ID);
        assert!(list[0].is_default);
        assert_eq!(list.iter().filter(|p| p.is_default).count(), 1);
        assert!(list.iter().any(|p| p.id == "claude" && p.install.is_some()));
    }

    #[test]
    fn custom_profiles_resolve_cwd_and_report_missing_commands() {
        let tmp = tempfile::tempdir().unwrap();
        let s = Settings {
            profiles: vec![
                Profile {
                    name: "Backend".into(),
                    command: if cfg!(windows) { "cmd".into() } else { "sh".into() },
                    args: vec!["-c".into(), "echo hi there".into()],
                    env: BTreeMap::from([("X".into(), "1".into())]),
                    cwd: Some("./server".into()),
                },
                Profile {
                    name: "Ghost".into(),
                    command: "definitely-not-a-real-agent-cli".into(),
                    args: vec!["--model".into(), "sonnet".into()],
                    env: BTreeMap::new(),
                    cwd: None,
                },
            ],
            agent_default_profile: "Backend".into(),
            ..Default::default()
        };
        let list = list(&s);
        let backend = list.iter().find(|p| p.id == "custom:Backend").unwrap();
        assert!(backend.available && backend.is_default);
        assert_eq!(backend.display.split(' ').nth(1), Some("-c"));
        assert!(backend.display.ends_with("'echo hi there'"));
        let l = launch(&s, "custom:Backend", tmp.path()).unwrap();
        assert_eq!(l.cwd, tmp.path().join("./server"));
        assert_eq!(l.env.get("X").map(String::as_str), Some("1"));
        assert_eq!(
            launch(&s, "custom:Ghost", tmp.path()),
            Err(LaunchError::NotFound {
                display: "definitely-not-a-real-agent-cli --model sonnet".into()
            })
        );
        assert!(matches!(launch(&s, "custom:Nope", tmp.path()), Err(LaunchError::Unknown(_))));
    }
}
