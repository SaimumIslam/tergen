//! Recently opened projects, stored in app data (never in the project).

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

pub const MAX_RECENT: usize = 12;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentProject {
    pub path: String,
    pub name: String,
    /// Unix milliseconds.
    pub opened_at: u64,
    /// Filled in when listing; not stored.
    #[serde(default, skip_deserializing)]
    pub exists: bool,
    /// The folder is a git checkout. Filled in when listing.
    #[serde(default, skip_deserializing)]
    pub git: bool,
    /// Checked-out branch (or short commit when detached). Filled in when listing.
    #[serde(default, skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub branch: Option<String>,
    /// Agent sessions saved with the project. Filled in by the app.
    #[serde(default, skip_deserializing)]
    pub sessions: u32,
}

/// Read the checked-out branch straight from `.git/HEAD` (no git process, so
/// listing recents stays instant). `None` when `dir` isn't a git checkout.
pub fn head_branch(dir: &Path) -> Option<Option<String>> {
    let dot = dir.join(".git");
    let git_dir = if dot.is_dir() {
        dot
    } else {
        // Worktrees and submodules: `.git` is a file with `gitdir: <path>`.
        let text = std::fs::read_to_string(&dot).ok()?;
        let target = text.trim().strip_prefix("gitdir:")?.trim();
        dir.join(target)
    };
    let head = std::fs::read_to_string(git_dir.join("HEAD")).ok()?;
    let head = head.trim();
    Some(match head.strip_prefix("ref:") {
        Some(r) => {
            let r = r.trim();
            Some(r.strip_prefix("refs/heads/").unwrap_or(r).to_string())
        }
        None if head.len() >= 7 => Some(head[..7].to_string()),
        None => None,
    })
}

pub struct RecentStore {
    file: PathBuf,
}

impl RecentStore {
    pub fn new(file: PathBuf) -> Self {
        Self { file }
    }

    fn load(&self) -> Vec<RecentProject> {
        std::fs::read_to_string(&self.file)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default()
    }

    fn save(&self, list: &[RecentProject]) -> std::io::Result<()> {
        let json = serde_json::to_vec_pretty(list).map_err(std::io::Error::other)?;
        crate::settings::write_atomic(&self.file, &json)
    }

    pub fn list(&self) -> Vec<RecentProject> {
        let mut list = self.load();
        for p in &mut list {
            let dir = Path::new(&p.path);
            p.exists = dir.is_dir();
            if p.exists {
                if let Some(branch) = head_branch(dir) {
                    p.git = true;
                    p.branch = branch;
                }
            }
        }
        list
    }

    /// Move `path` to the top.
    pub fn touch(&self, path: &Path, now_ms: u64) -> std::io::Result<()> {
        let path_str = path.to_string_lossy().into_owned();
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| path_str.clone());
        let mut list = self.load();
        list.retain(|p| p.path != path_str);
        list.insert(
            0,
            RecentProject {
                path: path_str,
                name,
                opened_at: now_ms,
                exists: true,
                git: false,
                branch: None,
                sessions: 0,
            },
        );
        list.truncate(MAX_RECENT);
        self.save(&list)
    }

    pub fn remove(&self, path: &str) -> std::io::Result<()> {
        let mut list = self.load();
        list.retain(|p| p.path != path);
        self.save(&list)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn touch_orders_dedupes_and_caps() {
        let dir = tempfile::tempdir().unwrap();
        let store = RecentStore::new(dir.path().join("recent.json"));
        for i in 0..15 {
            let p = dir.path().join(format!("p{i}"));
            std::fs::create_dir(&p).unwrap();
            store.touch(&p, i).unwrap();
        }
        store.touch(&dir.path().join("p3"), 99).unwrap();
        let list = store.list();
        assert_eq!(list.len(), MAX_RECENT);
        assert_eq!(list[0].name, "p3");
        assert!(list.iter().all(|p| p.exists));
        store.remove(&list[0].path).unwrap();
        assert_eq!(store.list()[0].name, "p14");
    }

    #[test]
    fn marks_missing_folders() {
        let dir = tempfile::tempdir().unwrap();
        let store = RecentStore::new(dir.path().join("recent.json"));
        store.touch(&dir.path().join("gone"), 1).unwrap();
        assert!(!store.list()[0].exists);
    }

    #[test]
    fn reads_branch_from_head() {
        let dir = tempfile::tempdir().unwrap();
        let repo = dir.path().join("repo");
        std::fs::create_dir_all(repo.join(".git")).unwrap();
        std::fs::write(repo.join(".git/HEAD"), "ref: refs/heads/feat/pricing\n").unwrap();
        assert_eq!(head_branch(&repo), Some(Some("feat/pricing".into())));

        std::fs::write(repo.join(".git/HEAD"), "0123456789abcdef\n").unwrap();
        assert_eq!(head_branch(&repo), Some(Some("0123456".into())));

        let wt = dir.path().join("wt");
        std::fs::create_dir_all(dir.path().join("gd")).unwrap();
        std::fs::write(dir.path().join("gd/HEAD"), "ref: refs/heads/main\n").unwrap();
        std::fs::create_dir(&wt).unwrap();
        std::fs::write(wt.join(".git"), "gitdir: ../gd\n").unwrap();
        assert_eq!(head_branch(&wt), Some(Some("main".into())));

        assert_eq!(head_branch(dir.path()), None);
    }
}
