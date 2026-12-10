//! Opt-in language intelligence (editor-plan.md feature 9): a small LSP
//! client over stdio. One server per (language group, project root), started
//! lazily on the first file of that language and stopped after it has had
//! no open files for a while. Only servers the user already has installed
//! are used; nothing is downloaded.

use crate::tools;
use serde::Serialize;
use serde_json::{json, Value};
use std::collections::{BTreeMap, HashMap};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::mpsc::{channel, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const REQUEST_TIMEOUT: Duration = Duration::from_secs(10);

/// Languages that share one server.
pub fn group_of(lang: &str) -> Option<&'static str> {
    Some(match lang {
        "javascript" | "jsx" | "typescript" | "tsx" => "typescript",
        "rust" => "rust",
        "python" => "python",
        "go" => "go",
        "c" | "cpp" => "c",
        _ => return None,
    })
}

/// The LSP `languageId` for a language id from the editor.
fn lsp_language_id(lang: &str) -> &str {
    match lang {
        "jsx" => "javascriptreact",
        "tsx" => "typescriptreact",
        other => other,
    }
}

/// Default servers per group, tried in order.
fn defaults(group: &str) -> &'static [(&'static str, &'static [&'static str])] {
    match group {
        "typescript" => &[("typescript-language-server", &["--stdio"]), ("vtsls", &["--stdio"])],
        "rust" => &[("rust-analyzer", &[])],
        "python" => &[
            ("basedpyright-langserver", &["--stdio"]),
            ("pyright-langserver", &["--stdio"]),
            ("pylsp", &[]),
        ],
        "go" => &[("gopls", &[])],
        "c" => &[("clangd", &[])],
        _ => &[],
    }
}

/// A server command from settings (`lsp.servers`), keyed by language id or group.
#[derive(Debug, Clone)]
pub struct ServerConfig {
    pub command: String,
    pub args: Vec<String>,
}

fn resolve(
    root: &Path,
    lang: &str,
    group: &str,
    overrides: &BTreeMap<String, ServerConfig>,
) -> Option<(PathBuf, Vec<String>)> {
    if let Some(c) = overrides.get(lang).or_else(|| overrides.get(group)) {
        let exe = tools::find(&c.command, root, root)?;
        return Some((exe, c.args.clone()));
    }
    for (cmd, args) in defaults(group) {
        if let Some(exe) = tools::find(cmd, root, root) {
            return Some((exe, args.iter().map(|a| a.to_string()).collect()));
        }
    }
    None
}

// ---------- URIs ----------

pub fn path_to_uri(p: &Path) -> String {
    let s = p.to_string_lossy().replace('\\', "/");
    let mut out = String::from(if s.starts_with('/') { "file://" } else { "file:///" });
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'/' | b'-' | b'_' | b'.' | b'~' | b':' => {
                out.push(b as char)
            }
            _ => out.push_str(&format!("%{b:02X}")),
        }
    }
    out
}

