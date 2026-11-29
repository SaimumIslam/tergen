//! Git worktree per agent session (Phase 11, features.md §16 V2): an agent
//! works on its own branch in its own checkout, so several can run at once
//! without touching the project's files. Its changes come back as ordinary
//! unstaged changes in the project, reviewed hunk by hunk like any other.
//!
//! tergen's worktrees use branches named `tergen/<name>` and live next to the
//! repository by default (`<repo>.worktrees/<name>`). The commit a worktree
//! started from is kept in the repository config as
//! `branch.tergen/<name>.tergenbase`, so "what did the agent change" means
//! the same thing after the project moves on.

use crate::git::{GitError, Repo, Result};
use serde::Serialize;
use std::path::{Path, PathBuf};

pub const BRANCH_PREFIX: &str = "tergen/";

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Worktree {
    /// Name after `tergen/`.
    pub name: String,
    pub branch: String,
    /// Top of the worktree's checkout.
    pub path: String,
    /// The project folder inside it (same subfolder as the project in the repo).
    pub cwd: String,
    pub head: Option<String>,
    /// Commit it was created from.
    pub base: Option<String>,
    /// Branch it was created from, for display.
    pub base_branch: Option<String>,
    /// The folder is gone (deleted outside git); `git worktree prune` cleans it.
    pub missing: bool,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WorktreeStatus {
    /// Files changed in the worktree and not committed (inside the project folder).
    pub uncommitted: u32,
    /// Commits on its branch since the base.
    pub commits: u32,
    /// Files that differ from the base, committed or not (inside the project folder).
    pub files: Vec<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BringResult {
    /// Project paths changed in the project.
    pub files: Vec<String>,
    /// It didn't apply cleanly and was merged three-way: conflicts are marked
    /// in the files and the clean parts are staged.
    pub three_way: bool,
    pub message: String,
}

/// A name usable as a folder and as `tergen/<name>`: lower-case words joined by "-".
pub fn slug(input: &str) -> String {
    let mut out = String::new();
    for c in input.trim().chars() {
        if c.is_ascii_alphanumeric() || c == '.' || c == '_' {
            out.push(c.to_ascii_lowercase());
        } else if !out.ends_with('-') && !out.is_empty() {
            out.push('-');
        }
    }
    let s = out.trim_matches(|c| c == '-' || c == '.').replace("..", ".");
    let s = s.strip_suffix(".lock").unwrap_or(&s).to_string();
    s.chars().take(60).collect::<String>().trim_end_matches('-').to_string()
}

/// `<parent of repo>/<repo name>.worktrees`, or `configured` when set.
pub fn default_parent(repo: &Repo, configured: Option<&str>) -> PathBuf {
    if let Some(dir) = configured.map(str::trim).filter(|d| !d.is_empty()) {
        return expand_home(dir);
    }
    let name = repo.top.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let parent = repo.top.parent().map(Path::to_path_buf).unwrap_or_else(|| repo.top.clone());
    parent.join(format!("{}.worktrees", if name.is_empty() { "repo" } else { &name }))
}

fn expand_home(dir: &str) -> PathBuf {
    if let Some(rest) = dir.strip_prefix("~/").or_else(|| dir.strip_prefix("~\\")) {
        if let Some(home) = dirs_home() {
            return home.join(rest);
        }
    }
    PathBuf::from(dir)
}

fn dirs_home() -> Option<PathBuf> {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from)
}

fn cwd_in(path: &Path, prefix: &str) -> String {
    let mut p = path.to_path_buf();
    for part in prefix.split('/').filter(|s| !s.is_empty()) {
        p.push(part);
    }
    p.to_string_lossy().to_string()
}

fn config_key(branch: &str, key: &str) -> String {
    format!("branch.{branch}.{key}")
}

fn config_get(repo: &Repo, key: &str) -> Option<String> {
    repo.git
        .run(&repo.top, &["config", "--get", key], None)
        .ok()
        .map(|o| String::from_utf8_lossy(&o).trim().to_string())
        .filter(|s| !s.is_empty())
}

/// tergen's worktrees of this repository.
pub fn list(repo: &Repo) -> Result<Vec<Worktree>> {
    let out = repo.git.run(&repo.top, &["worktree", "list", "--porcelain"], None)?;
    let text = String::from_utf8_lossy(&out);
    let mut list = Vec::new();
    for block in text.split("\n\n") {
        let mut path = None;
        let mut head = None;
        let mut branch = None;
        let mut prunable = false;
        for line in block.lines() {
            if let Some(p) = line.strip_prefix("worktree ") {
                path = Some(p.to_string());
            } else if let Some(h) = line.strip_prefix("HEAD ") {
                head = Some(h.to_string());
            } else if let Some(b) = line.strip_prefix("branch refs/heads/") {
                branch = Some(b.to_string());
            } else if line.starts_with("prunable") {
                prunable = true;
            }
        }
        let (Some(path), Some(branch)) = (path, branch) else { continue };
        let Some(name) = branch.strip_prefix(BRANCH_PREFIX) else { continue };
        // git prints `C:/…` on Windows; rebuild with the platform's separator.
        let path: PathBuf = Path::new(&path).components().collect();
        let missing = prunable || !path.is_dir();
        list.push(Worktree {
            name: name.to_string(),
            cwd: cwd_in(&path, &repo.prefix),
            base: config_get(repo, &config_key(&branch, "tergenbase")),
            base_branch: config_get(repo, &config_key(&branch, "tergenbasebranch")),
            branch,
            path: path.to_string_lossy().into_owned(),
            head,
            missing,
        });
    }
    Ok(list)
}

fn branch_exists(repo: &Repo, branch: &str) -> bool {
    repo.git
        .run(&repo.top, &["rev-parse", "--verify", "-q", &format!("refs/heads/{branch}")], None)
        .is_ok()
}

/// A name not used by a branch or a folder: `name`, `name-2`, …
pub fn unique_name(repo: &Repo, parent: &Path, wanted: &str) -> String {
    let base = slug(wanted);
    let base = if base.is_empty() { "agent".to_string() } else { base };
    for n in 1.. {
        let candidate = if n == 1 { base.clone() } else { format!("{base}-{n}") };
        let branch = format!("{BRANCH_PREFIX}{candidate}");
        if !branch_exists(repo, &branch) && !parent.join(&candidate).exists() {
            return candidate;
        }
    }
    unreachable!()
}

/// `git worktree add -b tergen/<name> <parent>/<name> HEAD`.
pub fn create(repo: &Repo, parent: &Path, name: &str) -> Result<Worktree> {
    let name = slug(name);
    if name.is_empty() {
        return Err(GitError::Invalid("Give the worktree a name.".into()));
    }
    let branch = format!("{BRANCH_PREFIX}{name}");
    repo.git
        .run(&repo.top, &["check-ref-format", "--branch", &branch], None)
        .map_err(|_| GitError::Invalid(format!("\"{name}\" can't be used as a branch name.")))?;
    if branch_exists(repo, &branch) {
        return Err(GitError::Invalid(format!("The branch {branch} already exists.")));
    }
    let head =
        repo.git.run(&repo.top, &["rev-parse", "--verify", "-q", "HEAD"], None).map_err(|_| {
            GitError::Invalid("Make a first commit before starting a worktree session.".into())
        })?;
    let head = String::from_utf8_lossy(&head).trim().to_string();
    let path = parent.join(&name);
    if path.exists() {
        return Err(GitError::Invalid(format!("{} already exists.", path.display())));
    }
    std::fs::create_dir_all(parent)?;
    let current = repo
        .git
        .run(&repo.top, &["symbolic-ref", "--short", "-q", "HEAD"], None)
        .ok()
        .map(|o| String::from_utf8_lossy(&o).trim().to_string())
        .filter(|s| !s.is_empty());
    let path_s = path.to_string_lossy().to_string();
    repo.git.run(&repo.top, &["worktree", "add", "-b", &branch, &path_s, &head], None)?;
    let _ = repo.git.run(&repo.top, &["config", &config_key(&branch, "tergenbase"), &head], None);
    if let Some(b) = &current {
        let _ =
            repo.git.run(&repo.top, &["config", &config_key(&branch, "tergenbasebranch"), b], None);
    }
    // Paths as git reports them (symlinks resolved, e.g. /private/var on macOS).
    let made = list(repo)?.into_iter().find(|w| w.branch == branch);
    Ok(made.unwrap_or(Worktree {
        name,
        cwd: cwd_in(&path, &repo.prefix),
        path: path_s,
        head: Some(head.clone()),
        base: Some(head),
        base_branch: current,
        branch,
        missing: false,
    }))
}

fn find(repo: &Repo, path: &str) -> Result<Worktree> {
    let wanted = Path::new(path);
    list(repo)?
        .into_iter()
        .find(|w| Path::new(&w.path) == wanted)
        .ok_or_else(|| GitError::Invalid("That worktree no longer exists.".into()))
}

/// Commit the diff is taken against: where the worktree started, or (when the
/// branch was rebased past it) the merge base with it.
fn base_of(repo: &Repo, w: &Worktree) -> Result<String> {
    let wt = Path::new(&w.path);
    let base = w.base.clone().or_else(|| w.base_branch.clone()).ok_or_else(|| {
        GitError::Invalid("tergen doesn't know where this worktree started.".into())
    })?;
    let mb = repo.git.run(wt, &["merge-base", &base, "HEAD"], None)?;
    Ok(String::from_utf8_lossy(&mb).trim().to_string())
}

fn pathspec(repo: &Repo) -> Vec<String> {
    if repo.prefix.is_empty() {
        vec!["--".into(), ".".into()]
    } else {
        vec!["--".into(), repo.prefix.clone()]
    }
}

/// Everything the worktree changed since its base, untracked files included,
/// as a binary patch with repository paths. The worktree's own index isn't
/// touched: a throwaway index file is used.
pub fn patch(repo: &Repo, w: &Worktree) -> Result<Vec<u8>> {
    let wt = Path::new(&w.path);
    let base = base_of(repo, w)?;
    let index = repo.git.run(wt, &["rev-parse", "--git-path", "tergen-bring.index"], None)?;
    let index = String::from_utf8_lossy(&index).trim().to_string();
    let index = if Path::new(&index).is_absolute() { PathBuf::from(index) } else { wt.join(index) };
    let _ = std::fs::remove_file(&index);
    let run = |args: &[&str]| -> Result<Vec<u8>> {
        let out = repo.git.command(wt).env("GIT_INDEX_FILE", &index).args(args).output()?;
        if out.status.success() {
            Ok(out.stdout)
        } else {
            Err(GitError::Failed(String::from_utf8_lossy(&out.stderr).trim().to_string()))
        }
    };
    let result = (|| {
        run(&["read-tree", "HEAD"])?;
        let spec = pathspec(repo);
        let mut add = vec!["add", "-A"];
        add.extend(spec.iter().map(String::as_str));
        run(&add)?;
        let mut diff = vec!["diff", "--cached", "--binary", "--no-color", "--no-ext-diff", &base];
        diff.extend(spec.iter().map(String::as_str));
        run(&diff)
    })();
    let _ = std::fs::remove_file(&index);
    result
}

fn patch_files(patch: &[u8]) -> Vec<String> {
    let text = String::from_utf8_lossy(patch);
    let mut out = Vec::new();
    for line in text.lines() {
        if let Some(rest) = line.strip_prefix("diff --git a/") {
            if let Some((_, b)) = rest.split_once(" b/") {
                if !out.iter().any(|x: &String| x == b) {
                    out.push(b.to_string());
                }
            }
        }
    }
    out
}

pub fn status(repo: &Repo, path: &str) -> Result<WorktreeStatus> {
    let w = find(repo, path)?;
    if w.missing {
        return Err(GitError::Invalid("The worktree's folder is gone.".into()));
    }
    let wt = Path::new(&w.path);
    let spec = pathspec(repo);
    let mut st = vec!["status", "--porcelain=v1", "-z", "--untracked-files=all"];
    st.extend(spec.iter().map(String::as_str));
    let out = repo.git.run(wt, &st, None)?;
    // Each -z record is "XY path", renames add a second NUL-separated path.
    let mut uncommitted = 0;
    let mut parts = out.split(|b| *b == 0).filter(|p| !p.is_empty());
    while let Some(rec) = parts.next() {
        uncommitted += 1;
        if rec.first() == Some(&b'R') || rec.first() == Some(&b'C') {
            parts.next();
        }
    }
    let base = base_of(repo, &w)?;
    let commits = repo
        .git
        .run(wt, &["rev-list", "--count", &format!("{base}..HEAD")], None)
        .ok()
        .and_then(|o| String::from_utf8_lossy(&o).trim().parse().ok())
        .unwrap_or(0);
    let files =
        patch_files(&patch(repo, &w)?).into_iter().filter_map(|p| repo.from_repo(&p)).collect();
    Ok(WorktreeStatus { uncommitted, commits, files })
}

/// Apply the worktree's changes to the project's working tree as unstaged
/// changes. Falls back to a three-way merge when the project moved on.
pub fn bring(repo: &Repo, path: &str) -> Result<BringResult> {
    let w = find(repo, path)?;
    if w.missing {
        return Err(GitError::Invalid("The worktree's folder is gone.".into()));
    }
    let patch = patch(repo, &w)?;
    if patch.iter().all(|b| b.is_ascii_whitespace()) {
        return Err(GitError::Invalid("The worktree has no changes yet.".into()));
    }
    let files: Vec<String> =
        patch_files(&patch).into_iter().filter_map(|p| repo.from_repo(&p)).collect();
    let n = files.len();
    let plural = if n == 1 { "" } else { "s" };
    let top = &repo.top;
    let clean = repo.git.run(top, &["apply", "--check", "--whitespace=nowarn", "-"], Some(&patch));
    if clean.is_ok() {
        repo.git.run(top, &["apply", "--whitespace=nowarn", "-"], Some(&patch))?;
        return Ok(BringResult {
            files,
            three_way: false,
            message: format!("{n} file{plural} changed in the project, unstaged."),
        });
    }
    match repo.git.run(top, &["apply", "--3way", "--whitespace=nowarn", "-"], Some(&patch)) {
        Ok(_) => Ok(BringResult {
            files,
            three_way: true,
            message: format!(
                "{n} file{plural} merged three-way because the project changed since the worktree started. The merged parts are staged."
            ),
        }),
        Err(GitError::Failed(msg)) if msg.contains("conflict") => Ok(BringResult {
            files,
            three_way: true,
            message: format!(
                "{n} file{plural} merged with conflicts. Look for <<<<<<< markers; the clean parts are staged.\n{msg}"
            ),
        }),
        Err(e) => Err(e),
    }
}

/// Remove the checkout (and optionally its branch). Uncommitted work is lost
/// with `force`; the UI asks first.
pub fn remove(repo: &Repo, path: &str, force: bool, delete_branch: bool) -> Result<()> {
    let w = find(repo, path)?;
    if w.missing {
        repo.git.run(&repo.top, &["worktree", "prune"], None)?;
    } else {
        let mut args = vec!["worktree", "remove"];
        if force {
            args.push("--force");
        }
        args.push(&w.path);
        repo.git.run(&repo.top, &args, None)?;
    }
    if delete_branch {
        repo.git.run(&repo.top, &["branch", "-D", &w.branch], None)?;
        let _ = repo.git.run(
            &repo.top,
            &["config", "--remove-section", &format!("branch.{}", w.branch)],
            None,
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::Git;
    use std::fs;

    fn git(dir: &Path, args: &[&str]) {
        let st = std::process::Command::new("git")
            .args(args)
            .current_dir(dir)
            .env("GIT_CONFIG_GLOBAL", "/dev/null")
            .env("GIT_CONFIG_NOSYSTEM", "1")
            .output()
            .unwrap();
        assert!(st.status.success(), "{args:?}: {}", String::from_utf8_lossy(&st.stderr));
    }

    fn setup() -> (tempfile::TempDir, Repo) {
        let d = tempfile::tempdir().unwrap();
        let top = d.path().join("app");
        fs::create_dir_all(top.join("src")).unwrap();
        git(&top, &["init", "-q", "-b", "main"]);
        git(&top, &["config", "user.email", "t@example.com"]);
        git(&top, &["config", "user.name", "T"]);
        // Git for Windows turns this on; the tests compare exact bytes.
        git(&top, &["config", "core.autocrlf", "false"]);
        fs::write(top.join("src/a.txt"), "one\ntwo\nthree\n").unwrap();
        fs::write(top.join("b.txt"), "b\n").unwrap();
        git(&top, &["add", "."]);
        git(&top, &["commit", "-q", "-m", "init"]);
        let g = Git::find(None).expect("git");
        let repo = Repo::discover(&g, &top).unwrap().unwrap();
        (d, repo)
    }

    #[test]
    fn slugs() {
        assert_eq!(slug("Claude 2"), "claude-2");
        assert_eq!(slug("  fix: login/bug!! "), "fix-login-bug");
        assert_eq!(slug("a..b.lock"), "a.b");
        assert_eq!(slug("…"), "");
    }

    #[test]
    fn create_list_bring_remove() {
        let (_d, repo) = setup();
        let parent = default_parent(&repo, None);
        assert!(parent.ends_with("app.worktrees"));
        assert_eq!(unique_name(&repo, &parent, "Claude"), "claude");
        let w = create(&repo, &parent, "Claude").unwrap();
        assert_eq!(w.branch, "tergen/claude");
        assert_eq!(w.base_branch.as_deref(), Some("main"));
        assert!(Path::new(&w.path).join("src/a.txt").exists());
        assert_eq!(unique_name(&repo, &parent, "claude"), "claude-2");
        assert!(create(&repo, &parent, "claude").is_err());

        // The agent edits, adds an untracked file and commits something.
        let wt = PathBuf::from(&w.path);
        fs::write(wt.join("src/a.txt"), "one\nTWO\nthree\n").unwrap();
        fs::write(wt.join("src/new.txt"), "new\n").unwrap();
        fs::write(wt.join("b.txt"), "b2\n").unwrap();
        git(&wt, &["commit", "-q", "-am", "agent"]);
        fs::write(wt.join("src/a.txt"), "one\nTWO\nthree\nfour\n").unwrap();

        let st = status(&repo, &w.path).unwrap();
        assert_eq!(st.commits, 1);
        assert_eq!(st.uncommitted, 2); // a.txt modified, new.txt untracked
        assert_eq!(st.files, vec!["b.txt", "src/a.txt", "src/new.txt"]);
        // The worktree's own index is untouched.
        let out = repo.git.run(&wt, &["diff", "--cached", "--name-only"], None).unwrap();
        assert!(out.is_empty());

        let r = bring(&repo, &w.path).unwrap();
        assert!(!r.three_way);
        assert_eq!(
            fs::read_to_string(repo.top.join("src/a.txt")).unwrap(),
            "one\nTWO\nthree\nfour\n"
        );
        assert_eq!(fs::read_to_string(repo.top.join("src/new.txt")).unwrap(), "new\n");
        let s = repo.status().unwrap();
        assert_eq!(s.staged.len(), 0);

        // Bringing again doesn't apply cleanly: three-way says it's already there.
        let again = bring(&repo, &w.path);
        assert!(again.is_err() || again.unwrap().three_way);

        remove(&repo, &w.path, true, true).unwrap();
        assert!(!wt.exists());
        assert!(list(&repo).unwrap().is_empty());
        assert!(!branch_exists(&repo, "tergen/claude"));
    }

    #[test]
    fn subfolder_project_only_brings_its_folder() {
        let (_d, top_repo) = setup();
        let g = top_repo.git.clone();
        let repo = Repo::discover(&g, &top_repo.top.join("src")).unwrap().unwrap();
        assert_eq!(repo.prefix, "src/");
        let parent = default_parent(&repo, None);
        let w = create(&repo, &parent, "x").unwrap();
        assert!(Path::new(&w.cwd).ends_with("x/src"));
        #[cfg(windows)]
        assert!(!w.path.contains('/') && !w.cwd.contains('/'), "{w:?}");
        fs::write(Path::new(&w.path).join("src/a.txt"), "changed\n").unwrap();
        fs::write(Path::new(&w.path).join("b.txt"), "outside\n").unwrap();
        let st = status(&repo, &w.path).unwrap();
        assert_eq!(st.files, vec!["a.txt"]);
        assert_eq!(st.uncommitted, 1);
        bring(&repo, &w.path).unwrap();
        assert_eq!(fs::read_to_string(repo.top.join("b.txt")).unwrap(), "b\n");
        assert_eq!(fs::read_to_string(repo.top.join("src/a.txt")).unwrap(), "changed\n");
    }

    #[test]
    fn needs_a_commit() {
        let d = tempfile::tempdir().unwrap();
        git(d.path(), &["init", "-q"]);
        let g = Git::find(None).unwrap();
        let repo = Repo::discover(&g, d.path()).unwrap().unwrap();
        let err = create(&repo, &d.path().join("wt"), "a").unwrap_err();
        assert!(err.to_string().contains("first commit"));
    }

    // ---------- edge cases ----------

    fn read(p: &Path) -> String {
        fs::read_to_string(p).unwrap()
    }

    #[test]
    fn slug_edge_cases() {
        assert_eq!(slug("-x-"), "x");
        assert_eq!(slug("a b/c"), "a-b-c");
        assert_eq!(slug("日本語"), "");
        assert_eq!(slug("x.lock"), "x");
        assert_eq!(slug(".hidden"), "hidden");
        assert_eq!(slug(&"a".repeat(100)).len(), 60);
        assert_eq!(slug(&format!("{}-b", "a".repeat(59))), "a".repeat(59));
    }

    #[test]
    fn refuses_bad_names_and_taken_folders() {
        let (_d, repo) = setup();
        let parent = default_parent(&repo, None);
        assert!(create(&repo, &parent, "日本語").unwrap_err().to_string().contains("name"));
        fs::create_dir_all(parent.join("taken")).unwrap();
        assert!(create(&repo, &parent, "taken").unwrap_err().to_string().contains("exists"));
        // The free name skips the folder too, not just branches.
        assert_eq!(unique_name(&repo, &parent, "taken"), "taken-2");
        assert_eq!(unique_name(&repo, &parent, "!!!"), "agent");
        // Nothing half-made was left behind.
        assert!(list(&repo).unwrap().is_empty());
    }

    #[test]
    fn custom_folder_with_spaces_and_home() {
        let (d, repo) = setup();
        let custom = d.path().join("my work trees");
        let parent = default_parent(&repo, Some(custom.to_str().unwrap()));
        assert_eq!(parent, custom);
        assert_eq!(default_parent(&repo, Some("   ")), default_parent(&repo, None));
        if let Some(home) = dirs_home() {
            assert_eq!(expand_home("~/wt"), home.join("wt"));
        }
        assert_eq!(expand_home("/abs/~/x"), PathBuf::from("/abs/~/x"));
        let w = create(&repo, &parent, "spaced").unwrap();
        fs::write(Path::new(&w.path).join("b.txt"), "from spaces\n").unwrap();
        bring(&repo, &w.path).unwrap();
        assert_eq!(read(&repo.top.join("b.txt")), "from spaces\n");
    }

    #[test]
    fn bring_without_changes_is_refused() {
        let (_d, repo) = setup();
        let w = create(&repo, &default_parent(&repo, None), "idle").unwrap();
        let st = status(&repo, &w.path).unwrap();
        assert_eq!(st, WorktreeStatus { uncommitted: 0, commits: 0, files: vec![] });
        assert!(bring(&repo, &w.path).unwrap_err().to_string().contains("no changes"));
    }

    #[test]
    fn brings_deletes_renames_and_binary_files() {
        let (_d, repo) = setup();
        let w = create(&repo, &default_parent(&repo, None), "mixed").unwrap();
        let wt = PathBuf::from(&w.path);
        fs::remove_file(wt.join("b.txt")).unwrap();
        git(&wt, &["mv", "src/a.txt", "src/renamed.txt"]);
        fs::write(wt.join("img.bin"), [0u8, 159, 146, 150, 0, 1, 2]).unwrap();
        let r = bring(&repo, &w.path).unwrap();
        assert!(!r.three_way);
        assert!(!repo.top.join("b.txt").exists());
        assert!(!repo.top.join("src/a.txt").exists());
        assert_eq!(read(&repo.top.join("src/renamed.txt")), "one\ntwo\nthree\n");
        assert_eq!(fs::read(repo.top.join("img.bin")).unwrap(), vec![0u8, 159, 146, 150, 0, 1, 2]);
        // The rename was staged in the worktree's index by `git mv`; that's still the agent's.
        let idx = repo.git.run(&wt, &["diff", "--cached", "--name-only"], None).unwrap();
        assert!(!idx.is_empty());
    }

    #[test]
    fn diff_ignores_what_the_project_did_after_the_worktree_started() {
        let (_d, repo) = setup();
        let w = create(&repo, &default_parent(&repo, None), "later").unwrap();
        // The project moves on.
        fs::write(repo.top.join("c.txt"), "project\n").unwrap();
        git(&repo.top, &["add", "c.txt"]);
        git(&repo.top, &["-c", "user.name=T", "-c", "user.email=t@e", "commit", "-qm", "p"]);
        // The agent changes something else.
        fs::write(Path::new(&w.path).join("b.txt"), "agent\n").unwrap();
        assert_eq!(status(&repo, &w.path).unwrap().files, vec!["b.txt"]);
        bring(&repo, &w.path).unwrap();
        assert_eq!(read(&repo.top.join("c.txt")), "project\n");
        assert_eq!(read(&repo.top.join("b.txt")), "agent\n");
    }

    #[test]
    fn conflicting_project_edits_merge_three_way() {
        let (_d, repo) = setup();
        let w = create(&repo, &default_parent(&repo, None), "clash").unwrap();
        fs::write(Path::new(&w.path).join("src/a.txt"), "one\nAGENT\nthree\n").unwrap();
        fs::write(repo.top.join("src/a.txt"), "one\nME\nthree\n").unwrap();
        git(&repo.top, &["-c", "user.name=T", "-c", "user.email=t@e", "commit", "-qam", "me"]);
        let r = bring(&repo, &w.path).unwrap();
        assert!(r.three_way, "{r:?}");
        let text = read(&repo.top.join("src/a.txt"));
        assert!(
            text.contains("<<<<<<<") && text.contains("AGENT") && text.contains("ME"),
            "{text}"
        );
    }

    #[test]
    fn uncommitted_project_edits_block_a_clean_apply_but_are_kept() {
        let (_d, repo) = setup();
        let w = create(&repo, &default_parent(&repo, None), "dirty").unwrap();
        fs::write(Path::new(&w.path).join("src/a.txt"), "one\nAGENT\nthree\n").unwrap();
        fs::write(repo.top.join("src/a.txt"), "one\nUNSAVED WORK\nthree\n").unwrap();
        // git refuses to 3-way merge over uncommitted changes in the same file;
        // either way the user's text must survive.
        let _ = bring(&repo, &w.path);
        assert!(read(&repo.top.join("src/a.txt")).contains("UNSAVED WORK"));
    }

    #[test]
    fn removed_folders_are_pruned_and_status_says_so() {
        let (_d, repo) = setup();
        let w = create(&repo, &default_parent(&repo, None), "gone").unwrap();
        fs::remove_dir_all(&w.path).unwrap();
        let listed = list(&repo).unwrap();
        assert!(listed[0].missing);
        assert!(status(&repo, &w.path).unwrap_err().to_string().contains("gone"));
        assert!(bring(&repo, &w.path).is_err());
        remove(&repo, &w.path, false, false).unwrap();
        assert!(list(&repo).unwrap().is_empty());
        // Branch kept: its commits aren't lost.
        assert!(branch_exists(&repo, "tergen/gone"));
        assert!(status(&repo, &w.path).unwrap_err().to_string().contains("no longer exists"));
    }

    #[test]
    fn remove_without_force_refuses_uncommitted_work() {
        let (_d, repo) = setup();
        let w = create(&repo, &default_parent(&repo, None), "keep").unwrap();
        fs::write(Path::new(&w.path).join("b.txt"), "work\n").unwrap();
        assert!(remove(&repo, &w.path, false, false).is_err());
        assert!(Path::new(&w.path).exists());
        remove(&repo, &w.path, true, true).unwrap();
        assert!(!Path::new(&w.path).exists());
        assert!(config_get(&repo, "branch.tergen/keep.tergenbase").is_none());
    }

    #[test]
    fn ignores_worktrees_tergen_did_not_make() {
        let (d, repo) = setup();
        let other = d.path().join("other");
        git(&repo.top, &["worktree", "add", "-q", "-b", "feature", other.to_str().unwrap()]);
        assert!(list(&repo).unwrap().is_empty());
    }

    #[test]
    fn detached_head_and_lost_base_config() {
        let (_d, repo) = setup();
        git(&repo.top, &["checkout", "-q", "--detach"]);
        let w = create(&repo, &default_parent(&repo, None), "detached").unwrap();
        assert_eq!(w.base_branch, None);
        assert!(w.base.is_some());
        fs::write(Path::new(&w.path).join("b.txt"), "x\n").unwrap();
        assert_eq!(status(&repo, &w.path).unwrap().files, vec!["b.txt"]);
        // Without any record of the base, it says so instead of guessing.
        git(&repo.top, &["config", "--unset", "branch.tergen/detached.tergenbase"]);
        assert!(status(&repo, &w.path).unwrap_err().to_string().contains("started"));
    }

    #[test]
    fn falls_back_to_the_base_branch() {
        let (_d, repo) = setup();
        let w = create(&repo, &default_parent(&repo, None), "fallback").unwrap();
        git(&repo.top, &["config", "--unset", "branch.tergen/fallback.tergenbase"]);
        fs::write(Path::new(&w.path).join("b.txt"), "y\n").unwrap();
        assert_eq!(status(&repo, &w.path).unwrap().files, vec!["b.txt"]);
    }
}
