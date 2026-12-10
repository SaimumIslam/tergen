//! Inline runtime logs (editor-plan.md feature 10): `console.log` values of
//! Node programs, shown at the line that logged them. A small hook is loaded
//! with `NODE_OPTIONS=--require` into plain shell sessions only (never agent
//! sessions) when the user turns the feature on. It reports over a local
//! Unix socket, one per session: nothing listens on the network.
//!
//! Windows is not supported yet (no Unix sockets in std); the feature hides.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

/// Wraps console.* without changing what it prints.
pub const HOOK_JS: &str = r#""use strict";
// tergen inline runtime logs. Loaded with NODE_OPTIONS=--require; reports
// console.* calls (file, line, value) to tergen over a local socket. What
// console.* prints is not changed; NODE_OPTIONS also turns on
// --enable-source-maps so locations point at the source, which makes
// uncaught stack traces source-mapped too.
(function () {
  const sock = process.env.TERGEN_LOG_SOCKET;
  if (!sock) return;
  // Never inside agent CLIs, even when one is started from this shell.
  const script = String(process.argv[1] || "").toLowerCase();
  if (/(^|[\\/@])(claude|claude-code|codex|gemini|opencode|aider|amp)([\\/.@-]|$)/.test(script)) return;
  let net, util;
  try {
    net = require("net");
    util = require("util");
  } catch (_) {
    return;
  }
  const self = __filename;
  let client = null;
  let ready = false;
  let broken = false;
  let queue = [];
  let windowStart = Date.now();
  let sent = 0;
  function connect() {
    try {
      client = net.createConnection(sock);
      client.unref();
      client.on("connect", function () {
        ready = true;
        for (const l of queue) client.write(l);
        queue = [];
      });
      client.on("error", function () {
        broken = true;
        queue = [];
      });
    } catch (_) {
      broken = true;
    }
  }
  function caller() {
    const stack = String(new Error().stack || "").split("\n").slice(1);
    for (const frame of stack) {
      const m = /\(?((?:file:\/\/)?[^()\s]+?):(\d+):(\d+)\)?\s*$/.exec(frame.trim());
      if (!m) continue;
      let file = m[1];
      if (file === self || file.startsWith("node:") || file.startsWith("internal/")) continue;
      if (file.startsWith("file://")) {
        try {
          file = require("url").fileURLToPath(file);
        } catch (_) {
          continue;
        }
      }
      return { file: file, line: Number(m[2]), col: Number(m[3]) };
    }
    return null;
  }
  function show(args) {
    const parts = [];
    for (const a of args) {
      parts.push(typeof a === "string" ? a : util.inspect(a, { depth: 3, breakLength: Infinity, maxStringLength: 500, maxArrayLength: 30 }));
    }
    const s = parts.join(" ");
    return s.length > 2048 ? s.slice(0, 2047) + "…" : s;
  }
  function send(level, args) {
    if (broken) return;
    const now = Date.now();
    if (now - windowStart > 1000) {
      windowStart = now;
      sent = 0;
    }
    if (++sent > 200) return;
    const at = caller();
    if (!at) return;
    const line = JSON.stringify({ file: at.file, line: at.line, col: at.col, level: level, text: show(args), ts: now }) + "\n";
    if (!client) connect();
    if (ready) client.write(line);
    else if (queue.length < 500) queue.push(line);
  }
  for (const level of ["log", "info", "warn", "error", "debug"]) {
    const orig = console[level];
    if (typeof orig !== "function") continue;
    console[level] = function () {
      try {
        send(level, arguments);
      } catch (_) {}
      return orig.apply(this, arguments);
    };
  }
})();
"#;

/// One `console.*` call, as the hook sends it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogEntry {
    pub file: String,
    pub line: u32,
    pub col: u32,
    pub level: String,
    pub text: String,
    pub ts: u64,
}

/// Write the hook file (once per run) and return its path.
pub fn install_hook(dir: &Path) -> std::io::Result<PathBuf> {
    std::fs::create_dir_all(dir)?;
    let p = dir.join("tergen-console-hook.cjs");
    if std::fs::read_to_string(&p).ok().as_deref() != Some(HOOK_JS) {
        crate::settings::write_atomic(&p, HOOK_JS.as_bytes())?;
    }
    Ok(p)
}

/// `NODE_OPTIONS` with the hook added to what the user already has.
pub fn node_options(existing: Option<&str>, hook: &Path) -> String {
    let h = hook.to_string_lossy();
    let quoted = if h.contains(' ') { format!("\"{h}\"") } else { h.into_owned() };
    let mut out = format!("--require {quoted} --enable-source-maps");
    if let Some(e) = existing.filter(|e| !e.trim().is_empty()) {
        out.push(' ');
        out.push_str(e.trim());
    }
    out
}

