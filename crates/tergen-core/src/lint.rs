//! Project linters run on save (editor-plan.md feature 5). Uses the linter
//! the project already has (eslint, biome, ruff, clippy) and maps its JSON
//! output to editor diagnostics. Nothing is installed or downloaded.

use crate::tools;
use serde::Serialize;
use serde_json::Value;
use std::path::Path;
use std::time::Duration;

const TIMEOUT: Duration = Duration::from_secs(30);
const CLIPPY_TIMEOUT: Duration = Duration::from_secs(180);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Error,
    Warning,
    Info,
}

/// Positions are 1-based lines and columns.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostic {
    pub line: u32,
    pub col: u32,
    pub end_line: u32,
    pub end_col: u32,
    pub severity: Severity,
    pub message: String,
    pub code: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LintResult {
    pub tool: String,
    pub diagnostics: Vec<Diagnostic>,
}

fn ext(path: &str) -> &str {
    path.rsplit_once('.').map(|(_, e)| e).unwrap_or("")
}

const JS_EXT: &[&str] = &["js", "jsx", "ts", "tsx", "mjs", "cjs", "mts", "cts", "vue", "svelte"];
const BIOME_CONFIG: &[&str] = &["biome.json", "biome.jsonc"];
const ESLINT_CONFIG: &[&str] = &[
    "eslint.config.js",
    "eslint.config.mjs",
    "eslint.config.cjs",
    "eslint.config.ts",
    "eslint.config.mts",
    ".eslintrc",
    ".eslintrc.js",
    ".eslintrc.cjs",
    ".eslintrc.json",
    ".eslintrc.yml",
    ".eslintrc.yaml",
];

/// Lint `rel` with the first allowed tool the project has. None: no tool.
pub fn lint(root: &Path, rel: &str, allowed: &[String]) -> Option<Result<LintResult, String>> {
    let ok = |t: &str| allowed.iter().any(|a| a == t);
    let (abs, dir) = tools::locate(root, rel);
    let e = ext(rel);
    if JS_EXT.contains(&e) || (e == "json" && ok("biome")) {
        if ok("biome") && tools::has_config(root, &dir, BIOME_CONFIG).is_some() {
            if let Some(exe) = tools::find("biome", root, &dir) {
                return Some(run_biome(&exe, root, &abs));
            }
        }
        if e != "json" && ok("eslint") && tools::has_config(root, &dir, ESLINT_CONFIG).is_some() {
            if let Some(exe) = tools::find_local("eslint", root, &dir) {
                return Some(run_eslint(&exe, root, &abs));
            }
        }
        return None;
    }
    if (e == "py" || e == "pyi") && ok("ruff") {
        let exe = tools::find("ruff", root, &dir)?;
        return Some(run_ruff(&exe, root, &abs));
    }
    if e == "rs" && ok("clippy") {
        let manifest = tools::has_config(root, &dir, &["Cargo.toml"])?;
        let exe = tools::find_on_path("cargo")?;
        return Some(run_clippy(&exe, manifest.parent().unwrap_or(root), &abs));
    }
    None
}

fn text(b: &[u8]) -> String {
    String::from_utf8_lossy(b).into_owned()
}

fn json_or_err(out: &tools::Output, tool: &str) -> Result<Value, String> {
    serde_json::from_slice(&out.stdout).map_err(|_| {
        let err = text(&out.stderr);
        let first = err.lines().find(|l| !l.trim().is_empty()).unwrap_or("no output");
        format!("{tool}: {first}")
    })
}

fn run_biome(exe: &Path, root: &Path, abs: &Path) -> Result<LintResult, String> {
    let p = abs.to_string_lossy();
    let out = tools::run(
        exe,
        &["lint", "--reporter=json", "--max-diagnostics=500", &p],
        root,
        None,
        TIMEOUT,
    )
    .map_err(|e| e.to_string())?;
    Ok(LintResult { tool: "biome".into(), diagnostics: parse_biome(&json_or_err(&out, "biome")?) })
}

