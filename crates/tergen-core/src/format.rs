//! Format Document (editor-plan.md feature 7) with the formatter the
//! project already uses, so output matches its CI and config. Text goes
//! through stdin/stdout, so unsaved buffers format too.

use crate::tools;
use serde::Serialize;
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::time::Duration;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum FormatResult {
    Formatted {
        tool: String,
        text: String,
    },
    /// No formatter found; `hint` says what to install.
    Missing {
        hint: String,
    },
}

/// Formatters tried for a language, in order.
fn candidates(lang: &str) -> &'static [&'static str] {
    match lang {
        "javascript" | "jsx" | "typescript" | "tsx" | "json" | "css" => &["biome", "prettier"],
        "html" | "markdown" | "yaml" | "dockercompose" | "vue" | "scss" | "less" => &["prettier"],
        "rust" => &["rustfmt"],
        "go" => &["gofmt"],
        "python" => &["ruff", "black"],
        "c" | "cpp" => &["clang-format"],
        "shell" => &["shfmt"],
        "toml" => &["taplo"],
        _ => &[],
    }
}

fn hint(lang: &str, name: &str) -> String {
    match candidates(lang) {
        [] => format!("No formatter for {name}."),
        ["biome", "prettier"] => {
            format!("No formatter for {name}. Add a Prettier or Biome config to the project.")
        }
        ["prettier"] => format!("No formatter for {name}. Add a Prettier config to the project."),
        [one] => format!("No formatter for {name}. Install {one}."),
        list => format!("No formatter for {name}. Install {}.", list.join(" or ")),
    }
}

struct Plan {
    tool: &'static str,
    exe: PathBuf,
    args: Vec<String>,
    cwd: PathBuf,
}

fn plan(root: &Path, rel: &str, lang: &str, prefer: Option<&str>) -> Option<Plan> {
    let (abs, dir) = tools::locate(root, rel);
    let a = abs.to_string_lossy().into_owned();
    let mut order: Vec<&'static str> = candidates(lang).to_vec();
    if let Some(p) = prefer {
        if let Some(i) = order.iter().position(|t| *t == p) {
            let t = order.remove(i);
            order.insert(0, t);
        }
    }
    for tool in order {
        let found = match tool {
            "biome" => tools::has_config(root, &dir, &["biome.json", "biome.jsonc"])
                .and_then(|_| tools::find("biome", root, &dir))
                .map(|exe| (exe, vec!["format".into(), format!("--stdin-file-path={a}")])),
            // A global Prettier only for projects that configure it; otherwise
            // it would rewrite repos that never used it with its defaults.
            "prettier" => tools::find_local("prettier", root, &dir)
                .or_else(|| {
                    has_prettier_config(root, &dir).then(|| tools::find_on_path("prettier"))?
                })
                .map(|exe| (exe, vec!["--stdin-filepath".into(), a.clone()])),
            "rustfmt" => tools::find_on_path("rustfmt").map(|exe| {
                let mut args = vec!["--emit".into(), "stdout".into()];
                if let Some(ed) = cargo_edition(root, &dir) {
                    args.extend(["--edition".into(), ed]);
                }
                (exe, args)
            }),
            "gofmt" => tools::find_on_path("gofmt").map(|exe| (exe, vec![])),
            "ruff" => tools::find("ruff", root, &dir).map(|exe| {
                (exe, vec!["format".into(), "--stdin-filename".into(), a.clone(), "-".into()])
            }),
            "black" => tools::find("black", root, &dir).map(|exe| {
                (exe, vec!["-q".into(), "--stdin-filename".into(), a.clone(), "-".into()])
            }),
            "clang-format" => tools::find_on_path("clang-format")
                .map(|exe| (exe, vec![format!("--assume-filename={a}")])),
            "shfmt" => {
                tools::find_on_path("shfmt").map(|exe| (exe, vec![format!("--filename={a}")]))
            }
            "taplo" => {
                tools::find("taplo", root, &dir).map(|exe| (exe, vec!["fmt".into(), "-".into()]))
            }
            _ => None,
        };
        if let Some((exe, args)) = found {
            return Some(Plan { tool, exe, args, cwd: dir });
        }
    }
    None
}

const PRETTIER_CONFIGS: &[&str] = &[
    ".prettierrc",
    ".prettierrc.json",
    ".prettierrc.json5",
    ".prettierrc.yaml",
    ".prettierrc.yml",
    ".prettierrc.toml",
    ".prettierrc.js",
    ".prettierrc.cjs",
    ".prettierrc.mjs",
    ".prettierrc.ts",
    ".prettierrc.cts",
    ".prettierrc.mts",
    "prettier.config.js",
    "prettier.config.cjs",
    "prettier.config.mjs",
    "prettier.config.ts",
    "prettier.config.cts",
    "prettier.config.mts",
];

