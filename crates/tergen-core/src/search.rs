//! Project-wide text search (features.md §16 V1.1): on demand, no index.
//! Uses ripgrep's own libraries (`ignore` for the `.gitignore`-aware parallel
//! walk, `grep-searcher` + `grep-regex` for matching), so nothing has to be
//! installed and results match what `rg` would find.

use grep_matcher::Matcher;
use grep_regex::RegexMatcherBuilder;
use grep_searcher::sinks::Lossy;
use grep_searcher::{BinaryDetection, SearcherBuilder};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Mutex;

/// Stop after this many matching lines in total, and per file.
pub const MAX_LINES: usize = 2_000;
pub const MAX_LINES_PER_FILE: usize = 200;
/// Files larger than this are skipped (minified bundles, dumps).
pub const MAX_FILE_BYTES: u64 = 16 * 1024 * 1024;
/// Preview lines longer than this are cut around the first match.
const PREVIEW_CHARS: usize = 240;
const PREVIEW_BEFORE: usize = 40;

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Query {
    pub text: String,
    pub case_sensitive: bool,
    pub whole_word: bool,
    pub regex: bool,
    /// Project-relative folder to search in; empty = the whole project.
    pub scope: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LineHit {
    /// 1-based line number.
    pub line: u64,
    /// 1-based column (UTF-16 units, like the editor) of the first match.
    pub col: u32,
    /// The line, leading whitespace trimmed, cut around the match if long.
    pub text: String,
    /// Match ranges in `text`, as UTF-16 offsets `[start, end)`.
    pub ranges: Vec<[u32; 2]>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileHits {
    /// Project-relative path with `/`.
    pub path: String,
    pub lines: Vec<LineHit>,
    /// Total matches in the file (can exceed what `lines` shows).
    pub matches: usize,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub files: Vec<FileHits>,
    pub matches: usize,
    /// Hit a limit: more matches exist than were returned.
    pub truncated: bool,
    /// A newer search started; this result is partial and should be dropped.
    pub cancelled: bool,
}

/// Build the matcher; the error is shown under the search box.
fn matcher(q: &Query) -> Result<grep_regex::RegexMatcher, String> {
    RegexMatcherBuilder::new()
        .case_insensitive(!q.case_sensitive)
        .word(q.whole_word)
        .fixed_strings(!q.regex)
        .multi_line(true) // ^ and $ match at line ends, as in rg
        .line_terminator(Some(b'\n'))
        .build(&q.text)
        .map_err(|e| {
            // Regex errors are multi-line with a caret; the last line says what's wrong.
            let msg = e.to_string();
            let last = msg.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or(&msg);
            last.trim().trim_start_matches("error: ").to_string()
        })
}

fn utf16_len(s: &str) -> u32 {
    s.encode_utf16().count() as u32
}

/// Preview text and UTF-16 ranges for byte ranges found in `line`.
fn preview(line: &str, found: &[(usize, usize)]) -> (String, Vec<[u32; 2]>, u32) {
    let line = line.trim_end_matches(['\n', '\r']);
    let first = found.first().map(|r| r.0).unwrap_or(0).min(line.len());
    let col = utf16_len(&line[..first]) + 1;
    let indent = line.len() - line.trim_start().len();
    let mut start = indent.min(first);
    // Long line: start a little before the first match, on a char boundary.
    if line[start..].chars().count() > PREVIEW_CHARS {
        let before: Vec<(usize, char)> = line[start..first].char_indices().collect();
        if before.len() > PREVIEW_BEFORE {
            start += before[before.len() - PREVIEW_BEFORE].0;
        }
    }
    let mut end = line.len();
    if let Some((i, _)) = line[start..].char_indices().nth(PREVIEW_CHARS) {
        end = start + i;
    }
    let text = &line[start..end];
    let cut_start = start > indent;
    let shift = u32::from(cut_start); // the leading "…"
    let ranges = found
        .iter()
        .filter(|(s, e)| *s >= start && *e <= end && s < e)
        .map(|(s, e)| [utf16_len(&line[start..*s]) + shift, utf16_len(&line[start..*e]) + shift])
        .collect();
    let mut out = String::new();
    if cut_start {
        out.push('…');
    }
    out.push_str(text);
    if end < line.len() {
        out.push('…');
    }
    (out, ranges, col)
}

/// Search the project. Blocking; run it off the UI thread. Setting `stop`
/// (a newer search started) ends it early with `cancelled`.
pub fn run(
    root: &Path,
    q: &Query,
    exclude: &[String],
    stop: &AtomicBool,
) -> Result<SearchResult, String> {
    if q.text.is_empty() {
        return Ok(SearchResult::default());
    }
    let matcher = matcher(q)?;
    let start = match q.scope.as_deref().filter(|s| !s.is_empty()) {
        Some(s) => crate::workspace::resolve(root, s).map_err(|e| e.to_string())?,
        None => root.to_path_buf(),
    };

    let files = Mutex::new(Vec::<FileHits>::new());
    let total_lines = AtomicUsize::new(0);
    let total_matches = AtomicUsize::new(0);
    let truncated = AtomicBool::new(false);
    let cancelled = AtomicBool::new(false);
    let exclude: Vec<String> = exclude.to_vec();

    ignore::WalkBuilder::new(&start)
        .hidden(false)
        .require_git(false)
        .follow_links(false)
        .filter_entry(move |e| {
            let name = e.file_name().to_string_lossy();
            name != ".git" && !(e.depth() > 0 && exclude.iter().any(|x| x == &*name))
        })
        .build_parallel()
        .run(|| {
            let matcher = matcher.clone();
            let mut searcher = SearcherBuilder::new()
                .binary_detection(BinaryDetection::quit(b'\x00'))
                .line_number(true)
                .build();
            let (files, total_lines, total_matches, truncated, cancelled) =
                (&files, &total_lines, &total_matches, &truncated, &cancelled);
            Box::new(move |entry| {
                use ignore::WalkState;
                if stop.load(Ordering::Relaxed) {
                    cancelled.store(true, Ordering::Relaxed);
                    return WalkState::Quit;
                }
                if total_lines.load(Ordering::Relaxed) >= MAX_LINES {
                    truncated.store(true, Ordering::Relaxed);
                    return WalkState::Quit;
                }
                let Ok(e) = entry else { return WalkState::Continue };
                if !e.file_type().is_some_and(|t| t.is_file()) {
                    return WalkState::Continue;
                }
                if e.metadata().map(|m| m.len() > MAX_FILE_BYTES).unwrap_or(true) {
                    return WalkState::Continue;
                }
                let Some(rel) = crate::workspace::relative(root, e.path()) else {
                    return WalkState::Continue;
                };
                let mut hits = FileHits { path: rel, lines: Vec::new(), matches: 0 };
                let _ = searcher.search_path(
                    &matcher,
                    e.path(),
                    Lossy(|lnum, line| {
                        let mut found = Vec::new();
                        let _ = matcher.find_iter(line.as_bytes(), |m| {
                            found.push((m.start(), m.end()));
                            true
                        });
                        if found.is_empty() {
                            return Ok(true);
                        }
                        hits.matches += found.len();
                        if hits.lines.len() >= MAX_LINES_PER_FILE {
                            truncated.store(true, Ordering::Relaxed);
                            return Ok(true); // keep counting
                        }
                        if total_lines.fetch_add(1, Ordering::Relaxed) >= MAX_LINES {
                            truncated.store(true, Ordering::Relaxed);
                            return Ok(false);
                        }
                        let (text, ranges, col) = preview(line, &found);
                        hits.lines.push(LineHit { line: lnum, col, text, ranges });
                        Ok(!stop.load(Ordering::Relaxed))
                    }),
                );
                if !hits.lines.is_empty() {
                    total_matches.fetch_add(hits.matches, Ordering::Relaxed);
                    files.lock().unwrap().push(hits);
                }
                WalkState::Continue
            })
        });

    let mut files = files.into_inner().unwrap();
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(SearchResult {
        files,
        matches: total_matches.into_inner(),
        truncated: truncated.into_inner(),
        cancelled: cancelled.into_inner() || stop.load(Ordering::SeqCst),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn project() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path();
        fs::create_dir_all(p.join("src/deep")).unwrap();
        fs::create_dir_all(p.join("node_modules/x")).unwrap();
        fs::write(p.join("src/a.ts"), "const Foo = 1;\n  let foo = Foo + foo;\nfoobar\n").unwrap();
        fs::write(p.join("src/deep/b.rs"), "fn foo() {}\r\n").unwrap();
        fs::write(p.join("node_modules/x/c.js"), "foo\n").unwrap();
        fs::write(p.join("ignored.log"), "foo\n").unwrap();
        fs::write(p.join(".gitignore"), "*.log\n").unwrap();
        fs::write(p.join("bin.dat"), b"foo\x00\x01\x02").unwrap();
        fs::write(p.join("utf.txt"), "héllo wörld foo\n").unwrap();
        dir
    }

    fn q(text: &str) -> Query {
        Query { text: text.into(), ..Default::default() }
    }

    fn run(root: &Path, q: &Query, exclude: &[String]) -> Result<SearchResult, String> {
        super::run(root, q, exclude, &AtomicBool::new(false))
    }

    fn exclude() -> Vec<String> {
        vec!["node_modules".into()]
    }

    #[test]
    fn finds_literal_case_insensitive_and_skips_ignored() {
        let dir = project();
        let r = run(dir.path(), &q("foo"), &exclude()).unwrap();
        let paths: Vec<&str> = r.files.iter().map(|f| f.path.as_str()).collect();
        assert_eq!(paths, ["src/a.ts", "src/deep/b.rs", "utf.txt"]);
        let a = &r.files[0];
        assert_eq!(a.lines.len(), 3);
        assert_eq!(a.matches, 5);
        // Leading whitespace trimmed; ranges point into the preview.
        assert_eq!(a.lines[1].text, "let foo = Foo + foo;");
        assert_eq!(a.lines[1].col, 7);
        assert_eq!(a.lines[1].ranges, vec![[4, 7], [10, 13], [16, 19]]);
        assert_eq!(r.files[1].lines[0].text, "fn foo() {}");
        assert!(!r.truncated && !r.cancelled);
    }

    #[test]
    fn case_word_and_regex_options() {
        let dir = project();
        let case = Query { case_sensitive: true, ..q("Foo") };
        let r = run(dir.path(), &case, &exclude()).unwrap();
        assert_eq!(r.matches, 2);
        let word = Query { whole_word: true, ..q("foo") };
        let r = run(dir.path(), &word, &exclude()).unwrap();
        assert!(r.files[0].lines.iter().all(|l| l.text != "foobar"));
        let re = Query { regex: true, ..q(r"fo+bar$") };
        let r = run(dir.path(), &re, &exclude()).unwrap();
        assert_eq!(r.matches, 1);
        // Literal mode doesn't treat the text as a pattern.
        let r = run(dir.path(), &q("fo+"), &exclude()).unwrap();
        assert_eq!(r.matches, 0);
        assert!(run(dir.path(), &Query { regex: true, ..q("(") }, &exclude()).is_err());
    }

    #[test]
    fn scope_and_utf16_columns() {
        let dir = project();
        let scoped = Query { scope: Some("src/deep".into()), ..q("foo") };
        let r = run(dir.path(), &scoped, &exclude()).unwrap();
        assert_eq!(r.files.len(), 1);
        assert_eq!(r.files[0].path, "src/deep/b.rs");
        let r = run(dir.path(), &q("wörld"), &exclude()).unwrap();
        assert_eq!(r.files[0].lines[0].col, 7);
        assert_eq!(r.files[0].lines[0].ranges, vec![[6, 11]]);
        assert!(run(dir.path(), &Query { scope: Some("../".into()), ..q("x") }, &[]).is_err());
    }

    #[test]
    fn long_lines_are_cut_around_the_match() {
        let dir = tempfile::tempdir().unwrap();
        let line = format!("{}needle{}\n", "a".repeat(500), "b".repeat(500));
        fs::write(dir.path().join("min.js"), line).unwrap();
        let r = run(dir.path(), &q("needle"), &[]).unwrap();
        let hit = &r.files[0].lines[0];
        assert!(hit.text.starts_with('…') && hit.text.ends_with('…'));
        let [s, e] = hit.ranges[0];
        let units: Vec<u16> = hit.text.encode_utf16().collect();
        assert_eq!(String::from_utf16(&units[s as usize..e as usize]).unwrap(), "needle");
        assert_eq!(hit.col, 501);
    }

    #[test]
    fn stop_cancels() {
        let dir = project();
        let r = super::run(dir.path(), &q("foo"), &exclude(), &AtomicBool::new(true)).unwrap();
        assert!(r.cancelled);
        assert!(r.files.is_empty());
    }

    #[test]
    fn limits_mark_truncated() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("many.txt"), "x\n".repeat(MAX_LINES_PER_FILE + 10)).unwrap();
        let r = run(dir.path(), &q("x"), &[]).unwrap();
        assert_eq!(r.files[0].lines.len(), MAX_LINES_PER_FILE);
        assert_eq!(r.files[0].matches, MAX_LINES_PER_FILE + 10);
        assert!(r.truncated);
    }
}
