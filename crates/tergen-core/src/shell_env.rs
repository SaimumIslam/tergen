//! The user's shell and environment.
//!
//! GUI apps on macOS (and often Linux) start with a minimal environment: no
//! PATH entries from `.zshrc`, `.bash_profile`, nvm, Homebrew, etc. We ask the
//! user's login shell for its environment once, in the background, and use it
//! for every process we start. Windows apps already get the full environment.

use std::collections::HashMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
#[cfg(unix)]
use std::time::Duration;

#[cfg(unix)]
const RESOLVE_TIMEOUT: Duration = Duration::from_secs(5);

/// The shell for plain sessions: `override_shell` if set, else the user's
/// login shell, else a platform default.
pub fn default_shell(override_shell: Option<&str>) -> String {
    if let Some(s) = override_shell.filter(|s| !s.trim().is_empty()) {
        return s.to_string();
    }
    #[cfg(unix)]
    {
        if let Some(s) = std::env::var("SHELL").ok().filter(|s| !s.is_empty()) {
            return s;
        }
        if let Some(s) = passwd_shell() {
            return s;
        }
        if cfg!(target_os = "macos") {
            "/bin/zsh".into()
        } else {
            "/bin/bash".into()
        }
    }
    #[cfg(windows)]
    {
        let path = std::env::var_os("PATH");
        if which("pwsh.exe", path.as_deref()).is_some() {
            "pwsh.exe".into()
        } else {
            "powershell.exe".into()
        }
    }
}

#[cfg(unix)]
fn passwd_shell() -> Option<String> {
    // SAFETY: getpwuid returns a pointer to static storage or null; we copy
    // the string out immediately.
    unsafe {
        let pw = libc::getpwuid(libc::getuid());
        if pw.is_null() || (*pw).pw_shell.is_null() {
            return None;
        }
        let s = std::ffi::CStr::from_ptr((*pw).pw_shell).to_string_lossy().into_owned();
        (!s.is_empty()).then_some(s)
    }
}

/// Arguments for an interactive shell session. macOS terminals start login
/// shells by convention; Linux terminals do not.
pub fn shell_args(shell: &str) -> Vec<String> {
    // Split on both separators so Windows paths parse on any platform.
    let file = shell.rsplit(['/', '\\']).next().unwrap_or(shell).to_lowercase();
    let name = file.strip_suffix(".exe").unwrap_or(&file);
    match name {
        "pwsh" | "powershell" => vec!["-NoLogo".into()],
        "cmd" | "nu" => vec![],
        _ if cfg!(target_os = "macos") => vec!["-l".into()],
        _ => vec![],
    }
}

static LOGIN_ENV: OnceLock<HashMap<String, String>> = OnceLock::new();

/// Start resolving the login environment in the background. Call at startup.
pub fn prewarm() {
    std::thread::Builder::new()
        .name("login-env".into())
        .spawn(|| {
            login_env();
        })
        .ok();
}

/// Process environment overlaid with the login shell's environment.
/// Blocks on first call (bounded by a timeout); cached afterwards.
pub fn login_env() -> &'static HashMap<String, String> {
    LOGIN_ENV.get_or_init(|| {
        #[cfg_attr(not(unix), allow(unused_mut))]
        let mut env: HashMap<String, String> = std::env::vars().collect();
        #[cfg(unix)]
        match resolve_unix(&default_shell(None)) {
            Some(resolved) => env.extend(resolved),
            None => log::warn!("could not read the login shell environment; using the app's"),
        }
        env
    })
}

#[cfg(unix)]
const START: &str = "__TERGEN_ENV_START__";
#[cfg(unix)]
const END: &str = "__TERGEN_ENV_END__";

