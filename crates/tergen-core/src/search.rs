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
    /// "files to include": comma-separated globs (`*.ts, src/**`); empty = all.
    pub include: String,
    /// "files to exclude": comma-separated globs, on top of .gitignore.
    pub exclude: String,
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

/// Split "a, b ,c" into globs. A bare name like `src` also covers everything
/// in a folder of that name at any depth (VS Code); `./src` only the root one.
fn globs(list: &str) -> Vec<String> {
    let mut out = Vec::new();
    for g in list.split(',').map(str::trim).filter(|g| !g.is_empty()) {
        let rooted = g.starts_with("./") || g.starts_with('/');
        let g = g.trim_start_matches("./").trim_end_matches('/');
        out.push(g.to_string());
        if !g.ends_with("/**") {
            out.push(format!("{g}/**"));
            if !rooted && !g.starts_with("**/") {
                out.push(format!("**/{g}/**"));
            }
        }
    }
    out
}

/// Globs as an `ignore` override rooted at the project; `negate` turns them
/// into excludes. A whitelist override would also un-ignore .gitignored
/// files, so includes are only checked per file (see `Filters::wants`).
fn override_of(
    root: &Path,
    list: &str,
    negate: bool,
    what: &str,
) -> Result<Option<ignore::overrides::Override>, String> {
    let gs = globs(list);
    if gs.is_empty() {
        return Ok(None);
    }
    let mut b = ignore::overrides::OverrideBuilder::new(root);
    b.case_insensitive(true).map_err(|e| e.to_string())?;
    for g in &gs {
        let g = if negate { format!("!{g}") } else { g.clone() };
        b.add(&g).map_err(|e| format!("{what}: {e}"))?;
    }
    b.build().map(Some).map_err(|e| format!("{what}: {e}"))
}

/// "files to include" / "files to exclude" for one query.
struct Filters {
    include: Option<ignore::overrides::Override>,
    exclude: Option<ignore::overrides::Override>,
}

impl Filters {
    fn new(root: &Path, q: &Query) -> Result<Self, String> {
        Ok(Self {
            include: override_of(root, &q.include, false, "files to include")?,
            exclude: override_of(root, &q.exclude, true, "files to exclude")?,
        })
    }

    fn wants(&self, path: &Path) -> bool {
        self.include.as_ref().is_none_or(|o| o.matched(path, false).is_whitelist())
    }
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
    let filters = Filters::new(root, q)?;