pub fn uri_to_path(uri: &str) -> Option<PathBuf> {
    let rest = uri.strip_prefix("file://")?;
    let bytes = rest.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(v) = u8::from_str_radix(&rest[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    let s = String::from_utf8(out).ok()?;
    // file:///C:/x → C:/x on Windows.
    let s = if s.len() > 2 && s.as_bytes()[0] == b'/' && s.as_bytes()[2] == b':' {
        s[1..].to_string()
    } else {
        s
    };
    Some(PathBuf::from(s))
}

// ---------- framing ----------

pub fn encode(msg: &Value) -> Vec<u8> {
    let body = msg.to_string();
    let mut out = format!("Content-Length: {}\r\n\r\n", body.len()).into_bytes();
    out.extend_from_slice(body.as_bytes());
    out
}

/// Read one framed message; None at end of stream.
pub fn read_message(r: &mut impl BufRead) -> Option<Value> {
    let mut len: Option<usize> = None;
    loop {
        let mut line = String::new();
        if r.read_line(&mut line).ok()? == 0 {
            return None;
        }
        let line = line.trim_end();
        if line.is_empty() {
            if len.is_some() {
                break;
            }
            continue;
        }
        if let Some(v) = line.strip_prefix("Content-Length:") {
            len = v.trim().parse().ok();
        }
    }
    let mut buf = vec![0; len?];
    r.read_exact(&mut buf).ok()?;
    serde_json::from_slice(&buf).ok()
}

// ---------- public results ----------

/// 0-based line and UTF-16 character, as LSP sends them.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Range {
    pub line: u32,
    pub character: u32,
    pub end_line: u32,
    pub end_character: u32,
}

fn range_of(v: &Value) -> Range {
    let n = |x: &Value| x.as_u64().unwrap_or(0) as u32;
    Range {
        line: n(&v["start"]["line"]),
        character: n(&v["start"]["character"]),
        end_line: n(&v["end"]["line"]),
        end_character: n(&v["end"]["character"]),
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LspDiagnostic {
    pub range: Range,
    /// 1 error, 2 warning, 3 info, 4 hint.
    pub severity: u8,
    pub message: String,
    pub source: Option<String>,
    pub code: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Location {
    /// Absolute path.
    pub path: String,
    pub range: Range,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CompletionItem {
    pub label: String,
    pub kind: Option<u8>,
    pub detail: Option<String>,
    pub insert: String,
    /// Range the item replaces, when the server gives one.
    pub range: Option<Range>,
    pub sort: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ServerInfo {
    pub group: String,
    pub command: String,
    pub root: String,
    pub open_files: usize,
}

/// Diagnostics pushed by a server: (absolute path, diagnostics).
pub type DiagnosticsSink = Arc<dyn Fn(PathBuf, Vec<LspDiagnostic>) + Send + Sync>;

fn parse_diagnostics(v: &Value) -> Vec<LspDiagnostic> {
    v.as_array()
        .into_iter()
        .flatten()
        .map(|d| LspDiagnostic {
            range: range_of(&d["range"]),
            severity: d["severity"].as_u64().unwrap_or(1) as u8,
            message: d["message"].as_str().unwrap_or("").to_string(),
            source: d["source"].as_str().map(String::from),
            code: match &d["code"] {
                Value::String(s) => Some(s.clone()),
                Value::Number(n) => Some(n.to_string()),
                _ => None,
            },
        })
        .collect()
}

fn parse_locations(v: &Value) -> Vec<Location> {
    let one = |l: &Value| {
        let uri = l["uri"].as_str().or_else(|| l["targetUri"].as_str())?;
        let range = if l["range"].is_object() { &l["range"] } else { &l["targetSelectionRange"] };
        Some(Location {
            path: uri_to_path(uri)?.to_string_lossy().into_owned(),
            range: range_of(range),
        })
    };
    match v {
        Value::Array(a) => a.iter().filter_map(one).collect(),
        Value::Object(_) => one(v).into_iter().collect(),
        _ => Vec::new(),
    }
}

pub fn parse_completion(v: &Value) -> Vec<CompletionItem> {
    let items = if v.is_array() { v } else { &v["items"] };
    items
        .as_array()
        .into_iter()
        .flatten()
        .take(500)
        .map(|it| {
            let edit = &it["textEdit"];
            let (insert, range) = if edit.is_object() {
                let r = if edit["range"].is_object() { &edit["range"] } else { &edit["replace"] };
                (edit["newText"].as_str().map(String::from), Some(range_of(r)))
            } else {
                (None, None)
            };
            let label = it["label"].as_str().unwrap_or("").to_string();
            let insert = insert
                .or_else(|| it["insertText"].as_str().map(String::from))
                .unwrap_or_else(|| label.clone());
            // Snippet syntax isn't expanded: drop placeholders.
            let insert = if it["insertTextFormat"].as_u64() == Some(2) {
                strip_snippet(&insert)
            } else {
                insert
            };
            CompletionItem {
                label,
                kind: it["kind"].as_u64().map(|k| k as u8),
                detail: it["detail"].as_str().map(String::from),
                insert,
                range,
                sort: it["sortText"].as_str().map(String::from),
            }
        })
        .collect()
}

fn strip_snippet(s: &str) -> String {
    let re = regex::Regex::new(r"\$\{\d+(?::([^}]*))?\}|\$\d+").expect("valid regex");
    re.replace_all(s, |c: &regex::Captures| {
        c.get(1).map(|m| m.as_str().to_string()).unwrap_or_default()
    })
    .into_owned()
}

fn hover_text(v: &Value) -> Option<String> {
    let c = &v["contents"];
    let part = |p: &Value| -> Option<String> {
        match p {
            Value::String(s) => Some(s.clone()),
            Value::Object(o) => o.get("value").and_then(|x| x.as_str()).map(|s| {
                match o.get("language").and_then(|l| l.as_str()) {
                    Some(lang) => format!("```{lang}\n{s}\n```"),
                    None => s.to_string(),
                }
            }),
            _ => None,
        }
    };
    let text = match c {
        Value::Array(a) => a.iter().filter_map(part).collect::<Vec<_>>().join("\n\n"),
        other => part(other)?,
    };
    (!text.trim().is_empty()).then_some(text)
}

// ---------- one server ----------

type Pending = Arc<Mutex<HashMap<i64, Sender<Result<Value, String>>>>>;

struct Server {
    group: String,
    command: String,
    root: PathBuf,
    child: Mutex<Child>,
    stdin: Mutex<ChildStdin>,
    pending: Pending,
    next_id: AtomicI64,
    /// Open documents: URI → version.
    docs: Mutex<HashMap<String, i32>>,
    last_used: Mutex<Instant>,
    alive: Arc<std::sync::atomic::AtomicBool>,
}

impl Server {
    fn start(
        group: &str,
        root: &Path,
        exe: &Path,
        args: &[String],
        sink: DiagnosticsSink,
    ) -> Result<Arc<Server>, String> {
        let mut cmd = Command::new(exe);
        cmd.args(args)
            .current_dir(root)
            .envs(crate::shell_env::login_env())
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        crate::process::configure_command(&mut cmd);
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x0800_0000);
        }
        let mut child =
            cmd.spawn().map_err(|e| format!("could not start {}: {e}", exe.display()))?;
        let stdin = child.stdin.take().ok_or("no stdin")?;
        let stdout = child.stdout.take().ok_or("no stdout")?;
        let pending: Pending = Arc::new(Mutex::new(HashMap::new()));
        let alive = Arc::new(std::sync::atomic::AtomicBool::new(true));
        let server = Arc::new(Server {
            group: group.into(),
            command: exe.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
            root: root.to_path_buf(),
            child: Mutex::new(child),
            stdin: Mutex::new(stdin),
            pending: pending.clone(),
            next_id: AtomicI64::new(1),
            docs: Mutex::new(HashMap::new()),
            last_used: Mutex::new(Instant::now()),
            alive: alive.clone(),
        });
        let weak = Arc::downgrade(&server);
        std::thread::Builder::new()
            .name(format!("lsp-{group}"))
            .spawn(move || {
                let mut r = BufReader::new(stdout);
                while let Some(msg) = read_message(&mut r) {
                    if let Some(id) = msg["id"].as_i64().filter(|_| msg.get("method").is_none()) {
                        if let Some(tx) = pending.lock().unwrap().remove(&id) {
                            let res = if msg["error"].is_object() {
                                Err(msg["error"]["message"].as_str().unwrap_or("error").to_string())
                            } else {
                                Ok(msg["result"].clone())
                            };
                            let _ = tx.send(res);
                        }
                        continue;
                    }
                    match msg["method"].as_str() {
                        Some("textDocument/publishDiagnostics") => {
                            let p = &msg["params"];
                            if let Some(path) = p["uri"].as_str().and_then(uri_to_path) {
                                sink(path, parse_diagnostics(&p["diagnostics"]));
                            }
                        }
                        Some(method) if msg.get("id").is_some() => {
                            // Server → client requests: answer so the server doesn't wait.
                            let result = match method {
                                "workspace/configuration" => {
                                    let n = msg["params"]["items"]
                                        .as_array()
                                        .map(|a| a.len())
                                        .unwrap_or(0);
                                    Value::Array(vec![Value::Null; n])
                                }
                                _ => Value::Null,
                            };
                            if let Some(s) = weak.upgrade() {
                                s.send(&json!({"jsonrpc":"2.0","id":msg["id"],"result":result}));
                            }
                        }
                        _ => {}
                    }
                }
                alive.store(false, Ordering::SeqCst);
                for (_, tx) in pending.lock().unwrap().drain() {
                    let _ = tx.send(Err("language server exited".into()));
                }
            })
            .map_err(|e| e.to_string())?;
        let init = json!({
            "processId": std::process::id(),
            "clientInfo": {"name": "tergen"},
            "rootUri": path_to_uri(root),
            "workspaceFolders": [{"uri": path_to_uri(root), "name": root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()}],
            "capabilities": {
                "general": {"positionEncodings": ["utf-16"]},
                "textDocument": {
                    "synchronization": {"didSave": true, "dynamicRegistration": false},
                    "publishDiagnostics": {"relatedInformation": false},
                    "completion": {"completionItem": {"snippetSupport": false, "documentationFormat": ["plaintext"]}, "contextSupport": true},
                    "hover": {"contentFormat": ["markdown", "plaintext"]},
                    "definition": {"linkSupport": true},
                    "references": {}
                },
                "workspace": {"workspaceFolders": true, "configuration": true}
            }
        });
        server.request("initialize", init, Duration::from_secs(60))?;
        server.notify("initialized", json!({}));
        Ok(server)
    }

    fn send(&self, msg: &Value) {
        let mut w = self.stdin.lock().unwrap();
        let _ = w.write_all(&encode(msg));
        let _ = w.flush();
    }

    fn notify(&self, method: &str, params: Value) {
        self.send(&json!({"jsonrpc":"2.0","method":method,"params":params}));
    }

    fn request(&self, method: &str, params: Value, timeout: Duration) -> Result<Value, String> {
        if !self.alive.load(Ordering::SeqCst) {
            return Err("language server exited".into());
        }
        *self.last_used.lock().unwrap() = Instant::now();
        let id = self.next_id.fetch_add(1, Ordering::SeqCst);
        let (tx, rx) = channel();
        self.pending.lock().unwrap().insert(id, tx);
        self.send(&json!({"jsonrpc":"2.0","id":id,"method":method,"params":params}));
        match rx.recv_timeout(timeout) {
            Ok(r) => r,
            Err(_) => {
                self.pending.lock().unwrap().remove(&id);
                self.notify("$/cancelRequest", json!({"id": id}));
                Err(format!("{method} timed out"))
            }
        }
    }

    fn shutdown(&self) {
        if self.alive.load(Ordering::SeqCst) {
            let _ = self.request("shutdown", Value::Null, Duration::from_secs(2));
            self.notify("exit", Value::Null);
        }
        let mut c = self.child.lock().unwrap();
        let deadline = Instant::now() + Duration::from_millis(1500);
        while Instant::now() < deadline {
            if let Ok(Some(_)) = c.try_wait() {
                return;
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        kill_child(&mut c);
    }
}

fn kill_child(c: &mut Child) {
    if let Ok(g) = crate::process::sys_group(c.id()) {
        let _ = g.kill();
    }
    let _ = c.kill();
    let _ = c.wait();
}

/// A server dropped without `shutdown` (failed `initialize`, or replaced)
/// must not outlive us: its pid may never have been tracked.
impl Drop for Server {
    fn drop(&mut self) {
        let c = self.child.get_mut().unwrap_or_else(|e| e.into_inner());
        if let Ok(None) = c.try_wait() {
            kill_child(c);
        }
    }
}

// ---------- the manager ----------

/// A server's identity: group and project root.
type Key = (String, PathBuf);

pub struct LspManager {
    servers: Mutex<HashMap<Key, Arc<Server>>>,
    /// One lock per server key, held while that server starts, so two
    /// documents opened together don't each start one.
    starting: Mutex<HashMap<Key, Arc<Mutex<()>>>>,
    /// Groups with no installed server, so we don't search again per file.
    missing: Mutex<HashMap<Key, Instant>>,
    sink: DiagnosticsSink,
}

fn pos(line: u32, character: u32) -> Value {
    json!({"line": line, "character": character})
}

impl LspManager {
    pub fn new(sink: DiagnosticsSink) -> Arc<Self> {
        Arc::new(Self {
            servers: Mutex::new(HashMap::new()),
            starting: Mutex::new(HashMap::new()),
            missing: Mutex::new(HashMap::new()),
            sink,
        })
    }

    /// The running server for `lang` in `root`, starting it if needed.
    /// Ok(None): no server is installed for this language.
    fn server(
        &self,
        root: &Path,
        lang: &str,
        overrides: &BTreeMap<String, ServerConfig>,
    ) -> Result<Option<Arc<Server>>, String> {
        let Some(group) =
            group_of(lang).or_else(|| overrides.contains_key(lang).then_some("custom"))
        else {
            return Ok(None);
        };
        let group = if group == "custom" { lang.to_string() } else { group.to_string() };
        let key = (group.clone(), root.to_path_buf());
        let live = |m: &Self| {
            m.servers.lock().unwrap().get(&key).filter(|s| s.alive.load(Ordering::SeqCst)).cloned()
        };
        if let Some(s) = live(self) {
            return Ok(Some(s));
        }
        // Wait for (or take) this key's start lock, then look again: another
        // caller may have started the server meanwhile.
        let gate = self.starting.lock().unwrap().entry(key.clone()).or_default().clone();
        let _starting = gate.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(s) = live(self) {
            return Ok(Some(s));
        }
        if let Some(at) = self.missing.lock().unwrap().get(&key) {
            if at.elapsed() < Duration::from_secs(300) {
                return Ok(None);
            }
        }
        let Some((exe, args)) = resolve(root, lang, &group, overrides) else {
            self.missing.lock().unwrap().insert(key, Instant::now());
            return Ok(None);
        };
        let s = Server::start(&group, root, &exe, &args, self.sink.clone())?;
        log::info!("started language server {} for {group}", exe.display());
        self.servers.lock().unwrap().insert(key, s.clone());
        Ok(Some(s))
    }

    /// Ids of running server processes, for cleanup tracking.
    pub fn pids(&self) -> Vec<u32> {
        self.servers.lock().unwrap().values().map(|s| s.child.lock().unwrap().id()).collect()
    }

    pub fn open(
        &self,
        root: &Path,
        abs: &Path,
        lang: &str,
        text: &str,
        overrides: &BTreeMap<String, ServerConfig>,
    ) -> Result<bool, String> {
        let Some(s) = self.server(root, lang, overrides)? else { return Ok(false) };
        let uri = path_to_uri(abs);
        let mut docs = s.docs.lock().unwrap();
        if docs.contains_key(&uri) {
            drop(docs);
            self.change(root, abs, lang, text)?;
            return Ok(true);
        }
        docs.insert(uri.clone(), 1);
        drop(docs);
        s.notify(
            "textDocument/didOpen",
            json!({"textDocument": {"uri": uri, "languageId": lsp_language_id(lang), "version": 1, "text": text}}),
        );
        Ok(true)
    }

    fn running(&self, root: &Path, lang: &str) -> Option<Arc<Server>> {
        let group = group_of(lang).map(String::from).unwrap_or_else(|| lang.to_string());
        self.servers.lock().unwrap().get(&(group, root.to_path_buf())).cloned()
    }

    /// Full-text sync of an open document. Ok(false): no live server has the
    /// document open (it was stopped or crashed), so the editor opens it again.
    pub fn change(&self, root: &Path, abs: &Path, lang: &str, text: &str) -> Result<bool, String> {
        let Some(s) = self.running(root, lang).filter(|s| s.alive.load(Ordering::SeqCst)) else {
            return Ok(false);
        };
        let uri = path_to_uri(abs);
        let version = {
            let mut docs = s.docs.lock().unwrap();
            let Some(v) = docs.get_mut(&uri) else { return Ok(false) };
            *v += 1;
            *v
        };
        *s.last_used.lock().unwrap() = Instant::now();
        s.notify(
            "textDocument/didChange",
            json!({"textDocument": {"uri": uri, "version": version}, "contentChanges": [{"text": text}]}),
        );
        Ok(true)
    }

    pub fn saved(&self, root: &Path, abs: &Path, lang: &str) {
        if let Some(s) = self.running(root, lang) {
            s.notify("textDocument/didSave", json!({"textDocument": {"uri": path_to_uri(abs)}}));
        }
    }

    pub fn close(&self, root: &Path, abs: &Path, lang: &str) {
        if let Some(s) = self.running(root, lang) {
            let uri = path_to_uri(abs);
            if s.docs.lock().unwrap().remove(&uri).is_some() {
                *s.last_used.lock().unwrap() = Instant::now();
                s.notify("textDocument/didClose", json!({"textDocument": {"uri": uri}}));
            }
        }
    }

    fn at(
        &self,
        root: &Path,
        abs: &Path,
        lang: &str,
        line: u32,
        ch: u32,
    ) -> Option<(Arc<Server>, Value)> {
        let s = self.running(root, lang)?;
        Some((s, json!({"textDocument": {"uri": path_to_uri(abs)}, "position": pos(line, ch)})))
    }

    pub fn completion(
        &self,
        root: &Path,
        abs: &Path,
        lang: &str,
        line: u32,
        ch: u32,
    ) -> Result<Vec<CompletionItem>, String> {
        let Some((s, p)) = self.at(root, abs, lang, line, ch) else { return Ok(vec![]) };
        Ok(parse_completion(&s.request("textDocument/completion", p, Duration::from_secs(5))?))
    }

    pub fn hover(
        &self,
        root: &Path,
        abs: &Path,
        lang: &str,
        line: u32,
        ch: u32,
    ) -> Result<Option<String>, String> {
        let Some((s, p)) = self.at(root, abs, lang, line, ch) else { return Ok(None) };
        Ok(hover_text(&s.request("textDocument/hover", p, Duration::from_secs(5))?))
    }

    pub fn definition(
        &self,
        root: &Path,
        abs: &Path,
        lang: &str,
        line: u32,
        ch: u32,
    ) -> Result<Vec<Location>, String> {
        let Some((s, p)) = self.at(root, abs, lang, line, ch) else { return Ok(vec![]) };
        Ok(parse_locations(&s.request("textDocument/definition", p, REQUEST_TIMEOUT)?))
    }

    pub fn references(
        &self,
        root: &Path,
        abs: &Path,
        lang: &str,
        line: u32,
        ch: u32,
    ) -> Result<Vec<Location>, String> {
        let Some((s, mut p)) = self.at(root, abs, lang, line, ch) else { return Ok(vec![]) };
        p["context"] = json!({"includeDeclaration": false});
        Ok(parse_locations(&s.request("textDocument/references", p, REQUEST_TIMEOUT)?))
    }

    pub fn status(&self) -> Vec<ServerInfo> {
        self.servers
            .lock()
            .unwrap()
            .values()
            .filter(|s| s.alive.load(Ordering::SeqCst))
            .map(|s| ServerInfo {
                group: s.group.clone(),
                command: s.command.clone(),
                root: s.root.to_string_lossy().into_owned(),
                open_files: s.docs.lock().unwrap().len(),
            })
            .collect()
    }

    /// Stop servers (all, or one group, optionally only those for `root`).
    /// Returns the pids stopped.
    pub fn stop(&self, group: Option<&str>, root: Option<&Path>) -> Vec<u32> {
        let taken: Vec<Arc<Server>> = {
            let mut m = self.servers.lock().unwrap();
            let keys: Vec<_> = m
                .keys()
                .filter(|(g, r)| group.is_none_or(|x| x == g) && root.is_none_or(|x| x == r))
                .cloned()
                .collect();
            keys.into_iter().filter_map(|k| m.remove(&k)).collect()
        };
        let pids = taken.iter().map(|s| s.child.lock().unwrap().id()).collect();
        for s in taken {
            s.shutdown();
        }
        self.missing.lock().unwrap().clear();
        pids
    }

    /// Stop servers with no open files that have been idle longer than `idle`.
    pub fn reap(&self, idle: Duration) -> Vec<u32> {
        let taken: Vec<Arc<Server>> = {
            let mut m = self.servers.lock().unwrap();
            let keys: Vec<_> = m
                .iter()
                .filter(|(_, s)| {
                    !s.alive.load(Ordering::SeqCst)
                        || (s.docs.lock().unwrap().is_empty()
                            && s.last_used.lock().unwrap().elapsed() > idle)
                })
                .map(|(k, _)| k.clone())
                .collect();
            keys.into_iter().filter_map(|k| m.remove(&k)).collect()
        };
        let pids = taken.iter().map(|s| s.child.lock().unwrap().id()).collect();
        for s in taken {
            log::info!("stopping idle language server {}", s.command);
            s.shutdown();
        }
        pids
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn framing_round_trips() {
        let m = json!({"jsonrpc":"2.0","id":1,"result":{"x":"é"}});
        let bytes = encode(&m);
        let mut r = std::io::Cursor::new([bytes.clone(), bytes].concat());
        assert_eq!(read_message(&mut r), Some(m.clone()));
        assert_eq!(read_message(&mut r), Some(m));
        assert_eq!(read_message(&mut r), None);
    }

    #[test]
    fn uris() {
        let p = Path::new("/tmp/a b/é.ts");
        let u = path_to_uri(p);
        assert_eq!(u, "file:///tmp/a%20b/%C3%A9.ts");
        assert_eq!(uri_to_path(&u).unwrap(), p);
    }

    #[test]
    fn completion_items() {
        let v = json!({"items":[{"label":"foo","kind":3,"insertText":"foo(${1:x})","insertTextFormat":2},{"label":"bar","textEdit":{"range":{"start":{"line":0,"character":1},"end":{"line":0,"character":3}},"newText":"bar"}}]});
        let c = parse_completion(&v);
        assert_eq!(c[0].insert, "foo(x)");
        assert_eq!(c[1].range.as_ref().unwrap().character, 1);
    }

    #[test]
    fn locations_and_hover() {
        let v = json!([{"uri":"file:///a.ts","range":{"start":{"line":2,"character":4},"end":{"line":2,"character":7}}}]);
        assert_eq!(parse_locations(&v)[0].range.line, 2);
        let link = json!([{"targetUri":"file:///b.ts","targetSelectionRange":{"start":{"line":1,"character":0},"end":{"line":1,"character":1}}}]);
        assert_eq!(parse_locations(&link)[0].path, "/b.ts");
        assert_eq!(
            hover_text(&json!({"contents":{"kind":"markdown","value":"**x**"}})).unwrap(),
            "**x**"
        );
        assert_eq!(
            hover_text(&json!({"contents":[{"language":"ts","value":"let x"},"doc"]})).unwrap(),
            "```ts\nlet x\n```\n\ndoc"
        );
    }

    #[test]
    fn groups() {
        assert_eq!(group_of("tsx"), Some("typescript"));
        assert_eq!(group_of("markdown"), None);
    }

    /// End to end against clangd, when it's installed.
    #[test]
    fn clangd_diagnostics_hover_definition() {
        if tools::find_on_path("clangd").is_none() {
            return;
        }
        let d = tempfile::tempdir().unwrap();
        let root = d.path().canonicalize().unwrap();
        let file = root.join("a.c");
        let text = "int twice(int v) { return v * 2; }\nint main(void) { return twice(x); }\n";
        std::fs::write(&file, text).unwrap();
        let (tx, rx) = channel();
        let tx = Mutex::new(tx);
        let m = LspManager::new(Arc::new(move |p, d| {
            let _ = tx.lock().unwrap().send((p, d));
        }));
        assert!(m.open(&root, &file, "c", text, &BTreeMap::new()).unwrap());
        let (path, diags) = rx.recv_timeout(Duration::from_secs(30)).expect("diagnostics");
        assert_eq!(path, file);
        assert!(diags.iter().any(|d| d.message.contains('x')), "{diags:?}");
        let defs = m.definition(&root, &file, "c", 1, 25).unwrap();
        assert_eq!(defs.first().map(|l| l.range.line), Some(0));
        let hover = m.hover(&root, &file, "c", 1, 25).unwrap();
        assert!(hover.unwrap_or_default().contains("twice"));
        assert_eq!(m.status().len(), 1);
        m.close(&root, &file, "c");
        assert_eq!(m.reap(Duration::ZERO).len(), 1);
        assert!(m.status().is_empty());
    }
}
