//! `.editorconfig` support (editor-plan.md feature 15): the properties that
//! apply to one file, read from its folder up to a `root = true` file or the
//! project root. Globs follow the EditorConfig spec: `*`, `**`, `?`,
//! `[abc]`, `[!abc]`, `{a,b}` and `{1..3}`.

use regex::Regex;
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EditorConfig {
    /// "tab" or "space".
    pub indent_style: Option<String>,
    pub indent_size: Option<u32>,
    pub tab_width: Option<u32>,
    /// "lf", "crlf" or "cr".
    pub end_of_line: Option<String>,
    pub insert_final_newline: Option<bool>,
    pub trim_trailing_whitespace: Option<bool>,
}

impl EditorConfig {
    pub fn is_empty(&self) -> bool {
        *self == Self::default()
    }
}

struct Section {
    glob: String,
    props: Vec<(String, String)>,
}

struct File {
    root: bool,
    sections: Vec<Section>,
}

fn parse(src: &str) -> File {
    let mut file = File { root: false, sections: Vec::new() };
    for raw in src.lines() {
        let line = raw.trim();
        if line.is_empty() || line.starts_with('#') || line.starts_with(';') {
            continue;
        }
        if line.starts_with('[') && line.ends_with(']') {
            file.sections
                .push(Section { glob: line[1..line.len() - 1].to_string(), props: vec![] });
            continue;
        }
        let Some((k, v)) = line.split_once('=') else { continue };
        let key = k.trim().to_ascii_lowercase();
        let value = v.trim().to_string();
        match file.sections.last_mut() {
            Some(s) => s.props.push((key, value)),
            None if key == "root" => file.root = value.eq_ignore_ascii_case("true"),
            None => {}
        }
    }
    file
}

/// A compiled section glob, plus the numeric ranges its `{n..m}` groups must fall in.
struct Glob {
    re: Regex,
    ranges: Vec<(i64, i64)>,
}

fn compile(glob: &str) -> Option<Glob> {
    let mut g = glob.to_string();
    // No slash: matches the file name in any folder. Otherwise relative to the
    // .editorconfig's folder.
    if !g.contains('/') {
        g = format!("**/{g}");
    } else if let Some(rest) = g.strip_prefix('/') {
        g = rest.to_string();
    }
    let chars: Vec<char> = g.chars().collect();
    let mut re = String::from("^");
    let mut ranges = Vec::new();
    let mut depth = 0usize;
    let mut i = 0;
    while i < chars.len() {
        let c = chars[i];
        match c {
            '\\' if i + 1 < chars.len() => {
                re.push_str(&regex::escape(&chars[i + 1].to_string()));
                i += 1;
            }
            '*' if chars.get(i + 1) == Some(&'*') => {
                if chars.get(i + 2) == Some(&'/') {
                    re.push_str("(?:.*/)?");
                    i += 2;
                } else {
                    re.push_str(".*");
                    i += 1;
                }
            }
            '*' => re.push_str("[^/]*"),
            '?' => re.push_str("[^/]"),
            '[' => {
                let close = chars[i + 1..].iter().position(|&c| c == ']').map(|p| p + i + 1);
                match close {
                    Some(end) if !chars[i + 1..end].contains(&'/') => {
                        let mut body: String = chars[i + 1..end].iter().collect();
                        let neg = body.starts_with('!');
                        if neg {
                            body.remove(0);
                        }
                        let body = body.replace('\\', "\\\\").replace('[', "\\[");
                        re.push_str(&format!("[{}{}]", if neg { "^" } else { "" }, body));
                        i = end;
                    }
                    _ => re.push_str("\\["),
                }
            }
            '{' => {
                let close = chars[i + 1..].iter().position(|&c| c == '}').map(|p| p + i + 1);
                let body: Option<String> = close.map(|e| chars[i + 1..e].iter().collect());
                let range = body.as_deref().and_then(|b| {
                    let (a, z) = b.split_once("..")?;
                    Some((a.parse::<i64>().ok()?, z.parse::<i64>().ok()?))
                });
                if let (Some(end), Some((a, z))) = (close, range) {
                    re.push_str("([+-]?\\d+)");
                    ranges.push((a.min(z), a.max(z)));
                    i = end;
                } else if close.is_some_and(|e| chars[i + 1..e].contains(&',')) {
                    re.push_str("(?:");
                    depth += 1;
                } else {
                    re.push_str("\\{");
                }
            }
            ',' if depth > 0 => re.push('|'),
            '}' if depth > 0 => {
                re.push(')');
                depth -= 1;
            }
            c => re.push_str(&regex::escape(&c.to_string())),
        }
        i += 1;
    }
    re.push('$');
    Some(Glob { re: Regex::new(&re).ok()?, ranges })
}

fn matches(glob: &str, rel: &str) -> bool {
    let Some(g) = compile(glob) else { return false };
    let Some(caps) = g.re.captures(rel) else { return false };
    g.ranges.iter().enumerate().all(|(i, (a, z))| {
        caps.get(i + 1)
            .and_then(|m| m.as_str().parse::<i64>().ok())
            .is_some_and(|n| n >= *a && n <= *z)
    })
}

fn apply(out: &mut HashMap<String, String>, file: &File, rel: &str) {
    for s in &file.sections {
        if matches(&s.glob, rel) {
            for (k, v) in &s.props {
                out.insert(k.clone(), v.clone());
            }
        }
    }
}

