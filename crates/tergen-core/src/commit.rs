//! Commit staged changes (plan.md Phase 8), with an optional message drafted
//! by the user's own agent CLI run headless on the staged diff.
//!
//! The commit is a plain `git commit -F -`: user config, signing and hooks
//! all apply, and a failing hook's output is returned in full. The draft
//! agent runs in an empty temporary folder with the diff on stdin, so it
//! can't touch the project and its own session files never land next to the
//! user's real sessions (Phase 7 would otherwise pick them up).

use crate::git::{GitError, Repo};
use crate::profiles::{self, ProfileInfo};
use crate::settings::Settings;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// Staged patch bytes put in the prompt; larger diffs are cut (the stat
/// still lists every file).
const MAX_PROMPT_DIFF: usize = 60 * 1024;
/// Agents that take the prompt as an argument (Windows caps command lines
/// at 32K characters).
const MAX_ARG_DIFF: usize = 20 * 1024;
const RECENT_SUBJECTS: usize = 12;

/// An agent that can draft a commit message.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DraftAgent {
    pub id: String,
    pub name: String,
}

/// Built-in agent ids with a known headless mode, in preference order.
const DRAFT_ORDER: &[&str] = &["claude", "codex", "gemini", "opencode"];

/// Installed agents that can draft, preferred first: `preferred` (setting
/// `git.commitAgent`, else `agent.defaultProfile`) then the built-in order.
pub fn draft_agents(list: &[ProfileInfo], preferred: Option<&str>) -> Vec<DraftAgent> {
    let mut out: Vec<DraftAgent> = DRAFT_ORDER
        .iter()
        .filter_map(|id| list.iter().find(|p| p.id == *id && p.available && p.headless))
        .map(|p| DraftAgent { id: p.id.clone(), name: p.name.clone() })
        .collect();
    if let Some(pref) = preferred.map(str::trim).filter(|s| !s.is_empty()) {
        let lower = pref.to_ascii_lowercase();
        if let Some(i) =
            out.iter().position(|a| a.id == lower || a.name.to_ascii_lowercase() == lower)
        {
            let a = out.remove(i);
            out.insert(0, a);
        }
    }
    out
}

pub fn draft_agents_for(settings: &Settings) -> Vec<DraftAgent> {
    let preferred =
        settings.git_commit_agent.as_deref().or(Some(settings.agent_default_profile.as_str()));
    draft_agents(&profiles::list(settings), preferred)
}

/// What the agent is asked, with the staged changes.
pub struct DraftInput {
    pub stat: String,
    pub patch: String,
    pub truncated: bool,
    pub subjects: Vec<String>,
}

impl Repo {
    /// Staged changes of the whole index (that's what `git commit` records).
    pub fn draft_input(&self) -> Result<DraftInput, GitError> {
        let stat =
            self.git.run(&self.top, &["diff", "--cached", "--no-ext-diff", "--stat=100"], None)?;
        if stat.is_empty() {
            return Err(GitError::Invalid("Nothing is staged.".into()));
        }
        let patch = self.git.run(
            &self.top,
            &["diff", "--cached", "--no-ext-diff", "--no-textconv", "--no-color", "-M", "-U2"],
            None,
        )?;
        let truncated = patch.len() > MAX_PROMPT_DIFF;
        let patch =
            String::from_utf8_lossy(&patch[..patch.len().min(MAX_PROMPT_DIFF)]).into_owned();
        // No commits yet → no log; that's fine.
        let subjects = self
            .git
            .run(&self.top, &["log", "-n", &RECENT_SUBJECTS.to_string(), "--format=%s"], None)
            .map(|o| String::from_utf8_lossy(&o).lines().map(str::to_string).collect())
            .unwrap_or_default();
        Ok(DraftInput {
            stat: String::from_utf8_lossy(&stat).into_owned(),
            patch,
            truncated,
            subjects,
        })
    }

    /// `git commit -F -` with the user's config and hooks.
    pub fn commit(&self, message: &str) -> Result<CommitResult, GitError> {
        if message.trim().is_empty() {
            return Err(GitError::Invalid("The commit message is empty.".into()));
        }
        let mut cmd = self.git.command(&self.top);
        // Hooks are the user's scripts: give them the user's locale and
        // ordinary pathspec handling (lint-staged and friends pass globs).
        cmd.env_remove("LC_ALL")
            .env_remove("GIT_LITERAL_PATHSPECS")
            .env_remove("GIT_OPTIONAL_LOCKS")
            .args(["commit", "--cleanup=strip", "-F", "-"])
            .stdin(Stdio::piped());
        let out = run_with_stdin(cmd, message.as_bytes())?;
        let stdout = String::from_utf8_lossy(&out.stdout).into_owned();
        let stderr = String::from_utf8_lossy(&out.stderr).into_owned();
        let output = [stdout.trim_end(), stderr.trim_end()]
            .iter()
            .filter(|s| !s.is_empty())
            .copied()
            .collect::<Vec<_>>()
            .join("\n");
        if out.status.success() {
            let oid = self
                .git
                .run(&self.top, &["rev-parse", "--short", "HEAD"], None)
                .map(|o| String::from_utf8_lossy(&o).trim().to_string())
                .unwrap_or_default();
            let subject = message.lines().find(|l| !l.trim().is_empty()).unwrap_or("").trim();
            Ok(CommitResult { ok: true, oid, subject: subject.to_string(), output, hooks: vec![] })
        } else {
            let hooks = self.commit_hooks();
            Ok(CommitResult {
                ok: false,
                oid: String::new(),
                subject: String::new(),
                output,
                hooks,
            })
        }
    }