pub fn parse_biome(v: &Value) -> Vec<Diagnostic> {
    let mut out = Vec::new();
    for d in v["diagnostics"].as_array().into_iter().flatten() {
        let loc = &d["location"];
        let (Some(l), Some(c)) = (loc["start"]["line"].as_u64(), loc["start"]["column"].as_u64())
        else {
            continue;
        };
        let el = loc["end"]["line"].as_u64().unwrap_or(l);
        let ec = loc["end"]["column"].as_u64().unwrap_or(c);
        out.push(Diagnostic {
            line: l as u32,
            col: c as u32,
            end_line: el as u32,
            end_col: ec as u32,
            severity: match d["severity"].as_str() {
                Some("error") | Some("fatal") => Severity::Error,
                Some("warning") => Severity::Warning,
                _ => Severity::Info,
            },
            message: d["message"].as_str().unwrap_or("").to_string(),
            code: d["category"].as_str().map(|c| c.trim_start_matches("lint/").to_string()),
        });
    }
    out
}

fn run_eslint(exe: &Path, root: &Path, abs: &Path) -> Result<LintResult, String> {
    let p = abs.to_string_lossy();
    let out = tools::run(exe, &["--format", "json", "--no-color", &p], root, None, TIMEOUT)
        .map_err(|e| e.to_string())?;
    Ok(LintResult {
        tool: "eslint".into(),
        diagnostics: parse_eslint(&json_or_err(&out, "eslint")?),
    })
}

pub fn parse_eslint(v: &Value) -> Vec<Diagnostic> {
    let mut out = Vec::new();
    for f in v.as_array().into_iter().flatten() {
        for m in f["messages"].as_array().into_iter().flatten() {
            let l = m["line"].as_u64().unwrap_or(1) as u32;
            let c = m["column"].as_u64().unwrap_or(1) as u32;
            out.push(Diagnostic {
                line: l,
                col: c,
                end_line: m["endLine"].as_u64().map(|x| x as u32).unwrap_or(l),
                end_col: m["endColumn"].as_u64().map(|x| x as u32).unwrap_or(c),
                severity: if m["severity"].as_u64() == Some(2) || m["fatal"].as_bool() == Some(true)
                {
                    Severity::Error
                } else {
                    Severity::Warning
                },
                message: m["message"].as_str().unwrap_or("").to_string(),
                code: m["ruleId"].as_str().map(String::from),
            });
        }
    }
    out
}

fn run_ruff(exe: &Path, root: &Path, abs: &Path) -> Result<LintResult, String> {
    let p = abs.to_string_lossy();
    let out =
        tools::run(exe, &["check", "--output-format", "json", "--quiet", &p], root, None, TIMEOUT)
            .map_err(|e| e.to_string())?;
    Ok(LintResult { tool: "ruff".into(), diagnostics: parse_ruff(&json_or_err(&out, "ruff")?) })
}

pub fn parse_ruff(v: &Value) -> Vec<Diagnostic> {
    let mut out = Vec::new();
    for m in v.as_array().into_iter().flatten() {
        let l = m["location"]["row"].as_u64().unwrap_or(1) as u32;
        let c = m["location"]["column"].as_u64().unwrap_or(1) as u32;
        let code = m["code"].as_str().map(String::from);
        out.push(Diagnostic {
            line: l,
            col: c,
            end_line: m["end_location"]["row"].as_u64().map(|x| x as u32).unwrap_or(l),
            end_col: m["end_location"]["column"].as_u64().map(|x| x as u32).unwrap_or(c),
            // Syntax errors have no code.
            severity: if code.is_none() { Severity::Error } else { Severity::Warning },
            message: m["message"].as_str().unwrap_or("").to_string(),
            code,
        });
    }
    out
}