fn finish(props: HashMap<String, String>) -> EditorConfig {
    let get = |k: &str| {
        props.get(k).map(|v| v.to_ascii_lowercase()).filter(|v| v != "unset" && !v.is_empty())
    };
    let num = |k: &str| get(k).and_then(|v| v.parse::<u32>().ok()).filter(|n| (1..=16).contains(n));
    let flag = |k: &str| match get(k).as_deref() {
        Some("true") => Some(true),
        Some("false") => Some(false),
        _ => None,
    };
    let indent_style = get("indent_style").filter(|v| v == "tab" || v == "space");
    let tab_width = num("tab_width");
    let indent_size = match get("indent_size").as_deref() {
        Some("tab") => tab_width,
        _ => num("indent_size"),
    };
    EditorConfig {
        indent_style,
        // indent_size defaults to tab_width and the other way round.
        tab_width: tab_width.or(indent_size),
        indent_size: indent_size.or(tab_width),
        end_of_line: get("end_of_line").filter(|v| matches!(v.as_str(), "lf" | "crlf" | "cr")),
        insert_final_newline: flag("insert_final_newline"),
        trim_trailing_whitespace: flag("trim_trailing_whitespace"),
    }
}

/// Properties for project-relative `path` (with `/`), from `.editorconfig`
/// files between the file and `root`.
pub fn resolve(root: &Path, path: &str) -> EditorConfig {
    // Folders from the file's up to the project root.
    let parts: Vec<&str> = path.split('/').filter(|p| !p.is_empty()).collect();
    let mut files: Vec<(String, File)> = Vec::new();
    for depth in (0..parts.len()).rev() {
        let dir_rel = parts[..depth].join("/");
        let dir = if dir_rel.is_empty() { root.to_path_buf() } else { root.join(&dir_rel) };
        let Ok(src) = std::fs::read_to_string(dir.join(".editorconfig")) else { continue };
        let file = parse(&src);
        let is_root = file.root;
        let rel = parts[depth..].join("/");
        files.push((rel, file));
        if is_root {
            break;
        }
    }
    let mut props = HashMap::new();
    // Outermost first, so closer files win.
    for (rel, file) in files.iter().rev() {
        apply(&mut props, file, rel);
    }
    finish(props)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn globs() {
        assert!(matches("*", "a/b/c.ts"));
        assert!(matches("*.{js,ts}", "src/x.ts"));
        assert!(!matches("*.{js,ts}", "src/x.rs"));
        assert!(matches("*.md", "README.md"));
        assert!(matches("lib/**.js", "lib/a/b.js"));
        assert!(!matches("lib/*.js", "lib/a/b.js"));
        assert!(matches("lib/*.js", "lib/b.js"));
        assert!(matches("/Makefile", "Makefile"));
        assert!(!matches("/Makefile", "sub/Makefile"));
        assert!(matches("Makefile", "sub/Makefile"));
        assert!(matches("file{1..3}.txt", "file2.txt"));
        assert!(!matches("file{1..3}.txt", "file4.txt"));
        assert!(matches("[!a]*.c", "b.c"));
        assert!(!matches("[!a]*.c", "a.c"));
        assert!(matches("?.py", "x.py"));
        assert!(matches("{package.json,.travis.yml}", "package.json"));
    }

    #[test]
    fn resolves_nested_files() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        std::fs::write(
            root.join(".editorconfig"),
            "root = true\n\n[*]\nindent_style = space\nindent_size = 2\nend_of_line = lf\ninsert_final_newline = true\n\n[*.md]\ntrim_trailing_whitespace = false\n\n[Makefile]\nindent_style = tab\n",
        )
        .unwrap();
        std::fs::create_dir_all(root.join("go/pkg")).unwrap();
        std::fs::write(
            root.join("go/.editorconfig"),
            "[*.go]\nindent_style = tab\nindent_size = 8\n",
        )
        .unwrap();

        let ts = resolve(root, "src/a.ts");
        assert_eq!(ts.indent_style.as_deref(), Some("space"));
        assert_eq!(ts.indent_size, Some(2));
        assert_eq!(ts.tab_width, Some(2));
        assert_eq!(ts.end_of_line.as_deref(), Some("lf"));
        assert_eq!(ts.insert_final_newline, Some(true));
        assert_eq!(ts.trim_trailing_whitespace, None);

        assert_eq!(resolve(root, "README.md").trim_trailing_whitespace, Some(false));
        assert_eq!(resolve(root, "Makefile").indent_style.as_deref(), Some("tab"));

        let go = resolve(root, "go/pkg/main.go");
        assert_eq!(go.indent_style.as_deref(), Some("tab"));
        assert_eq!(go.indent_size, Some(8));
        assert_eq!(go.end_of_line.as_deref(), Some("lf"));
    }

    #[test]
    fn stops_at_root_and_handles_unset() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        std::fs::write(root.join(".editorconfig"), "[*]\nindent_size = 4\n").unwrap();
        std::fs::create_dir_all(root.join("sub")).unwrap();
        std::fs::write(root.join("sub/.editorconfig"), "root=true\n[*]\nindent_style=tab\n")
            .unwrap();
        let c = resolve(root, "sub/x.c");
        assert_eq!(c.indent_style.as_deref(), Some("tab"));
        assert_eq!(c.indent_size, None);

        std::fs::write(root.join("sub/.editorconfig"), "[*]\nindent_size = unset\n").unwrap();
        assert_eq!(resolve(root, "sub/x.c").indent_size, None);
        assert!(resolve(tmp.path(), "nothing/here.txt").indent_size == Some(4));
    }
}
