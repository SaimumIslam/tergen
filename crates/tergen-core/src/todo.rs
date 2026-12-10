//! The Todos view (editor-plan.md feature 3): TODO-style tags in comments
//! across the project. Runs on the project search engine, so it follows the
//! same ignore rules, size caps and cancel flag.

use crate::search::{self, Query};
use serde::Serialize;
use std::path::Path;
use std::sync::atomic::AtomicBool;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TodoItem {
    pub path: String,
    pub line: u64,
    /// 1-based UTF-16 column of the tag.
    pub col: u32,
    pub tag: String,
    /// The comment from the tag on.
    pub text: String,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TodoScan {
    pub items: Vec<TodoItem>,
    pub truncated: bool,
    pub cancelled: bool,
}

/// A tag right after a comment marker: `// TODO`, `# FIXME:`, `/* HACK`,
/// ` * NOTE`, `<!-- BUG`, `-- XXX`, `; TODO`.
pub fn pattern(tags: &[String]) -> Option<String> {
    let tags: Vec<String> = tags
        .iter()
        .filter(|t| !t.is_empty() && t.chars().all(|c| c.is_alphanumeric() || c == '_'))
        .cloned()
        .collect();
    if tags.is_empty() {
        return None;
    }
    Some(format!(r"(?://+!?|#+|<!--|/\*+!?|^\s*\*+|--|;+)\s*@?\b({})\b", tags.join("|")))
}

/// Characters that make a path unsafe to pass as an include glob.
fn plain_path(p: &str) -> bool {
    !p.contains([',', '*', '?', '[', ']', '{', '}', '\\'])
}

/// Scan the whole project, or only `paths` (project-relative) when given.
pub fn scan(
    root: &Path,
    tags: &[String],
    paths: Option<&[String]>,
    exclude: &[String],
    stop: &AtomicBool,
) -> Result<TodoScan, String> {
    let Some(text) = pattern(tags) else { return Ok(TodoScan::default()) };
    let include = match paths {
        Some([]) => return Ok(TodoScan::default()),
        Some(ps) if ps.iter().all(|p| plain_path(p)) => {
            ps.iter().map(|p| format!("./{p}")).collect::<Vec<_>>().join(",")
        }
        _ => String::new(),
    };
    let q = Query {
        text,
        case_sensitive: true,
        whole_word: false,
        regex: true,
        scope: None,
        include,
        exclude: String::new(),
    };
    let r = search::run(root, &q, exclude, stop)?;
    let re = regex::Regex::new(&format!(r"\b({})\b", tags.join("|"))).map_err(|e| e.to_string())?;
    let mut items = Vec::new();
    for f in r.files {
        if let Some(ps) = paths {
            if !ps.iter().any(|p| p == &f.path) {
                continue;
            }
        }
        for l in f.lines {
            // The tag inside the match: the first range's text.
            let Some(m) = re.find(&l.text) else { continue };
            let utf16_col = l.text[..m.start()].encode_utf16().count() as u32;
            let rest = l.text[m.start()..].trim_end();
            let rest = rest.trim_end_matches("*/").trim_end_matches("-->").trim_end();
            items.push(TodoItem {
                path: f.path.clone(),
                line: l.line,
                col: utf16_col + 1,
                tag: m.as_str().to_string(),
                text: rest.to_string(),
            });
        }
    }
    items.sort_by(|a, b| a.path.cmp(&b.path).then(a.line.cmp(&b.line)));
    Ok(TodoScan { items, truncated: r.truncated, cancelled: r.cancelled })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tags() -> Vec<String> {
        crate::settings::DEFAULT_TODO_TAGS.map(String::from).to_vec()
    }

    #[test]
    fn pattern_needs_a_comment_marker() {
        let re = regex::Regex::new(&pattern(&tags()).unwrap()).unwrap();
        for yes in ["// TODO: x", "# FIXME", "/* HACK */", "  * NOTE y", "<!-- BUG -->", "-- XXX"] {
            assert!(re.is_match(yes), "{yes}");
        }
        for no in ["const TODO = 1", "TODOS // x", "// TODOS later"] {
            assert!(!re.is_match(no), "{no}");
        }
    }

    #[test]
    fn scans_files() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("a.ts"), "let a = 1; // TODO: one\nconst TODO = 2;\n")
            .unwrap();
        std::fs::write(d.path().join("b.py"), "# FIXME two\n").unwrap();
        let stop = AtomicBool::new(false);
        let all = scan(d.path(), &tags(), None, &[], &stop).unwrap();
        assert_eq!(all.items.len(), 2);
        assert_eq!(all.items[0].tag, "TODO");
        assert_eq!(all.items[0].text, "TODO: one");
        let only = scan(d.path(), &tags(), Some(&["b.py".into()]), &[], &stop).unwrap();
        assert_eq!(only.items.len(), 1);
        assert_eq!(only.items[0].tag, "FIXME");
    }
}
