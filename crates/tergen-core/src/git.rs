//! Git review (features.md §8) on top of the `git` CLI.
//!
//! Everything here blocks; callers run it on a background thread. Paths in
//! and out are relative to the *project* root with `/`; the project may be a
//! subfolder of the repository, so they are converted at this boundary
//! (`prefix`). Git always runs from the top of the work tree.
//!
//! Hunk actions never trust a patch sent by the UI: the diff is computed
//! again, the hunk is found by its fingerprint, and `git apply` gets bytes
//! straight from git's own output (CRLF, missing final newlines and non-UTF-8
//! text survive untouched).

use crate::shell_env;
use serde::Serialize;
use std::ffi::OsStr;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};

#[derive(Debug, thiserror::Error)]
pub enum GitError {
    #[error("git was not found")]
    Missing,
    #[error("This folder is not in a git repository.")]
    NotRepo,
    /// git ran and refused; the message is git's own.
    #[error("{0}")]
    Failed(String),
    /// The hunk shown in the UI no longer exists.
    #[error("The diff changed since it was shown. It has been refreshed.")]
    Stale,
    #[error("{0}")]
    Invalid(String),
    #[error("{0}")]
    Io(#[from] std::io::Error),
}

pub type Result<T> = std::result::Result<T, GitError>;

/// Diff output above this is not parsed into hunks (design 4b).
pub const MAX_DIFF_BYTES: usize = 16 * 1024 * 1024;
/// Untracked files above this are not read for line counts or diffs.
const MAX_UNTRACKED_READ: u64 = 4 * 1024 * 1024;
/// Line counts for untracked files are only computed for this many files.
const MAX_UNTRACKED_COUNTS: usize = 300;

// ---------- the executable ----------

#[derive(Clone, Debug)]
pub struct Git {
    exe: PathBuf,
    path_env: Option<String>,
}

static DEV_TOOLS: AtomicBool = AtomicBool::new(false);

/// `/usr/bin/git` on macOS is a stub that pops up an installer when the
/// Command Line Tools are missing; never run it in that case.
fn mac_developer_tools_installed() -> bool {
    if DEV_TOOLS.load(Ordering::Relaxed) {
        return true;
    }
    let ok = Command::new("/usr/bin/xcode-select")
        .arg("-p")
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
        .is_ok_and(|o| {
            o.status.success() && Path::new(String::from_utf8_lossy(&o.stdout).trim()).exists()
        });
    // Only a positive answer is cached: "Check again" must see a new install.
    DEV_TOOLS.store(ok, Ordering::Relaxed);
    ok
}

impl Git {
    /// Find git: `configured` (setting `git.path`) or `git` on the login PATH.
    pub fn find(configured: Option<&str>) -> Option<Git> {
        let path_env = shell_env::login_env().get("PATH").cloned();
        let program = configured.map(str::trim).filter(|s| !s.is_empty()).unwrap_or("git");
        let exe = shell_env::which(program, path_env.as_deref().map(OsStr::new))?;
        if cfg!(target_os = "macos")
            && exe == Path::new("/usr/bin/git")
            && !mac_developer_tools_installed()
        {
            return None;
        }
        Some(Git { exe, path_env })
    }

