//! Live file sync (features.md §6): watch the project, collapse bursts of
//! events into one batch, drop excluded folders and tergen's own saves, and
//! report what changed as project-relative paths.
//!
//! Event kinds from the OS are unreliable across platforms (renames arrive as
//! create/remove pairs, editors save via temp files, ...), so a batch only
//! says *which* paths were touched; each path is then checked on disk to see
//! whether it still exists.

use crate::workspace::relative;
use notify::{EventKind, RecursiveMode, Watcher};
use serde::Serialize;
use std::collections::{BTreeSet, HashMap, HashSet};
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::{mpsc, Arc, Mutex, Weak};
use std::time::{Duration, Instant};

/// Quiet time that ends a burst.
pub const DEBOUNCE: Duration = Duration::from_millis(100);
/// Upper bound on how long a continuous burst delays the first update.
pub const MAX_DELAY: Duration = Duration::from_millis(500);
/// How long a save by tergen is remembered for echo suppression.
const SELF_WRITE_TTL: Duration = Duration::from_secs(10);

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum PathKind {
    File,
    Dir,
}

#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Changed {
    pub path: String,
    pub kind: PathKind,
}

/// One debounced update. Paths are project-relative with `/`.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Batch {
    /// Created or modified, and present on disk now.
    pub changed: Vec<Changed>,
    /// Gone from disk (deleted, or renamed away).
    pub removed: Vec<String>,
    /// Events were lost (OS queue overflow): everything should be re-read.
    pub rescan: bool,
    /// The repository's index, HEAD or refs changed (e.g. `git add` in a
    /// terminal): git status should be read again.
    pub git: bool,
}

impl Batch {
    pub fn is_empty(&self) -> bool {
        self.changed.is_empty() && self.removed.is_empty() && !self.rescan && !self.git
    }
}

/// Files inside `.git` whose changes alter `git status`. Lock files are
/// skipped: git renames `index.lock` over `index`, which reports `index`.
pub fn is_git_state(rel: &str) -> bool {
    matches!(rel, ".git/index" | ".git/HEAD" | ".git/packed-refs") || rel.starts_with(".git/refs/")
}

/// True when any component of `rel` is `.git` or one of the excluded names.
pub fn is_excluded(rel: &str, exclude: &[String]) -> bool {
    rel.split('/').any(|part| part == ".git" || exclude.iter().any(|x| x == part))
}

// ---------- self-save suppression ----------

fn hash_bytes(bytes: &[u8]) -> u64 {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    bytes.hash(&mut h);
    h.finish()
}

/// Files tergen itself just wrote. An event for such a file is dropped while
/// the file still holds exactly what tergen wrote, so an agent writing right
/// after a save is never missed.
#[derive(Default)]
pub struct SelfWrites {
    map: Mutex<HashMap<PathBuf, (u64, u64, Instant)>>,
}

impl SelfWrites {
    pub fn new() -> Self {
        Self::default()
    }

    /// Call before writing `bytes` to `path`.
    pub fn record(&self, path: &Path, bytes: &[u8]) {
        let mut map = self.map.lock().unwrap();
        let now = Instant::now();
        map.retain(|_, (_, _, at)| now.duration_since(*at) < SELF_WRITE_TTL);
        map.insert(path.to_path_buf(), (bytes.len() as u64, hash_bytes(bytes), now));
    }

    /// The file at `path` is unchanged since tergen wrote it.
    pub fn is_own(&self, path: &Path) -> bool {
        let entry = {
            let map = self.map.lock().unwrap();
            match map.get(path) {
                Some(&(len, hash, at)) if at.elapsed() < SELF_WRITE_TTL => (len, hash),
                _ => return false,
            }
        };
        let Ok(meta) = std::fs::metadata(path) else { return false };
        if meta.len() != entry.0 {
            return false;
        }
        std::fs::read(path).is_ok_and(|b| hash_bytes(&b) == entry.1)
    }
}

// ---------- batching ----------