    /// Commit hooks that are installed (honours `core.hooksPath`).
    pub fn commit_hooks(&self) -> Vec<String> {
        let Ok(out) = self.git.run(&self.top, &["rev-parse", "--git-path", "hooks"], None) else {
            return vec![];
        };
        let dir = self.top.join(String::from_utf8_lossy(&out).trim());
        ["pre-commit", "prepare-commit-msg", "commit-msg"]
            .iter()
            .filter(|h| is_executable(&dir.join(h)))
            .map(|h| h.to_string())
            .collect()
    }
}

fn run_with_stdin(mut cmd: Command, input: &[u8]) -> std::io::Result<std::process::Output> {
    use std::io::Write;
    let mut child = cmd.spawn()?;
    if let Some(mut pipe) = child.stdin.take() {
        let data = input.to_vec();
        std::thread::spawn(move || {
            let _ = pipe.write_all(&data);
        });
    }
    child.wait_with_output()
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CommitResult {
    pub ok: bool,
    pub oid: String,
    pub subject: String,
    /// Everything git and the hooks printed.
    pub output: String,
    /// On failure: commit hooks that are installed (one of them likely refused).
    pub hooks: Vec<String>,
}

fn is_executable(p: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(p) else { return false };
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.is_file() && meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        meta.is_file()
    }
}

pub fn instructions(subjects: &[String]) -> String {
    let mut s = String::from(
        "Write a git commit message for the staged changes provided below.\n\
         Rules:\n\
         - Output only the commit message. No preamble, no explanation, no code fences.\n\
         - First line: a summary of at most 72 characters, imperative mood.\n\
         - If useful, a blank line and a short body explaining what changed and why, wrapped at 72 characters.\n\
         - Don't invent changes that aren't in the diff.\n",
    );
    if !subjects.is_empty() {
        s.push_str("- Match the style of this repository's recent commit subjects:\n");
        for sub in subjects {
            s.push_str("  ");
            s.push_str(sub);
            s.push('\n');
        }
    }
    s
}

pub fn changes_text(input: &DraftInput, limit: usize) -> String {
    let mut patch = input.patch.as_str();
    let mut truncated = input.truncated;
    if patch.len() > limit {
        let mut cut = limit;
        while !patch.is_char_boundary(cut) {
            cut -= 1;
        }
        patch = &patch[..cut];
        truncated = true;
    }
    format!(
        "Staged files:\n{}\nDiff{}:\n{}\n",
        input.stat.trim_end(),
        if truncated { " (truncated)" } else { "" },
        patch
    )
}

/// How to run one agent headless.
#[derive(Debug, PartialEq, Eq)]
pub struct DraftCommand {
    pub args: Vec<String>,
    pub stdin: String,
    /// Codex writes its final message here (stdout carries progress).
    pub output_file: Option<PathBuf>,
}

pub fn draft_command(agent: &str, input: &DraftInput, work: &Path) -> Option<DraftCommand> {
    let full =
        || format!("{}\n{}", instructions(&input.subjects), changes_text(input, MAX_PROMPT_DIFF));
    let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
    Some(match agent {
        // Prompt on stdin; no tools, no saved session.
        "claude" => DraftCommand {
            args: s(&["-p", "--no-session-persistence", "--output-format", "text", "--tools", ""]),
            stdin: full(),
            output_file: None,
        },
        "codex" => {
            let out = work.join("message.txt"); // read back, then removed
            let mut args = s(&["exec", "--skip-git-repo-check", "--sandbox", "read-only"]);
            args.push("--output-last-message".into());
            args.push(out.to_string_lossy().into_owned());
            args.push("-".into());
            DraftCommand { args, stdin: full(), output_file: Some(out) }
        }
        // Gemini appends stdin to the -p prompt.
        "gemini" => DraftCommand {
            args: vec!["-p".into(), instructions(&input.subjects)],
            stdin: changes_text(input, MAX_PROMPT_DIFF),
            output_file: None,
        },
        "opencode" => DraftCommand {
            args: vec![
                "run".into(),
                format!("{}\n{}", instructions(&input.subjects), changes_text(input, MAX_ARG_DIFF)),
            ],
            stdin: String::new(),
            output_file: None,
        },
        _ => return None,
    })
}