    /// A git command with tergen's fixed environment: no prompts, no pager,
    /// literal pathspecs, English messages, and no optional index writes (so
    /// `status` doesn't touch `.git/index` and wake the watcher).
    pub fn command(&self, cwd: &Path) -> Command {
        let mut cmd = Command::new(&self.exe);
        cmd.current_dir(cwd)
            .env("GIT_TERMINAL_PROMPT", "0")
            .env("GIT_LITERAL_PATHSPECS", "1")
            .env("GIT_OPTIONAL_LOCKS", "0")
            .env("GIT_PAGER", "cat")
            .env("LC_ALL", "C")
            .env_remove("GIT_DIR")
            .env_remove("GIT_WORK_TREE")
            .env_remove("GIT_INDEX_FILE")
            .args(["-c", "core.quotePath=false"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        if let Some(p) = &self.path_env {
            cmd.env("PATH", p);
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            cmd.creation_flags(CREATE_NO_WINDOW);
        }
        cmd
    }

    /// Run git and return stdout; a non-zero exit becomes `Failed(stderr)`.
    pub fn run(&self, cwd: &Path, args: &[&str], stdin: Option<&[u8]>) -> Result<Vec<u8>> {
        let mut cmd = self.command(cwd);
        cmd.args(args);
        if stdin.is_some() {
            cmd.stdin(Stdio::piped());
        }
        let mut child = cmd
            .spawn()
            .map_err(|e| GitError::Failed(format!("could not run {}: {e}", self.exe.display())))?;
        let writer = match (stdin, child.stdin.take()) {
            (Some(data), Some(mut pipe)) => {
                let data = data.to_vec();
                Some(std::thread::spawn(move || {
                    let _ = pipe.write_all(&data);
                }))
            }
            _ => None,
        };
        let out = child.wait_with_output()?;
        if let Some(w) = writer {
            let _ = w.join();
        }
        if out.status.success() {
            Ok(out.stdout)
        } else {
            Err(GitError::Failed(failure_message(args, &out.stderr, out.status.code())))
        }
    }
}

fn failure_message(args: &[&str], stderr: &[u8], code: Option<i32>) -> String {
    let text = String::from_utf8_lossy(stderr);
    let lines: Vec<&str> = text
        .lines()
        .map(|l| l.trim().trim_start_matches("error: ").trim_start_matches("fatal: ").trim())
        .filter(|l| !l.is_empty())
        .collect();
    if lines.is_empty() {
        let sub = args.iter().find(|a| !a.starts_with('-')).unwrap_or(&"");
        format!("git {sub} failed (exit {})", code.unwrap_or(-1))
    } else {
        lines.join("\n")
    }
}

// ---------- repository ----------

#[derive(Clone, Debug)]
pub struct Repo {
    pub git: Git,
    /// Top of the work tree.
    pub top: PathBuf,
    /// The project root relative to `top`, `/`-separated, "" or ending in `/`.
    pub prefix: String,
}

impl Repo {
    /// The repository containing `root`, or None if there is none.
    pub fn discover(git: &Git, root: &Path) -> Result<Option<Repo>> {
        let out =
            git.command(root).args(["rev-parse", "--show-toplevel", "--show-prefix"]).output()?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr);
            // Refusals the user can act on are shown; anything else means "no repo here".
            if err.contains("dubious ownership") {
                return Err(GitError::Failed(failure_message(&["rev-parse"], &out.stderr, None)));
            }
            return Ok(None);
        }
        let text = String::from_utf8_lossy(&out.stdout);
        let mut lines = text.lines();
        let top = lines.next().map(str::trim).filter(|s| !s.is_empty());
        let Some(top) = top else { return Ok(None) };
        let prefix = lines.next().unwrap_or("").trim().to_string();
        Ok(Some(Repo { git: git.clone(), top: PathBuf::from(top), prefix }))
    }

    fn run(&self, args: &[&str]) -> Result<Vec<u8>> {
        self.git.run(&self.top, args, None)
    }

    fn run_in(&self, args: &[&str], stdin: &[u8]) -> Result<Vec<u8>> {
        self.git.run(&self.top, args, Some(stdin))
    }

    /// Project path → repo path.
    pub fn to_repo(&self, path: &str) -> String {
        format!("{}{path}", self.prefix)
    }

    /// Repo path → project path (None if outside the project).
    pub fn from_repo(&self, path: &str) -> Option<String> {
        path.strip_prefix(&self.prefix).map(str::to_string)
    }

    fn pathspec(&self) -> Vec<String> {
        if self.prefix.is_empty() {
            vec![]
        } else {
            vec!["--".into(), self.prefix.clone()]
        }
    }

    fn has_head(&self) -> bool {
        self.run(&["rev-parse", "--verify", "-q", "HEAD"]).is_ok()
    }

