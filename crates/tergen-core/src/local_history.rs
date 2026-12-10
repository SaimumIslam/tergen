//! Local history (editor-plan.md feature 11): a copy of a file on every save,
//! on every outside write the watcher sees (agents, formatters, git) and when
//! it is opened, kept for a few days. Undo for changes git hasn't seen yet.
//! Stored in app data, never in the project.
//!
//! Layout: `<dir>/<project key>/<path key>/index.json` lists the snapshots
//! oldest first; each snapshot's text is `<id>.txt` next to it.

use crate::project_state::{fnv1a, project_key};
use crate::settings::write_atomic;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Files larger than this aren't kept.
pub const MAX_BYTES: u64 = 1024 * 1024;
/// Snapshots kept per file, newest first.
pub const MAX_PER_FILE: usize = 100;
const DAY_MS: u64 = 24 * 60 * 60 * 1000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Source {
    /// Saved from the editor.
    Save,
    /// Written by something else (an agent, a formatter, git).
    External,
    /// The text as it was when the file was opened.
    Open,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub id: String,
    /// Unix ms.
    pub at: u64,
    pub source: Source,
    pub size: u64,
    /// FNV-1a of the text, to skip copies equal to the newest one.
    pub hash: u64,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct Index {
    path: String,
    entries: Vec<Entry>,
}

pub struct LocalHistory {
    dir: PathBuf,
    lock: Mutex<()>,
}

/// Text worth keeping: small enough and not binary.
pub fn keepable(bytes: &[u8]) -> Option<&str> {
    if bytes.len() as u64 > MAX_BYTES || bytes.contains(&0) {
        return None;
    }
    std::str::from_utf8(bytes).ok()
}

impl LocalHistory {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir, lock: Mutex::new(()) }
    }

    fn file_dir(&self, root: &Path, path: &str) -> PathBuf {
        self.dir.join(project_key(root)).join(format!("{:016x}", fnv1a(path.as_bytes())))
    }

    fn read_index(dir: &Path) -> Index {
        std::fs::read(dir.join("index.json"))
            .ok()
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    }

    fn write_index(dir: &Path, index: &Index) -> std::io::Result<()> {
        let bytes = serde_json::to_vec(index).map_err(std::io::Error::other)?;
        write_atomic(&dir.join("index.json"), &bytes)
    }

    /// Keep `text` as the newest copy of `path`. Returns false when it equals
    /// the newest copy already kept.
    pub fn record(
        &self,
        root: &Path,
        path: &str,
        text: &str,
        source: Source,
        now: u64,
        keep_days: u32,
    ) -> std::io::Result<bool> {
        if text.len() as u64 > MAX_BYTES {
            return Ok(false);
        }
        // Same text whatever its line endings or BOM: the editor uses LF.
        let text = text.strip_prefix('\u{feff}').unwrap_or(text);
        let owned;
        let text = if text.contains('\r') {
            owned = text.replace("\r\n", "\n");
            owned.as_str()
        } else {
            text
        };
        let _g = self.lock.lock().unwrap();
        let dir = self.file_dir(root, path);
        let mut index = Self::read_index(&dir);
        let hash = fnv1a(text.as_bytes());
        if index.entries.last().is_some_and(|e| e.hash == hash) {
            return Ok(false);
        }
        // Ids sort by time; the counter keeps two copies in one ms apart.
        let mut id = format!("{now:013}");
        let mut n = 0;
        while index.entries.iter().any(|e| e.id == id) {
            n += 1;
            id = format!("{now:013}-{n}");
        }
        std::fs::create_dir_all(&dir)?;
        write_atomic(&dir.join(format!("{id}.txt")), text.as_bytes())?;
        index.path = path.to_string();
        index.entries.push(Entry { id, at: now, source, size: text.len() as u64, hash });
        prune(&dir, &mut index.entries, now, keep_days);
        Self::write_index(&dir, &index)?;
        Ok(true)
    }

    /// Read `path` from disk and keep it, if it's text and not too large.
    pub fn record_file(
        &self,
        root: &Path,
        path: &str,
        source: Source,
        now: u64,
        keep_days: u32,
    ) -> std::io::Result<bool> {
        let full = crate::workspace::resolve(root, path).map_err(std::io::Error::other)?;
        let meta = std::fs::metadata(&full)?;
        if !meta.is_file() || meta.len() > MAX_BYTES {
            return Ok(false);
        }
        let bytes = std::fs::read(&full)?;
        match keepable(&bytes) {
            Some(text) => self.record(root, path, text, source, now, keep_days),
            None => Ok(false),
        }
    }

    /// Snapshots of `path`, newest first.
    pub fn list(&self, root: &Path, path: &str) -> Vec<Entry> {
        let _g = self.lock.lock().unwrap();
        let mut v = Self::read_index(&self.file_dir(root, path)).entries;
        v.reverse();
        v
    }

    pub fn read(&self, root: &Path, path: &str, id: &str) -> std::io::Result<String> {
        if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit() || c == '-') {
            return Err(std::io::Error::new(std::io::ErrorKind::InvalidInput, "bad snapshot id"));
        }
        std::fs::read_to_string(self.file_dir(root, path).join(format!("{id}.txt")))
    }

    /// Drop snapshots older than `keep_days` across the project (once per project open).
    pub fn prune_project(&self, root: &Path, now: u64, keep_days: u32) {
        let _g = self.lock.lock().unwrap();
        let Ok(dirs) = std::fs::read_dir(self.dir.join(project_key(root))) else { return };
        for d in dirs.flatten() {
            let dir = d.path();
            let mut index = Self::read_index(&dir);
            let before = index.entries.len();
            prune(&dir, &mut index.entries, now, keep_days);
            if index.entries.is_empty() {
                let _ = std::fs::remove_dir_all(&dir);
            } else if index.entries.len() != before {
                let _ = Self::write_index(&dir, &index);
            }
        }
    }
}

