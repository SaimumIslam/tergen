//! Prompt history (design: History tab): a small per-project index in app
//! data of the prompts typed into agent sessions, kept 7 days. The agent's
//! own transcript stays the source; this only remembers what's needed to
//! list prompts after the session (or tergen) has closed.

use super::AgentKind;
use crate::project_state::project_key;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const KEEP_MS: u64 = 7 * 24 * 60 * 60 * 1000;
const MAX_ENTRIES: usize = 1000;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    /// `<conversation>:<prompt id>`.
    pub id: String,
    pub agent: AgentKind,
    /// tergen session (tab) name when the prompt was typed.
    pub session: String,
    /// UI id of that tab; only meaningful while tergen keeps running.
    pub session_key: String,
    /// When tergen first saw the session's process, to tell runs apart.
    pub session_started: u64,
    pub at: u64,
    pub text: String,
    /// Project-relative paths the agent edited for this prompt.
    pub files: Vec<String>,
}

#[derive(Default, Serialize, Deserialize)]
struct FileData {
    entries: Vec<HistoryEntry>,
}

pub struct HistoryStore {
    dir: PathBuf,
    cache: Mutex<HashMap<PathBuf, Vec<HistoryEntry>>>,
}

impl HistoryStore {
    pub fn new(dir: PathBuf) -> Self {
        HistoryStore { dir, cache: Mutex::new(HashMap::new()) }
    }

    fn path(&self, root: &Path) -> PathBuf {
        self.dir.join(format!("{}.json", project_key(root)))
    }

    fn load(&self, root: &Path) -> Vec<HistoryEntry> {
        std::fs::read(self.path(root))
            .ok()
            .and_then(|b| serde_json::from_slice::<FileData>(&b).ok())
            .map(|d| d.entries)
            .unwrap_or_default()
    }

    fn with<R>(&self, root: &Path, f: impl FnOnce(&mut Vec<HistoryEntry>) -> R) -> R {
        let mut cache = self.cache.lock().unwrap();
        let entries = cache.entry(root.to_path_buf()).or_insert_with(|| self.load(root));
        f(entries)
    }

    /// Entries newer than 7 days, newest first.
    pub fn list(&self, root: &Path, now: u64) -> Vec<HistoryEntry> {
        let mut v = self.with(root, |e| e.clone());
        v.retain(|e| e.at == 0 || now.saturating_sub(e.at) < KEEP_MS);
        v.sort_by_key(|e| std::cmp::Reverse(e.at));
        v
    }

    /// Insert or update entries (files arrive after their prompt). Writes
    /// the file only when something changed.
    pub fn upsert(&self, root: &Path, items: Vec<HistoryEntry>, now: u64) -> std::io::Result<bool> {
        let data = self.with(root, |entries| {
            let mut changed = false;
            for item in items {
                match entries.iter_mut().find(|e| e.id == item.id) {
                    Some(e) => {
                        // Keep the tab name the prompt was first seen under.
                        let item = HistoryEntry { session: e.session.clone(), ..item };
                        if *e != item {
                            *e = item;
                            changed = true;
                        }
                    }
                    None => {
                        entries.push(item);
                        changed = true;
                    }
                }
            }
            if !changed {
                return None;
            }
            entries.retain(|e| e.at == 0 || now.saturating_sub(e.at) < KEEP_MS);
            entries.sort_by_key(|e| e.at);
            if entries.len() > MAX_ENTRIES {
                let drop = entries.len() - MAX_ENTRIES;
                entries.drain(..drop);
            }
            Some(FileData { entries: entries.clone() })
        });
        let Some(data) = data else { return Ok(false) };
        std::fs::create_dir_all(&self.dir)?;
        let path = self.path(root);
        let tmp = path.with_extension("json.tmp");
        std::fs::write(&tmp, serde_json::to_vec(&data).map_err(std::io::Error::other)?)?;
        std::fs::rename(&tmp, &path)?;
        Ok(true)
    }
}
