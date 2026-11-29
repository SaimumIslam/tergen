//! Agent adapters (plan.md Phase 7): read the transcript files an agent CLI
//! already writes (Claude Code JSONL in `~/.claude/projects`, Codex rollouts
//! in `~/.codex/sessions`), read-only, to show context use, cost, a pending
//! plan and the prompts typed. Terminal output is never parsed and nothing is
//! written into the agent's config. A format we don't recognise disables the
//! adapter quietly.

pub mod claude;
pub mod codex;
pub mod history;
pub mod pricing;

#[cfg(test)]
mod tests;

use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

/// Transcripts larger than this are not read (a runaway log).
const MAX_TRANSCRIPT: u64 = 256 * 1024 * 1024;
/// Lines read before a file with no recognised entries is given up on.
const GIVE_UP_AFTER: usize = 200;
/// Files are considered from slightly before the session started, since an
/// agent may create its transcript before tergen records the start.
const START_SLACK: Duration = Duration::from_secs(5);
/// Longest prompt text kept.
const MAX_PROMPT_CHARS: usize = 8000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum AgentKind {
    Claude,
    Codex,
}

impl AgentKind {
    pub fn name(self) -> &'static str {
        match self {
            AgentKind::Claude => "Claude Code",
            AgentKind::Codex => "Codex",
        }
    }

    /// The agent a command line starts, from its program or script names
    /// (`claude`, `node …/@anthropic-ai/claude-code/cli.js`, `codex`, …).
    pub fn from_command<S: AsRef<str>>(args: &[S]) -> Option<Self> {
        args.iter().take(4).find_map(|a| {
            let a = a.as_ref();
            if a.contains("@anthropic-ai/claude-code") {
                return Some(AgentKind::Claude);
            }
            if a.contains("@openai/codex") {
                return Some(AgentKind::Codex);
            }
            let base = a.rsplit(['/', '\\']).next().unwrap_or(a).to_ascii_lowercase();
            let stem = base
                .trim_end_matches(".exe")
                .trim_end_matches(".cmd")
                .trim_end_matches(".js")
                .trim_end_matches(".mjs");
            match stem {
                "claude" => Some(AgentKind::Claude),
                "codex" => Some(AgentKind::Codex),
                _ => None,
            }
        })
    }
}

/// Token counts, as the agent reports them.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Usage {
    /// Uncached input.
    pub input: u64,
    pub output: u64,
    pub cache_write: u64,
    pub cache_read: u64,
}

impl Usage {
    pub fn add(&mut self, o: &Usage) {
        self.input += o.input;
        self.output += o.output;
        self.cache_write += o.cache_write;
        self.cache_read += o.cache_read;
    }
}

/// A prompt typed into the agent.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Prompt {
    /// Stable within the transcript.
    pub id: String,
    pub text: String,
    /// Unix ms; 0 when the transcript has no time.
    pub at: u64,
    /// Files the agent edited while working on it (absolute, as written).
    pub files: Vec<String>,
}

/// A plan waiting for the user's approval in the terminal.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingPlan {
    pub id: String,
    pub markdown: String,
}

/// The account's usage limit, when the agent logs it (Codex `rate_limits`).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RateLimit {
    /// Plan as the agent names it ("free", "plus", "pro").
    pub plan: Option<String>,
    pub used_percent: f64,
    pub window_minutes: Option<u64>,
    /// Unix seconds.
    pub resets_at: Option<u64>,
}

/// What one transcript has said so far.
#[derive(Debug, Default)]
pub struct Transcript {
    pub conversation: Option<String>,
    pub model: Option<String>,
    /// Tokens in the context window after the last model call.
    pub context: Option<u64>,
    /// Window size when the agent reports it.
    pub window: Option<u64>,
    /// Usage per model, for pricing.
    pub usage: HashMap<String, Usage>,
    /// Cost reported by the agent itself, when it does.
    pub reported_cost: Option<f64>,
    pub plan: Option<PendingPlan>,
    pub prompts: Vec<Prompt>,
    pub limit: Option<RateLimit>,
}