/// Drop entries past the age or count limit, with their files.
fn prune(dir: &Path, entries: &mut Vec<Entry>, now: u64, keep_days: u32) {
    let cutoff = now.saturating_sub(u64::from(keep_days) * DAY_MS);
    let over = entries.len().saturating_sub(MAX_PER_FILE);
    let mut i = 0;
    entries.retain(|e| {
        let keep = i >= over && e.at >= cutoff;
        i += 1;
        if !keep {
            let _ = std::fs::remove_file(dir.join(format!("{}.txt", e.id)));
        }
        keep
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn records_dedupes_and_lists_newest_first() {
        let tmp = tempfile::tempdir().unwrap();
        let h = LocalHistory::new(tmp.path().join("lh"));
        let root = tmp.path().join("proj");
        assert!(h.record(&root, "a.ts", "one", Source::Open, 1000, 7).unwrap());
        assert!(!h.record(&root, "a.ts", "one", Source::Save, 2000, 7).unwrap());
        assert!(h.record(&root, "a.ts", "two", Source::External, 3000, 7).unwrap());
        let list = h.list(&root, "a.ts");
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].source, Source::External);
        assert_eq!(h.read(&root, "a.ts", &list[0].id).unwrap(), "two");
        assert_eq!(h.read(&root, "a.ts", &list[1].id).unwrap(), "one");
        assert!(h.list(&root, "b.ts").is_empty());
        assert!(h.read(&root, "a.ts", "../x").is_err());
        // CRLF and BOM don't make a new copy.
        assert!(!h.record(&root, "a.ts", "\u{feff}two", Source::Open, 4000, 7).unwrap());
        assert!(h.record(&root, "a.ts", "x\r\ny", Source::Open, 5000, 7).unwrap());
        assert!(!h.record(&root, "a.ts", "x\ny", Source::Save, 6000, 7).unwrap());
    }

    #[test]
    fn same_ms_gets_distinct_ids() {
        let tmp = tempfile::tempdir().unwrap();
        let h = LocalHistory::new(tmp.path().to_path_buf());
        let root = Path::new("/p");
        h.record(root, "a", "1", Source::Save, 5, 7).unwrap();
        h.record(root, "a", "2", Source::Save, 5, 7).unwrap();
        let list = h.list(root, "a");
        assert_ne!(list[0].id, list[1].id);
        assert_eq!(h.read(root, "a", &list[0].id).unwrap(), "2");
    }

    #[test]
    fn prunes_by_age_and_count() {
        let tmp = tempfile::tempdir().unwrap();
        let h = LocalHistory::new(tmp.path().to_path_buf());
        let root = Path::new("/p");
        h.record(root, "a", "old", Source::Save, 0, 1).unwrap();
        h.record(root, "a", "new", Source::Save, 2 * DAY_MS, 1).unwrap();
        let list = h.list(root, "a");
        assert_eq!(list.len(), 1);
        assert_eq!(h.read(root, "a", &list[0].id).unwrap(), "new");

        for i in 0..(MAX_PER_FILE + 5) {
            h.record(root, "b", &i.to_string(), Source::Save, 3 * DAY_MS + i as u64, 7).unwrap();
        }
        let list = h.list(root, "b");
        assert_eq!(list.len(), MAX_PER_FILE);
        assert_eq!(h.read(root, "b", &list[0].id).unwrap(), (MAX_PER_FILE + 4).to_string());

        h.prune_project(root, 100 * DAY_MS, 7);
        assert!(h.list(root, "a").is_empty());
        assert!(h.list(root, "b").is_empty());
    }

    #[test]
    fn skips_binary_and_large() {
        assert!(keepable(b"a\0b").is_none());
        assert!(keepable(&[0xff, 0xfe]).is_none());
        assert_eq!(keepable(b"ok"), Some("ok"));
        let big = vec![b'a'; MAX_BYTES as usize + 1];
        assert!(keepable(&big).is_none());
    }
}