/// Turn raw event paths into a batch by checking each one on disk.
pub fn collect(
    root: &Path,
    paths: impl IntoIterator<Item = PathBuf>,
    exclude: &[String],
    own: &SelfWrites,
) -> Batch {
    let mut changed = BTreeSet::new();
    let mut removed = BTreeSet::new();
    for p in paths {
        let Some(rel) = relative(root, &p) else { continue };
        if rel.is_empty() || is_excluded(&rel, exclude) {
            continue;
        }
        match std::fs::symlink_metadata(&p) {
            Ok(m) if m.is_dir() => {
                changed.insert(Changed { path: rel, kind: PathKind::Dir });
            }
            Ok(_) => {
                if !own.is_own(&p) {
                    changed.insert(Changed { path: rel, kind: PathKind::File });
                }
            }
            Err(_) => {
                removed.insert(rel);
            }
        }
    }
    // A removed folder covers everything below it.
    let removed: Vec<String> = removed.into_iter().collect();
    let removed: Vec<String> = removed
        .iter()
        .filter(|r| !removed.iter().any(|o| o != *r && r.starts_with(&format!("{o}/"))))
        .cloned()
        .collect();
    Batch { changed: changed.into_iter().collect(), removed, rescan: false, git: false }
}

// ---------- the watcher ----------

enum Msg {
    Paths(Vec<PathBuf>),
    Rescan,
}

/// Watches one project until dropped.
pub struct ProjectWatcher {
    _watcher: Arc<Mutex<notify::RecommendedWatcher>>,
}

pub type ExcludeFn = Arc<dyn Fn() -> Vec<String> + Send + Sync>;

/// inotify (Linux) has no recursive mode and a per-user watch limit, so
/// folders are watched one by one, skipping excluded ones. Other platforms
/// watch the whole tree with one native recursive watch.
const PER_DIR: bool = cfg!(target_os = "linux");

impl ProjectWatcher {
    /// Start watching `root`. `on_batch` runs on the watcher thread.
    pub fn start(
        root: PathBuf,
        exclude: ExcludeFn,
        own: Arc<SelfWrites>,
        on_batch: impl Fn(Batch) + Send + 'static,
    ) -> notify::Result<Self> {
        let (tx, rx) = mpsc::channel::<Msg>();
        let watcher = notify::recommended_watcher(move |res: notify::Result<notify::Event>| {
            let msg = match res {
                Ok(ev) if ev.need_rescan() => Msg::Rescan,
                // Reads (ours included) must not count as changes.
                Ok(ev) if matches!(ev.kind, EventKind::Access(_)) => return,
                Ok(ev) => Msg::Paths(ev.paths),
                Err(e) => {
                    log::warn!("file watcher: {e}");
                    Msg::Rescan
                }
            };
            let _ = tx.send(msg);
        })?;
        let watcher = Arc::new(Mutex::new(watcher));
        if !PER_DIR {
            watcher.lock().unwrap().watch(&root, RecursiveMode::Recursive)?;
        }
        let weak = Arc::downgrade(&watcher);
        std::thread::Builder::new()
            .name("project-watch".into())
            .spawn(move || run(root, rx, weak, exclude, own, on_batch))
            .map_err(notify::Error::io)?;
        Ok(Self { _watcher: watcher })
    }
}

