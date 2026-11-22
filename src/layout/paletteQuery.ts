/** `:42` or `:42:7` → line/column. */
export function parseLineQuery(q: string): { line: number; col?: number } | null {
  const m = /^:\s*(\d+)(?::(\d+))?\s*$/.exec(q);
  if (!m) return null;
  const line = Number(m[1]);
  if (!line) return null;
  return m[2] ? { line, col: Number(m[2]) || 1 } : { line };
}

/** `user.ts:20` or `user.ts:20:5` → file query plus a position to jump to. */
export function parseFileQuery(q: string): { file: string; line?: number; col?: number } {
  const m = /^(.*?):(\d+)(?::(\d+))?\s*$/.exec(q);
  if (!m?.[1]?.trim()) return { file: q };
  return { file: m[1], line: Number(m[2]) || undefined, col: m[3] ? Number(m[3]) : undefined };
}
