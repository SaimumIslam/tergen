//! `settings.json`: typed settings with defaults, JSONC parsing, validation,
//! and "keep the last valid config" semantics (features.md §12).

use crate::jsonc::{self, ParseError};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// How the explorer shows files matched by `.gitignore`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum SessionsRestore {
    #[default]
    Ask,
    Off,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum IgnoredFiles {
    Dim,
    Hide,
}

/// Where the terminal pane sits next to the editor.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum TerminalPosition {
    Left,
    #[default]
    Bottom,
    Right,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SendSelectionAs {
    Reference,
    Contents,
}

/// A terminal profile: `name`, `command`, `args`, `env`, `cwd` (features.md §3.3).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Profile {
    pub name: String,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: BTreeMap<String, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
}

/// All user settings. Keys are flat and dotted, as written in `settings.json`.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub theme: String,
    #[serde(rename = "theme.followSystem")]
    pub theme_follow_system: bool,
    #[serde(rename = "theme.dark")]
    pub theme_dark: String,
    #[serde(rename = "theme.light")]
    pub theme_light: String,

    #[serde(rename = "editor.fontFamily")]
    pub editor_font_family: String,
    #[serde(rename = "editor.fontSize")]
    pub editor_font_size: f64,
    #[serde(rename = "editor.lineHeight")]
    pub editor_line_height: f64,
    #[serde(rename = "editor.tabSize")]
    pub editor_tab_size: u32,
    #[serde(rename = "editor.insertSpaces")]
    pub editor_insert_spaces: bool,
    #[serde(rename = "editor.lineNumbers")]
    pub editor_line_numbers: bool,
    /// Max open editor tabs; the oldest clean, unpinned tab closes first. 0 = no limit.
    #[serde(rename = "editor.tabLimit")]
    pub editor_tab_limit: u32,

    #[serde(rename = "explorer.ignoredFiles")]
    pub explorer_ignored_files: IgnoredFiles,

    /// Reopening a project: show last run's sessions with Start ("ask"), or
    /// only open the default profile ("off"). Processes never auto-start.
    #[serde(rename = "sessions.restore")]
    pub sessions_restore: SessionsRestore,

    #[serde(rename = "terminal.fontFamily")]
    pub terminal_font_family: String,
    #[serde(rename = "terminal.fontSize")]
    pub terminal_font_size: f64,
    #[serde(rename = "terminal.lineHeight")]
    pub terminal_line_height: f64,
    #[serde(rename = "terminal.scrollback")]
    pub terminal_scrollback: u32,
    /// `null` = the user's login shell.
    #[serde(rename = "terminal.shell")]
    pub terminal_shell: Option<String>,

    #[serde(rename = "layout.sidebar")]
    pub layout_sidebar: bool,
    #[serde(rename = "layout.statusBar")]
    pub layout_status_bar: bool,
    /// Share of the main area given to the terminal (0.15–0.85).
    #[serde(rename = "layout.terminalRatio")]
    pub layout_terminal_ratio: f64,
    #[serde(rename = "layout.terminalPosition")]
    pub layout_terminal_position: TerminalPosition,

    #[serde(rename = "agent.defaultProfile")]
    pub agent_default_profile: String,
    #[serde(rename = "agent.sendSelectionAs")]
    pub agent_send_selection_as: SendSelectionAs,
    #[serde(rename = "agent.notifications")]
    pub agent_notifications: bool,

    pub profiles: Vec<Profile>,

    #[serde(rename = "watcher.exclude")]
    pub watcher_exclude: Vec<String>,

    /// `null` = `git` on the login PATH.
    #[serde(rename = "git.path")]
    pub git_path: Option<String>,

    /// Agent that drafts commit messages; `null` = the default profile's
    /// agent if it can, else the first one installed.
    #[serde(rename = "git.commitAgent")]
    pub git_commit_agent: Option<String>,

    /// Folder for worktree sessions; `null` = `<repo>.worktrees` next to the repository.
    #[serde(rename = "git.worktreeFolder")]
    pub git_worktree_folder: Option<String>,

    /// Look for a new release at startup and every few hours (release builds only).
    #[serde(rename = "update.check")]
    pub update_check: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            theme: "minimal-dark".into(),
            theme_follow_system: false,
            theme_dark: "minimal-dark".into(),
            theme_light: "light".into(),
            editor_font_family: "Geist Mono".into(),
            editor_font_size: 12.0,
            editor_line_height: 1.6,
            editor_tab_size: 2,
            editor_insert_spaces: true,
            editor_line_numbers: true,
            editor_tab_limit: 12,
            explorer_ignored_files: IgnoredFiles::Dim,
            sessions_restore: SessionsRestore::Ask,
            terminal_font_family: "Geist Mono".into(),
            terminal_font_size: 12.0,
            terminal_line_height: 1.35,
            terminal_scrollback: 10_000,
            terminal_shell: None,
            layout_sidebar: true,
            layout_status_bar: true,
            layout_terminal_ratio: 0.5,
            layout_terminal_position: TerminalPosition::Bottom,
            agent_default_profile: "shell".into(),
            agent_send_selection_as: SendSelectionAs::Reference,
            agent_notifications: true,
            profiles: Vec::new(),
            watcher_exclude: [
                ".git",
                "node_modules",
                "target",
                "build",
                "dist",
                ".next",
                ".venv",
                "__pycache__",
            ]
            .map(String::from)
            .to_vec(),
            git_path: None,
            git_commit_agent: None,
            git_worktree_folder: None,
            update_check: true,
        }
    }
}

