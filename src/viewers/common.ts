import { showToast } from "../app/state";
import { errorMessage, ipc } from "../ipc";

export async function copyText(text: string, done: string): Promise<void> {
  try {
    await ipc.clipboardWrite(text);
    showToast(done);
  } catch (e) {
    showToast(errorMessage(e), "error");
  }
}

/** Resolve a link in `fromFile` to a project path (null = outside the project). */
export function resolveProjectPath(fromFile: string, href: string): string | null {
  const raw = href.split(/[?#]/)[0] ?? "";
  let clean = raw;
  try {
    clean = decodeURI(raw);
  } catch {
    // malformed escapes: use as written
  }
  if (!clean) return fromFile;
  const parts = clean.startsWith("/") ? [] : fromFile.split("/").slice(0, -1);
  for (const seg of clean.split("/")) {
    if (!seg || seg === ".") continue;
    if (seg === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(seg);
  }
  return parts.join("/");
}

/** `#L12` / `#L12-L20` (GitHub style) → 12. */
export function lineFragment(href: string): number | undefined {
  const m = /#L(\d+)/.exec(href);
  return m ? Number(m[1]) : undefined;
}

export const isExternal = (href: string): boolean => /^[a-z][a-z\d+.-]*:/i.test(href);