    let mut walk = ignore::WalkBuilder::new(&start);
    if let Some(o) = filters.exclude.clone() {
        walk.overrides(o);
    }
    walk.hidden(false)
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
            let (files, total_lines, total_matches, truncated, cancelled, filters) =
                (&files, &total_lines, &total_matches, &truncated, &cancelled, &filters);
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
                if !e.file_type().is_some_and(|t| t.is_file()) || !filters.wants(e.path()) {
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

/// What to replace: every match in `paths`, or only on `line` (1-based) of
/// the single path when given.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Replace {
    pub query: Query,
    pub replacement: String,
    /// Keep the matched text's case shape (`FOO` → `BAR`, `Foo` → `Bar`).
    pub preserve_case: bool,
    pub paths: Vec<String>,
    pub line: Option<u64>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceResult {
    pub files: usize,
    pub replaced: usize,
    /// Paths left alone (not UTF-8, unreadable) with the reason.
    pub skipped: Vec<[String; 2]>,
}

/// Same semantics as the search matcher, as a `regex::Regex` that supports
/// `$1` in the replacement.
fn replace_regex(q: &Query) -> Result<regex::Regex, String> {
    let mut pat = if q.regex { q.text.clone() } else { regex::escape(&q.text) };
    if q.whole_word {
        // What the search matcher's `word` does: unlike `\b`, a match may start
        // or end with a non-word character (`-x`).
        pat = format!(r"\b{{start-half}}(?:{pat})\b{{end-half}}");
    }
    regex::RegexBuilder::new(&pat)
        .case_insensitive(!q.case_sensitive)
        .multi_line(true)
        .build()
        .map_err(|e| e.to_string())
}

fn match_case(found: &str, with: String) -> String {
    let letters = || found.chars().filter(|c| c.is_alphabetic());
    if letters().next().is_none() {
        return with;
    }
    if letters().all(char::is_uppercase) && letters().count() > 1 {
        return with.to_uppercase();
    }
    if letters().all(char::is_lowercase) {
        return with.to_lowercase();
    }
    if found.chars().next().is_some_and(char::is_uppercase) {
        let mut c = with.chars();
        return c.next().map_or(String::new(), |f| f.to_uppercase().chain(c).collect());
    }
    with
}

/// Replace one line's matches (no terminator); returns the count.
fn replace_line(re: &regex::Regex, r: &Replace, line: &str, out: &mut String) -> usize {
    let mut n = 0;
    let mut at = 0;
    for caps in re.captures_iter(line) {
        let m = caps.get(0).expect("group 0");
        if m.is_empty() {
            continue;
        }
        out.push_str(&line[at..m.start()]);
        let mut with = String::new();
        if r.query.regex {
            caps.expand(&r.replacement, &mut with);
        } else {
            with.push_str(&r.replacement);
        }
        if r.preserve_case {
            with = match_case(m.as_str(), with);
        }
        out.push_str(&with);
        at = m.end();
        n += 1;
    }
    out.push_str(&line[at..]);
    n
}

/// Rewrite matches in files (search panel "Replace"). Matches line by line,
/// like the search, and keeps line endings and BOMs untouched.
pub fn replace(root: &Path, r: &Replace) -> Result<ReplaceResult, String> {
    if r.query.text.is_empty() {
        return Ok(ReplaceResult::default());
    }
    let re = replace_regex(&r.query)?;
    let mut res = ReplaceResult::default();
    for rel in &r.paths {
        let path = crate::workspace::resolve(root, rel).map_err(|e| e.to_string())?;
        let text = match std::fs::read(&path).map(String::from_utf8) {
            Ok(Ok(t)) if !t.contains('\0') => t,
            Ok(_) => {
                res.skipped.push([rel.clone(), "binary or not UTF-8".into()]);
                continue;
            }
            Err(e) => {
                res.skipped.push([rel.clone(), e.to_string()]);
                continue;
            }
        };
        let mut out = String::with_capacity(text.len());
        let mut n = 0;
        for (i, raw) in text.split_inclusive('\n').enumerate() {
            let body = raw.trim_end_matches(['\n', '\r']);
            if r.line.is_some_and(|l| l != i as u64 + 1) {
                out.push_str(raw);
                continue;
            }
            n += replace_line(&re, r, body, &mut out);
            out.push_str(&raw[body.len()..]);
        }
        if n > 0 {
            crate::workspace::write_bytes(root, rel, out.as_bytes()).map_err(|e| e.to_string())?;
            res.files += 1;
            res.replaced += n;
        }
    }
    Ok(res)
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

    fn rep(text: &str, with: &str, path: &str) -> Replace {
        Replace {
            query: q(text),
            replacement: with.into(),
            paths: vec![path.into()],
            ..Default::default()
        }
    }

    #[test]
    fn replaces_in_files_keeping_line_endings() {
        let dir = project();
        let r = replace(dir.path(), &rep("foo", "bar", "src/deep/b.rs")).unwrap();
        assert_eq!((r.files, r.replaced), (1, 1));
        assert_eq!(
            fs::read_to_string(dir.path().join("src/deep/b.rs")).unwrap(),
            "fn bar() {}\r\n"
        );
        // Only one line; case preserved; regex groups.
        let mut one = rep("foo", "qux", "src/a.ts");
        one.line = Some(2);
        one.preserve_case = true;
        assert_eq!(replace(dir.path(), &one).unwrap().replaced, 3);
        let a = fs::read_to_string(dir.path().join("src/a.ts")).unwrap();
        assert_eq!(a, "const Foo = 1;\n  let qux = Qux + qux;\nfoobar\n");
        let mut re = rep("(f)oo(bar)", "$2$1", "src/a.ts");
        re.query.regex = true;
        assert_eq!(replace(dir.path(), &re).unwrap().replaced, 1);
        assert!(fs::read_to_string(dir.path().join("src/a.ts")).unwrap().ends_with("barf\n"));
        let bin = replace(dir.path(), &rep("foo", "x", "bin.dat")).unwrap();
        assert_eq!(bin.skipped.len(), 1);
    }

    #[test]
    fn whole_word_replace_matches_the_search() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a.txt"), "run -x\na-x\n").unwrap();
        let word = Query { whole_word: true, ..q("-x") };
        let found = run(dir.path(), &word, &[]).unwrap();
        assert_eq!(found.files[0].lines.iter().map(|l| l.line).collect::<Vec<_>>(), [1]);
        let mut r = rep("-x", "-y", "a.txt");
        r.query.whole_word = true;
        assert_eq!(replace(dir.path(), &r).unwrap().replaced, 1);
        assert_eq!(fs::read_to_string(dir.path().join("a.txt")).unwrap(), "run -y\na-x\n");
    }

    #[test]
    fn folder_globs_match_nested_folders() {
        let dir = project();
        let deep = Query { include: "deep".into(), ..q("foo") };
        let r = run(dir.path(), &deep, &exclude()).unwrap();
        assert_eq!(r.files.iter().map(|f| &f.path[..]).collect::<Vec<_>>(), ["src/deep/b.rs"]);
        let rooted = Query { include: "./deep".into(), ..q("foo") };
        assert!(run(dir.path(), &rooted, &exclude()).unwrap().files.is_empty());
    }

    #[test]
    fn include_and_exclude_globs() {
        let dir = project();
        let only_ts = Query { include: "*.ts".into(), ..q("foo") };
        let r = run(dir.path(), &only_ts, &exclude()).unwrap();
        assert!(r.files.iter().all(|f| f.path.ends_with(".ts")) && !r.files.is_empty());
        let no_src = Query { exclude: "src".into(), ..q("foo") };
        let r = run(dir.path(), &no_src, &exclude()).unwrap();
        assert!(r.files.iter().all(|f| !f.path.starts_with("src/")));
        assert!(!r.files.is_empty());
    }
}
