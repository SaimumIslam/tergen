/**
 * What gets inserted when sending context to an agent (features.md §4).
 * Pure helpers; no DOM, no IPC.
 */

/** Always double-quoted, POSIX-safe: `"src/a b.ts"`. */
export function shellQuote(s: string): string {
  return `"${s.replace(/["\\$`]/g, (c) => `\\${c}`)}"`;
}

/** `abs` relative to `root` when inside it (forward slashes), else null. */
export function relativeTo(root: string, abs: string): string | null {
  const r = root.replace(/\\/g, "/").replace(/\/+$/, "");
  const p = abs.replace(/\\/g, "/");
  if (!r) return null;
  const inside = /^[a-z]:/i.test(p)
    ? p.toLowerCase().startsWith(`${r.toLowerCase()}/`)
    : p.startsWith(`${r}/`);
  return inside ? p.slice(r.length + 1) : null;
}

/** Quoted only when the shell would split or expand it. */
export function quoteIfNeeded(s: string): string {
  return /^[\w@%+=:,./-]+$/.test(s) ? s : shellQuote(s);
}

const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");

/** Same path on Windows ignores drive-letter case. */
function samePrefix(a: string, b: string): boolean {
  return a === b || (/^[a-z]:/i.test(a) && a.toLowerCase() === b.toLowerCase());
}

/**
 * A project file's path as seen from a session's directory: relative when
 * the session runs inside the project (`../lib/x.ts` from `server/`),
 * absolute otherwise.
 */
export function pathFrom(rel: string, root: string, cwd: string | undefined): string {
  const r = norm(root);
  const c = norm(cwd ?? root);
  const abs = `${r}/${rel}`;
  if (samePrefix(c, r)) return rel;
  const inside =
    c.startsWith(`${r}/`) ||
    (/^[a-z]:/i.test(c) && c.toLowerCase().startsWith(`${r.toLowerCase()}/`));
  if (!inside) return abs;
  const cwdParts = c.slice(r.length + 1).split("/");
  const fileParts = rel.split("/");
  let i = 0;
  while (i < cwdParts.length && i < fileParts.length - 1 && cwdParts[i] === fileParts[i]) i++;
  const ups = cwdParts.length - i;
  return [...Array(ups).fill(".."), ...fileParts.slice(i)].join("/");
}

/** `src/a.ts:42` or `src/a.ts:42-58`. */
export function reference(path: string, from: number, to: number): string {
  const p = quoteIfNeeded(path);
  return from === to ? `${p}:${from}` : `${p}:${from}-${to}`;
}

/** Reference plus an optional note on the next line (design 4c). */
export function withNote(ref: string, note: string): string {
  const n = note.trim();
  return n ? `${ref}\n${n}` : ref;
}
