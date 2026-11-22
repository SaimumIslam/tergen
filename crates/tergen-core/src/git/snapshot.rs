//! Session baselines (features.md §8.2): "what changed since this session
//! started", even with uncommitted work already present.
//!
//! A snapshot is a git tree of the work tree (tracked and untracked,
//! non-ignored files) written through a temporary index file, so the real
//! index, stash, refs and branches are never touched. Comparing two trees is
//! then a plain `git diff <tree> <tree>`.
//!
//! Projects without git use [`FileSnapshot`]: file sizes and modification
//! times, compared on refresh (a list, no diffs).

use super::*;
use std::collections::HashMap;
use std::time::UNIX_EPOCH;

impl Repo {
    /// Run git with `GIT_INDEX_FILE` pointing at a private index.
    fn run_with_index(&self, index: &Path, args: &[&str]) -> Result<Vec<u8>> {
        let out = self.git.command(&self.top).env("GIT_INDEX_FILE", index).args(args).output()?;
        if out.status.success() {
            Ok(out.stdout)
        } else {
            Err(GitError::Failed(failure_message(args, &out.stderr, out.status.code())))
        }
    }

    fn real_index(&self) -> Option<PathBuf> {
        let out = self.run(&["rev-parse", "--git-path", "index"]).ok()?;
        let p = PathBuf::from(String::from_utf8_lossy(&out).trim());
        Some(if p.is_absolute() { p } else { self.top.join(p) })
    }

    /// Write a tree of the current work tree and return its id. `index` is a
    /// private index file, reused between calls so unchanged files are not
    /// hashed again; callers must not use the same file concurrently.
    pub fn snapshot(&self, index: &Path) -> Result<String> {
        if let Some(dir) = index.parent() {
            std::fs::create_dir_all(dir)?;
        }
        // A crash mid-snapshot leaves git's lock file behind.
        let mut lock = index.as_os_str().to_owned();
        lock.push(".lock");
        let _ = std::fs::remove_file(PathBuf::from(lock));
        if !index.exists() {
            // Start from the real index: its stat cache makes the first
            // `add` cheap. Copying never modifies the original.
            if let Some(real) = self.real_index().filter(|p| p.is_file()) {
                std::fs::copy(real, index)?;
            }
        }
        let mut args = vec!["add", "-A", "--ignore-errors", "--"];
        let prefix = self.prefix.clone();
        if !prefix.is_empty() {
            args.push(&prefix);
        }
        // `--ignore-errors` still exits non-zero after skipping unreadable
        // files; the tree is written either way.
        if let Err(e) = self.run_with_index(index, &args) {
            log::warn!("snapshot: {e}");
        }
        let out = self.run_with_index(index, &["write-tree"])?;
        Ok(String::from_utf8_lossy(&out).trim().to_string())
    }

    /// Tree of the last commit (the empty tree before the first one).
    pub fn head_tree(&self) -> Result<String> {
        match self.run(&["rev-parse", "--verify", "-q", "HEAD^{tree}"]) {
            Ok(out) => Ok(String::from_utf8_lossy(&out).trim().to_string()),
            Err(_) => {
                let out = self.run_in(&["mktree"], b"")?;
                Ok(String::from_utf8_lossy(&out).trim().to_string())
            }
        }
    }

    fn tree_pathspec(&self) -> Vec<String> {
        let mut v = vec!["--".to_string()];
        if !self.prefix.is_empty() {
            v.push(self.prefix.clone());
        }
        v
    }

    /// Changed files between two trees, limited to the project folder.
    pub fn changes_between(&self, base: &str, now: &str) -> Result<Vec<Change>> {
        let spec = self.tree_pathspec();
        let mut args = vec!["diff-tree", "-r", "-z", "-M", "--name-status", base, now];
        args.extend(spec.iter().map(String::as_str));
        let names = self.run(&args)?;
        let mut args = vec!["diff-tree", "-r", "-z", "-M", "--numstat", base, now];
        args.extend(spec.iter().map(String::as_str));
        let counts = parse_numstat(&self.run(&args)?);

        let mut out = Vec::new();
        let mut fields = names.split(|b| *b == 0).filter(|f| !f.is_empty());
        while let Some(st) = fields.next() {
            let status = st.first().map_or('M', |b| *b as char);
            let (orig, path) = if matches!(status, 'R' | 'C') {
                let o = fields.next().map(|p| String::from_utf8_lossy(p).into_owned());
                (o, fields.next().map(|p| String::from_utf8_lossy(p).into_owned()))
            } else {
                (None, fields.next().map(|p| String::from_utf8_lossy(p).into_owned()))
            };
            let Some(path) = path else { break };
            let Some(rel) = self.from_repo(&path) else { continue };
            let (added, removed, binary) =
                counts.get(&path).cloned().unwrap_or((None, None, false));
            out.push(Change {
                path: rel,
                orig_path: orig.map(|o| self.from_repo(&o).unwrap_or(o)),
                status,
                added,
                removed,
                binary,
            });
        }
        Ok(out)
    }

    fn tree_diff_paths(&self, base: &str, now: &str, path: &str) -> Result<Vec<String>> {
        let rp = self.to_repo(path);
        let orig = self
            .changes_between(base, now)?
            .into_iter()
            .find(|c| c.path == path)
            .and_then(|c| c.orig_path)
            .map(|o| self.to_repo(&o));
        Ok(std::iter::once(rp).chain(orig).collect())
    }

