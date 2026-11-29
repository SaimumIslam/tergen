//! PTY sessions (features.md §3.1).
//!
//! Each session has three threads:
//! - **reader**: blocking reads from the PTY into a shared buffer;
//! - **emitter**: coalesces buffered output into batches (a few ms) and hands
//!   them to the UI, so heavy output never floods the IPC bridge;
//! - **waiter**: waits for the child to exit, then reports the exit status
//!   once all output has been delivered.
//!
//! Flow control: the UI acknowledges bytes after xterm.js has parsed them. When
//! too much output is unacknowledged the reader stops reading, the kernel PTY
//! buffer fills, and the child blocks on write. The UI stays responsive no
//! matter how fast a program prints.

use crate::process::ProcessRegistry;
use portable_pty::{native_pty_system, CommandBuilder, MasterPty, PtySize};
use std::io::{Read, Write};
use std::path::PathBuf;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

/// Stop reading when this much output is waiting for the UI.
const HIGH_WATER: usize = 2 * 1024 * 1024;
/// Resume once the UI has caught up to this.
const LOW_WATER: usize = 512 * 1024;
/// Send immediately once a batch is this large.
const MAX_BATCH: usize = 256 * 1024;
/// Otherwise wait this long for more output before sending.
const BATCH_DELAY: Duration = Duration::from_millis(4);
/// After the child exits, wait this long for remaining output.
const DRAIN_TIMEOUT: Duration = Duration::from_millis(500);

#[derive(Debug, Clone)]
pub struct SpawnSpec {
    pub program: String,
    pub args: Vec<String>,
    pub cwd: PathBuf,
    pub env: Vec<(String, String)>,
    pub cols: u16,
    pub rows: u16,
}

#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExitInfo {
    pub code: Option<i32>,
    pub signal: Option<String>,
}

