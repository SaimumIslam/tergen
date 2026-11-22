//! Quick Open file list (features.md §5.3): built on first use with a
//! `.gitignore`-aware parallel walk, kept in memory, no persistent index.
//! Matching uses `nucleo` (the matcher from Helix).

use crate::watcher::{Batch, Changed, PathKind};
use nucleo_matcher::pattern::{CaseMatching, Normalization, Pattern};
use nucleo_matcher::{Config, Matcher, Utf32Str};
use serde::Serialize;
use std::collections::{BTreeMap, BTreeSet, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Stop listing beyond this many files (huge monorepos, home directories).
pub const MAX_FILES: usize = 500_000;

pub struct FileIndex {
    root: PathBuf,
    files: BTreeSet<String>,
    pub truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Match {
    pub path: String,
    pub score: u32,
    /// Char indices into `path` that matched, for highlighting.
    pub indices: Vec<u32>,
}

impl FileIndex {
    pub fn build(root: &Path, exclude: &[String]) -> Self {
        let mut idx = Self { root: root.to_path_buf(), files: BTreeSet::new(), truncated: false };
        idx.walk(root, exclude);
        idx
    }

    /// Add every listable file under `start` (the root or a folder in it).
    fn walk(&mut self, start: &Path, exclude: &[String]) {
        let root = self.root.clone();
        let files = Mutex::new(std::mem::take(&mut self.files));
        let truncated = std::sync::atomic::AtomicBool::new(self.truncated);
        let exclude: Vec<String> = exclude.to_vec();
        ignore::WalkBuilder::new(start)
            .hidden(false)
            .require_git(false)
            .follow_links(false)
            .filter_entry(move |e| {
                let name = e.file_name().to_string_lossy();
                name != ".git" && !(e.depth() > 0 && exclude.iter().any(|x| x == &*name))
            })
            .build_parallel()
            .run(|| {
                let files = &files;
                let truncated = &truncated;
                let root = &root;
                Box::new(move |entry| {
                    use ignore::WalkState;
                    let Ok(e) = entry else { return WalkState::Continue };
                    if !e.file_type().is_some_and(|t| t.is_file() || t.is_symlink()) {
                        return WalkState::Continue;
                    }
                    let Some(rel) = crate::workspace::relative(root, e.path()) else {
                        return WalkState::Continue;
                    };
                    let mut f = files.lock().unwrap();
                    if f.len() >= MAX_FILES {
                        truncated.store(true, std::sync::atomic::Ordering::Relaxed);
                        return WalkState::Quit;
                    }
                    f.insert(rel);
                    WalkState::Continue
                })
            });
        self.files = files.into_inner().unwrap();
        self.truncated = truncated.into_inner();
    }

    /// Follow a watcher batch. Returns false when the list can't be patched
    /// (ignore rules changed, events lost) and should be rebuilt instead.
    pub fn apply(&mut self, batch: &Batch, exclude: &[String]) -> bool {
        let ignore_file = |p: &str| {
            let name = p.rsplit('/').next().unwrap_or(p);
            name == ".gitignore" || name == ".ignore"
        };
        if batch.rescan
            || batch.changed.iter().any(|c| ignore_file(&c.path))
            || batch.removed.iter().any(|p| ignore_file(p))
        {
            return false;
        }
        for r in &batch.removed {
            self.remove(r);
        }
        // Which changed entries the ignore rules keep, one listing per folder.
        let mut by_parent: BTreeMap<&str, Vec<&Changed>> = BTreeMap::new();
        for c in &batch.changed {
            let parent = c.path.rfind('/').map_or("", |i| &c.path[..i]);
            by_parent.entry(parent).or_default().push(c);
        }
        for (parent, items) in by_parent {
            let Ok(dir) = crate::workspace::resolve(&self.root, parent) else { continue };
            let kept = kept_names(&dir);
            for c in items {
                let name = c.path.rsplit('/').next().unwrap_or(&c.path);
                if !kept.contains(name) {
                    self.remove(&c.path);
                    continue;
                }
                match c.kind {
                    PathKind::File => {
                        if self.files.len() < MAX_FILES {
                            self.files.insert(c.path.clone());
                        }
                    }
                    // A folder that appeared (mkdir, moved in) is listed in
                    // full; a known one gets events for its own files.
                    PathKind::Dir if !self.has_under(&c.path) => {
                        if let Ok(start) = crate::workspace::resolve(&self.root, &c.path) {
                            self.walk(&start, exclude);
                        }
                    }
                    PathKind::Dir => {}
                }
            }
        }
        true
    }

    fn has_under(&self, dir: &str) -> bool {
        let prefix = format!("{dir}/");
        self.files.range(prefix.clone()..).next().is_some_and(|f| f.starts_with(&prefix))
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn len(&self) -> usize {
        self.files.len()
    }

    pub fn is_empty(&self) -> bool {
        self.files.is_empty()
    }

    pub fn insert(&mut self, rel: &str) {
        self.files.insert(rel.to_string());
    }

    /// Remove a file, or everything under a folder.
    pub fn remove(&mut self, rel: &str) {
        let prefix = format!("{rel}/");
        self.files.retain(|f| f != rel && !f.starts_with(&prefix));
    }

    /// Best matches for `query`, highest score first. Empty query lists the
    /// first files alphabetically.
    pub fn search(&self, query: &str, limit: usize) -> Vec<Match> {
        let query = query.trim();
        if query.is_empty() {
            return self
                .files
                .iter()
                .take(limit)
                .map(|p| Match { path: p.clone(), score: 0, indices: vec![] })
                .collect();
        }
        let mut matcher = Matcher::new(Config::DEFAULT.match_paths());
        let pattern = Pattern::parse(query, CaseMatching::Smart, Normalization::Smart);
        let mut buf = Vec::new();
        let mut scored: Vec<(u32, &String)> = self
            .files
            .iter()
            .filter_map(|p| {
                let s = pattern.score(Utf32Str::new(p, &mut buf), &mut matcher)?;
                Some((s + filename_bonus(p, query), p))
            })
            .collect();
        // Highest score, then shorter path, then alphabetical.
        scored.sort_unstable_by(|a, b| {
            b.0.cmp(&a.0).then(a.1.len().cmp(&b.1.len())).then(a.1.cmp(b.1))
        });
        scored
            .into_iter()
            .take(limit)
            .map(|(score, p)| {
                let mut indices = Vec::new();
                pattern.indices(Utf32Str::new(p, &mut buf), &mut matcher, &mut indices);
                indices.sort_unstable();
                indices.dedup();
                Match { path: p.clone(), score, indices }
            })
            .collect()
    }
}

/// Names directly inside `dir` that the ignore rules keep (parents' rules apply).
fn kept_names(dir: &Path) -> HashSet<String> {
    ignore::WalkBuilder::new(dir)
        .max_depth(Some(1))
        .hidden(false)
        .require_git(false)
        .follow_links(false)
        .build()
        .flatten()
        .filter(|e| e.depth() == 1)
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .collect()
}

/// Prefer hits in the file name over hits spread across directories.
fn filename_bonus(path: &str, query: &str) -> u32 {
    let name = path.rsplit('/').next().unwrap_or(path).to_lowercase();
    let q = query.to_lowercase();
    if name == q {
        200
    } else if name.starts_with(&q) {
        100
    } else if name.contains(&q) {
        50
    } else {
        0
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let r = dir.path();
        for f in [
            "src/api/user.ts",
            "src/api/users.ts",
            "src/db/users.ts",
            "server/src/routes/user.ts",
            "README.md",
            ".github/workflows/ci.yml",
            "node_modules/x/index.js",
            "dist/bundle.js",
            "debug.log",
        ] {
            let p = r.join(f);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, "").unwrap();
        }
        std::fs::create_dir_all(r.join(".git")).unwrap();
        std::fs::write(r.join(".git/HEAD"), "").unwrap();
        std::fs::write(r.join(".gitignore"), "*.log\n").unwrap();
        dir
    }

    #[test]
    fn respects_gitignore_and_excludes() {
        let dir = project();
        let idx = FileIndex::build(dir.path(), &["node_modules".into(), "dist".into()]);
        let all: Vec<_> = idx.search("", 100).into_iter().map(|m| m.path).collect();
        assert!(all.contains(&".github/workflows/ci.yml".to_string()));
        assert!(!all.iter().any(|p| p.starts_with("node_modules") || p.starts_with("dist")));
        assert!(!all.iter().any(|p| p.starts_with(".git/")));
        assert!(!all.contains(&"debug.log".to_string()));
    }

    #[test]
    fn ranks_filename_matches_first() {
        let dir = project();
        let idx = FileIndex::build(dir.path(), &[]);
        let res = idx.search("user.ts", 10);
        assert!(res[0].path.ends_with("/user.ts"), "{:?}", res);
        assert!(!res[0].indices.is_empty());
        assert!(idx.search("zzzz", 10).is_empty());
    }

    #[test]
    fn applies_watcher_batches() {
        let dir = project();
        let r = dir.path();
        let mut idx = FileIndex::build(r, &[]);
        std::fs::write(r.join("src/api/new.ts"), "").unwrap();
        std::fs::write(r.join("trace.log"), "").unwrap();
        std::fs::create_dir_all(r.join("lib/deep")).unwrap();
        std::fs::write(r.join("lib/deep/x.rs"), "").unwrap();
        std::fs::remove_file(r.join("src/db/users.ts")).unwrap();
        let batch = Batch {
            changed: vec![
                Changed { path: "lib".into(), kind: PathKind::Dir },
                Changed { path: "src/api/new.ts".into(), kind: PathKind::File },
                Changed { path: "trace.log".into(), kind: PathKind::File },
            ],
            removed: vec!["src/db/users.ts".into()],
            ..Default::default()
        };
        assert!(idx.apply(&batch, &[]));
        let all: Vec<_> = idx.search("", 100).into_iter().map(|m| m.path).collect();
        assert!(all.contains(&"src/api/new.ts".to_string()));
        assert!(all.contains(&"lib/deep/x.rs".to_string()));
        assert!(!all.contains(&"trace.log".to_string()), "gitignored");
        assert!(!all.contains(&"src/db/users.ts".to_string()));

        let ignore_change = Batch {
            changed: vec![Changed { path: ".gitignore".into(), kind: PathKind::File }],
            ..Default::default()
        };
        assert!(!idx.apply(&ignore_change, &[]));
    }

    #[test]
    fn insert_and_remove_folder() {
        let dir = project();
        let mut idx = FileIndex::build(dir.path(), &[]);
        let before = idx.len();
        idx.insert("new/file.rs");
        assert_eq!(idx.len(), before + 1);
        idx.remove("src");
        assert!(idx.search("", 100).iter().all(|m| !m.path.starts_with("src/")));
    }
}