    /// Absolute path of a project path inside the work tree.
    fn abs(&self, path: &str) -> Result<PathBuf> {
        crate::workspace::resolve(&self.top, &self.to_repo(path))
            .map_err(|e| GitError::Invalid(e.to_string()))
    }
}

// ---------- status ----------

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Change {
    /// Project-relative path.
    pub path: String,
    /// Where a rename came from (project-relative when inside the project,
    /// otherwise relative to the repository).
    pub orig_path: Option<String>,
    /// `M` `A` `D` `R` `C` `T` `U` (conflict) or `?` (untracked).
    pub status: char,
    pub added: Option<u32>,
    pub removed: Option<u32>,
    pub binary: bool,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Branch {
    /// Branch name; None when HEAD is detached.
    pub head: Option<String>,
    /// Short commit id; None before the first commit.
    pub oid: Option<String>,
    pub upstream: Option<String>,
    pub ahead: u32,
    pub behind: u32,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub branch: Branch,
    pub staged: Vec<Change>,
    pub unstaged: Vec<Change>,
    pub untracked: Vec<Change>,
}

fn change(path: String, orig_path: Option<String>, status: char) -> Change {
    Change { path, orig_path, status, added: None, removed: None, binary: false }
}

/// Parse `git status --porcelain=v2 -z --branch` into repo-relative changes.
pub fn parse_status(out: &[u8]) -> Status {
    let mut st = Status::default();
    let mut fields = out.split(|b| *b == 0);
    while let Some(rec) = fields.next() {
        if rec.is_empty() {
            continue;
        }
        let s = String::from_utf8_lossy(rec);
        match rec[0] {
            b'#' => {
                let mut parts = s.splitn(3, ' ');
                let (_, key, value) = (parts.next(), parts.next(), parts.next().unwrap_or(""));
                match key {
                    Some("branch.oid") if value != "(initial)" => {
                        st.branch.oid = Some(value.chars().take(7).collect())
                    }
                    Some("branch.head") if value != "(detached)" => {
                        st.branch.head = Some(value.to_string())
                    }
                    Some("branch.upstream") => st.branch.upstream = Some(value.to_string()),
                    Some("branch.ab") => {
                        for n in value.split(' ') {
                            if let Some(a) = n.strip_prefix('+') {
                                st.branch.ahead = a.parse().unwrap_or(0);
                            } else if let Some(b) = n.strip_prefix('-') {
                                st.branch.behind = b.parse().unwrap_or(0);
                            }
                        }
                    }
                    _ => {}
                }
            }
            b'1' | b'2' => {
                let n = if rec[0] == b'1' { 9 } else { 10 };
                let parts: Vec<&str> = s.splitn(n, ' ').collect();
                let (Some(xy), Some(path)) = (parts.get(1), parts.get(n - 1)) else { continue };
                let orig = if rec[0] == b'2' {
                    fields.next().map(|o| String::from_utf8_lossy(o).into_owned())
                } else {
                    None
                };
                let mut xy = xy.chars();
                let (x, y) = (xy.next().unwrap_or('.'), xy.next().unwrap_or('.'));
                if x != '.' {
                    st.staged.push(change(path.to_string(), orig.clone(), x));
                }
                if y != '.' {
                    st.unstaged.push(change(path.to_string(), None, y));
                }
            }
            b'u' => {
                if let Some(path) = s.splitn(11, ' ').nth(10) {
                    st.unstaged.push(change(path.to_string(), None, 'U'));
                }
            }
            b'?' => st.untracked.push(change(s[2..].to_string(), None, '?')),
            _ => {}
        }
    }
    st
}

type Counts = std::collections::HashMap<String, (Option<u32>, Option<u32>, bool)>;

/// Parse `git diff --numstat -z`, keyed by (new) repo path.
pub fn parse_numstat(out: &[u8]) -> Counts {
    let mut map = Counts::new();
    let mut fields = out.split(|b| *b == 0);
    while let Some(rec) = fields.next() {
        if rec.is_empty() {
            continue;
        }
        let s = String::from_utf8_lossy(rec);
        let mut parts = s.splitn(3, '\t');
        let (a, r, path) = (parts.next(), parts.next(), parts.next().unwrap_or(""));
        let path = if path.is_empty() {
            // Rename: the paths follow as two more fields.
            let _orig = fields.next();
            fields.next().map(|p| String::from_utf8_lossy(p).into_owned()).unwrap_or_default()
        } else {
            path.to_string()
        };
        let binary = a == Some("-");
        let num = |x: Option<&str>| x.and_then(|v| v.parse().ok());
        map.insert(path, (num(a), num(r), binary));
    }
    map
}

fn looks_binary(bytes: &[u8]) -> bool {
    bytes[..bytes.len().min(8000)].contains(&0)
}

fn count_lines(bytes: &[u8]) -> u32 {
    let n = bytes.iter().filter(|b| **b == b'\n').count();
    (n + usize::from(!bytes.is_empty() && !bytes.ends_with(b"\n"))) as u32
}

impl Repo {
    pub fn status(&self) -> Result<Status> {
        let spec = self.pathspec();
        let spec: Vec<&str> = spec.iter().map(String::as_str).collect();
        let mut args = vec![
            "status",
            "--porcelain=v2",
            "-z",
            "--branch",
            "--untracked-files=all",
            "--renames",
            "--ignore-submodules=dirty",
        ];
        args.extend(&spec);
        let mut st = parse_status(&self.run(&args)?);

        let numstat = |cached: bool| -> Result<Counts> {
            let mut a = vec!["diff", "--numstat", "-z", "-M", "--no-ext-diff", "--no-textconv"];
            if cached {
                a.push("--cached");
            }
            a.extend(&spec);
            Ok(parse_numstat(&self.run(&a)?))
        };
        let apply = |list: &mut Vec<Change>, counts: &Counts| {
            for c in list {
                if let Some(&(a, r, b)) = counts.get(&c.path) {
                    (c.added, c.removed, c.binary) = (a, r, b);
                }
            }
        };
        if !st.staged.is_empty() {
            apply(&mut st.staged, &numstat(true)?);
        }
        if !st.unstaged.is_empty() {
            apply(&mut st.unstaged, &numstat(false)?);
        }
        for c in st.untracked.iter_mut().take(MAX_UNTRACKED_COUNTS) {
            let p = self.top.join(&c.path);
            let Ok(meta) = std::fs::metadata(&p) else { continue };
            if meta.len() > MAX_UNTRACKED_READ {
                continue;
            }
            let Ok(bytes) = std::fs::read(&p) else { continue };
            if looks_binary(&bytes) {
                c.binary = true;
            } else {
                (c.added, c.removed) = (Some(count_lines(&bytes)), Some(0));
            }
        }

        // Repo paths → project paths.
        for list in [&mut st.staged, &mut st.unstaged, &mut st.untracked] {
            list.retain_mut(|c| match self.from_repo(&c.path) {
                Some(p) => {
                    c.path = p;
                    if let Some(o) = &c.orig_path {
                        c.orig_path = Some(self.from_repo(o).unwrap_or_else(|| o.clone()));
                    }
                    true
                }
                None => false,
            });
        }
        Ok(st)
    }
}

// ---------- diffs ----------

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Hunk {
    /// Fingerprint of the hunk's text; actions refer to hunks by it.
    pub id: String,
    pub old_start: u32,
    pub old_lines: u32,
    pub new_start: u32,
    pub new_lines: u32,
    /// Text after the second `@@` (often the enclosing function).
    pub section: String,
    /// Lines as git prints them: first char ` `, `+`, `-` or `\`.
    pub lines: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct FileDiff {
    pub path: String,
    pub old_path: Option<String>,
    pub staged: bool,
    pub untracked: bool,
    pub binary: bool,
    /// Too big to show; only the counts are known.
    pub too_large: bool,
    pub conflicted: bool,
    /// e.g. "new file", "deleted", "mode 100644 → 100755".
    pub notes: Vec<String>,
    pub hunks: Vec<Hunk>,
    pub added: u32,
    pub removed: u32,
    pub old_size: Option<u64>,
    pub new_size: Option<u64>,
}

#[derive(Debug, Clone, Default)]
struct RawHunk {
    header: Vec<u8>,
    lines: Vec<Vec<u8>>,
}

/// One file's section of `git diff` output, as raw bytes.
#[derive(Debug, Clone, Default)]
struct RawFile {
    header: Vec<Vec<u8>>,
    hunks: Vec<RawHunk>,
}

fn fnv_hex(parts: &[&[u8]]) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for p in parts {
        for b in *p {
            h ^= u64::from(*b);
            h = h.wrapping_mul(0x0000_0100_0000_01b3);
        }
        h ^= 0xff;
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    format!("{h:016x}")
}

impl RawHunk {
    fn id(&self) -> String {
        let mut parts: Vec<&[u8]> = vec![&self.header];
        parts.extend(self.lines.iter().map(Vec::as_slice));
        fnv_hex(&parts)
    }
}

fn split_files(out: &[u8]) -> Vec<RawFile> {
    let mut files: Vec<RawFile> = Vec::new();
    let mut lines: Vec<&[u8]> = out.split(|b| *b == b'\n').collect();
    if lines.last().is_some_and(|l| l.is_empty()) {
        lines.pop();
    }
    for line in lines {
        if line.starts_with(b"diff --git ") || line.starts_with(b"diff --cc ") {
            files.push(RawFile { header: vec![line.to_vec()], hunks: vec![] });
            continue;
        }
        let Some(file) = files.last_mut() else { continue };
        if line.starts_with(b"@@") {
            file.hunks.push(RawHunk { header: line.to_vec(), lines: vec![] });
        } else if let Some(h) = file.hunks.last_mut() {
            h.lines.push(line.to_vec());
        } else {
            file.header.push(line.to_vec());
        }
    }
    files
}

fn header_has(file: &RawFile, prefix: &str) -> bool {
    file.header.iter().any(|l| l.starts_with(prefix.as_bytes()))
}

fn header_value(file: &RawFile, prefix: &str) -> Option<String> {
    file.header
        .iter()
        .find_map(|l| l.strip_prefix(prefix.as_bytes()))
        .map(|v| String::from_utf8_lossy(v).into_owned())
}

/// Pick the section for `repo_path` when the output has several.
fn pick_file(files: Vec<RawFile>, repo_path: &str) -> Option<RawFile> {
    let wanted = [
        format!("+++ b/{repo_path}"),
        format!("--- a/{repo_path}"),
        format!("rename to {repo_path}"),
    ];
    let pos = files
        .iter()
        .position(|f| f.header.iter().any(|l| wanted.iter().any(|w| l.as_slice() == w.as_bytes())));
    let mut files = files;
    match pos {
        Some(i) => Some(files.swap_remove(i)),
        None => files.into_iter().next(),
    }
}

fn parse_range(s: &str) -> (u32, u32) {
    let mut it = s.splitn(2, ',');
    let start = it.next().and_then(|v| v.parse().ok()).unwrap_or(0);
    let len = it.next().map_or(1, |v| v.parse().unwrap_or(0));
    (start, len)
}

fn to_hunk(raw: &RawHunk) -> Hunk {
    let header = String::from_utf8_lossy(&raw.header);
    // "@@ -a,b +c,d @@ section"
    let inner = header.trim_start_matches('@').trim_start();
    let mut parts = inner.splitn(3, ' ');
    let old = parts.next().unwrap_or("-0").trim_start_matches('-');
    let new = parts.next().unwrap_or("+0").trim_start_matches('+');
    let rest = parts.next().unwrap_or("");
    let section = rest.trim_start_matches('@').trim().to_string();
    let (old_start, old_lines) = parse_range(old);
    let (new_start, new_lines) = parse_range(new);
    Hunk {
        id: raw.id(),
        old_start,
        old_lines,
        new_start,
        new_lines,
        section,
        lines: raw
            .lines
            .iter()
            .map(|l| {
                let l = l.strip_suffix(b"\r").unwrap_or(l);
                String::from_utf8_lossy(l).into_owned()
            })
            .collect(),
    }
}

fn count_changes(file: &RawFile) -> (u32, u32) {
    let (mut a, mut r) = (0, 0);
    for h in &file.hunks {
        for l in &h.lines {
            match l.first() {
                Some(b'+') => a += 1,
                Some(b'-') => r += 1,
                _ => {}
            }
        }
    }
    (a, r)
}

/// A patch for one hunk that `git apply` accepts on its own.
///
/// For renames and copies the header is rewritten as a plain edit of the new
/// path, so staging or discarding one hunk never moves the file.
fn hunk_patch(file: &RawFile, hunk: &RawHunk) -> Vec<u8> {
    let mut out = Vec::new();
    let renamed = header_has(file, "rename from ") || header_has(file, "copy from ");
    if renamed {
        let plus = file.header.iter().find(|l| l.starts_with(b"+++ ")).cloned().unwrap_or_default();
        let new = String::from_utf8_lossy(&plus[4..]).into_owned();
        let old = if let Some(q) = new.strip_prefix("\"b/") {
            format!("\"a/{q}")
        } else {
            format!("a/{}", new.trim_start_matches("b/"))
        };
        out.extend_from_slice(format!("diff --git {old} {new}\n--- {old}\n+++ {new}\n").as_bytes());
    } else {
        for l in &file.header {
            // Similarity/index lines are harmless; keep the header as git wrote it.
            out.extend_from_slice(l);
            out.push(b'\n');
        }
    }
    out.extend_from_slice(&hunk.header);
    out.push(b'\n');
    for l in &hunk.lines {
        out.extend_from_slice(l);
        out.push(b'\n');
    }
    out
}

const DIFF_FLAGS: [&str; 9] = [
    "-c",
    "diff.relative=false",
    "diff",
    "--no-color",
    "--no-ext-diff",
    "--no-textconv",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    "--submodule=short",
];

impl Repo {
    /// Paths given to `git diff` for a change: a staged rename needs both.
    fn diff_paths(&self, path: &str, staged: bool) -> Result<Vec<String>> {
        let rp = self.to_repo(path);
        if !staged {
            return Ok(vec![rp]);
        }
        // Renames pair up only when both paths are in the pathspec, and the
        // old one is unknown here: ask about the whole index (cheap without
        // untracked files).
        let out = self.run(&[
            "status",
            "--porcelain=v2",
            "-z",
            "--renames",
            "--untracked-files=no",
            "--ignore-submodules=all",
        ])?;
        let orig =
            parse_status(&out).staged.into_iter().find(|c| c.path == rp).and_then(|c| c.orig_path);
        Ok(std::iter::once(rp).chain(orig).collect())
    }

    fn raw_diff(&self, path: &str, staged: bool, extra: &[&str]) -> Result<Vec<u8>> {
        let paths = self.diff_paths(path, staged)?;
        let mut args: Vec<&str> = DIFF_FLAGS.to_vec();
        if staged {
            args.extend(["--cached", "-M"]);
        }
        args.extend(extra);
        args.push("--");
        args.extend(paths.iter().map(String::as_str));
        self.run(&args)
    }

    fn raw_file(&self, path: &str, staged: bool) -> Result<Option<RawFile>> {
        let out = self.raw_diff(path, staged, &["-U3"])?;
        Ok(pick_file(split_files(&out), &self.to_repo(path)))
    }

    fn is_untracked(&self, path: &str) -> Result<bool> {
        let rp = self.to_repo(path);
        let out =
            self.run(&["status", "--porcelain=v2", "-z", "--untracked-files=all", "--", &rp])?;
        Ok(parse_status(&out).untracked.iter().any(|c| c.path == rp))
    }

    fn blob_size(&self, spec: &str) -> Option<u64> {
        let out = self.run(&["cat-file", "-s", spec]).ok()?;
        String::from_utf8_lossy(&out).trim().parse().ok()
    }

    /// The diff of one file: unstaged (index → work tree) or staged (HEAD → index).
    pub fn diff(&self, path: &str, staged: bool) -> Result<FileDiff> {
        let d = FileDiff { path: path.to_string(), staged, ..Default::default() };
        if !staged && self.is_untracked(path)? {
            return self.untracked_diff(d);
        }
        let out = self.raw_diff(path, staged, &["-U3"])?;
        let rp = self.to_repo(path);
        self.build_diff(d, &out, |d| {
            let old = d.old_path.as_deref().map(|p| self.to_repo(p)).unwrap_or_else(|| rp.clone());
            if staged {
                (self.blob_size(&format!("HEAD:{old}")), self.blob_size(&format!(":{rp}")))
            } else {
                (
                    self.blob_size(&format!(":{rp}")),
                    std::fs::metadata(self.top.join(&rp)).ok().map(|m| m.len()),
                )
            }
        })
    }

    /// Fill `d` from `git diff` output for one file. `sizes` gives the old and
    /// new size of a binary file.
    fn build_diff(
        &self,
        mut d: FileDiff,
        out: &[u8],
        sizes: impl FnOnce(&FileDiff) -> (Option<u64>, Option<u64>),
    ) -> Result<FileDiff> {
        let path = d.path.clone();
        if out.len() > MAX_DIFF_BYTES {
            d.too_large = true;
            for l in out.split(|b| *b == b'\n') {
                match l {
                    [b'+', b'+', b'+', ..] | [b'-', b'-', b'-', ..] => {}
                    [b'+', ..] => d.added += 1,
                    [b'-', ..] => d.removed += 1,
                    _ => {}
                }
            }
            return Ok(d);
        }
        let Some(file) = pick_file(split_files(out), &self.to_repo(&path)) else {
            return Ok(d); // no changes (any more)
        };
        d.conflicted = file.header.first().is_some_and(|l| l.starts_with(b"diff --cc "));
        if header_has(&file, "new file mode") {
            d.notes.push("new file".into());
        }
        if header_has(&file, "deleted file mode") {
            d.notes.push("deleted".into());
        }
        if let (Some(a), Some(b)) =
            (header_value(&file, "old mode "), header_value(&file, "new mode "))
        {
            d.notes.push(format!("mode {a} → {b}"));
        }
        if let Some(from) = header_value(&file, "rename from ") {
            d.old_path = Some(self.from_repo(&from).unwrap_or(from));
        }
        d.binary =
            file.header.iter().any(|l| l.starts_with(b"Binary files ") || l == b"GIT binary patch");
        if d.binary {
            (d.old_size, d.new_size) = sizes(&d);
        }
        (d.added, d.removed) = count_changes(&file);
        d.hunks = file.hunks.iter().map(to_hunk).collect();
        Ok(d)
    }

    fn untracked_diff(&self, mut d: FileDiff) -> Result<FileDiff> {
        d.untracked = true;
        d.notes.push("untracked".into());
        let abs = self.abs(&d.path)?;
        let meta = std::fs::metadata(&abs)?;
        d.new_size = Some(meta.len());
        if meta.len() > MAX_UNTRACKED_READ * 4 {
            d.too_large = true;
            return Ok(d);
        }
        let bytes = std::fs::read(&abs)?;
        if looks_binary(&bytes) {
            d.binary = true;
            return Ok(d);
        }
        if bytes.is_empty() {
            return Ok(d);
        }
        let mut raw = RawHunk { header: Vec::new(), lines: Vec::new() };
        let mut body: Vec<&[u8]> = bytes.split(|b| *b == b'\n').collect();
        let final_newline = bytes.ends_with(b"\n");
        if final_newline {
            body.pop();
        }
        for l in &body {
            let mut line = vec![b'+'];
            line.extend_from_slice(l);
            raw.lines.push(line);
        }
        if !final_newline {
            raw.lines.push(b"\\ No newline at end of file".to_vec());
        }
        raw.header = format!("@@ -0,0 +1,{} @@", body.len()).into_bytes();
        d.added = body.len() as u32;
        d.hunks = vec![to_hunk(&raw)];
        Ok(d)
    }

    fn find_hunk(&self, path: &str, staged: bool, id: &str) -> Result<(RawFile, RawHunk)> {
        let file = self.raw_file(path, staged)?.ok_or(GitError::Stale)?;
        let hunk = file.hunks.iter().find(|h| h.id() == id).cloned().ok_or(GitError::Stale)?;
        Ok((file, hunk))
    }

    fn apply(&self, patch: &[u8], flags: &[&str]) -> Result<()> {
        let mut args = vec!["apply", "--whitespace=nowarn"];
        args.extend(flags);
        args.push("-");
        self.run_in(&args, patch).map(drop)
    }

    // ---------- hunk actions ----------

    /// `s` in the unstaged view.
    pub fn stage_hunk(&self, path: &str, id: &str) -> Result<()> {
        if self.is_untracked(path)? {
            return self.stage_file(path);
        }
        let (file, hunk) = self.find_hunk(path, false, id)?;
        self.apply(&hunk_patch(&file, &hunk), &["--cached"])
    }

    /// `s` in the staged view.
    pub fn unstage_hunk(&self, path: &str, id: &str) -> Result<()> {
        let (file, hunk) = self.find_hunk(path, true, id)?;
        self.apply(&hunk_patch(&file, &hunk), &["--cached", "-R"])
    }

    /// What discarding one hunk would remove (nothing is changed yet).
    /// Untracked files are not handled here (they go to the trash).
    pub fn prepare_hunk_discard(&self, path: &str, staged: bool, id: &str) -> Result<Discarded> {
        let (file, hunk) = self.find_hunk(path, staged, id)?;
        let h = to_hunk(&hunk);
        let first = h.new_start.max(1);
        Ok(Discarded {
            patch: hunk_patch(&file, &hunk),
            index: staged,
            lines: Some((first, first + h.new_lines.saturating_sub(1))),
        })
    }

    /// `x`: discard one hunk. Returns what to keep for undo.
    pub fn discard_hunk(&self, path: &str, staged: bool, id: &str) -> Result<Discarded> {
        let d = self.prepare_hunk_discard(path, staged, id)?;
        self.apply_discard(&d)?;
        Ok(d)
    }

    /// Remove what `prepare_*_discard` described from the work tree (and the
    /// index, for the staged view).
    pub fn apply_discard(&self, d: &Discarded) -> Result<()> {
        self.discard_patch(&d.patch, d.index)
    }

    fn discard_patch(&self, patch: &[u8], staged: bool) -> Result<()> {
        let flags: &[&str] = if staged { &["-R", "--index"] } else { &["-R"] };
        self.apply(patch, flags).map_err(|e| match e {
            GitError::Failed(m) if staged && m.contains("does not match index") => {
                GitError::Invalid(
                    "This file also has unstaged changes. Discard or stage those first.".into(),
                )
            }
            e => e,
        })
    }

    // ---------- file actions ----------

    /// `S` on an unstaged or untracked file.
    pub fn stage_file(&self, path: &str) -> Result<()> {
        let rp = self.to_repo(path);
        self.run(&["add", "-A", "--", &rp]).map(drop)
    }

    /// `S` in the staged view.
    pub fn unstage_file(&self, path: &str) -> Result<()> {
        let paths = self.diff_paths(path, true)?;
        let mut args: Vec<&str> = if self.has_head() {
            vec!["reset", "-q", "--"]
        } else {
            vec!["rm", "--cached", "-r", "-q", "--"]
        };
        args.extend(paths.iter().map(String::as_str));
        self.run(&args).map(drop)
    }

    /// What discarding a whole tracked file would remove: everything unstaged
    /// (or, in the staged view, everything staged, from index and work tree).
    pub fn prepare_file_discard(&self, path: &str, staged: bool) -> Result<Discarded> {
        let patch = self.raw_diff(path, staged, &["--binary", "--full-index"])?;
        if patch.is_empty() {
            return Err(GitError::Invalid("Nothing to discard in this file.".into()));
        }
        Ok(Discarded { patch, index: staged, lines: None })
    }

    /// `X` on a tracked file.
    pub fn discard_file(&self, path: &str, staged: bool) -> Result<Discarded> {
        let d = self.prepare_file_discard(path, staged)?;
        self.apply_discard(&d)?;
        Ok(d)
    }

    /// Undo a discard: apply its patch again.
    pub fn restore(&self, patch: &[u8], index: bool) -> Result<()> {
        self.apply(patch, if index { &["--index"] } else { &[] })
    }

    /// Absolute path of a project file, for trashing untracked files.
    pub fn path_of(&self, path: &str) -> Result<PathBuf> {
        self.abs(path)
    }

    /// The file is untracked (so discarding it means moving it to the trash).
    pub fn untracked(&self, path: &str) -> Result<bool> {
        self.is_untracked(path)
    }
}

/// What a discard removed, so it can be put back.
#[derive(Debug, Clone)]
pub struct Discarded {
    pub patch: Vec<u8>,
    /// Applied to the index too (discarded from the staged view).
    pub index: bool,
    /// First and last line of a hunk, for the undo label.
    pub lines: Option<(u32, u32)>,
}

// ---------- init ----------

/// Create a repository in `root` (design 3c).
pub fn init(
    git: &Git,
    root: &Path,
    branch: &str,
    gitignore: &[String],
    commit: bool,
) -> Result<()> {
    let branch = branch.trim();
    let branch = if branch.is_empty() { "main" } else { branch };
    if git.run(root, &["check-ref-format", &format!("refs/heads/{branch}")], None).is_err() {
        return Err(GitError::Invalid(format!("\"{branch}\" is not a valid branch name.")));
    }
    git.run(root, &["init", "-q"], None)?;
    // `init -b` needs git 2.28; this works everywhere.
    git.run(root, &["symbolic-ref", "HEAD", &format!("refs/heads/{branch}")], None)?;
    let ignore = root.join(".gitignore");
    if !gitignore.is_empty() && !ignore.exists() {
        let mut text = gitignore.iter().map(|l| format!("{l}\n")).collect::<String>();
        if text.is_empty() {
            text.push('\n');
        }
        let mut f = std::fs::File::create(&ignore)?;
        f.write_all(text.as_bytes())?;
    }
    if commit {
        git.run(root, &["add", "-A"], None)?;
        git.run(root, &["commit", "-q", "-m", "Initial commit"], None).map_err(|e| {
            GitError::Failed(format!(
                "The repository was created, but the first commit failed: {e}"
            ))
        })?;
    }
    Ok(())
}

/// Read a file for keeping before it goes to the trash (None if too large).
pub fn read_for_undo(path: &Path, limit: u64) -> std::io::Result<Option<Vec<u8>>> {
    let meta = std::fs::metadata(path)?;
    if meta.len() > limit {
        return Ok(None);
    }
    let mut buf = Vec::with_capacity(meta.len() as usize);
    std::fs::File::open(path)?.read_to_end(&mut buf)?;
    Ok(Some(buf))
}

pub mod blame;
pub mod remote;
pub mod snapshot;

// ---------- clone (welcome screen, plan.md Phase 10) ----------

/// The folder name `git clone` picks for `url`: last path segment, `.git` dropped.
pub fn clone_dir_name(url: &str) -> Option<String> {
    let trimmed = url.trim().trim_end_matches(['/', '\\']);
    let trimmed = trimmed.strip_suffix(".git").unwrap_or(trimmed);
    let last = trimmed.rsplit(['/', '\\', ':']).next()?.trim();
    (!last.is_empty() && last != "." && last != "..").then(|| last.to_string())
}

/// `git clone --progress -- <url> <parent>/<name>`. Progress lines (git
/// redraws them with `\r`) go to `progress`. `cancel` stops git and removes
/// the half-made folder. User git config and credential helpers apply; git
/// never prompts (no terminal), so a repo that needs a password fails with
/// git's message instead of hanging.
pub fn clone(
    git: &Git,
    url: &str,
    parent: &Path,
    name: &str,
    processes: &crate::process::ProcessRegistry,
    cancel: &AtomicBool,
    mut progress: impl FnMut(&str),
) -> Result<PathBuf> {
    let url = url.trim();
    if url.is_empty() || url.starts_with('-') {
        return Err(GitError::Invalid("Enter a repository URL.".into()));
    }
    let name = name.trim();
    if name.is_empty() || name.contains(['/', '\\']) || name == "." || name == ".." {
        return Err(GitError::Invalid("Choose a folder name.".into()));
    }
    if !parent.is_dir() {
        return Err(GitError::Invalid(format!("{} isn't a folder.", parent.display())));
    }
    let dest = parent.join(name);
    if dest.exists() && std::fs::read_dir(&dest).map(|mut d| d.next().is_some()).unwrap_or(true) {
        return Err(GitError::Invalid(format!("{} already exists.", dest.display())));
    }
    let existed = dest.exists();

    let mut cmd = git.command(parent);
    cmd.args(["clone", "--progress", "--", url]).arg(&dest).stdout(Stdio::null());
    crate::process::configure_command(&mut cmd);
    let mut child = cmd
        .spawn()
        .map_err(|e| GitError::Failed(format!("could not run {}: {e}", git.exe.display())))?;
    let pid = child.id();
    let _ = processes.track(pid);

    // stderr: progress (\r-separated redraws) and errors.
    let (tx, rx) = std::sync::mpsc::channel::<String>();
    let mut stderr = child.stderr.take();
    let reader = std::thread::spawn(move || {
        let mut all = Vec::new();
        let mut line = Vec::new();
        let mut buf = [0u8; 4096];
        while let Some(Ok(n)) = stderr.as_mut().map(|p| p.read(&mut buf)) {
            if n == 0 {
                break;
            }
            for &b in &buf[..n] {
                if b == b'\r' || b == b'\n' {
                    if !line.is_empty() {
                        let _ = tx.send(String::from_utf8_lossy(&line).into_owned());
                        all.extend_from_slice(&line);
                        all.push(b'\n');
                        line.clear();
                    }
                } else {
                    line.push(b);
                }
            }
            if all.len() > 256 * 1024 {
                all.drain(..all.len() - 64 * 1024);
            }
        }
        all.extend_from_slice(&line);
        all
    });

    let status = loop {
        while let Ok(l) = rx.try_recv() {
            progress(&l);
        }
        if let Some(s) = child.try_wait()? {
            break Some(s);
        }
        if cancel.load(Ordering::Relaxed) {
            let _ = processes.terminate(pid, crate::process::DEFAULT_GRACE, || {
                child.try_wait().ok().flatten().is_some()
            });
            let _ = child.wait();
            break None;
        }
        std::thread::sleep(std::time::Duration::from_millis(80));
    };
    processes.forget(pid);
    let stderr = reader.join().unwrap_or_default();
    while let Ok(l) = rx.try_recv() {
        progress(&l);
    }
    let failed = !status.is_some_and(|s| s.success());
    if failed {
        // git removes its own folder on failure, but not when killed.
        if !existed {
            let _ = std::fs::remove_dir_all(&dest);
        }
        let Some(status) = status else {
            return Err(GitError::Invalid("Clone cancelled.".into()));
        };
        // Progress noise isn't the reason; keep the lines git flags.
        let text = String::from_utf8_lossy(&stderr);
        let reason: Vec<&str> = text
            .lines()
            .filter(|l| {
                let l = l.trim_start();
                l.starts_with("fatal:") || l.starts_with("error:") || l.starts_with("remote:")
            })
            .collect();
        let reason = if reason.is_empty() { text.lines().collect() } else { reason };
        return Err(GitError::Failed(failure_message(
            &["clone"],
            reason.join("\n").as_bytes(),
            status.code(),
        )));
    }
    Ok(dest)
}

#[cfg(test)]
mod tests;
