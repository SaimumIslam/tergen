//! Line blame for the editor's inline hint (editor-plan.md feature 4).

use super::{Repo, Result};
use serde::Serialize;
use std::collections::HashMap;

/// git's id for lines that are not committed yet.
const UNCOMMITTED: &str = "0000000000000000000000000000000000000000";

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BlameCommit {
    pub hash: String,
    pub author: String,
    pub author_mail: String,
    /// Unix seconds (author time).
    pub at: u64,
    pub summary: String,
    /// Authored with the repository's `user.email`.
    pub mine: bool,
    /// Lines changed in the work tree and not committed yet.
    pub uncommitted: bool,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Blame {
    pub commits: Vec<BlameCommit>,
    /// `lines[i]` is the index in `commits` of line `i + 1`.
    pub lines: Vec<u32>,
}

/// `git blame --porcelain` output → commits and a per-line index.
/// `me` is the user's email, without angle brackets.
pub fn parse_porcelain(out: &str, me: Option<&str>) -> Blame {
    let mut blame = Blame::default();
    let mut index: HashMap<String, u32> = HashMap::new();
    let mut current: Option<u32> = None;
    // Final line number the next text line belongs to.
    let mut pending: Option<usize> = None;
    for line in out.lines() {
        // The line's text: one per blamed line, after its header.
        if line.starts_with('\t') {
            let (Some(c), Some(final_line)) = (current, pending) else { continue };
            let i = final_line.saturating_sub(1);
            if blame.lines.len() <= i {
                blame.lines.resize(i + 1, c);
            }
            blame.lines[i] = c;
            pending = Some(final_line + 1);
            continue;
        }
        let mut parts = line.split(' ');
        let first = parts.next().unwrap_or("");
        if first.len() == 40 && first.bytes().all(|b| b.is_ascii_hexdigit()) {
            let _orig = parts.next();
            let final_line = parts.next().and_then(|n| n.parse::<usize>().ok()).unwrap_or(0);
            let next = blame.commits.len() as u32;
            let c = *index.entry(first.to_string()).or_insert_with(|| {
                blame.commits.push(BlameCommit {
                    hash: first.to_string(),
                    author: String::new(),
                    author_mail: String::new(),
                    at: 0,
                    summary: String::new(),
                    mine: false,
                    uncommitted: first == UNCOMMITTED,
                });
                next
            });
            current = Some(c);
            pending = Some(final_line);
            continue;
        }
        let Some(c) = current else { continue };
        let commit = &mut blame.commits[c as usize];
        let value = line.split_once(' ').map(|(_, v)| v).unwrap_or("");
        match first {
            "author" => commit.author = value.to_string(),
            "author-mail" => {
                let mail = value.trim_start_matches('<').trim_end_matches('>');
                commit.author_mail = mail.to_string();
                commit.mine = !commit.uncommitted
                    && me.is_some_and(|m| !m.is_empty() && m.eq_ignore_ascii_case(mail));
            }
            "author-time" => commit.at = value.parse().unwrap_or(0),
            "summary" => commit.summary = value.to_string(),
            _ => {}
        }
    }
    blame
}

impl Repo {
    /// Blame `path` (project-relative) as it is on disk. Untracked or
    /// unreadable files give an empty blame, not an error.
    pub fn blame(&self, path: &str) -> Result<Blame> {
        let rp = self.to_repo(path);
        let Ok(out) = self.run(&["blame", "--porcelain", "-w", "--", &rp]) else {
            return Ok(Blame::default());
        };
        let me = self
            .run(&["config", "user.email"])
            .ok()
            .map(|b| String::from_utf8_lossy(&b).trim().to_string());
        Ok(parse_porcelain(&String::from_utf8_lossy(&out), me.as_deref()))
    }

    /// The file as staged in the index (the change gutter's base). None when
    /// it is not tracked.
    pub fn index_text(&self, path: &str) -> Option<Vec<u8>> {
        let rp = self.to_repo(path);
        self.run(&["show", &format!(":{rp}")]).ok()
    }

    /// Full id of HEAD, or None before the first commit.
    pub fn head_oid(&self) -> Option<String> {
        let out = self.run(&["rev-parse", "-q", "--verify", "HEAD"]).ok()?;
        Some(String::from_utf8_lossy(&out).trim().to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "1111111111111111111111111111111111111111";

    #[test]
    fn parses_groups_and_repeats() {
        let out = format!(
            "{A} 1 1 2\nauthor Ann\nauthor-mail <ann@x.io>\nauthor-time 100\nsummary first\nfilename f\n\tone\n\
             {A} 2 2\n\ttwo\n\
             {UNCOMMITTED} 3 3 1\nauthor Not Committed Yet\nauthor-mail <not.committed.yet>\nauthor-time 200\nsummary Version of f from f\nfilename f\n\tthree\n\
             {A} 3 4 1\n\tfour\n"
        );
        let b = parse_porcelain(&out, Some("ANN@x.io"));
        assert_eq!(b.commits.len(), 2);
        assert_eq!(b.lines, vec![0, 0, 1, 0]);
        assert_eq!(b.commits[0].author, "Ann");
        assert_eq!(b.commits[0].at, 100);
        assert_eq!(b.commits[0].summary, "first");
        assert!(b.commits[0].mine);
        assert!(b.commits[1].uncommitted);
        assert!(!b.commits[1].mine);
    }

    #[test]
    fn empty_output_is_empty() {
        assert_eq!(parse_porcelain("", None), Blame::default());
    }
}
