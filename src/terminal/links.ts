/**
 * Finding links in terminal output (features.md §3.5): URLs, and
 * `path`, `path:line`, `path:line:col`. Paths only become links after the
 * backend confirms the file exists in the project.
 */

export interface LinkMatch {
  /** String offsets within the line, [start, end). */
  start: number;
  end: number;
  kind: "url" | "path";
  text: string;
  /** For paths: the path part without `:line:col`. */
  path?: string;
  line?: number;
  col?: number;
}

const URL_RE = /\bhttps?:\/\/[^\s<>"'`]+/g;
const TOKEN_RE = /[\w@.+~/-]+(?::\d+(?::\d+)?)?/g;
/** Cap per line, so a wall of text can't flood the resolver. */
const MAX_PATHS = 30;

function trimUrl(u: string): string {
  // Trailing punctuation belongs to the sentence; unbalanced closers too.
  let s = u.replace(/[.,;:!?'"]+$/, "");
  while (/[)\]}]$/.test(s)) {
    const close = s.at(-1) as string;
    const open = close === ")" ? "(" : close === "]" ? "[" : "{";
    if (s.split(open).length >= s.split(close).length) break;
    s = s.slice(0, -1);
  }
  return s;
}

function looksLikePath(p: string): boolean {
  if (p.length < 3 || p.startsWith("//") || /^[\d.]+$/.test(p)) return false;
  if (p.includes("/")) return /[A-Za-z]/.test(p) && !/^\/+$/.test(p);
  // A bare file name needs an extension with a letter: `main.rs`, not `1.2`.
  return /^[\w@+-][\w@.+-]*\.[A-Za-z][\w]*$/.test(p);
}

export function findLinks(text: string): LinkMatch[] {
  const out: LinkMatch[] = [];
  for (const m of text.matchAll(URL_RE)) {
    const url = trimUrl(m[0]);
    out.push({ start: m.index, end: m.index + url.length, kind: "url", text: url });
  }
  const inUrl = (a: number, b: number) => out.some((u) => a < u.end && b > u.start);
  let paths = 0;
  for (const m of text.matchAll(TOKEN_RE)) {
    if (paths >= MAX_PATHS) break;
    const raw = m[0];
    const parsed = /^(.*?)(?::(\d+)(?::(\d+))?)?$/.exec(raw);
    if (!parsed) continue;
    let path = parsed[1] ?? "";
    path = path.replace(/\.+$/, ""); // "see src/a.ts."
    if (!looksLikePath(path) || inUrl(m.index, m.index + raw.length)) continue;
    const hasPos = parsed[2] !== undefined;
    const end = hasPos ? m.index + raw.length : m.index + path.length;
    out.push({
      start: m.index,
      end,
      kind: "path",
      text: text.slice(m.index, end),
      path,
      line: hasPos ? Number(parsed[2]) : undefined,
      col: parsed[3] !== undefined ? Number(parsed[3]) : undefined,
    });
    paths++;
  }
  return out.sort((a, b) => a.start - b.start);
}

/** `file:///Users/me/x` (OSC 7) → `/Users/me/x`; Windows `/C:/x` → `C:/x`. */
export function cwdFromOsc7(data: string): string | null {
  const m = /^file:\/\/[^/]*(\/.*)$/.exec(data.trim());
  if (!m?.[1]) return null;
  let p: string;
  try {
    p = decodeURIComponent(m[1]);
  } catch {
    return null;
  }
  return /^\/[A-Za-z]:\//.test(p) ? p.slice(1) : p;
}

/** OSC 9 / OSC 777 payload → notification text, or null when it isn't one. */
export function notificationFromOsc(
  code: 9 | 777,
  data: string,
): { title?: string; body: string } | null {
  if (code === 9) {
    // ConEmu progress/state sequences reuse OSC 9 ("9;4;..."): not a notification.
    if (/^\d+;/.test(data)) return null;
    return { body: data };
  }
  const [kind, title, ...rest] = data.split(";");
  if (kind !== "notify") return null;
  return { title: title || undefined, body: rest.join(";") };
}