/// How a line was received by a parser.
#[derive(Debug, PartialEq, Eq)]
pub enum Line {
    /// An entry of the expected format (used or not).
    Known,
    /// Valid JSON we don't understand, or not JSON.
    Unknown,
}

pub trait Parser: Send {
    fn feed(&mut self, t: &mut Transcript, line: &str) -> Line;
}

/// Live status of an agent session, sent to the UI.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentStatus {
    pub kind: AgentKind,
    pub agent: &'static str,
    /// A transcript was found and is being read.
    pub bound: bool,
    pub model: Option<String>,
    pub context_tokens: Option<u64>,
    pub context_window: Option<u64>,
    pub usage: Usage,
    pub cost_usd: Option<f64>,
    /// The cost was computed from token counts and list prices.
    pub cost_estimated: bool,
    /// Some usage was on a model without a known price.
    pub cost_partial: bool,
    pub plan: Option<PendingPlan>,
    pub prompt_count: usize,
    /// Bumped whenever prompts or their files change.
    pub prompts_version: u64,
    pub limit: Option<RateLimit>,
}

/// Where agents keep their files. Resolved from the login environment.
#[derive(Debug, Clone)]
pub struct AgentDirs {
    pub claude: PathBuf,
    pub codex: PathBuf,
}

impl AgentDirs {
    pub fn from_env(env: &HashMap<String, String>, home: &Path) -> Self {
        let dir = |var: &str, default: &str| {
            env.get(var)
                .filter(|v| !v.is_empty())
                .map(PathBuf::from)
                .unwrap_or_else(|| home.join(default))
        };
        AgentDirs {
            claude: dir("CLAUDE_CONFIG_DIR", ".claude"),
            codex: dir("CODEX_HOME", ".codex"),
        }
    }
}

/// Follows one terminal session's agent transcript.
pub struct Tracker {
    pub kind: AgentKind,
    since: SystemTime,
    cwd: PathBuf,
    file: Option<PathBuf>,
    offset: u64,
    partial: Vec<u8>,
    parser: Box<dyn Parser>,
    t: Transcript,
    /// Usage, cost and prompts of earlier transcripts in this session
    /// (Claude starts a new file after `/clear`).
    carried_usage: HashMap<String, Usage>,
    carried_cost: Option<f64>,
    carried_prompts: Vec<Prompt>,
    lines: usize,
    known: usize,
    disabled: bool,
    last_scan: Option<SystemTime>,
    prompts_version: u64,
    prompts_sig: (usize, usize),
}

fn new_parser(kind: AgentKind) -> Box<dyn Parser> {
    match kind {
        AgentKind::Claude => Box::<claude::ClaudeParser>::default(),
        AgentKind::Codex => Box::<codex::CodexParser>::default(),
    }
}

impl Tracker {
    pub fn new(kind: AgentKind, since: SystemTime, cwd: PathBuf) -> Self {
        Tracker {
            kind,
            since: since.checked_sub(START_SLACK).unwrap_or(since),
            cwd,
            file: None,
            offset: 0,
            partial: Vec::new(),
            parser: new_parser(kind),
            t: Transcript::default(),
            carried_usage: HashMap::new(),
            carried_cost: None,
            carried_prompts: Vec::new(),
            lines: 0,
            known: 0,
            disabled: false,
            last_scan: None,
            prompts_version: 0,
            prompts_sig: (0, 0),
        }
    }

    pub fn file(&self) -> Option<&Path> {
        self.file.as_deref()
    }

    pub fn disabled(&self) -> bool {
        self.disabled
    }

