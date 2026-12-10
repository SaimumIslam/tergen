//! Finding and running the project's own developer tools (linters,
//! formatters, esbuild) for the editor assists (editor-plan.md 5, 7, 8).
//! Nothing is downloaded: a tool is used only when the project or the
//! user's PATH already has it.

use crate::shell_env;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

/// Where to look for `name`: `node_modules/.bin` and `.venv/bin` from `dir`
/// up to `root`, then the login shell's PATH.
pub fn find(name: &str, root: &Path, dir: &Path) -> Option<PathBuf> {
    find_local(name, root, dir).or_else(|| find_on_path(name))
}

/// Only the project's own copy (node_modules/.bin, .venv/bin).
pub fn find_local(name: &str, root: &Path, dir: &Path) -> Option<PathBuf> {
    let mut d = Some(dir);
    while let Some(cur) = d {
        for sub in ["node_modules/.bin", ".venv/bin", "venv/bin", ".venv/Scripts"] {
            if let Some(p) = shell_env::which(name, Some(cur.join(sub).as_os_str())) {
                return Some(p);
            }
        }
        if cur == root {
            break;
        }
        d = cur.parent().filter(|p| p.starts_with(root));
    }
    None
}

pub fn find_on_path(name: &str) -> Option<PathBuf> {
    let path = shell_env::login_env().get("PATH").map(std::ffi::OsString::from);
    shell_env::which(name, path.as_deref())
}

/// Whether any of `names` exists in `dir` or a parent up to `root`.
pub fn has_config(root: &Path, dir: &Path, names: &[&str]) -> Option<PathBuf> {
    let mut d = Some(dir);
    while let Some(cur) = d {
        for n in names {
            let p = cur.join(n);
            if p.exists() {
                return Some(p);
            }
        }
        if cur == root {
            break;
        }
        d = cur.parent().filter(|p| p.starts_with(root));
    }
    None
}

#[derive(Debug)]
pub struct Output {
    pub status: Option<i32>,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
}

#[derive(Debug, thiserror::Error)]
pub enum ToolError {
    #[error("could not run {0}: {1}")]
    Spawn(String, std::io::Error),
    #[error("{0} took longer than {1} ms")]
    Timeout(String, u128),
}

/// Run `exe args` in `cwd` with the login environment, feeding `stdin`.
/// The process tree is killed when `timeout` passes.
pub fn run(
    exe: &Path,
    args: &[&str],
    cwd: &Path,
    stdin: Option<&[u8]>,
    timeout: Duration,
) -> Result<Output, ToolError> {
    let name = exe.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let mut cmd = Command::new(exe);
    cmd.args(args)
        .current_dir(cwd)
        .envs(shell_env::login_env())
        .env("NO_COLOR", "1")
        .env("FORCE_COLOR", "0")
        .stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    crate::process::configure_command(&mut cmd);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let mut child = cmd.spawn().map_err(|e| ToolError::Spawn(name.clone(), e))?;
    if let (Some(data), Some(mut pipe)) = (stdin, child.stdin.take()) {
        let data = data.to_vec();
        std::thread::spawn(move || {
            let _ = pipe.write_all(&data);
        });
    }
    let mut out_pipe = child.stdout.take();
    let mut err_pipe = child.stderr.take();
    let out_t = std::thread::spawn(move || {
        let mut b = Vec::new();
        if let Some(p) = out_pipe.as_mut() {
            let _ = p.read_to_end(&mut b);
        }
        b
    });
    let err_t = std::thread::spawn(move || {
        let mut b = Vec::new();
        if let Some(p) = err_pipe.as_mut() {
            let _ = p.read_to_end(&mut b);
        }
        b
    });
    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(s)) => break s.code(),
            Ok(None) if started.elapsed() > timeout => {
                kill_tree(&mut child);
                return Err(ToolError::Timeout(name, timeout.as_millis()));
            }
            Ok(None) => std::thread::sleep(Duration::from_millis(10)),
            Err(_) => break None,
        }
    };
    Ok(Output {
        status,
        stdout: out_t.join().unwrap_or_default(),
        stderr: err_t.join().unwrap_or_default(),
    })
}

fn kill_tree(child: &mut std::process::Child) {
    if let Ok(g) = crate::process::sys_group(child.id()) {
        let _ = g.kill();
    }
    let _ = child.kill();
    let _ = child.wait();
}

/// `rel` (project-relative, `/`-separated) as an absolute path and its folder.
pub fn locate(root: &Path, rel: &str) -> (PathBuf, PathBuf) {
    let abs = root.join(rel);
    let dir = abs.parent().map(Path::to_path_buf).unwrap_or_else(|| root.to_path_buf());
    (abs, dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_local_bin_walking_up() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        let bin = root.join("node_modules/.bin");
        std::fs::create_dir_all(&bin).unwrap();
        let tool = bin.join(if cfg!(windows) { "faketool.cmd" } else { "faketool" });
        std::fs::write(&tool, "#!/bin/sh\necho hi\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&tool, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
        let sub = root.join("src/deep");
        std::fs::create_dir_all(&sub).unwrap();
        assert!(find_local("faketool", root, &sub).is_some());
        assert!(find_local("othertool", root, &sub).is_none());
    }

    #[cfg(unix)]
    #[test]
    fn run_times_out() {
        let sh = Path::new("/bin/sh");
        let r = run(sh, &["-c", "sleep 5"], Path::new("/"), None, Duration::from_millis(100));
        assert!(matches!(r, Err(ToolError::Timeout(..))));
        let r =
            run(sh, &["-c", "cat"], Path::new("/"), Some(b"abc"), Duration::from_secs(5)).unwrap();
        assert_eq!(r.stdout, b"abc");
    }
}
