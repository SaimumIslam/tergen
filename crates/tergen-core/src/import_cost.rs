//! Import cost (editor-plan.md feature 8): the minified and gzipped size of
//! what an import pulls in, bundled with the project's own esbuild. Sizes are
//! cached by package version, names and esbuild version, so each is computed
//! once.

use crate::tools;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

const TIMEOUT: Duration = Duration::from_secs(30);
const WORKERS: usize = 2;

#[derive(Debug, Clone, PartialEq, Eq, Hash, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ImportKind {
    Named,
    Default,
    Namespace,
    SideEffect,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportRequest {
    /// The specifier as written: `react`, `lodash/fp`, `@scope/pkg/sub`.
    pub specifier: String,
    pub kind: ImportKind,
    #[serde(default)]
    pub names: Vec<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportSize {
    pub size: u64,
    pub gzip: u64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportCost {
    pub specifier: String,
    pub size: Option<ImportSize>,
    pub error: Option<String>,
}

/// Sizes already measured, kept on disk between runs.
pub struct Cache {
    file: Option<PathBuf>,
    map: Mutex<Option<HashMap<String, ImportSize>>>,
}

impl Cache {
    pub fn new(file: Option<PathBuf>) -> Self {
        Self { file, map: Mutex::new(None) }
    }

    fn with<T>(&self, f: impl FnOnce(&mut HashMap<String, ImportSize>) -> T) -> T {
        let mut g = self.map.lock().unwrap();
        let map = g.get_or_insert_with(|| {
            self.file
                .as_ref()
                .and_then(|p| std::fs::read(p).ok())
                .and_then(|b| serde_json::from_slice(&b).ok())
                .unwrap_or_default()
        });
        f(map)
    }

    fn get(&self, key: &str) -> Option<ImportSize> {
        self.with(|m| m.get(key).cloned())
    }

    fn put(&self, key: String, v: ImportSize) {
        let snapshot = self.with(|m| {
            if m.len() > 5000 {
                m.clear();
            }
            m.insert(key, v);
            serde_json::to_vec(m).ok()
        });
        if let (Some(p), Some(bytes)) = (&self.file, snapshot) {
            let _ = crate::settings::write_atomic(p, &bytes);
        }
    }
}

/// `@scope/pkg/sub` → `@scope/pkg`; `lodash/fp` → `lodash`. None for
/// relative, absolute and `node:` specifiers.
pub fn package_name(spec: &str) -> Option<&str> {
    if spec.is_empty() || spec.starts_with(['.', '/', '#', '~']) || spec.contains(':') {
        return None;
    }
    let mut parts = spec.splitn(3, '/');
    let first = parts.next()?;
    if first.starts_with('@') {
        let second = parts.next()?;
        Some(&spec[..first.len() + 1 + second.len()])
    } else {
        Some(first)
    }
}

/// The package's folder in the nearest node_modules above `dir`.
fn package_dir(root: &Path, dir: &Path, pkg: &str) -> Option<PathBuf> {
    let mut d = Some(dir);
    while let Some(cur) = d {
        let p = cur.join("node_modules").join(pkg);
        if p.join("package.json").is_file() {
            return Some(p);
        }
        if cur == root {
            break;
        }
        d = cur.parent().filter(|p| p.starts_with(root));
    }
    None
}

fn entry(r: &ImportRequest) -> String {
    let s = serde_json::to_string(&r.specifier).unwrap_or_default();
    match r.kind {
        ImportKind::SideEffect => format!("import {s};"),
        ImportKind::Namespace => format!("export * from {s};"),
        ImportKind::Default => format!("export {{ default }} from {s};"),
        ImportKind::Named => {
            let names: Vec<&str> = r
                .names
                .iter()
                .map(String::as_str)
                .filter(|n| n.chars().all(|c| c.is_alphanumeric() || c == '_' || c == '$'))
                .collect();
            if names.is_empty() {
                format!("import {s};")
            } else {
                format!("export {{ {} }} from {s};", names.join(", "))
            }
        }
    }
}

pub fn gzip_len(bytes: &[u8]) -> u64 {
    let mut e = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    let _ = e.write_all(bytes);
    e.finish().map(|v| v.len() as u64).unwrap_or(0)
}

/// The project's esbuild and its version, or None (the feature hides).
pub fn esbuild(root: &Path, dir: &Path) -> Option<(PathBuf, String)> {
    let exe = tools::find_local("esbuild", root, dir)?;
    let out = tools::run(&exe, &["--version"], dir, None, Duration::from_secs(10)).ok()?;
    let v = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!v.is_empty()).then_some((exe, v))
}

fn measure_one(
    root: &Path,
    dir: &Path,
    exe: &Path,
    version: &str,
    cache: &Cache,
    r: &ImportRequest,
) -> ImportCost {
    let fail =
        |e: String| ImportCost { specifier: r.specifier.clone(), size: None, error: Some(e) };
    let Some(pkg) = package_name(&r.specifier) else { return fail("not a package".into()) };
    let Some(pdir) = package_dir(root, dir, pkg) else {
        return fail(format!("{pkg} is not installed"));
    };
    let manifest: serde_json::Value = std::fs::read(pdir.join("package.json"))
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    let pkg_version = manifest["version"].as_str().unwrap_or("?");
    let mut names = r.names.clone();
    names.sort();
    let key =
        format!("{}@{pkg_version}|{:?}|{}|esbuild {version}", r.specifier, r.kind, names.join(","));
    if let Some(hit) = cache.get(&key) {
        return ImportCost { specifier: r.specifier.clone(), size: Some(hit), error: None };
    }
    let mut args: Vec<String> = [
        "--bundle",
        "--minify",
        "--format=esm",
        "--platform=browser",
        "--log-level=error",
        "--sourcefile=import-cost.js",
        "--loader=js",
    ]
    .map(String::from)
    .to_vec();
    // Peers come from the app, not with this package.
    for (dep, _) in manifest["peerDependencies"].as_object().into_iter().flatten() {
        args.push(format!("--external:{dep}"));
    }
    let arg_refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let out = match tools::run(exe, &arg_refs, dir, Some(entry(r).as_bytes()), TIMEOUT) {
        Ok(o) => o,
        Err(e) => return fail(e.to_string()),
    };
    if out.status != Some(0) {
        let err = String::from_utf8_lossy(&out.stderr);
        let line = err
            .lines()
            .find(|l| l.contains("ERROR") || !l.trim().is_empty())
            .unwrap_or("esbuild failed");
        return fail(line.trim().trim_start_matches("✘ ").to_string());
    }
    let size = ImportSize { size: out.stdout.len() as u64, gzip: gzip_len(&out.stdout) };
    cache.put(key, size.clone());
    ImportCost { specifier: r.specifier.clone(), size: Some(size), error: None }
}

/// Measure each request (two at a time). None when the project has no esbuild.
pub fn measure(
    root: &Path,
    rel: &str,
    requests: Vec<ImportRequest>,
    cache: &Cache,
) -> Option<Vec<ImportCost>> {
    let (_, dir) = tools::locate(root, rel);
    let (exe, version) = esbuild(root, &dir)?;
    let queue = Mutex::new(requests.into_iter().enumerate().collect::<Vec<_>>());
    let results = Mutex::new(Vec::new());
    std::thread::scope(|s| {
        for _ in 0..WORKERS {
            s.spawn(|| loop {
                let Some((i, r)) = queue.lock().unwrap().pop() else { break };
                let c = measure_one(root, &dir, &exe, &version, cache, &r);
                results.lock().unwrap().push((i, c));
            });
        }
    });
    let mut out = results.into_inner().unwrap();
    out.sort_by_key(|(i, _)| *i);
    Some(out.into_iter().map(|(_, c)| c).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn package_names() {
        assert_eq!(package_name("react"), Some("react"));
        assert_eq!(package_name("lodash/fp"), Some("lodash"));
        assert_eq!(package_name("@scope/pkg/sub"), Some("@scope/pkg"));
        assert_eq!(package_name("./x"), None);
        assert_eq!(package_name("node:fs"), None);
        assert_eq!(package_name("@scope"), None);
    }

    #[test]
    fn entries() {
        let r = |kind, names: &[&str]| ImportRequest {
            specifier: "pkg".into(),
            kind,
            names: names.iter().map(|s| s.to_string()).collect(),
        };
        assert_eq!(entry(&r(ImportKind::Named, &["a", "b"])), r#"export { a, b } from "pkg";"#);
        assert_eq!(entry(&r(ImportKind::Default, &[])), r#"export { default } from "pkg";"#);
        assert_eq!(entry(&r(ImportKind::Namespace, &[])), r#"export * from "pkg";"#);
        assert_eq!(entry(&r(ImportKind::SideEffect, &[])), r#"import "pkg";"#);
    }

    #[test]
    fn cache_round_trips_on_disk() {
        let d = tempfile::tempdir().unwrap();
        let f = d.path().join("c.json");
        Cache::new(Some(f.clone())).put("k".into(), ImportSize { size: 10, gzip: 5 });
        assert_eq!(Cache::new(Some(f)).get("k"), Some(ImportSize { size: 10, gzip: 5 }));
    }

    #[test]
    fn gzip_shrinks_repeats() {
        assert!(gzip_len(&[b'a'; 10_000]) < 200);
    }
}
