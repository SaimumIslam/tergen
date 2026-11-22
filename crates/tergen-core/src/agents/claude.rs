//! Claude Code adapter. Transcripts are JSONL files at
//! `<config>/projects/<cwd with every non-alphanumeric char as '->/<session>.jsonl`.
//! Each line is an entry: `user` (prompts, tool results), `assistant`
//! (model, usage, tool calls), and several bookkeeping types we skip.

use super::{clip, mtime, parse_time, Line, Parser, PendingPlan, Prompt, Transcript, Usage};
use serde_json::Value;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

/// Tools whose `file_path` / `notebook_path` input is a file being written.
const EDIT_TOOLS: &[&str] = &["Edit", "MultiEdit", "Write", "NotebookEdit"];

/// Claude Code's folder name for a working directory.
pub fn encode_cwd(cwd: &Path) -> String {
    cwd.to_string_lossy().chars().map(|c| if c.is_ascii_alphanumeric() { c } else { '-' }).collect()
}

/// The transcript a Claude session started at `since` in `cwd` writes to:
/// the first file created after the start, else (a resumed conversation)
/// the most recently written one.
pub fn find(
    config: &Path,
    cwd: &Path,
    since: SystemTime,
    claimed: &HashSet<PathBuf>,
) -> Option<PathBuf> {
    let mut dirs = vec![config.join("projects").join(encode_cwd(cwd))];
    if let Ok(real) = std::fs::canonicalize(cwd) {
        if real != cwd {
            dirs.push(config.join("projects").join(encode_cwd(&real)));
        }
    }
    let mut created: Option<(SystemTime, PathBuf)> = None;
    let mut written: Option<(SystemTime, PathBuf)> = None;
    for dir in dirs {
        let Ok(rd) = std::fs::read_dir(&dir) else { continue };
        for e in rd.flatten() {
            let path = e.path();
            if path.extension().and_then(|x| x.to_str()) != Some("jsonl") || claimed.contains(&path)
            {
                continue;
            }
            let Ok(meta) = e.metadata() else { continue };
            let Some(m) = mtime(&path) else { continue };
            if m < since {
                continue;
            }
            if let Ok(c) = meta.created() {
                if c >= since && created.as_ref().is_none_or(|(t, _)| c < *t) {
                    created = Some((c, path.clone()));
                }
            }
            if written.as_ref().is_none_or(|(t, _)| m > *t) {
                written = Some((m, path));
            }
        }
    }
    created.or(written).map(|(_, p)| p)
}

#[derive(Default)]
pub struct ClaudeParser {
    /// Usage already counted per API message id: one message is split over
    /// several entries that repeat its usage, so the last one wins.
    counted: HashMap<String, Usage>,
}

fn usage_of(v: &Value) -> Usage {
    let n = |k: &str| v.get(k).and_then(Value::as_u64).unwrap_or(0);
    Usage {
        input: n("input_tokens"),
        output: n("output_tokens"),
        cache_write: n("cache_creation_input_tokens"),
        cache_read: n("cache_read_input_tokens"),
    }
}

/// Text the user typed, or None for tool results, command markup and
/// interruption notices.
fn prompt_text(content: &Value) -> Option<String> {
    let text = match content {
        Value::String(s) => s.clone(),
        Value::Array(blocks) => {
            if blocks.iter().any(|b| b.get("type").and_then(Value::as_str) == Some("tool_result")) {
                return None;
            }
            let parts: Vec<&str> = blocks
                .iter()
                .filter(|b| b.get("type").and_then(Value::as_str) == Some("text"))
                .filter_map(|b| b.get("text").and_then(Value::as_str))
                .collect();
            parts.join("\n")
        }
        _ => return None,
    };
    let t = text.trim();
    if t.is_empty() || t.starts_with('<') || t.starts_with("[Request interrupted") {
        return None;
    }
    Some(clip(t))
}