/// A Prettier config file, or a `"prettier"` key in a package.json, from
/// `dir` up to `root`.
fn has_prettier_config(root: &Path, dir: &Path) -> bool {
    let mut d = Some(dir);
    while let Some(cur) = d {
        if PRETTIER_CONFIGS.iter().any(|n| cur.join(n).is_file()) {
            return true;
        }
        let pkg = std::fs::read_to_string(cur.join("package.json"))
            .ok()
            .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok());
        if pkg.is_some_and(|v| v.get("prettier").is_some()) {
            return true;
        }
        if cur == root {
            break;
        }
        d = cur.parent().filter(|p| p.starts_with(root));
    }
    false
}

/// `edition = "2021"` from the nearest Cargo.toml (rustfmt can't see it on stdin).
fn cargo_edition(root: &Path, dir: &Path) -> Option<String> {
    let manifest = tools::has_config(root, dir, &["Cargo.toml"])?;
    let text = std::fs::read_to_string(manifest).ok()?;
    let re = regex::Regex::new(r#"(?m)^\s*edition\s*=\s*"(\d{4})""#).ok()?;
    if let Some(c) = re.captures(&text) {
        return Some(c[1].to_string());
    }
    // `edition.workspace = true`: look in the workspace root's manifest.
    let ws = tools::has_config(root, root, &["Cargo.toml"])?;
    let text = std::fs::read_to_string(ws).ok()?;
    re.captures(&text).map(|c| c[1].to_string())
}

/// Which formatter `format` would use, if any.
pub fn detect(
    root: &Path,
    rel: &str,
    lang: &str,
    prefer: &BTreeMap<String, String>,
) -> Option<String> {
    plan(root, rel, lang, prefer.get(lang).map(String::as_str)).map(|p| p.tool.to_string())
}

pub fn format(
    root: &Path,
    rel: &str,
    lang: &str,
    lang_name: &str,
    text: &str,
    prefer: &BTreeMap<String, String>,
    timeout: Duration,
) -> Result<FormatResult, String> {
    let Some(p) = plan(root, rel, lang, prefer.get(lang).map(String::as_str)) else {
        return Ok(FormatResult::Missing { hint: hint(lang, lang_name) });
    };
    let args: Vec<&str> = p.args.iter().map(String::as_str).collect();
    let out = tools::run(&p.exe, &args, &p.cwd, Some(text.as_bytes()), timeout)
        .map_err(|e| e.to_string())?;
    if out.status != Some(0) || (out.stdout.is_empty() && !text.trim().is_empty()) {
        let err = String::from_utf8_lossy(&out.stderr);
        let first: Vec<&str> = err.lines().filter(|l| !l.trim().is_empty()).take(3).collect();
        return Err(format!(
            "{} failed: {}",
            p.tool,
            if first.is_empty() { "no output".to_string() } else { first.join(" ") }
        ));
    }
    let formatted =
        String::from_utf8(out.stdout).map_err(|_| format!("{}: output is not UTF-8", p.tool))?;
    Ok(FormatResult::Formatted { tool: p.tool.into(), text: formatted })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_formatter_hint() {
        let d = tempfile::tempdir().unwrap();
        let r = format(
            d.path(),
            "a.xyz",
            "plain",
            "Plain Text",
            "x",
            &BTreeMap::new(),
            Duration::from_secs(1),
        )
        .unwrap();
        assert_eq!(r, FormatResult::Missing { hint: "No formatter for Plain Text.".into() });
        assert_eq!(
            hint("typescript", "TypeScript"),
            "No formatter for TypeScript. Add a Prettier or Biome config to the project."
        );
    }

    #[test]
    fn prettier_config_detection() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path();
        let sub = root.join("src");
        std::fs::create_dir_all(&sub).unwrap();
        assert!(!has_prettier_config(root, &sub));
        std::fs::write(root.join("package.json"), r#"{"name":"x"}"#).unwrap();
        assert!(!has_prettier_config(root, &sub));
        std::fs::write(root.join("package.json"), r#"{"prettier":{"semi":false}}"#).unwrap();
        assert!(has_prettier_config(root, &sub));
        std::fs::remove_file(root.join("package.json")).unwrap();
        std::fs::write(root.join(".prettierrc"), "{}").unwrap();
        assert!(has_prettier_config(root, &sub));
    }

    #[test]
    fn edition_from_manifest() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("Cargo.toml"), "[package]\nedition = \"2021\"\n").unwrap();
        assert_eq!(cargo_edition(d.path(), d.path()).as_deref(), Some("2021"));
    }

    #[test]
    fn rustfmt_formats_when_installed() {
        if tools::find_on_path("rustfmt").is_none() {
            return;
        }
        let d = tempfile::tempdir().unwrap();
        let r = format(
            d.path(),
            "a.rs",
            "rust",
            "Rust",
            "fn  main( ){}",
            &BTreeMap::new(),
            Duration::from_secs(20),
        )
        .unwrap();
        assert_eq!(
            r,
            FormatResult::Formatted { tool: "rustfmt".into(), text: "fn main() {}\n".into() }
        );
    }
}