/// The file written on first use. Every key is present with its default
/// value and a comment, so the file documents itself (features.md §12).
pub const DEFAULT_SETTINGS_FILE: &str = r#"// tergen settings. Changes apply as soon as you save.
// If this file has an error, tergen keeps using the last valid settings.
{
  // Theme id. Built-in: minimal-dark, light, tokyo-night, catppuccin-mocha,
  // catppuccin-latte, gruvbox-dark, nord.
  "theme": "minimal-dark",
  // Follow the OS light/dark mode, using the two themes below.
  "theme.followSystem": false,
  "theme.dark": "minimal-dark",
  "theme.light": "light",

  "editor.fontFamily": "Geist Mono",
  "editor.fontSize": 12,
  "editor.lineHeight": 1.6,
  "editor.tabSize": 2,
  "editor.insertSpaces": true,
  "editor.lineNumbers": true,
  // Max open editor tabs. The oldest tab without unsaved edits closes first;
  // pinned tabs never close. 0 = no limit.
  "editor.tabLimit": 12,

  // Files matched by .gitignore in the explorer: "dim" or "hide".
  "explorer.ignoredFiles": "dim",

  // Reopening a project: "ask" shows last time's sessions with a Start
  // button (they never start on their own); "off" opens only the default profile.
  "sessions.restore": "ask",

  "terminal.fontFamily": "Geist Mono",
  "terminal.fontSize": 12,
  "terminal.lineHeight": 1.35,
  "terminal.scrollback": 10000,
  // Shell for plain sessions. null = your login shell.
  "terminal.shell": null,

  "layout.sidebar": true,
  "layout.statusBar": true,
  // Share of the main area used by the terminal, 0.15 to 0.85.
  "layout.terminalRatio": 0.5,
  // Where the terminal sits next to the editor: "left", "bottom" or "right".
  "layout.terminalPosition": "bottom",

  // Profile opened when a project starts: "shell", "claude", "codex", ...
  "agent.defaultProfile": "shell",
  // "reference" sends src/file.ts:42-58, "contents" sends the selected code.
  "agent.sendSelectionAs": "reference",
  // OS notification when a session needs attention and the window is unfocused.
  "agent.notifications": true,

  // Custom profiles, e.g.
  // { "name": "Claude – Backend", "command": "claude", "args": [], "cwd": "./server", "env": {} }
  "profiles": [],

  // Folders the file watcher ignores.
  "watcher.exclude": [".git", "node_modules", "target", "build", "dist", ".next", ".venv", "__pycache__"],

  // git executable for the Changes panel. null = "git" on your PATH.
  "git.path": null,
  // Agent that drafts commit messages: "claude", "codex", "gemini", "opencode".
  // null = the default profile's agent if it can, else the first one found.
  "git.commitAgent": null,
  // Where "New Session in Worktree" puts its checkouts. null = a "<repo>.worktrees"
  // folder next to the repository.
  "git.worktreeFolder": null,

  // Check GitHub Releases for a new tergen version (startup, then every 6 hours).
  // Nothing is downloaded until you choose to. Release builds only.
  "update.check": true
}
"#;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Parsed {
    pub settings: Settings,
    /// Non-fatal problems: unknown keys, values clamped into range.
    pub warnings: Vec<String>,
}

