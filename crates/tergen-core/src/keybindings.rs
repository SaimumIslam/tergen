//! `keybindings.json` (features.md §11.3): a JSONC array of `{ key, command,
//! when? }` next to `settings.json`. The backend only reads and parses it;
//! the UI merges it over the defaults and reports conflicts.

use crate::jsonc::{self, ParseError};
use serde::Serialize;
use std::path::{Path, PathBuf};

pub const FILE_NAME: &str = "keybindings.json";

pub const DEFAULT_FILE: &str = r#"// tergen keybindings. Entries here override the defaults; a clash with a
// default is reported in the status bar and your binding wins.
//
//   { "key": "ctrl+shift+d", "command": "git.openChanges" }
//   { "key": "r", "command": "git.discardHunk", "when": "diff" }
//   { "key": "cmd+j", "command": "-layout.toggleTerminal" }   // remove a default
//
// "when": editor, terminal, explorer, diff, changes. Without it the binding is
// global. In a focused terminal only Cmd+… (macOS) / Ctrl+Shift+… (Linux,
// Windows) global keys are captured; everything else goes to the terminal.
// Command ids: Quick Open → ">" lists every command.
[
]
"#;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct KeybindingsSnapshot {
    pub path: PathBuf,
    /// The parsed array (or any JSON value: the UI validates it). None when
    /// the file is missing or invalid.
    pub entries: Option<serde_json::Value>,
    pub error: Option<ParseError>,
}

pub fn path_in(config_dir: &Path) -> PathBuf {
    config_dir.join(FILE_NAME)
}

pub fn load(path: &Path) -> KeybindingsSnapshot {
    let (entries, error) = match std::fs::read_to_string(path) {
        Ok(text) => match jsonc::from_str::<serde_json::Value>(&text) {
            Ok(v) => (Some(v), None),
            Err(e) => (None, Some(e)),
        },
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => (None, None),
        Err(e) => (
            None,
            Some(ParseError {
                message: format!("could not read keybindings: {e}"),
                line: 1,
                column: 1,
            }),
        ),
    };
    KeybindingsSnapshot { path: path.to_path_buf(), entries, error }
}

/// Create the commented default file if missing.
pub fn ensure(path: &Path) -> std::io::Result<()> {
    if path.exists() {
        return Ok(());
    }
    crate::settings::write_atomic(path, DEFAULT_FILE.as_bytes())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn default_file_is_an_empty_array() {
        assert_eq!(
            jsonc::from_str::<serde_json::Value>(DEFAULT_FILE).unwrap(),
            serde_json::json!([])
        );
    }

    #[test]
    fn loads_missing_valid_and_broken_files() {
        let tmp = tempfile::tempdir().unwrap();
        let p = path_in(tmp.path());
        assert_eq!(load(&p).entries, None);
        assert_eq!(load(&p).error, None);
        ensure(&p).unwrap();
        assert_eq!(load(&p).entries, Some(serde_json::json!([])));
        std::fs::write(&p, "[{\"key\": \"r\", \"command\": \"x\",},]").unwrap();
        assert_eq!(load(&p).entries.unwrap()[0]["command"], "x");
        std::fs::write(&p, "[{\"key\": }]").unwrap();
        let s = load(&p);
        assert!(s.entries.is_none());
        assert_eq!(s.error.unwrap().line, 1);
    }
}
