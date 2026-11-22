//! Discard undo stack (features.md §8.4): every discarded patch or trashed
//! untracked file is kept, per project, last 50, across restarts. Stored in
//! app data, never in the project.
//!
//! Layout: `<dir>/<project key>/stack.json` lists entries oldest first; each
//! entry's bytes (a patch, or an untracked file's contents) sit next to it in
//! `<id>.bin`.

use crate::project_state::project_key;
use crate::settings::write_atomic;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub const MAX_ENTRIES: usize = 50;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum DiscardKind {
    /// A patch to re-apply (one hunk or a whole tracked file).
    Patch,
    /// An untracked file moved to the trash; its contents are kept.
    Untracked,
    /// An untracked file too large to keep a copy of; it's only in the trash.
    TrashOnly,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Discard {
    pub id: String,
    /// Unix ms.
    pub at: u64,
    /// Project-relative path.
    pub path: String,
    pub kind: DiscardKind,
    /// The patch also applies to the index (discarded from the staged view).
    #[serde(default)]
    pub index: bool,
    /// Human label, e.g. "lines 20–28" or "whole file".
    pub what: String,
}

pub struct DiscardStore {
    dir: PathBuf,
    lock: Mutex<()>,
}

impl DiscardStore {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir, lock: Mutex::new(()) }
    }

    fn project_dir(&self, root: &Path) -> PathBuf {
        self.dir.join(project_key(root))
    }

    fn read(&self, root: &Path) -> Vec<Discard> {
        std::fs::read(self.project_dir(root).join("stack.json"))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    }

    fn write(&self, root: &Path, list: &[Discard]) -> std::io::Result<()> {
        let bytes = serde_json::to_vec(list).map_err(std::io::Error::other)?;
        write_atomic(&self.project_dir(root).join("stack.json"), &bytes)
    }

    fn data_file(&self, root: &Path, id: &str) -> PathBuf {
        self.project_dir(root).join(format!("{id}.bin"))
    }

    /// Entries, newest last.
    pub fn list(&self, root: &Path) -> Vec<Discard> {
        let _g = self.lock.lock().unwrap();
        self.read(root)
    }

    /// Remember a discard. Drops the oldest beyond `MAX_ENTRIES`.
    pub fn push(&self, root: &Path, entry: Discard, bytes: &[u8]) -> std::io::Result<()> {
        let _g = self.lock.lock().unwrap();
        let dir = self.project_dir(root);
        std::fs::create_dir_all(&dir)?;
        write_atomic(&self.data_file(root, &entry.id), bytes)?;
        let mut list = self.read(root);
        list.push(entry);
        while list.len() > MAX_ENTRIES {
            let old = list.remove(0);
            let _ = std::fs::remove_file(self.data_file(root, &old.id));
        }
        self.write(root, &list)
    }

    /// The bytes kept for an entry.
    pub fn data(&self, root: &Path, id: &str) -> std::io::Result<Vec<u8>> {
        std::fs::read(self.data_file(root, id))
    }

    pub fn get(&self, root: &Path, id: &str) -> Option<Discard> {
        self.list(root).into_iter().find(|d| d.id == id)
    }

    pub fn remove(&self, root: &Path, id: &str) -> std::io::Result<()> {
        let _g = self.lock.lock().unwrap();
        let mut list = self.read(root);
        list.retain(|d| d.id != id);
        let _ = std::fs::remove_file(self.data_file(root, id));
        self.write(root, &list)
    }
}

/// A new, unique, time-ordered id.
pub fn new_id(now_ms: u64) -> String {
    use std::sync::atomic::{AtomicU32, Ordering};
    static SEQ: AtomicU32 = AtomicU32::new(0);
    format!("{now_ms:013}-{:04}", SEQ.fetch_add(1, Ordering::Relaxed) % 10_000)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(id: &str) -> Discard {
        Discard {
            id: id.into(),
            at: 1,
            path: "a.txt".into(),
            kind: DiscardKind::Patch,
            index: false,
            what: "whole file".into(),
        }
    }

    #[test]
    fn keeps_last_fifty_with_data() {
        let tmp = tempfile::tempdir().unwrap();
        let store = DiscardStore::new(tmp.path().join("discards"));
        let root = Path::new("/code/p");
        for i in 0..55 {
            store.push(root, entry(&format!("{i:03}")), format!("patch {i}").as_bytes()).unwrap();
        }
        let list = store.list(root);
        assert_eq!(list.len(), MAX_ENTRIES);
        assert_eq!(list[0].id, "005");
        assert_eq!(store.data(root, "054").unwrap(), b"patch 54");
        assert!(store.data(root, "000").is_err(), "old data is removed");
        store.remove(root, "054").unwrap();
        assert_eq!(store.list(root).last().unwrap().id, "053");
        assert!(store.list(Path::new("/code/other")).is_empty());
    }

    #[test]
    fn ids_sort_by_time() {
        let a = new_id(5);
        let b = new_id(40);
        assert!(a < b);
    }
}