impl ClaudeParser {
    fn assistant(&mut self, t: &mut Transcript, v: &Value) {
        let Some(msg) = v.get("message") else { return };
        let model = msg.get("model").and_then(Value::as_str).unwrap_or("");
        let sidechain = v.get("isSidechain").and_then(Value::as_bool).unwrap_or(false);
        if !model.is_empty() && model != "<synthetic>" {
            if !sidechain {
                t.model = Some(model.to_string());
            }
            if let (Some(id), Some(u)) = (msg.get("id").and_then(Value::as_str), msg.get("usage")) {
                let u = usage_of(u);
                if !sidechain {
                    t.context = Some(u.input + u.cache_write + u.cache_read + u.output);
                }
                // Replace this message's earlier contribution.
                let entry = t.usage.entry(model.to_string()).or_default();
                if let Some(old) = self.counted.insert(id.to_string(), u) {
                    entry.input = entry.input.saturating_sub(old.input);
                    entry.output = entry.output.saturating_sub(old.output);
                    entry.cache_write = entry.cache_write.saturating_sub(old.cache_write);
                    entry.cache_read = entry.cache_read.saturating_sub(old.cache_read);
                }
                entry.add(&u);
            }
        }
        let Some(blocks) = msg.get("content").and_then(Value::as_array) else { return };
        for b in blocks {
            if b.get("type").and_then(Value::as_str) != Some("tool_use") {
                continue;
            }
            let name = b.get("name").and_then(Value::as_str).unwrap_or("");
            let input = b.get("input");
            if name == "ExitPlanMode" && !sidechain {
                let plan = input.and_then(|i| i.get("plan")).and_then(Value::as_str).unwrap_or("");
                let id = b.get("id").and_then(Value::as_str).unwrap_or("");
                t.plan = Some(PendingPlan { id: id.to_string(), markdown: plan.to_string() });
            } else if EDIT_TOOLS.contains(&name) {
                let path = input
                    .and_then(|i| i.get("file_path").or_else(|| i.get("notebook_path")))
                    .and_then(Value::as_str);
                if let (Some(path), Some(p)) = (path, t.prompts.last_mut()) {
                    if !p.files.iter().any(|f| f == path) {
                        p.files.push(path.to_string());
                    }
                }
            }
        }
    }

    fn user(&mut self, t: &mut Transcript, v: &Value) {
        let Some(content) = v.get("message").and_then(|m| m.get("content")) else { return };
        if let (Some(plan), Some(blocks)) = (&t.plan, content.as_array()) {
            let answered = blocks.iter().any(|b| {
                b.get("type").and_then(Value::as_str) == Some("tool_result")
                    && b.get("tool_use_id").and_then(Value::as_str) == Some(plan.id.as_str())
            });
            if answered {
                t.plan = None;
            }
        }
        let meta = v.get("isMeta").and_then(Value::as_bool).unwrap_or(false);
        let sidechain = v.get("isSidechain").and_then(Value::as_bool).unwrap_or(false);
        if meta || sidechain {
            return;
        }
        let Some(text) = prompt_text(content) else { return };
        // A new prompt while a plan was shown means it was answered.
        t.plan = None;
        let id = v
            .get("uuid")
            .and_then(Value::as_str)
            .map(str::to_string)
            .unwrap_or_else(|| format!("p{}", t.prompts.len()));
        let at = v.get("timestamp").and_then(Value::as_str).and_then(parse_time).unwrap_or(0);
        t.prompts.push(Prompt { id, text, at, files: Vec::new() });
    }
}

impl Parser for ClaudeParser {
    fn feed(&mut self, t: &mut Transcript, line: &str) -> Line {
        let Ok(v) = serde_json::from_str::<Value>(line) else { return Line::Unknown };
        let Some(kind) = v.get("type").and_then(Value::as_str) else { return Line::Unknown };
        if t.conversation.is_none() {
            if let Some(id) = v.get("sessionId").and_then(Value::as_str) {
                t.conversation = Some(id.to_string());
            }
        }
        match kind {
            "assistant" => self.assistant(t, &v),
            "user" => self.user(t, &v),
            "system"
            | "summary"
            | "attachment"
            | "file-history-snapshot"
            | "last-prompt"
            | "ai-title"
            | "mode" => {}
            _ => {
                // Other bookkeeping entries carry a sessionId; that's enough
                // to know the format is right.
                if v.get("sessionId").is_none() {
                    return Line::Unknown;
                }
            }
        }
        Line::Known
    }
}
