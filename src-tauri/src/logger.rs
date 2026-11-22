//! Minimal stderr logger. Level from `TERGEN_LOG` (error|warn|info|debug|trace),
//! default `info` in debug builds and `warn` in release.

use log::{Level, LevelFilter, Log, Metadata, Record};

struct StderrLogger;

impl Log for StderrLogger {
    fn enabled(&self, m: &Metadata) -> bool {
        m.level() <= log::max_level()
    }

    fn log(&self, r: &Record) {
        if self.enabled(r.metadata()) {
            let tag = match r.level() {
                Level::Error => "ERROR",
                Level::Warn => "WARN ",
                Level::Info => "INFO ",
                Level::Debug => "DEBUG",
                Level::Trace => "TRACE",
            };
            eprintln!("[tergen {tag}] {}: {}", r.target(), r.args());
        }
    }

    fn flush(&self) {}
}

pub fn init() {
    let default = if cfg!(debug_assertions) { LevelFilter::Info } else { LevelFilter::Warn };
    let level = std::env::var("TERGEN_LOG")
        .ok()
        .and_then(|v| v.parse::<LevelFilter>().ok())
        .unwrap_or(default);
    if log::set_logger(&StderrLogger).is_ok() {
        log::set_max_level(level);
    }
}
