//! Spell checking for comments, strings and prose (editor-plan.md feature 6).
//! A bundled en_US Hunspell dictionary (SCOWL, MIT AND BSD) read by the
//! `spellbook` crate. It loads on first use and is freed after five idle
//! minutes, so it costs no memory for people who never open an editor.

use serde::Serialize;
use spellbook::Dictionary;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const AFF: &str = include_str!("../dict/en_US/en_US.aff");
const DIC: &str = include_str!("../dict/en_US/en_US.dic");
const IDLE_UNLOAD: Duration = Duration::from_secs(5 * 60);
/// Words given suggestions per batch (suggesting is the slow part).
const SUGGEST_MAX: usize = 30;

/// Common words in code and tech writing that a general dictionary lacks.
const CODE_WORDS: &str = "
api apis args argv async await auth authn authz backend backends behaviour bool boolean booleans
bytecode callback callbacks cancelled changelog checkbox checksum chmod chown cli codebase codegen
codepoint codepoints config configs const coroutine cpu cpus crypto css csv ctx cwd dataset datasets
debounce debounced debouncing decrement deduplicate deps deserialize deserialized dev devs devtools
dict dir dirs dns docker dockerfile dom dto enum enums env eslint esm eval fetch fetched filename
filenames filepath filesystem frontend frontends func gzip gzipped hardcode hardcoded hashmap
hostname html http https iframe impl init initialise initialize inline inlined int io ip iter
iterable javascript jpeg jpg js json jsx jwt keybinding keybindings keymap keypress kubernetes lang
linter linters localhost lockfile login logout lookup lookups lsp macos md middleware minified minify
misc mixin mkdir monorepo multiline mutex namespace namespaces newline newlines nginx noop npm nullable
num obj offline onboarding oauth param params parsable pid png pnpm popup postgres pre prepend prepended
preload prettier println proc programmatically proxied pty py readme readonly realtime refactor
refactored refactoring regex regexes repo repos req res rerender rerenders resize resizable rgb rgba
runtime rustfmt sandbox sandboxed scrollback sdk serializable serialize serialized setter setters
sidebar signup sql src stderr stdin stdout str struct structs subcommand subdirectory submodule
subprocess svg symlink symlinks sync syntaxes tauri tcp tempfile timestamp timestamps tmp todo todos
toml tooltip tooltips ts tsx tuple txt ui uint unicode unmount unmounted unregister unsubscribe
untracked upsert uri url urls usize utf util utils uuid validator vec viewport vite vscode walkthrough
webhook webhooks websocket websockets whitespace wildcard workflow workflows workspace workspaces
worktree worktrees xml xterm yaml yml zsh ascii github gitlab rebase rebased stash stashed unstage
unstaged diff diffs hunk hunks blame tergen codemirror lezer solidjs jsonc biome esbuild ruff
clippy gofmt clangd gopls pyright stringify tokenizer tokenize tokenized
";

struct Loaded {
    dict: Dictionary,
    used: Instant,
    /// Project the project word list was added from.
    project: Option<PathBuf>,
}

static DICT: Mutex<Option<Loaded>> = Mutex::new(None);

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Misspelling {
    pub word: String,
    pub suggestions: Vec<String>,
}

fn read_words(path: &Path) -> Vec<String> {
    std::fs::read_to_string(path)
        .map(|t| {
            t.lines()
                .map(str::trim)
                .filter(|w| !w.is_empty() && !w.starts_with('#'))
                .map(String::from)
                .collect()
        })
        .unwrap_or_default()
}

pub fn project_words_file(root: &Path) -> PathBuf {
    root.join(".tergen").join("words.txt")
}

fn add_all(dict: &mut Dictionary, words: impl IntoIterator<Item = String>) {
    for w in words {
        let _ = dict.add(&w);
    }
}