/// Parse and validate settings text.
pub fn parse(src: &str) -> Result<Parsed, ParseError> {
    let value: serde_json::Value = jsonc::from_str(src)?;
    let Some(obj) = value.as_object() else {
        return Err(ParseError {
            message: "settings must be a JSON object".into(),
            line: 1,
            column: 1,
        });
    };

    let mut warnings = Vec::new();
    let known = known_keys();
    for key in obj.keys() {
        if !known.iter().any(|k| k == key) {
            warnings.push(format!("Unknown setting \"{key}\" is ignored."));
        }
    }

    // Deserialize from text (not the Value) so type errors carry line/column.
    let mut settings: Settings = jsonc::from_str(src)?;
    validate(&mut settings, &mut warnings);
    Ok(Parsed { settings, warnings })
}

fn known_keys() -> Vec<String> {
    match serde_json::to_value(Settings::default()) {
        Ok(serde_json::Value::Object(m)) => m.keys().cloned().collect(),
        _ => Vec::new(),
    }
}

fn clamp<T: PartialOrd + Copy + std::fmt::Display>(
    v: &mut T,
    min: T,
    max: T,
    key: &str,
    warnings: &mut Vec<String>,
) {
    if *v < min || *v > max {
        let fixed = if *v < min { min } else { max };
        warnings.push(format!("\"{key}\" must be between {min} and {max}; using {fixed}."));
        *v = fixed;
    }
}

fn validate(s: &mut Settings, w: &mut Vec<String>) {
    clamp(&mut s.editor_font_size, 6.0, 72.0, "editor.fontSize", w);
    clamp(&mut s.terminal_font_size, 6.0, 72.0, "terminal.fontSize", w);
    clamp(&mut s.editor_line_height, 1.0, 3.0, "editor.lineHeight", w);
    clamp(&mut s.terminal_line_height, 1.0, 3.0, "terminal.lineHeight", w);
    clamp(&mut s.editor_tab_size, 1, 16, "editor.tabSize", w);
    clamp(&mut s.editor_tab_limit, 0, 100, "editor.tabLimit", w);
    clamp(&mut s.terminal_scrollback, 0, 1_000_000, "terminal.scrollback", w);
    clamp(&mut s.layout_terminal_ratio, 0.15, 0.85, "layout.terminalRatio", w);
    for p in &s.profiles {
        if p.name.trim().is_empty() || p.command.trim().is_empty() {
            w.push("Each profile needs a non-empty \"name\" and \"command\".".into());
        }
    }
}

/// What the UI needs after each (re)load.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub path: PathBuf,
    /// Settings in effect: the last valid ones if the file currently has an error.
    pub settings: Settings,
    pub warnings: Vec<String>,
    /// Set when the file on disk is invalid and was not applied.
    pub error: Option<ParseError>,
}

/// Holds the settings in effect and reloads them from disk.
pub struct SettingsStore {
    path: PathBuf,
    current: Settings,
    warnings: Vec<String>,
    error: Option<ParseError>,
}