/// Strip what agents wrap around the message: code fences, a "Commit
/// message:" label, surrounding quotes, ANSI colors, trailing blanks.
pub fn clean_message(raw: &str) -> String {
    let no_ansi = strip_ansi(raw).replace("\r\n", "\n");
    let mut text = no_ansi.trim();
    // A fenced block anywhere: take its contents.
    if let Some(start) = text.find("```") {
        let after = &text[start + 3..];
        let body_start = after.find('\n').map(|i| i + 1).unwrap_or(after.len());
        let body = &after[body_start..];
        if let Some(end) = body.find("```") {
            text = body[..end].trim();
        }
    }
    let mut lines: Vec<&str> = text.lines().collect();
    while let Some(first) = lines.first() {
        let l = first.trim().to_ascii_lowercase();
        let label = l.trim_end_matches(':');
        if l.is_empty()
            || (l.ends_with(':')
                && matches!(label, "commit message" | "here is the commit message" | "message"))
            || l.starts_with("here's a commit message")
            || l.starts_with("here is a commit message")
        {
            lines.remove(0);
        } else {
            break;
        }
    }
    let joined = lines.join("\n");
    let trimmed = joined.trim();
    let unquoted = trimmed
        .strip_prefix('"')
        .and_then(|t| t.strip_suffix('"'))
        .filter(|t| !t.contains('"'))
        .unwrap_or(trimmed);
    let out: Vec<&str> = unquoted.lines().map(str::trim_end).collect();
    out.join("\n").trim().to_string()
}

fn strip_ansi(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut chars = s.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' {
            if chars.peek() == Some(&'[') {
                chars.next();
                for d in chars.by_ref() {
                    if d.is_ascii_alphabetic() {
                        break;
                    }
                }
            }
            continue;
        }
        out.push(c);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn input() -> DraftInput {
        DraftInput {
            stat: " src/a.ts | 2 +-\n 1 file changed".into(),
            patch: "diff --git a/src/a.ts b/src/a.ts\n-old\n+new\n".into(),
            truncated: false,
            subjects: vec!["feat: add x".into(), "fix: y".into()],
        }
    }

    #[test]
    fn cleans_agent_output() {
        assert_eq!(clean_message("fix: handle empty list\n"), "fix: handle empty list");
        assert_eq!(
            clean_message("Here's a commit message:\n\n```\nfeat: add login\n\nBody line.  \n```\nLet me know!"),
            "feat: add login\n\nBody line."
        );
        assert_eq!(clean_message("Commit message:\nfix: typo"), "fix: typo");
        assert_eq!(clean_message("\"fix: quoted\""), "fix: quoted");
        assert_eq!(clean_message("\x1b[1mfix: bold\x1b[0m"), "fix: bold");
        assert_eq!(clean_message("```text\nchore: x\n```"), "chore: x");
    }

    #[test]
    fn builds_commands() {
        let work = Path::new("/tmp/w");
        let c = draft_command("claude", &input(), work).unwrap();
        assert_eq!(c.args.last().map(String::as_str), Some(""));
        assert!(c.stdin.contains("feat: add x"));
        assert!(c.stdin.contains("+new"));
        let x = draft_command("codex", &input(), work).unwrap();
        assert_eq!(x.args.last().map(String::as_str), Some("-"));
        assert_eq!(x.output_file, Some(work.join("message.txt")));
        let g = draft_command("gemini", &input(), work).unwrap();
        assert!(g.args[1].contains("Output only the commit message"));
        assert!(g.stdin.contains("Staged files"));
        assert!(draft_command("aider", &input(), work).is_none());
    }

    #[test]
    fn truncates_long_diffs_on_char_boundary() {
        let mut i = input();
        i.patch = "é".repeat(100);
        let t = changes_text(&i, 51);
        assert!(t.contains("(truncated)"));
        assert!(t.ends_with(&format!("{}\n", "é".repeat(25))));
    }

    #[test]
    fn orders_draft_agents() {
        let p = |id: &str, ok: bool| ProfileInfo {
            id: id.into(),
            name: id.to_uppercase(),
            kind: crate::profiles::ProfileKind::Agent,
            command: id.into(),
            args: vec![],
            display: id.into(),
            available: ok,
            resolved: None,
            install: None,
            headless: id != "aider",
            is_default: false,
        };
        let list = vec![
            p("shell", true),
            p("claude", true),
            p("codex", true),
            p("gemini", false),
            p("aider", true),
        ];
        let ids = |v: Vec<DraftAgent>| v.into_iter().map(|a| a.id).collect::<Vec<_>>();
        assert_eq!(ids(draft_agents(&list, None)), ["claude", "codex"]);
        assert_eq!(ids(draft_agents(&list, Some("codex"))), ["codex", "claude"]);
        assert_eq!(ids(draft_agents(&list, Some("CLAUDE"))), ["claude", "codex"]);
    }
}
