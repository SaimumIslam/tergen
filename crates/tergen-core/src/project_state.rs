//! Per-project UI state (open tabs, expanded folders, ...) kept in app data,
//! one JSON file per project. Nothing is written into the project folder
//! (features.md §5.1). The UI owns the shape; the backend stores it as-is.

use std::path::{Path, PathBuf};

/// Largest state file accepted, so a runaway UI bug can't fill the disk.
const MAX_BYTES: usize = 1024 * 1024;

pub struct ProjectStateStore {
    dir: PathBuf,
}

/// FNV-1a: stable across Rust releases (unlike `DefaultHasher`).
pub fn fnv1a(bytes: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in bytes {
        h ^= u64::from(*b);
        h = h.wrapping_mul(0x0000_0100_0000_01b3);
    }
    h
}

/// File-name-safe key for a project: a readable name prefix plus a hash of
/// the full path. Shared by every per-project store in app data.
pub fn project_key(root: &Path) -> String {
    let key = fnv1a(root.to_string_lossy().as_bytes());
    let name = root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    // Keep a readable prefix for people browsing the folder.
    let safe: String = name
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
        .take(40)
        .collect();
    format!("{safe}-{key:016x}")
}

impl ProjectStateStore {
    pub fn new(dir: PathBuf) -> Self {
        Self { dir }
    }

    fn file(&self, root: &Path) -> PathBuf {
        self.dir.join(format!("{}.json", project_key(root)))
    }

    pub fn get(&self, root: &Path) -> Option<serde_json::Value> {
        let text = std::fs::read_to_string(self.file(root)).ok()?;
        serde_json::from_str(&text).ok()
    }

    pub fn set(&self, root: &Path, value: &serde_json::Value) -> std::io::Result<()> {
        let bytes = serde_json::to_vec(value).map_err(std::io::Error::other)?;
        if bytes.len() > MAX_BYTES {
            return Err(std::io::Error::other("project state too large"));
        }
        crate::settings::write_atomic(&self.file(root), &bytes)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trips_per_project() {
        let dir = tempfile::tempdir().unwrap();
        let store = ProjectStateStore::new(dir.path().join("projects"));
        let a = Path::new("/code/a");
        let b = Path::new("/code/b");
        assert!(store.get(a).is_none());
        store.set(a, &serde_json::json!({ "tabs": ["x.rs"] })).unwrap();
        assert_eq!(store.get(a).unwrap()["tabs"][0], "x.rs");
        assert!(store.get(b).is_none());
    }

    #[test]
    fn hash_is_stable() {
        assert_eq!(fnv1a(b"/code/a"), fnv1a(b"/code/a"));
        assert_ne!(fnv1a(b"/code/a"), fnv1a(b"/code/b"));
        assert_eq!(fnv1a(b""), 0xcbf2_9ce4_8422_2325);
    }
}