impl SettingsStore {
    pub fn new(path: PathBuf) -> Self {
        let mut store =
            Self { path, current: Settings::default(), warnings: Vec::new(), error: None };
        store.reload();
        store
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Re-read the file. A missing file means defaults. An invalid file keeps
    /// the previous settings and records the error.
    pub fn reload(&mut self) -> Snapshot {
        match std::fs::read_to_string(&self.path) {
            Ok(text) => match parse(&text) {
                Ok(parsed) => {
                    self.current = parsed.settings;
                    self.warnings = parsed.warnings;
                    self.error = None;
                }
                Err(e) => self.error = Some(e),
            },
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                self.current = Settings::default();
                self.warnings.clear();
                self.error = None;
            }
            Err(e) => {
                self.error = Some(ParseError {
                    message: format!("could not read settings: {e}"),
                    line: 1,
                    column: 1,
                })
            }
        }
        self.snapshot()
    }

    pub fn snapshot(&self) -> Snapshot {
        Snapshot {
            path: self.path.clone(),
            settings: self.current.clone(),
            warnings: self.warnings.clone(),
            error: self.error.clone(),
        }
    }

    pub fn settings(&self) -> &Settings {
        &self.current
    }

    /// Change one setting in the file (comments and formatting kept), then
    /// reload. Refused while the file has an error, so nothing is lost.
    pub fn set(&mut self, key: &str, value: &serde_json::Value) -> Result<Snapshot, String> {
        self.ensure_file().map_err(|e| e.to_string())?;
        let text = std::fs::read_to_string(&self.path).map_err(|e| e.to_string())?;
        if let Err(e) = parse(&text) {
            return Err(format!("settings.json has an error ({e}); fix it first."));
        }
        let json = value_text(key, value).map_err(|e| e.to_string())?;
        let updated = crate::jsonc::set_top_level(&text, key, &json)?;
        parse(&updated).map_err(|e| format!("couldn't update settings.json: {e}"))?;
        write_atomic(&self.path, updated.as_bytes()).map_err(|e| e.to_string())?;
        Ok(self.reload())
    }

    /// Create the documented default file if it does not exist yet.
    /// Written atomically (temp file + rename).
    pub fn ensure_file(&self) -> std::io::Result<()> {
        if self.path.exists() {
            return Ok(());
        }
        write_atomic(&self.path, DEFAULT_SETTINGS_FILE.as_bytes())
    }
}

/// JSON for a top-level value: one line, except arrays of objects
/// (profiles), which get one object per line under their key.
fn value_text(key: &str, value: &serde_json::Value) -> serde_json::Result<String> {
    let lines: Vec<String> = match value {
        // Profiles keep the documented field order (name, command, args, env, cwd).
        serde_json::Value::Array(_) if key == "profiles" => {
            match serde_json::from_value::<Vec<Profile>>(value.clone()) {
                Ok(list) => list.iter().map(serde_json::to_string).collect::<Result<_, _>>()?,
                Err(_) => return serde_json::to_string(value),
            }
        }
        serde_json::Value::Array(items) if items.iter().any(|v| v.is_object()) => {
            items.iter().map(serde_json::to_string).collect::<Result<_, _>>()?
        }
        v => return serde_json::to_string(v),
    };
    if lines.is_empty() {
        return Ok("[]".into());
    }
    Ok(format!("[\n    {}\n  ]", lines.join(",\n    ")))
}