fn load(project: Option<&Path>, user_words: &Path) -> Result<Loaded, String> {
    let mut dict = Dictionary::new(AFF, DIC).map_err(|e| format!("dictionary: {e}"))?;
    add_all(&mut dict, CODE_WORDS.split_whitespace().map(String::from));
    add_all(&mut dict, read_words(user_words));
    if let Some(p) = project {
        add_all(&mut dict, read_words(&project_words_file(p)));
    }
    Ok(Loaded { dict, used: Instant::now(), project: project.map(Path::to_path_buf) })
}

/// Frees the dictionary once nothing has used it for a while.
fn start_reaper() {
    static STARTED: std::sync::Once = std::sync::Once::new();
    STARTED.call_once(|| {
        let _ = std::thread::Builder::new().name("spell-reaper".into()).spawn(|| loop {
            std::thread::sleep(Duration::from_secs(60));
            let mut g = DICT.lock().unwrap();
            if g.as_ref().is_some_and(|l| l.used.elapsed() > IDLE_UNLOAD) {
                *g = None;
            }
        });
    });
}

fn with_dict<T>(
    project: Option<&Path>,
    user_words: &Path,
    f: impl FnOnce(&mut Dictionary) -> T,
) -> Result<T, String> {
    let mut g = DICT.lock().unwrap();
    let stale = g.as_ref().is_some_and(|l| l.project.as_deref() != project);
    if g.is_none() || stale {
        *g = Some(load(project, user_words)?);
        start_reaper();
    }
    let l = g.as_mut().expect("loaded above");
    l.used = Instant::now();
    Ok(f(&mut l.dict))
}

/// The words of `words` the dictionary doesn't know, with suggestions.
pub fn check(
    project: Option<&Path>,
    user_words: &Path,
    words: &[String],
) -> Result<Vec<Misspelling>, String> {
    with_dict(project, user_words, |d| {
        let mut seen = HashSet::new();
        let mut out = Vec::new();
        for w in words {
            if !seen.insert(w.as_str()) || d.check(w) {
                continue;
            }
            let mut suggestions = Vec::new();
            if out.len() < SUGGEST_MAX {
                d.suggest(w, &mut suggestions);
                suggestions.truncate(5);
            }
            out.push(Misspelling { word: w.clone(), suggestions });
        }
        out
    })
}

/// Add a word to the project's `.tergen/words.txt` or the user's list.
pub fn add_word(
    project: Option<&Path>,
    user_words: &Path,
    word: &str,
    to_project: bool,
) -> Result<(), String> {
    let word = word.trim();
    if word.is_empty() || word.contains(char::is_whitespace) {
        return Err("Not a single word.".into());
    }
    let file = match (to_project, project) {
        (true, Some(p)) => project_words_file(p),
        (true, None) => return Err("No project is open.".into()),
        (false, _) => user_words.to_path_buf(),
    };
    let mut words = read_words(&file);
    if !words.iter().any(|w| w == word) {
        words.push(word.to_string());
        words.sort_by_key(|w| w.to_lowercase());
        if let Some(dir) = file.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let mut text = words.join("\n");
        text.push('\n');
        crate::settings::write_atomic(&file, text.as_bytes()).map_err(|e| e.to_string())?;
    }
    let mut g = DICT.lock().unwrap();
    if let Some(l) = g.as_mut() {
        let _ = l.dict.add(word);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checks_and_suggests_and_adds() {
        let d = tempfile::tempdir().unwrap();
        let user = d.path().join("user-words.txt");
        let words: Vec<String> =
            ["hello", "wrold", "debounce", "Tergen", "zzqxv"].map(String::from).to_vec();
        let bad = check(Some(d.path()), &user, &words).unwrap();
        let names: Vec<&str> = bad.iter().map(|m| m.word.as_str()).collect();
        assert_eq!(names, ["wrold", "zzqxv"]);
        assert!(bad[0].suggestions.iter().any(|s| s == "world"));
        add_word(Some(d.path()), &user, "zzqxv", true).unwrap();
        assert!(project_words_file(d.path()).exists());
        let bad = check(Some(d.path()), &user, &words).unwrap();
        assert_eq!(bad.len(), 1);
    }
}