fn run(
    root: PathBuf,
    rx: mpsc::Receiver<Msg>,
    watcher: Weak<Mutex<notify::RecommendedWatcher>>,
    exclude: ExcludeFn,
    own: Arc<SelfWrites>,
    on_batch: impl Fn(Batch),
) {
    let mut ex = exclude();
    if PER_DIR {
        let started = Instant::now();
        let n = add_dir_watches(&watcher, &root, &root, &ex);
        watch_git_dir(&watcher, &root);
        log::info!("file watcher: {n} folders in {:?}", started.elapsed());
    }
    // The channel closes when the watcher is dropped (project closed).
    while let Ok(first) = rx.recv() {
        let started = Instant::now();
        let mut paths = HashSet::new();
        let mut rescan = false;
        let mut git = false;
        let mut take = |msg: Msg, ex: &[String]| match msg {
            Msg::Rescan => rescan = true,
            Msg::Paths(ps) => {
                for p in ps {
                    let rel = relative(&root, &p);
                    if rel.as_deref().is_some_and(is_git_state) {
                        git = true;
                        continue;
                    }
                    let skip = rel.is_none_or(|r| is_excluded(&r, ex));
                    if !skip {
                        paths.insert(p);
                    }
                }
            }
        };
        ex = exclude();
        take(first, &ex);
        loop {
            let left = MAX_DELAY.saturating_sub(started.elapsed());
            if left.is_zero() {
                break;
            }
            match rx.recv_timeout(DEBOUNCE.min(left)) {
                Ok(msg) => take(msg, &ex),
                Err(mpsc::RecvTimeoutError::Timeout) => break,
                Err(mpsc::RecvTimeoutError::Disconnected) => return,
            }
        }
        if paths.is_empty() && !rescan && !git {
            continue; // only excluded folders were touched
        }
        if PER_DIR {
            for p in &paths {
                if p.is_dir() && !p.is_symlink() {
                    add_dir_watches(&watcher, &root, p, &ex);
                }
            }
        }
        let mut batch = collect(&root, paths, &ex, &own);
        batch.rescan = rescan;
        batch.git = git;
        if !batch.is_empty() {
            on_batch(batch);
        }
    }
}

/// Linux: `.git` is excluded from the folder walk; watch just the files that
/// matter for status (the folder itself for `index`/`HEAD`, and branch refs).
fn watch_git_dir(watcher: &Weak<Mutex<notify::RecommendedWatcher>>, root: &Path) {
    let Some(w) = watcher.upgrade() else { return };
    let mut w = w.lock().unwrap();
    for d in [root.join(".git"), root.join(".git/refs/heads")] {
        if d.is_dir() {
            if let Err(e) = w.watch(&d, RecursiveMode::NonRecursive) {
                log::warn!("file watcher: cannot watch {}: {e}", d.display());
            }
        }
    }
}

