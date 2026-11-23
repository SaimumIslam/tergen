//! Performance gates (features.md §14.1). Ignored by default; CI runs them in
//! release mode on every OS:
//!
//!     cargo test --release -p tergen-core --test perf -- --ignored --nocapture
//!
//! Budgets match the spec where the backend owns the whole cost. CI runners
//! are slower and noisier than the reference machine, so each gate checks the
//! median (or p95) of several runs, not a single sample.

use std::path::Path;
use std::time::{Duration, Instant};
use tergen_core::file_index::FileIndex;

fn median(mut v: Vec<Duration>) -> Duration {
    v.sort();
    v[v.len() / 2]
}

fn p95(mut v: Vec<Duration>) -> Duration {
    v.sort();
    v[(v.len() * 95 / 100).min(v.len() - 1)]
}

/// A source tree shaped like a large monorepo: 400 packages × 125 files.
fn make_tree(root: &Path) -> usize {
    let mut n = 0;
    for p in 0..400 {
        for d in ["src", "src/components", "src/lib", "test", "docs"] {
            let dir = root.join(format!("packages/pkg-{p:03}/{d}"));
            std::fs::create_dir_all(&dir).unwrap();
            for f in 0..25 {
                std::fs::write(
                    dir.join(format!("module_{f:02}_{d_}.ts", d_ = d.replace('/', "_"))),
                    "",
                )
                .unwrap();
                n += 1;
            }
        }
    }
    n
}

/// Quick Open: < 50 ms per keystroke (features.md §14.1).
#[test]
#[ignore]
fn quick_open_keystroke_latency() {
    let tmp = tempfile::tempdir().unwrap();
    let files = make_tree(tmp.path());
    let started = Instant::now();
    let idx = FileIndex::build(tmp.path(), &[]);
    println!("listed {} files in {:?}", idx.len(), started.elapsed());
    assert_eq!(idx.len(), files);

    // Typing "pkg-123/components/module_07" one key at a time, several times.
    let query = "pkg123/compmod07";
    let mut times = Vec::new();
    for _ in 0..5 {
        for end in 1..=query.len() {
            let t = Instant::now();
            let hits = idx.search(&query[..end], 200);
            times.push(t.elapsed());
            assert!(!hits.is_empty(), "no hits for {:?}", &query[..end]);
        }
    }
    let p = p95(times);
    println!("quick open p95 over {files} files: {p:?}");
    assert!(p < Duration::from_millis(50), "Quick Open p95 {p:?} ≥ 50 ms");
}

/// File open: < 100 ms. The backend part (read, decode, line endings,
/// language hints) for a 2 MB source file.
#[test]
#[ignore]
fn file_open_latency() {
    let tmp = tempfile::tempdir().unwrap();
    let line = "export function handler(req: Request): Response { return new Response(\"ok\"); }\n";
    let text = line.repeat(2_000_000 / line.len());
    std::fs::write(tmp.path().join("big.ts"), &text).unwrap();
    let mut times = Vec::new();
    for _ in 0..9 {
        let t = Instant::now();
        let c = tergen_core::workspace::read_text(tmp.path(), "big.ts").unwrap();
        times.push(t.elapsed());
        assert!(
            matches!(c, tergen_core::workspace::FileContent::Text { size, highlight: true, .. } if size > 1_000_000)
        );
    }
    let m = median(times);
    println!("file open (2 MB) median: {m:?}");
    assert!(m < Duration::from_millis(100), "file open median {m:?} ≥ 100 ms");
}

/// Terminal: 100 MB of output goes through without stalling, and input typed
/// during the flood still arrives (no dropped input).
#[cfg(unix)]
#[test]
#[ignore]
fn terminal_100mb_output() {
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::{mpsc, Arc, Mutex};
    use tergen_core::process::ProcessRegistry;
    use tergen_core::pty::{PtySession, SpawnSpec};

    const TOTAL: usize = 100_000_000;
    let count = Arc::new(AtomicUsize::new(0));
    let tail = Arc::new(Mutex::new(Vec::<u8>::new()));
    let holder: Arc<Mutex<Option<Arc<PtySession>>>> = Arc::default();
    let (tx, exit) = mpsc::channel();
    let session = PtySession::spawn(
        SpawnSpec {
            program: "/bin/sh".into(),
            // Flood, then read one line typed during the flood and echo it.
            args: vec![
                "-c".into(),
                format!("stty -echo; head -c {TOTAL} /dev/zero | tr '\\0' 'x'; read line; echo \"got:$line\""),
            ],
            cwd: std::env::temp_dir(),
            env: vec![("PATH".into(), "/usr/bin:/bin".into()), ("TERM".into(), "xterm-256color".into())],
            cols: 120,
            rows: 40,
        },
        Arc::new(ProcessRegistry::new()),
        {
            let (count, tail, holder) = (count.clone(), tail.clone(), holder.clone());
            move |bytes| {
                count.fetch_add(bytes.len(), Ordering::Relaxed);
                let mut t = tail.lock().unwrap();
                t.extend_from_slice(&bytes);
                let excess = t.len().saturating_sub(4096);
                t.drain(..excess);
                // Ack like the UI does once xterm has written the batch.
                if let Some(s) = holder.lock().unwrap().as_ref() {
                    s.ack(bytes.len());
                }
            }
        },
        move |info| {
            let _ = tx.send(info);
        },
    )
    .unwrap();
    *holder.lock().unwrap() = Some(session.clone());

    let started = Instant::now();
    // Type while output is pouring out.
    while count.load(Ordering::Relaxed) < TOTAL / 4 {
        std::thread::sleep(Duration::from_millis(5));
        assert!(started.elapsed() < Duration::from_secs(60), "flood stalled");
    }
    session.write(b"typed-during-flood\n").unwrap();
    exit.recv_timeout(Duration::from_secs(120)).expect("child did not finish");
    let elapsed = started.elapsed();
    let mb_s = count.load(Ordering::Relaxed) as f64 / 1e6 / elapsed.as_secs_f64();
    println!("100 MB through the PTY in {elapsed:?} ({mb_s:.0} MB/s)");
    let tail = String::from_utf8_lossy(&tail.lock().unwrap()).into_owned();
    assert!(
        tail.contains("got:typed-during-flood"),
        "input lost; tail {:?}",
        &tail[tail.len().saturating_sub(80)..]
    );
    assert!(count.load(Ordering::Relaxed) >= TOTAL);
    // The spec sets no throughput, only "no stall, no lost input". `tr` itself
    // tops out around 20-25 MB/s, so this bound only catches flow-control
    // stalls (a stuck ack or a lost wakeup), not generator speed.
    assert!(elapsed < Duration::from_secs(45), "100 MB took {elapsed:?} (stall?)");
}
