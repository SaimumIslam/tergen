/**
 * Small subsequence matcher for the command list. File search (Phase 2)
 * runs in Rust with `nucleo`; commands are few, so this is enough here.
 * Returns null when `query` is not a subsequence of `text`; higher is better.
 */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.toLowerCase().replace(/\s+/g, "");
  const t = text.toLowerCase();
  if (!q) return 0;
  let score = 0;
  let ti = 0;
  let prev = -2;
  for (const ch of q) {
    const found = t.indexOf(ch, ti);
    if (found < 0) return null;
    const boundary = found === 0 || /[\s:._-]/.test(t[found - 1] ?? "");
    score += 1 + (found === prev + 1 ? 3 : 0) + (boundary ? 2 : 0);
    prev = found;
    ti = found + 1;
  }
  return score - t.length * 0.01;
}