/// Watch `dir` and every folder below it that isn't excluded (Linux only).
/// Returns the number of folders watched.
fn add_dir_watches(
    watcher: &Weak<Mutex<notify::RecommendedWatcher>>,
    root: &Path,
    dir: &Path,
    exclude: &[String],
) -> usize {
    let Some(w) = watcher.upgrade() else { return 0 };
    let mut w = w.lock().unwrap();
    let mut count = 0;
    let mut stack = vec![dir.to_path_buf()];
    let mut warned = false;
    while let Some(d) = stack.pop() {
        match w.watch(&d, RecursiveMode::NonRecursive) {
            Ok(()) => count += 1,
            Err(e) => {
                if !warned {
                    log::warn!("file watcher: cannot watch {}: {e}", d.display());
                    warned = true;
                }
                // Most likely the inotify limit: more folders won't work either.
                if matches!(e.kind, notify::ErrorKind::MaxFilesWatch) {
                    break;
                }
                continue;
            }
        }
        let Ok(entries) = std::fs::read_dir(&d) else { continue };
        for e in entries.flatten() {
            if !e.file_type().is_ok_and(|t| t.is_dir()) {
                continue; // symlinked folders are not followed
            }
            let p = e.path();
            if relative(root, &p).is_some_and(|r| !is_excluded(&r, exclude)) {
                stack.push(p);
            }
        }
    }
    count
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn git_state_files() {
        assert!(is_git_state(".git/index"));
        assert!(is_git_state(".git/HEAD"));
        assert!(is_git_state(".git/refs/heads/main"));
        assert!(!is_git_state(".git/index.lock"));
        assert!(!is_git_state(".git/objects/ab/cdef"));
        assert!(!is_git_state("src/.git/index"));
    }

    #[test]
    fn excludes_by_component() {
        let ex = vec!["node_modules".to_string(), "dist".to_string()];
        assert!(is_excluded("node_modules", &ex));
        assert!(is_excluded("web/node_modules/x/index.js", &ex));
        assert!(is_excluded(".git/HEAD", &ex));
        assert!(!is_excluded("src/distance.ts", &ex));
        assert!(!is_excluded("src/main.rs", &ex));
    }

    #[test]
    fn collect_classifies_and_filters() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        std::fs::create_dir_all(root.join("src/new")).unwrap();
        std::fs::write(root.join("src/a.ts"), "a").unwrap();
        std::fs::write(root.join("src/mine.ts"), "saved").unwrap();
        let own = SelfWrites::new();
        own.record(&root.join("src/mine.ts"), b"saved");
        let paths = vec![
            root.join("src/a.ts"),
            root.join("src/new"),
            root.join("src/mine.ts"),
            root.join("gone"),
            root.join("gone/child.ts"),
            root.join("node_modules/x.js"),
            root.join(".git/index"),
            root.to_path_buf(),
            PathBuf::from("/elsewhere/file"),
        ];
        let b = collect(root, paths, &["node_modules".into()], &own);
        assert_eq!(
            b.changed,
            vec![
                Changed { path: "src/a.ts".into(), kind: PathKind::File },
                Changed { path: "src/new".into(), kind: PathKind::Dir },
            ]
        );
        assert_eq!(b.removed, vec!["gone".to_string()]);
    }

    #[test]
    fn own_write_stops_matching_after_external_change() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("f.txt");
        std::fs::write(&p, "mine").unwrap();
        let own = SelfWrites::new();
        own.record(&p, b"mine");
        assert!(own.is_own(&p));
        std::fs::write(&p, "agent").unwrap();
        assert!(!own.is_own(&p));
        assert!(!own.is_own(&dir.path().join("other")));
    }

    #[test]
    fn watches_and_debounces_live_changes() {
        let dir = tempfile::tempdir().unwrap();
        // macOS reports canonical paths (/private/var/...).
        let root = std::fs::canonicalize(dir.path()).unwrap();
        std::fs::create_dir_all(root.join("src")).unwrap();
        std::fs::create_dir_all(root.join("node_modules")).unwrap();
        let (tx, rx) = mpsc::channel();
        let _w = ProjectWatcher::start(
            root.clone(),
            Arc::new(|| vec!["node_modules".to_string()]),
            Arc::new(SelfWrites::new()),
            move |b| {
                let _ = tx.send(b);
            },
        )
        .unwrap();
        // Give the backend a moment to start (FSEvents latency, Linux walk).
        std::thread::sleep(Duration::from_millis(300));
        while rx.try_recv().is_ok() {}
        for i in 0..20 {
            std::fs::write(root.join(format!("src/f{i}.ts")), "x").unwrap();
        }
        std::fs::write(root.join("node_modules/pkg.js"), "x").unwrap();

        let deadline = Instant::now() + Duration::from_secs(5);
        let mut seen = BTreeSet::new();
        while seen.len() < 20 && Instant::now() < deadline {
            if let Ok(b) = rx.recv_timeout(Duration::from_millis(200)) {
                for c in b.changed {
                    assert!(!c.path.starts_with("node_modules"), "{c:?}");
                    if c.kind == PathKind::File {
                        seen.insert(c.path);
                    }
                }
            }
        }
        assert_eq!(seen.len(), 20, "{seen:?}");

        std::fs::remove_file(root.join("src/f0.ts")).unwrap();
        let deadline = Instant::now() + Duration::from_secs(5);
        let mut removed = false;
        while !removed && Instant::now() < deadline {
            if let Ok(b) = rx.recv_timeout(Duration::from_millis(200)) {
                removed = b.removed.contains(&"src/f0.ts".to_string());
            }
        }
        assert!(removed);
    }
}
