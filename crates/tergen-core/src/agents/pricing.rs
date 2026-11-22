//! List prices for estimating cost from token counts, when the agent doesn't
//! report its own cost (Claude Code doesn't write it to transcripts). USD per
//! million tokens, Anthropic first-party rates as of 2026-11. Shown as an
//! estimate ("≈"); subscription plans aren't billed per token at all.

use super::Usage;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Price {
    pub input: f64,
    pub output: f64,
    /// 5-minute cache write.
    pub cache_write: f64,
    pub cache_read: f64,
}

impl Price {
    pub fn cost(&self, u: &Usage) -> f64 {
        (u.input as f64 * self.input
            + u.output as f64 * self.output
            + u.cache_write as f64 * self.cache_write
            + u.cache_read as f64 * self.cache_read)
            / 1_000_000.0
    }
}

/// Windows above the standard size: a context reading past the known
/// window means the session uses the large one.
pub const LARGE_WINDOW: u64 = 1_000_000;
const STANDARD_WINDOW: u64 = 200_000;

const fn p(input: f64, output: f64, cache_read: f64) -> Price {
    Price { input, output, cache_write: input * 1.25, cache_read }
}

/// (model id prefix after `claude-`, price, context window). Longest
/// prefixes first, so `opus-5-5` wins over `opus-5`.
const TABLE: &[(&str, Price, u64)] = &[
    ("fable-5-2", p(8.0, 40.0, 0.20), LARGE_WINDOW),
    ("mythos-5-2", p(8.0, 40.0, 0.20), LARGE_WINDOW),
    ("fable-5-1", p(10.0, 50.0, 1.0), LARGE_WINDOW),
    ("mythos-5-1", p(10.0, 50.0, 1.0), LARGE_WINDOW),
    ("fable-5", p(10.0, 50.0, 1.0), LARGE_WINDOW),
    ("mythos-5", p(10.0, 50.0, 1.0), LARGE_WINDOW),
    ("opus-5-5", p(4.0, 20.0, 0.20), LARGE_WINDOW),
    ("opus-5", p(5.0, 25.0, 0.50), LARGE_WINDOW),
    ("opus-4-8", p(5.0, 25.0, 0.50), LARGE_WINDOW),
    ("opus-4-7", p(5.0, 25.0, 0.50), LARGE_WINDOW),
    ("opus-4-6", p(5.0, 25.0, 0.50), LARGE_WINDOW),
    ("opus-4-5", p(5.0, 25.0, 0.50), STANDARD_WINDOW),
    ("opus-4", p(15.0, 75.0, 1.50), STANDARD_WINDOW),
    ("sonnet-5-5", p(2.0, 10.0, 0.10), LARGE_WINDOW),
    ("sonnet-5", p(2.0, 10.0, 0.20), LARGE_WINDOW),
    ("sonnet-4-6", p(3.0, 15.0, 0.30), LARGE_WINDOW),
    ("sonnet-4", p(3.0, 15.0, 0.30), STANDARD_WINDOW),
    ("haiku-5-5", p(0.10, 0.50, 0.01), LARGE_WINDOW),
    ("haiku-4-5", p(1.0, 5.0, 0.10), STANDARD_WINDOW),
];

fn lookup(model: &str) -> Option<&'static (&'static str, Price, u64)> {
    let m = model.trim().to_ascii_lowercase();
    // Bedrock / Vertex style ids: "anthropic.claude-…", "claude-…@date".
    let m = m.rsplit('.').next().unwrap_or(&m);
    let m = m.strip_prefix("claude-")?;
    TABLE.iter().find(|(prefix, _, _)| {
        m.strip_prefix(prefix)
            .is_some_and(|rest| rest.is_empty() || !rest.starts_with(|c: char| c.is_ascii_digit()))
    })
}

pub fn price(model: &str) -> Option<Price> {
    lookup(model).map(|e| e.1)
}

/// Context window for a model id; `[1m]` marks the large window.
pub fn context_window(model: &str) -> Option<u64> {
    if model.contains("[1m]") {
        return Some(LARGE_WINDOW);
    }
    lookup(model).map(|e| e.2)
}
