//! Codex adapter. Rollouts are JSONL files at
//! `<codex home>/sessions/YYYY/MM/DD/rollout-<time>-<id>.jsonl`; each line is
//! `{timestamp, type, payload}`. The first is `session_meta` with the cwd.

use super::{clip, mtime, parse_time, same_dir, Line, Parser, Prompt, Transcript, Usage};
use serde_json::Value;
use std::collections::HashSet;
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

/// Day folders searched, newest first (a session may cross midnight).
const DAYS: usize = 3;

fn sorted_dirs(dir: &Path) -> Vec<PathBuf> {
    let mut v: Vec<PathBuf> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_dir())
        .collect();
    v.sort();
    v.reverse();
    v
}

fn recent_day_dirs(sessions: &Path) -> Vec<PathBuf> {
    let mut out = Vec::new();
    for y in sorted_dirs(sessions) {
        for m in sorted_dirs(&y) {
            for d in sorted_dirs(&m) {
                out.push(d);
                if out.len() == DAYS {
                    return out;
                }
            }
        }
    }
    out
}

/// The cwd in a rollout's first line.
fn rollout_cwd(path: &Path) -> Option<PathBuf> {
    let f = std::fs::File::open(path).ok()?;
    let mut line = String::new();
    // session_meta can be large (it embeds instructions); cap the read.
    BufReader::new(f.take(4 * 1024 * 1024)).read_line(&mut line).ok()?;
    let v: Value = serde_json::from_str(line.trim()).ok()?;
    if v.get("type").and_then(Value::as_str) != Some("session_meta") {
        return None;
    }
    v.get("payload")?.get("cwd")?.as_str().map(PathBuf::from)
}

/// The rollout a Codex session started at `since` in `cwd` writes to.
pub fn find(
    home: &Path,
    cwd: &Path,
    since: SystemTime,
    claimed: &HashSet<PathBuf>,
) -> Option<PathBuf> {
    let mut best: Option<(SystemTime, PathBuf)> = None;
    for day in recent_day_dirs(&home.join("sessions")) {
        let Ok(rd) = std::fs::read_dir(&day) else { continue };
        for e in rd.flatten() {
            let path = e.path();
            let name = path.file_name().and_then(|n| n.to_str()).unwrap_or("");
            if !name.starts_with("rollout-") || !name.ends_with(".jsonl") || claimed.contains(&path)
            {
                continue;
            }
            let Some(m) = mtime(&path) else { continue };
            if m < since || best.as_ref().is_some_and(|(t, _)| m <= *t) {
                continue;
            }
            if rollout_cwd(&path).is_some_and(|c| same_dir(&c, cwd)) {
                best = Some((m, path));
            }
        }
    }
    best.map(|(_, p)| p)
}

#[derive(Default)]
pub struct CodexParser {
    total: Usage,
}

impl Parser for CodexParser {
    fn feed(&mut self, t: &mut Transcript, line: &str) -> Line {
        let Ok(v) = serde_json::from_str::<Value>(line) else { return Line::Unknown };
        let (Some(kind), Some(p)) = (v.get("type").and_then(Value::as_str), v.get("payload"))
        else {
            return Line::Unknown;
        };
        let ptype = p.get("type").and_then(Value::as_str).unwrap_or("");
        match (kind, ptype) {
            ("session_meta", _) => {
                t.conversation = p.get("id").and_then(Value::as_str).map(str::to_string);
            }
            ("turn_context", _) => {
                if let Some(m) = p.get("model").and_then(Value::as_str) {
                    t.model = Some(m.to_string());
                }
            }
            ("event_msg", "user_message") => {
                let text = p.get("message").and_then(Value::as_str).unwrap_or("").trim();
                if !text.is_empty() && !text.starts_with('<') {
                    let at = v.get("timestamp").and_then(Value::as_str).and_then(parse_time);
                    t.prompts.push(Prompt {
                        id: format!("u{}", t.prompts.len()),
                        text: clip(text),
                        at: at.unwrap_or(0),
                        files: Vec::new(),
                    });
                }
            }
            ("event_msg", "token_count") => {
                let Some(info) = p.get("info").filter(|i| !i.is_null()) else { return Line::Known };
                if let Some(w) = info.get("model_context_window").and_then(Value::as_u64) {
                    t.window = Some(w);
                }
                if let Some(last) = info.get("last_token_usage") {
                    t.context = last.get("input_tokens").and_then(Value::as_u64).map(|i| {
                        i + last.get("output_tokens").and_then(Value::as_u64).unwrap_or(0)
                    });
                }
                if let Some(tot) = info.get("total_token_usage") {
                    let n = |k: &str| tot.get(k).and_then(Value::as_u64).unwrap_or(0);
                    let cached = n("cached_input_tokens");
                    // Totals are cumulative: replace, don't add.
                    let new = Usage {
                        input: n("input_tokens").saturating_sub(cached),
                        output: n("output_tokens"),
                        cache_write: 0,
                        cache_read: cached,
                    };
                    let model = t.model.clone().unwrap_or_default();
                    let entry = t.usage.entry(model).or_default();
                    entry.input = entry.input.saturating_sub(self.total.input) + new.input;
                    entry.output = entry.output.saturating_sub(self.total.output) + new.output;
                    entry.cache_read =
                        entry.cache_read.saturating_sub(self.total.cache_read) + new.cache_read;
                    self.total = new;
                }
            }
            ("event_msg", "patch_apply_end") => {
                let ok = p.get("success").and_then(Value::as_bool).unwrap_or(true);
                if let (true, Some(changes), Some(prompt)) =
                    (ok, p.get("changes").and_then(Value::as_object), t.prompts.last_mut())
                {
                    for path in changes.keys() {
                        if !prompt.files.contains(path) {
                            prompt.files.push(path.clone());
                        }
                    }
                }
            }
            ("event_msg", _) | ("response_item", _) | ("compacted", _) => {}
            _ => return Line::Unknown,
        }
        Line::Known
    }
}