#[cfg(unix)]
pub use unix::Listener;

#[cfg(unix)]
mod unix {
    use super::LogEntry;
    use std::io::{BufRead, BufReader};
    use std::os::unix::net::{UnixListener, UnixStream};
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::Arc;
    use std::time::Instant;

    /// Most entries forwarded per second per session.
    const RATE: u32 = 200;

    /// A session's socket. Dropping it stops listening and removes the file.
    pub struct Listener {
        path: PathBuf,
        stop: Arc<AtomicBool>,
    }

    impl Listener {
        pub fn start(
            path: &Path,
            on_entry: impl Fn(LogEntry) + Send + Sync + 'static,
        ) -> std::io::Result<Self> {
            let _ = std::fs::remove_file(path);
            let listener = UnixListener::bind(path)?;
            let stop = Arc::new(AtomicBool::new(false));
            let flag = stop.clone();
            let on_entry = Arc::new(on_entry);
            std::thread::Builder::new().name("runtime-logs".into()).spawn(move || {
                for conn in listener.incoming() {
                    if flag.load(Ordering::SeqCst) {
                        break;
                    }
                    let Ok(conn) = conn else { continue };
                    let on_entry = on_entry.clone();
                    let flag = flag.clone();
                    let _ = std::thread::Builder::new().name("runtime-logs-conn".into()).spawn(
                        move || {
                            let mut window = Instant::now();
                            let mut count = 0;
                            for line in BufReader::new(conn).lines() {
                                if flag.load(Ordering::SeqCst) {
                                    break;
                                }
                                let Ok(line) = line else { break };
                                if window.elapsed().as_secs() >= 1 {
                                    window = Instant::now();
                                    count = 0;
                                }
                                count += 1;
                                if count > RATE {
                                    continue;
                                }
                                if let Ok(e) = serde_json::from_str::<LogEntry>(&line) {
                                    on_entry(e);
                                }
                            }
                        },
                    );
                }
            })?;
            Ok(Self { path: path.to_path_buf(), stop })
        }

        pub fn path(&self) -> &Path {
            &self.path
        }
    }

    impl Drop for Listener {
        fn drop(&mut self) {
            self.stop.store(true, Ordering::SeqCst);
            // Wake the accept loop so it sees the flag.
            let _ = UnixStream::connect(&self.path);
            let _ = std::fs::remove_file(&self.path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn node_options_keep_existing() {
        let h = Path::new("/tmp/h.cjs");
        assert_eq!(node_options(None, h), "--require /tmp/h.cjs --enable-source-maps");
        assert_eq!(
            node_options(Some("--max-old-space-size=4096"), h),
            "--require /tmp/h.cjs --enable-source-maps --max-old-space-size=4096"
        );
        assert!(node_options(None, Path::new("/a b/h.cjs")).starts_with("--require \"/a b/h.cjs\""));
    }

    /// The hook against a real node, when installed.
    #[cfg(unix)]
    #[test]
    fn hook_reports_console_calls() {
        let Some(node) = crate::tools::find_on_path("node") else { return };
        let d = tempfile::tempdir().unwrap();
        let hook = install_hook(d.path()).unwrap();
        let sock = d.path().join("s.sock");
        let (tx, rx) = std::sync::mpsc::channel();
        let tx = std::sync::Mutex::new(tx);
        let _l = Listener::start(&sock, move |e| {
            let _ = tx.lock().unwrap().send(e);
        })
        .unwrap();
        let script = d.path().join("app.js");
        std::fs::write(&script, "const o = { a: 1 };\no.self = o;\nconsole.log('n =', 42, o);\n")
            .unwrap();
        let out = std::process::Command::new(node)
            .arg(&script)
            .env("NODE_OPTIONS", node_options(None, &hook))
            .env("TERGEN_LOG_SOCKET", &sock)
            .output()
            .unwrap();
        assert!(
            String::from_utf8_lossy(&out.stdout).contains("n = 42"),
            "program output unchanged"
        );
        let e = rx.recv_timeout(std::time::Duration::from_secs(10)).expect("a log entry");
        assert_eq!(e.line, 3);
        assert!(e.file.ends_with("app.js"));
        assert!(e.text.starts_with("n = 42 <ref *1> { a: 1"), "{}", e.text);
        assert_eq!(e.level, "log");
    }
}