    /// Look for this session's transcript (or a newer one, after `/clear`)
    /// and read what was appended. `claimed` are files other sessions read.
    pub fn poll(&mut self, dirs: &AgentDirs, claimed: &HashSet<PathBuf>) {
        if self.disabled {
            return;
        }
        let now = SystemTime::now();
        let due = self.file.is_none()
            || self.last_scan.is_none_or(|t| {
                now.duration_since(t).unwrap_or_default() >= Duration::from_secs(4)
            });
        if due {
            self.last_scan = Some(now);
            let current_mtime = self.file.as_deref().and_then(mtime);
            let found = match self.kind {
                AgentKind::Claude => claude::find(&dirs.claude, &self.cwd, self.since, claimed),
                AgentKind::Codex => codex::find(&dirs.codex, &self.cwd, self.since, claimed),
            };
            if let Some(path) = found {
                let newer = match (current_mtime, mtime(&path)) {
                    (Some(cur), Some(m)) => m > cur,
                    _ => true,
                };
                if self.file.as_deref() != Some(path.as_path()) && newer {
                    self.switch_to(path);
                }
            }
        }
        self.read_appended();
        let sig = (self.prompt_total(), self.files_total());
        if sig != self.prompts_sig {
            self.prompts_sig = sig;
            self.prompts_version += 1;
        }
    }

    fn switch_to(&mut self, path: PathBuf) {
        if self.file.is_some() {
            let old = std::mem::take(&mut self.t);
            for (m, u) in old.usage {
                self.carried_usage.entry(m).or_default().add(&u);
            }
            if let Some(c) = old.reported_cost {
                *self.carried_cost.get_or_insert(0.0) += c;
            }
            self.carried_prompts.extend(old.prompts);
        }
        log::info!("agent transcript: {}", path.display());
        self.file = Some(path);
        self.offset = 0;
        self.partial.clear();
        self.parser = new_parser(self.kind);
        self.lines = 0;
        self.known = 0;
    }

    fn read_appended(&mut self) {
        let Some(path) = self.file.clone() else { return };
        let Ok(mut f) = File::open(&path) else { return };
        let len = f.metadata().map(|m| m.len()).unwrap_or(0);
        if len > MAX_TRANSCRIPT {
            return;
        }
        if len < self.offset {
            // Rewritten from scratch: start over.
            self.offset = 0;
            self.partial.clear();
            self.t = Transcript::default();
            self.parser = new_parser(self.kind);
        }
        if len == self.offset || f.seek(SeekFrom::Start(self.offset)).is_err() {
            return;
        }
        let mut buf = Vec::with_capacity((len - self.offset) as usize);
        if f.take(len - self.offset).read_to_end(&mut buf).is_err() {
            return;
        }
        self.offset += buf.len() as u64;
        self.partial.extend_from_slice(&buf);
        let Some(last_nl) = self.partial.iter().rposition(|b| *b == b'\n') else { return };
        let complete: Vec<u8> = self.partial.drain(..=last_nl).collect();
        for raw in complete.split(|b| *b == b'\n') {
            if raw.is_empty() {
                continue;
            }
            let line = String::from_utf8_lossy(raw);
            self.lines += 1;
            if self.parser.feed(&mut self.t, line.trim_end_matches('\r')) == Line::Known {
                self.known += 1;
            }
        }
        if self.known == 0 && self.lines >= GIVE_UP_AFTER {
            log::warn!("agent transcript format not recognised, adapter off: {}", path.display());
            self.disabled = true;
        }
    }

    fn prompt_total(&self) -> usize {
        self.carried_prompts.len() + self.t.prompts.len()
    }

    fn files_total(&self) -> usize {
        self.prompts().map(|p| p.files.len()).sum()
    }

    /// Every prompt this session saw, oldest first.
    pub fn prompts(&self) -> impl Iterator<Item = &Prompt> {
        self.carried_prompts.iter().chain(self.t.prompts.iter())
    }

    pub fn conversation(&self) -> Option<&str> {
        self.t.conversation.as_deref()
    }