#[cfg(unix)]
fn resolve_unix(shell: &str) -> Option<HashMap<String, String>> {
    use std::io::Read;
    use std::process::{Command, Stdio};

    let script = format!("printf '%s' {START}; command env -0; printf '%s' {END}");
    let mut cmd = Command::new(shell);
    // Interactive + login so both profile and rc files run (nvm, pyenv, ...).
    cmd.args(["-i", "-l", "-c", &script])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .env("TERGEN_RESOLVING_ENVIRONMENT", "1");
    crate::process::configure_command(&mut cmd);
    let mut child = cmd.spawn().ok()?;
    let mut stdout = child.stdout.take()?;

    let (tx, rx) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut out = Vec::new();
        let _ = stdout.read_to_end(&mut out);
        let _ = tx.send(out);
    });
    let out = match rx.recv_timeout(RESOLVE_TIMEOUT) {
        Ok(out) => out,
        Err(_) => {
            log::warn!("login shell did not finish within {RESOLVE_TIMEOUT:?}");
            // SAFETY: signalling our own child's process group.
            unsafe { libc::killpg(child.id() as libc::pid_t, libc::SIGKILL) };
            let _ = child.wait();
            return None;
        }
    };
    let _ = child.wait();
    parse_env_output(&String::from_utf8_lossy(&out))
}

/// Parse `START env -0 END` output; anything printed by rc files is ignored.
#[cfg(unix)]
fn parse_env_output(out: &str) -> Option<HashMap<String, String>> {
    let start = out.find(START)? + START.len();
    let end = start + out[start..].find(END)?;
    let env: HashMap<String, String> = out[start..end]
        .split('\0')
        .filter_map(|kv| kv.split_once('='))
        .filter(|(k, _)| !k.is_empty() && !matches!(*k, "_" | "SHLVL" | "PWD" | "OLDPWD"))
        .filter(|(k, _)| !k.starts_with("TERGEN_"))
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect();
    (!env.is_empty()).then_some(env)
}

/// Find an executable on `path` (a PATH-style list). Absolute or relative
/// paths with a separator are checked directly.
pub fn which(program: &str, path: Option<&std::ffi::OsStr>) -> Option<PathBuf> {
    let candidate = Path::new(program);
    if candidate.components().count() > 1 {
        return is_executable(candidate).then(|| candidate.to_path_buf());
    }
    let path: OsString = path.map(OsString::from).or_else(|| std::env::var_os("PATH"))?;
    for dir in std::env::split_paths(&path) {
        for name in executable_names(program) {
            let full = dir.join(&name);
            if is_executable(&full) {
                return Some(full);
            }
        }
    }
    None
}

fn executable_names(program: &str) -> Vec<String> {
    if cfg!(windows) && Path::new(program).extension().is_none() {
        let exts = std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into());
        exts.split(';').filter(|e| !e.is_empty()).map(|e| format!("{program}{e}")).collect()
    } else {
        vec![program.to_string()]
    }
}

fn is_executable(p: &Path) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        p.metadata().map(|m| m.is_file() && m.permissions().mode() & 0o111 != 0).unwrap_or(false)
    }
    #[cfg(windows)]
    {
        p.is_file()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_shell_honours_override() {
        assert_eq!(default_shell(Some("/bin/fish")), "/bin/fish");
        assert!(!default_shell(Some("  ")).trim().is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn parses_env_output_ignoring_noise() {
        let out = format!(
            "motd noise\n{START}PATH=/opt/bin:/usr/bin\0EMPTY=\0_=/usr/bin/env\0MULTI=a\nb\0{END}trailing"
        );
        let env = parse_env_output(&out).unwrap();
        assert_eq!(env["PATH"], "/opt/bin:/usr/bin");
        assert_eq!(env["EMPTY"], "");
        assert_eq!(env["MULTI"], "a\nb");
        assert!(!env.contains_key("_"));
    }

    #[cfg(unix)]
    #[test]
    fn resolves_real_shell_env() {
        let env = resolve_unix("/bin/sh").expect("sh env");
        assert!(env.contains_key("PATH"));
    }

    #[cfg(unix)]
    #[test]
    fn which_finds_sh() {
        assert!(which("sh", None).is_some());
        assert!(which("/bin/sh", None).is_some());
        assert!(which("definitely-not-a-command-xyz", None).is_none());
    }

    #[test]
    fn shell_args_by_shell() {
        assert_eq!(shell_args("C:\\Program Files\\PowerShell\\7\\pwsh.exe"), vec!["-NoLogo"]);
        if cfg!(target_os = "macos") {
            assert_eq!(shell_args("/bin/zsh"), vec!["-l"]);
        }
    }
}