/// Crash-safe write: temp file in the same directory, fsync, then rename.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    let dir = path.parent().unwrap_or(Path::new("."));
    std::fs::create_dir_all(dir)?;
    let file_name = path.file_name().and_then(|n| n.to_str()).unwrap_or("file");
    let tmp = dir.join(format!(".{file_name}.tmp-{}", std::process::id()));
    {
        let mut f = std::fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        // Keep the original's permissions (e.g. executable scripts).
        if let Ok(meta) = std::fs::metadata(path) {
            f.set_permissions(meta.permissions())?;
        }
        f.sync_all()?;
    }
    std::fs::rename(&tmp, path).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_file_matches_defaults() {
        let parsed = parse(DEFAULT_SETTINGS_FILE).expect("default file parses");
        assert_eq!(parsed.settings, Settings::default());
        assert!(parsed.warnings.is_empty(), "{:?}", parsed.warnings);
    }

    #[test]
    fn default_file_lists_every_key() {
        for key in known_keys() {
            assert!(
                DEFAULT_SETTINGS_FILE.contains(&format!("\"{key}\"")),
                "default file is missing {key}"
            );
        }
    }

    #[test]
    fn partial_file_fills_defaults() {
        let p = parse(r#"{ "theme": "nord", "editor.fontSize": 15 }"#).unwrap();
        assert_eq!(p.settings.theme, "nord");
        assert_eq!(p.settings.editor_font_size, 15.0);
        assert_eq!(p.settings.terminal_scrollback, 10_000);
    }

    #[test]
    fn unknown_keys_warn() {
        let p = parse(r#"{ "editor.fontSzie": 15 }"#).unwrap();
        assert_eq!(p.warnings.len(), 1);
        assert!(p.warnings[0].contains("fontSzie"));
    }

    #[test]
    fn out_of_range_is_clamped() {
        let p = parse(r#"{ "layout.terminalRatio": 2 }"#).unwrap();
        assert_eq!(p.settings.layout_terminal_ratio, 0.85);
        assert_eq!(p.warnings.len(), 1);
    }

    #[test]
    fn wrong_type_is_an_error_with_line() {
        let err = parse("{\n  \"theme\": \"x\",\n  \"editor.fontSize\": \"big\"\n}").unwrap_err();
        assert_eq!(err.line, 3);
    }

    #[test]
    fn profiles_parse() {
        let p = parse(
            r#"{ "profiles": [ { "name": "Claude – Backend", "command": "claude", "cwd": "./server" } ] }"#,
        )
        .unwrap();
        assert_eq!(p.settings.profiles[0].command, "claude");
        assert_eq!(p.settings.profiles[0].cwd.as_deref(), Some("./server"));
    }

    #[test]
    fn store_keeps_last_valid_on_error() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        std::fs::write(&path, r#"{ "theme": "nord" }"#).unwrap();
        let mut store = SettingsStore::new(path.clone());
        assert_eq!(store.settings().theme, "nord");

        std::fs::write(&path, "{ \"theme\": \"gruvbox-dark\"\n \"x\": 1 }").unwrap();
        let snap = store.reload();
        assert_eq!(snap.settings.theme, "nord", "last valid kept");
        assert_eq!(snap.error.as_ref().unwrap().line, 2);

        std::fs::write(&path, r#"{ "theme": "gruvbox-dark" }"#).unwrap();
        let snap = store.reload();
        assert_eq!(snap.settings.theme, "gruvbox-dark");
        assert!(snap.error.is_none());
    }

    #[test]
    fn missing_file_means_defaults_and_ensure_creates_it() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("nested/settings.json");
        let store = SettingsStore::new(path.clone());
        assert_eq!(store.settings(), &Settings::default());
        store.ensure_file().unwrap();
        assert_eq!(std::fs::read_to_string(&path).unwrap(), DEFAULT_SETTINGS_FILE);
    }

    #[test]
    fn set_writes_profiles_readably_and_round_trips() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        let mut store = SettingsStore::new(path.clone());
        let profiles = serde_json::json!([
            { "name": "Backend", "command": "claude", "args": ["--x"], "env": {}, "cwd": "./server" }
        ]);
        let snap = store.set("profiles", &profiles).unwrap();
        assert!(snap.error.is_none());
        assert_eq!(snap.settings.profiles[0].cwd.as_deref(), Some("./server"));
        let text = std::fs::read_to_string(&path).unwrap();
        let want = r#"  "profiles": [
    {"name":"Backend","command":"claude","args":["--x"],"env":{},"cwd":"./server"}
  ],"#;
        assert!(text.contains(want), "{text}");
        // Comments elsewhere survive; scalar arrays stay on one line.
        assert!(text.contains("// Theme id."));
        store.set("watcher.exclude", &serde_json::json!(["a", "b"])).unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.contains(r#""watcher.exclude": ["a","b"]"#), "{text}");
        store.set("layout.terminalPosition", &serde_json::json!("bottom")).unwrap();
        assert_eq!(store.settings().layout_terminal_position, TerminalPosition::Bottom);
        assert!(store.set("layout.terminalPosition", &serde_json::json!("top")).is_err());
    }
}