#[derive(Debug, thiserror::Error)]
pub enum PtyError {
    #[error("could not start `{command}`: {message}")]
    Spawn { command: String, message: String },
    #[error("session has exited")]
    Closed,
    #[error("{0}")]
    Io(#[from] std::io::Error),
    #[error("{0}")]
    Pty(String),
}

#[derive(Default)]
struct FlowState {
    buf: Vec<u8>,
    unacked: usize,
    reader_done: bool,
    emitter_done: bool,
    child_exited: bool,
    closed: bool,
}

#[derive(Default)]
struct Flow {
    state: Mutex<FlowState>,
    cv: Condvar,
}

pub struct PtySession {
    pid: Option<u32>,
    master: Mutex<Option<Box<dyn MasterPty + Send>>>,
    writer: Mutex<Option<Box<dyn Write + Send>>>,
    flow: Arc<Flow>,
    registry: Arc<ProcessRegistry>,
}

impl PtySession {
    /// Start `spec` in a new PTY. `on_output` receives batches of raw bytes;
    /// `on_exit` is called once, after the last output.
    pub fn spawn(
        spec: SpawnSpec,
        registry: Arc<ProcessRegistry>,
        on_output: impl Fn(Vec<u8>) + Send + 'static,
        on_exit: impl FnOnce(ExitInfo) + Send + 'static,
    ) -> Result<Arc<Self>, PtyError> {
        let display = std::iter::once(spec.program.as_str())
            .chain(spec.args.iter().map(String::as_str))
            .collect::<Vec<_>>()
            .join(" ");
        let spawn_err = |message: String| PtyError::Spawn { command: display.clone(), message };

        let pair = native_pty_system()
            .openpty(PtySize {
                rows: spec.rows.max(1),
                cols: spec.cols.max(1),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|e| spawn_err(e.to_string()))?;

        let mut cmd = CommandBuilder::new(&spec.program);
        cmd.args(&spec.args);
        cmd.cwd(&spec.cwd);
        cmd.env_clear();
        for (k, v) in &spec.env {
            cmd.env(k, v);
        }

        let mut child = pair.slave.spawn_command(cmd).map_err(|e| spawn_err(e.to_string()))?;
        // The slave end belongs to the child now; keeping it open would stop
        // the reader from seeing EOF.
        drop(pair.slave);

        let pid = child.process_id();
        if let Some(pid) = pid {
            if let Err(e) = registry.track(pid) {
                log::warn!("could not track process {pid}: {e}");
            }
        }

        let reader = pair.master.try_clone_reader().map_err(|e| spawn_err(e.to_string()))?;
        let writer = pair.master.take_writer().map_err(|e| spawn_err(e.to_string()))?;
        let flow = Arc::new(Flow::default());

        let session = Arc::new(Self {
            pid,
            master: Mutex::new(Some(pair.master)),
            writer: Mutex::new(Some(writer)),
            flow: flow.clone(),
            registry: registry.clone(),
        });

        spawn_thread("pty-reader", {
            let flow = flow.clone();
            move || read_loop(reader, &flow)
        });
        spawn_thread("pty-emitter", {
            let flow = flow.clone();
            move || emit_loop(&flow, on_output)
        });
        spawn_thread("pty-waiter", {
            let session = Arc::downgrade(&session);
            move || {
                let status = child.wait();
                {
                    let mut st = flow.state.lock().unwrap();
                    st.child_exited = true;
                    flow.cv.notify_all();
                    // Let the last output reach the UI before reporting the exit.
                    let deadline = Instant::now() + DRAIN_TIMEOUT;
                    while !st.emitter_done {
                        let left = deadline.saturating_duration_since(Instant::now());
                        if left.is_zero() {
                            break;
                        }
                        st = flow.cv.wait_timeout(st, left).unwrap().0;
                    }
                }
                if let Some(pid) = pid {
                    registry.forget(pid);
                }
                // A background job may still hold the PTY open (and ConPTY never
                // reports EOF on its own); closing the master ends the reader.
                if let Some(s) = session.upgrade() {
                    s.release_pty();
                }
                let info = match status {
                    Ok(s) => ExitInfo {
                        code: (s.signal().is_none()).then_some(s.exit_code() as i32),
                        signal: s.signal().map(str::to_string),
                    },
                    Err(e) => {
                        log::warn!("waiting for session process failed: {e}");
                        ExitInfo { code: None, signal: None }
                    }
                };
                on_exit(info);
            }
        });

        Ok(session)
    }

    pub fn pid(&self) -> Option<u32> {
        self.pid
    }

    pub fn write(&self, data: &[u8]) -> Result<(), PtyError> {
        let mut w = self.writer.lock().unwrap();
        let w = w.as_mut().ok_or(PtyError::Closed)?;
        w.write_all(data)?;
        w.flush()?;
        Ok(())
    }

    pub fn resize(&self, cols: u16, rows: u16) -> Result<(), PtyError> {
        let m = self.master.lock().unwrap();
        let m = m.as_ref().ok_or(PtyError::Closed)?;
        m.resize(PtySize { rows: rows.max(1), cols: cols.max(1), pixel_width: 0, pixel_height: 0 })
            .map_err(|e| PtyError::Pty(e.to_string()))
    }

    /// The UI has processed `bytes` of output.
    pub fn ack(&self, bytes: usize) {
        let mut st = self.flow.state.lock().unwrap();
        st.unacked = st.unacked.saturating_sub(bytes);
        self.flow.cv.notify_all();
    }

    pub fn has_exited(&self) -> bool {
        self.flow.state.lock().unwrap().child_exited
    }

    /// Name of the program running in the foreground of this terminal, if it
    /// is not the session's own process (e.g. `npm` started from a shell).
    /// Used to ask before closing a busy session.
    pub fn foreground_program(&self) -> Option<String> {
        #[cfg(unix)]
        {
            let leader = self.master.lock().unwrap().as_ref()?.process_group_leader()?;
            if Some(leader as u32) == self.pid {
                return None;
            }
            Some(process_name(leader as u32).unwrap_or_else(|| "a process".into()))
        }
        #[cfg(windows)]
        {
            None
        }
    }

    /// Process-group leader of the foreground job, if it is not the session's
    /// own process. Unix only.
    pub fn foreground_pid(&self) -> Option<u32> {
        #[cfg(unix)]
        {
            let leader = self.master.lock().unwrap().as_ref()?.process_group_leader()?;
            u32::try_from(leader).ok().filter(|&p| Some(p) != self.pid)
        }
        #[cfg(windows)]
        {
            None
        }
    }

    /// Command line (argv, split on spaces) of the foreground program, if it
    /// is not the session's own process. Unix only.
    pub fn foreground_command(&self) -> Option<Vec<String>> {
        #[cfg(unix)]
        {
            let leader = self.master.lock().unwrap().as_ref()?.process_group_leader()?;
            if Some(leader as u32) == self.pid {
                return None;
            }
            process_args(leader as u32)
        }
        #[cfg(windows)]
        {
            None
        }
    }

    fn release_pty(&self) {
        let mut st = self.flow.state.lock().unwrap();
        st.closed = true;
        self.flow.cv.notify_all();
        drop(st);
        self.writer.lock().unwrap().take();
        self.master.lock().unwrap().take();
    }

    /// Close the terminal: hang up the PTY (SIGHUP / CTRL_CLOSE), then stop
    /// the process tree, force-killing after `grace`. Blocks up to `grace`.
    pub fn close(&self, grace: Duration) {
        self.release_pty();
        if let Some(pid) = self.pid {
            let flow = self.flow.clone();
            let reaped = move || flow.state.lock().unwrap().child_exited;
            // NotTracked means it already exited and was forgotten.
            let _ = self.registry.terminate(pid, grace, reaped);
        }
    }
}

fn spawn_thread(name: &str, f: impl FnOnce() + Send + 'static) {
    std::thread::Builder::new().name(name.into()).spawn(f).expect("spawn thread");
}

fn read_loop(mut reader: Box<dyn Read + Send>, flow: &Flow) {
    let mut chunk = vec![0u8; 64 * 1024];
    loop {
        {
            let mut st = flow.state.lock().unwrap();
            if st.unacked + st.buf.len() > HIGH_WATER {
                while st.unacked + st.buf.len() > LOW_WATER && !st.closed {
                    st = flow.cv.wait(st).unwrap();
                }
            }
            if st.closed {
                break;
            }
        }
        match reader.read(&mut chunk) {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                let mut st = flow.state.lock().unwrap();
                st.buf.extend_from_slice(&chunk[..n]);
                flow.cv.notify_all();
            }
        }
    }
    let mut st = flow.state.lock().unwrap();
    st.reader_done = true;
    flow.cv.notify_all();
}

fn emit_loop(flow: &Flow, on_output: impl Fn(Vec<u8>)) {
    loop {
        let batch = {
            let mut st = flow.state.lock().unwrap();
            while st.buf.is_empty() && !st.reader_done {
                st = flow.cv.wait(st).unwrap();
            }
            if st.buf.is_empty() {
                break; // reader done and drained
            }
            // Give a burst a moment to accumulate into one batch.
            if st.buf.len() < MAX_BATCH && !st.reader_done {
                st = flow.cv.wait_timeout(st, BATCH_DELAY).unwrap().0;
            }
            let batch = std::mem::take(&mut st.buf);
            st.unacked += batch.len();
            flow.cv.notify_all();
            batch
        };
        on_output(batch);
    }
    let mut st = flow.state.lock().unwrap();
    st.emitter_done = true;
    flow.cv.notify_all();
}

#[cfg(unix)]
fn process_args(pid: u32) -> Option<Vec<String>> {
    let out = std::process::Command::new("ps")
        .args(["-o", "args=", "-p", &pid.to_string()])
        .output()
        .ok()?;
    let line = String::from_utf8_lossy(&out.stdout).trim().to_string();
    (!line.is_empty()).then(|| line.split_whitespace().map(str::to_string).collect())
}

#[cfg(unix)]
fn process_name(pid: u32) -> Option<String> {
    let out = std::process::Command::new("ps")
        .args(["-o", "comm=", "-p", &pid.to_string()])
        .output()
        .ok()?;
    let name = String::from_utf8_lossy(&out.stdout).trim().to_string();
    let base = std::path::Path::new(&name).file_name()?.to_string_lossy().into_owned();
    (!base.is_empty()).then_some(base.trim_start_matches('-').to_string())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use std::sync::mpsc;

    struct Harness {
        session: Arc<PtySession>,
        out: Arc<Mutex<Vec<u8>>>,
        exit: mpsc::Receiver<ExitInfo>,
    }

    fn start(program: &str, args: &[&str], auto_ack: bool) -> Harness {
        let out = Arc::new(Mutex::new(Vec::new()));
        let (tx, exit) = mpsc::channel();
        let holder: Arc<Mutex<Option<Arc<PtySession>>>> = Arc::default();
        let session = PtySession::spawn(
            SpawnSpec {
                program: program.into(),
                args: args.iter().map(|s| s.to_string()).collect(),
                cwd: std::env::temp_dir(),
                env: vec![
                    ("PATH".into(), "/usr/bin:/bin".into()),
                    ("TERM".into(), "xterm-256color".into()),
                ],
                cols: 80,
                rows: 24,
            },
            Arc::new(ProcessRegistry::new()),
            {
                let out = out.clone();
                let holder = holder.clone();
                move |bytes| {
                    let n = bytes.len();
                    out.lock().unwrap().extend(bytes);
                    if auto_ack {
                        if let Some(s) = holder.lock().unwrap().as_ref() {
                            s.ack(n);
                        }
                    }
                }
            },
            move |info| {
                let _ = tx.send(info);
            },
        )
        .unwrap();
        *holder.lock().unwrap() = Some(session.clone());
        Harness { session, out, exit }
    }

    fn text(h: &Harness) -> String {
        String::from_utf8_lossy(&h.out.lock().unwrap()).into_owned()
    }

    #[test]
    fn runs_command_and_reports_exit_code() {
        let h = start("/bin/sh", &["-c", "echo hello; exit 3"], true);
        let info = h.exit.recv_timeout(Duration::from_secs(5)).unwrap();
        assert_eq!(info.code, Some(3));
        assert!(text(&h).contains("hello"), "{:?}", text(&h));
    }

    #[test]
    fn writes_input_and_reads_echo() {
        let h = start("/bin/sh", &[], true);
        h.session.write(b"echo $((40+2))\nexit\n").unwrap();
        h.exit.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(text(&h).contains("42"));
    }

    #[test]
    fn resize_is_visible_to_child() {
        let h = start("/bin/sh", &[], true);
        h.session.resize(123, 45).unwrap();
        h.session.write(b"stty size\nexit\n").unwrap();
        h.exit.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(text(&h).contains("45 123"), "{:?}", text(&h));
    }

    #[test]
    fn delivers_large_output_completely() {
        // ~5 MB, more than HIGH_WATER, so flow control engages.
        let h =
            start("/bin/sh", &["-c", "head -c 5000000 /dev/zero | tr '\\0' 'x'; echo END"], true);
        h.exit.recv_timeout(Duration::from_secs(20)).unwrap();
        let out = text(&h);
        assert!(out.ends_with("END\r\n"), "tail {:?}", &out[out.len().saturating_sub(20)..]);
        assert!(out.matches('x').count() >= 5_000_000);
    }

    #[test]
    fn backpressure_pauses_reading_without_acks() {
        let h = start("/bin/sh", &["-c", "head -c 20000000 /dev/zero | tr '\\0' 'x'"], false);
        std::thread::sleep(Duration::from_millis(500));
        let received = h.out.lock().unwrap().len();
        assert!(received <= HIGH_WATER + 64 * 1024 + MAX_BATCH, "received {received}");
        assert!(h.exit.try_recv().is_err(), "child should be blocked");
        // Ack everything as it arrives: output resumes and finishes.
        let done = Instant::now() + Duration::from_secs(20);
        loop {
            let n = h.out.lock().unwrap().len();
            h.session.ack(usize::MAX);
            if h.exit.try_recv().is_ok() || Instant::now() > done {
                break;
            }
            let _ = n;
            std::thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(h.out.lock().unwrap().len(), 20_000_000);
    }

    #[test]
    fn close_stops_shell_that_ignores_sigterm() {
        let h = start("/bin/sh", &["-c", "trap '' TERM HUP; sleep 30"], true);
        std::thread::sleep(Duration::from_millis(200));
        let pid = h.session.pid().unwrap() as i32;
        let start = Instant::now();
        h.session.close(Duration::from_millis(300));
        h.exit.recv_timeout(Duration::from_secs(5)).unwrap();
        assert!(start.elapsed() < Duration::from_secs(3));
        assert!(unsafe { libc::kill(pid, 0) } != 0, "process survived");
    }

    #[test]
    fn foreground_program_detects_child_job() {
        let h = start("/bin/sh", &["-i"], true);
        std::thread::sleep(Duration::from_millis(200));
        assert_eq!(h.session.foreground_program(), None);
        h.session.write(b"sleep 5\n").unwrap();
        std::thread::sleep(Duration::from_millis(400));
        assert_eq!(h.session.foreground_program().as_deref(), Some("sleep"));
        h.session.close(Duration::from_millis(300));
    }

    #[test]
    fn spawn_failure_names_the_command() {
        let err = PtySession::spawn(
            SpawnSpec {
                program: "/definitely/not/here".into(),
                args: vec!["--flag".into()],
                cwd: std::env::temp_dir(),
                env: vec![],
                cols: 80,
                rows: 24,
            },
            Arc::new(ProcessRegistry::new()),
            |_| {},
            |_| {},
        )
        .err()
        .unwrap();
        assert!(err.to_string().contains("/definitely/not/here --flag"), "{err}");
    }
}
