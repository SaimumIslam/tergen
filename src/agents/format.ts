/** Formatting for agent usage (status bar, history). */

/** 950 → "950", 18_400 → "18k", 1_250_000 → "1.25M". */
export function formatTokens(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${(n / 1000).toFixed(n < 10_000 ? 1 : 0)}k`;
  return `${(n / 1_000_000).toFixed(2).replace(/\.?0+$/, "")}M`;
}

/** "$0.04", "$12.30"; "<$0.01" for tiny amounts. */
export function formatCost(usd: number): string {
  if (usd > 0 && usd < 0.01) return "<$0.01";
  return `$${usd.toFixed(2)}`;
}

/** Whole percent of the context window used, clamped to 0–100. */
export function contextPercent(tokens: number | null, window: number | null): number | null {
  if (tokens === null || !window) return null;
  return Math.max(0, Math.min(100, Math.round((tokens / window) * 100)));
}

/** "claude-opus-5-5" → "opus 5.5"; other ids unchanged. */
export function shortModel(model: string | null): string {
  if (!model) return "";
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d))?(?:-\d{8})?(\[1m\])?$/.exec(model);
  if (!m) return model;
  return `${m[1]} ${m[2]}${m[3] ? `.${m[3]}` : ""}${m[4] ? " 1M" : ""}`;
}

/** "just now", "5m ago", "3h ago", "Tue 14:06". */
export function formatAgo(at: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - at) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86_400) return `${Math.floor(s / 3600)}h ago`;
  return new Date(at).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });
}