fn run_clippy(exe: &Path, crate_dir: &Path, abs: &Path) -> Result<LintResult, String> {
    let out = tools::run(
        exe,
        &["clippy", "--message-format=json", "--quiet"],
        crate_dir,
        None,
        CLIPPY_TIMEOUT,
    )
    .map_err(|e| e.to_string())?;
    Ok(LintResult { tool: "clippy".into(), diagnostics: parse_clippy(&text(&out.stdout), abs) })
}

/// Cargo's JSON lines; keeps messages whose primary span is in `file`.
pub fn parse_clippy(out: &str, file: &Path) -> Vec<Diagnostic> {
    let mut diags = Vec::new();
    for line in out.lines() {
        let Ok(v) = serde_json::from_str::<Value>(line) else { continue };
        if v["reason"] != "compiler-message" {
            continue;
        }
        let m = &v["message"];
        let Some(span) = m["spans"]
            .as_array()
            .and_then(|s| s.iter().find(|s| s["is_primary"].as_bool() == Some(true)))
        else {
            continue;
        };
        let name = span["file_name"].as_str().unwrap_or("");
        if name.is_empty() || !file.ends_with(name) {
            continue;
        }
        let severity = match m["level"].as_str() {
            Some("error") => Severity::Error,
            Some("warning") => Severity::Warning,
            _ => Severity::Info,
        };
        diags.push(Diagnostic {
            line: span["line_start"].as_u64().unwrap_or(1) as u32,
            col: span["column_start"].as_u64().unwrap_or(1) as u32,
            end_line: span["line_end"].as_u64().unwrap_or(1) as u32,
            end_col: span["column_end"].as_u64().unwrap_or(1) as u32,
            severity,
            message: m["message"].as_str().unwrap_or("").to_string(),
            code: m["code"]["code"].as_str().map(String::from),
        });
    }
    diags
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn biome_json() {
        let v = json!({"diagnostics":[{"severity":"error","message":"Using ==","category":"lint/suspicious/noDoubleEquals","location":{"path":"a.ts","start":{"line":3,"column":7},"end":{"line":3,"column":9}}}]});
        let d = parse_biome(&v);
        assert_eq!(d.len(), 1);
        assert_eq!((d[0].line, d[0].col, d[0].end_col), (3, 7, 9));
        assert_eq!(d[0].severity, Severity::Error);
        assert_eq!(d[0].code.as_deref(), Some("suspicious/noDoubleEquals"));
    }

    #[test]
    fn eslint_json() {
        let v = json!([{"filePath":"/a.js","messages":[{"ruleId":"no-unused-vars","severity":1,"message":"x is unused","line":1,"column":5,"endLine":1,"endColumn":6}]}]);
        let d = parse_eslint(&v);
        assert_eq!(d[0].severity, Severity::Warning);
        assert_eq!(d[0].code.as_deref(), Some("no-unused-vars"));
    }

    #[test]
    fn ruff_json() {
        let v = json!([{"code":"F401","message":"`os` imported but unused","location":{"row":1,"column":8},"end_location":{"row":1,"column":10},"filename":"/a.py"}]);
        let d = parse_ruff(&v);
        assert_eq!((d[0].line, d[0].col, d[0].end_col), (1, 8, 10));
    }

    #[test]
    fn clippy_lines() {
        let line = json!({"reason":"compiler-message","message":{"level":"warning","message":"needless return","code":{"code":"clippy::needless_return"},"spans":[{"file_name":"src/lib.rs","is_primary":true,"line_start":4,"column_start":5,"line_end":4,"column_end":14}]}}).to_string();
        let other = line.replace("src/lib.rs", "src/other.rs");
        let d = parse_clippy(&format!("{line}\n{other}\n"), Path::new("/p/src/lib.rs"));
        assert_eq!(d.len(), 1);
        assert_eq!(d[0].line, 4);
    }

    #[test]
    fn no_tool_for_unknown_files() {
        let d = tempfile::tempdir().unwrap();
        assert!(lint(d.path(), "notes.txt", &["eslint".into()]).is_none());
    }
}
