/**
 * Feature 15 — EditorConfig (docs/editor-plan.md). The backend reads the
 * `.editorconfig` files; this applies them: indentation on open, final
 * newline and trailing spaces on save. Existing line endings are kept.
 */
import { call, inTauri } from "../ipc";
import type { Indent } from "./indent";

export interface EditorConfigProps {
  indentStyle: "tab" | "space" | null;
  indentSize: number | null;
  tabWidth: number | null;
  endOfLine: "lf" | "crlf" | "cr" | null;
  insertFinalNewline: boolean | null;
  trimTrailingWhitespace: boolean | null;
}

/** Properties for a project file, or null (none, feature off, or no backend). */
export function resolveEditorConfig(path: string): Promise<EditorConfigProps | null> {
  if (!inTauri) return Promise.resolve(null);
  return call<EditorConfigProps | null>("editorconfig_resolve", { path }).catch(() => null);
}

/** Indentation and tab width with `.editorconfig` over the detected values. */
export function applyIndent(
  ec: EditorConfigProps | null,
  detected: Indent,
  tabSize: number,
): { indent: Indent; tabSize: number } {
  if (!ec) return { indent: detected, tabSize };
  const indent =
    ec.indentStyle === "tab"
      ? { tabs: true, size: ec.indentSize ?? detected.size }
      : ec.indentStyle === "space"
        ? { tabs: false, size: ec.indentSize ?? detected.size }
        : detected;
  return { indent, tabSize: ec.tabWidth ?? tabSize };
}

/** Line ending for a file that has none yet (existing endings are kept). */
export function newFileEnding(ec: EditorConfigProps | null): "lf" | "crlf" | null {
  // CR-only isn't supported by the writer; keep LF then.
  return ec?.endOfLine === "crlf" ? "crlf" : ec?.endOfLine ? "lf" : null;
}

/** Edits that make `text` follow trim_trailing_whitespace and insert_final_newline. */
export function saveFixes(
  text: string,
  ec: EditorConfigProps,
): { from: number; to: number; insert: string }[] {
  const out: { from: number; to: number; insert: string }[] = [];
  if (ec.trimTrailingWhitespace) {
    const re = /[ \t]+$/gm;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      out.push({ from: m.index, to: m.index + m[0].length, insert: "" });
      if (m[0].length === 0) re.lastIndex++;
    }
  }
  if (ec.insertFinalNewline && text.length > 0 && !text.endsWith("\n"))
    out.push({ from: text.length, to: text.length, insert: "\n" });
  return out;
}