    pub fn status(&self) -> AgentStatus {
        let mut by_model = self.carried_usage.clone();
        for (m, u) in &self.t.usage {
            by_model.entry(m.clone()).or_default().add(u);
        }
        let mut usage = Usage::default();
        let mut cost = 0.0;
        let mut priced = false;
        let mut partial = false;
        for (m, u) in &by_model {
            usage.add(u);
            match pricing::price(m) {
                Some(p) => {
                    cost += p.cost(u);
                    priced = true;
                }
                None => partial = true,
            }
        }
        let reported = match (self.carried_cost, self.t.reported_cost) {
            (None, None) => None,
            (a, b) => Some(a.unwrap_or(0.0) + b.unwrap_or(0.0)),
        };
        let (cost_usd, cost_estimated) = match reported {
            Some(c) => (Some(c), false),
            None if priced => (Some(cost), true),
            None => (None, false),
        };
        let window = self
            .t
            .window
            .or_else(|| self.t.model.as_deref().and_then(pricing::context_window))
            .map(|w| match self.t.context {
                Some(c) if c > w => pricing::LARGE_WINDOW.max(w),
                _ => w,
            });
        AgentStatus {
            kind: self.kind,
            agent: self.kind.name(),
            bound: self.file.is_some(),
            model: self.t.model.clone(),
            context_tokens: self.t.context,
            context_window: window,
            usage,
            cost_usd,
            cost_estimated,
            cost_partial: partial && reported.is_none(),
            plan: self.t.plan.clone(),
            prompt_count: self.prompt_total(),
            prompts_version: self.prompts_version,
            limit: self.t.limit.clone(),
        }
    }
}

pub(crate) fn mtime(p: &Path) -> Option<SystemTime> {
    std::fs::metadata(p).and_then(|m| m.modified()).ok()
}

/// Shorten prompt text for storage.
pub(crate) fn clip(text: &str) -> String {
    let t = text.trim();
    if t.chars().count() <= MAX_PROMPT_CHARS {
        return t.to_string();
    }
    let mut s: String = t.chars().take(MAX_PROMPT_CHARS).collect();
    s.push('…');
    s
}

/// Parse an RFC 3339 UTC time (`2026-05-16T17:24:23.663Z`) to Unix ms.
pub fn parse_time(s: &str) -> Option<u64> {
    let b = s.as_bytes();
    if b.len() < 19 || b[4] != b'-' || b[7] != b'-' || b[13] != b':' || b[16] != b':' {
        return None;
    }
    let num = |r: std::ops::Range<usize>| s.get(r)?.parse::<i64>().ok();
    let (y, mo, d) = (num(0..4)?, num(5..7)?, num(8..10)?);
    let (h, mi, sec) = (num(11..13)?, num(14..16)?, num(17..19)?);
    let mut rest = &s[19..];
    let mut ms = 0i64;
    if let Some(frac) = rest.strip_prefix('.') {
        let digits: String = frac.chars().take_while(|c| c.is_ascii_digit()).collect();
        rest = &frac[digits.len()..];
        let padded = format!("{:0<3}", &digits[..digits.len().min(3)]);
        ms = padded.parse().ok()?;
    }
    let offset_min = match rest {
        "" | "Z" | "z" => 0,
        r if r.len() == 6 && (r.starts_with('+') || r.starts_with('-')) => {
            let oh: i64 = r[1..3].parse().ok()?;
            let om: i64 = r[4..6].parse().ok()?;
            let v = oh * 60 + om;
            if r.starts_with('-') {
                -v
            } else {
                v
            }
        }
        _ => return None,
    };
    // Days from civil (Howard Hinnant).
    let y2 = if mo <= 2 { y - 1 } else { y };
    let era = y2.div_euclid(400);
    let yoe = y2 - era * 400;
    let mp = (mo + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    let days = era * 146_097 + doe - 719_468;
    let secs = days * 86_400 + h * 3600 + mi * 60 + sec - offset_min * 60;
    u64::try_from(secs * 1000 + ms).ok()
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Same folder, comparing canonical paths when both exist.
pub(crate) fn same_dir(a: &Path, b: &Path) -> bool {
    if a == b {
        return true;
    }
    match (std::fs::canonicalize(a), std::fs::canonicalize(b)) {
        (Ok(x), Ok(y)) => x == y,
        _ => false,
    }
}