    fn raw_tree_diff(&self, base: &str, now: &str, path: &str, extra: &[&str]) -> Result<Vec<u8>> {
        let paths = self.tree_diff_paths(base, now, path)?;
        let mut args: Vec<&str> = DIFF_FLAGS.to_vec();
        args.push("-M");
        args.extend(extra);
        args.extend([base, now, "--"]);
        args.extend(paths.iter().map(String::as_str));
        self.run(&args)
    }

    /// One file's diff between two trees (e.g. session baseline → now).
    pub fn diff_between(&self, base: &str, now: &str, path: &str) -> Result<FileDiff> {
        let d = FileDiff { path: path.to_string(), ..Default::default() };
        let out = self.raw_tree_diff(base, now, path, &["-U3"])?;
        let rp = self.to_repo(path);
        self.build_diff(d, &out, |d| {
            let old = d.old_path.as_deref().map(|p| self.to_repo(p)).unwrap_or_else(|| rp.clone());
            (self.blob_size(&format!("{base}:{old}")), self.blob_size(&format!("{now}:{rp}")))
        })
    }

    /// What reverting one hunk of `base → now` would remove from the work
    /// tree (index untouched); apply with [`Repo::apply_discard`]. `now` must
    /// be a fresh snapshot, so the patch applies.
    pub fn prepare_hunk_revert(
        &self,
        base: &str,
        now: &str,
        path: &str,
        id: &str,
    ) -> Result<Discarded> {
        let out = self.raw_tree_diff(base, now, path, &["-U3"])?;
        let file = pick_file(split_files(&out), &self.to_repo(path)).ok_or(GitError::Stale)?;
        let hunk = file.hunks.iter().find(|h| h.id() == id).cloned().ok_or(GitError::Stale)?;
        let h = to_hunk(&hunk);
        let first = h.new_start.max(1);
        Ok(Discarded {
            patch: hunk_patch(&file, &hunk),
            index: false,
            lines: Some((first, first + h.new_lines.saturating_sub(1))),
        })
    }

    /// What reverting a whole file to its baseline content would remove.
    pub fn prepare_file_revert(&self, base: &str, now: &str, path: &str) -> Result<Discarded> {
        let patch = self.raw_tree_diff(base, now, path, &["--binary", "--full-index"])?;
        if patch.is_empty() {
            return Err(GitError::Invalid("Nothing to revert in this file.".into()));
        }
        Ok(Discarded { patch, index: false, lines: None })
    }

    /// Number of files and bytes in a tree under the project folder.
    pub fn tree_size(&self, tree: &str) -> Result<(u64, u64)> {
        let mut args = vec!["ls-tree", "-r", "-z", "-l", tree];
        let spec = self.tree_pathspec();
        args.extend(spec.iter().map(String::as_str));
        let out = self.run(&args)?;
        let (mut files, mut bytes) = (0u64, 0u64);
        for rec in out.split(|b| *b == 0).filter(|r| !r.is_empty()) {
            // "<mode> <type> <oid> <size>\t<path>"
            let s = String::from_utf8_lossy(rec);
            let meta = s.split('\t').next().unwrap_or("");
            files += 1;
            bytes += meta.split_whitespace().nth(3).and_then(|n| n.parse().ok()).unwrap_or(0);
        }
        Ok((files, bytes))
    }
}

// ---------- projects without git ----------

/// Size and modification time of every (non-ignored) file in a project.
#[derive(Debug, Clone, Default)]
pub struct FileSnapshot {
    files: HashMap<String, (u64, u128)>,
    pub bytes: u64,
    /// Stopped at the file limit; later files aren't tracked.
    pub truncated: bool,
}

pub const SNAPSHOT_FILE_LIMIT: usize = 50_000;

impl FileSnapshot {
    /// Walk `root`, honouring `.gitignore`/`.ignore` files and skipping
    /// folders named in `exclude` (e.g. `node_modules`).
    pub fn take(root: &Path, exclude: &[String]) -> FileSnapshot {
        let mut snap = FileSnapshot::default();
        let exclude: Vec<String> = exclude.to_vec();
        let walker = ignore::WalkBuilder::new(root)
            .hidden(false)
            .require_git(false)
            .filter_entry(move |e| {
                let name = e.file_name().to_string_lossy();
                name != ".git" && !exclude.iter().any(|x| x == name.as_ref())
            })
            .build();
        for entry in walker.flatten() {
            if !entry.file_type().is_some_and(|t| t.is_file()) {
                continue;
            }
            if snap.files.len() >= SNAPSHOT_FILE_LIMIT {
                snap.truncated = true;
                break;
            }
            let Some(rel) = crate::workspace::relative(root, entry.path()) else { continue };
            let Ok(meta) = entry.metadata() else { continue };
            let mtime = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_nanos());
            snap.bytes += meta.len();
            snap.files.insert(rel, (meta.len(), mtime));
        }
        snap
    }

    pub fn len(&self) -> usize {
        self.files.len()
    }

    pub fn is_empty(&self) -> bool {
        self.files.is_empty()
    }

    /// Added (`A`), modified (`M`) and deleted (`D`) files since `self`.
    pub fn changes(&self, now: &FileSnapshot) -> Vec<Change> {
        let mut out: Vec<Change> = Vec::new();
        for (path, meta) in &now.files {
            match self.files.get(path) {
                None => out.push(change(path.clone(), None, 'A')),
                Some(old) if old != meta => out.push(change(path.clone(), None, 'M')),
                _ => {}
            }
        }
        for path in self.files.keys() {
            if !now.files.contains_key(path) && !(self.truncated || now.truncated) {
                out.push(change(path.clone(), None, 'D'));
            }
        }
        out.sort_by(|a, b| crate::workspace::natural_cmp(&a.path, &b.path));
        out
    }
}
