/**
 * Feature 6 — spell checker. Reads words from comments and strings (all
 * text in Markdown and plain text) in the visible range only, splits code
 * names, and asks the backend about words it hasn't seen, in one batch
 * after 400 ms idle. Misspellings are info-level diagnostics with fixes.
 */
import { syntaxTree } from "@codemirror/language";
import type { EditorState, Extension } from "@codemirror/state";
import { type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { showToast } from "../../app/state";
import { errorMessage } from "../../ipc";
import { assistsIpc } from "../../ipc/assists";
import { fileCtx, isProse } from "./context";
import { type Diagnostic, publishDiagnostics } from "./diagnostics";

export type SpellScope = "comments" | "commentsAndStrings" | "all";

/** Word → suggestions, or null when spelled right. Shared by all tabs. */
const cache = new Map<string, string[] | null>();
const IDLE_MS = 400;

const URLISH =
  /\b(?:https?|ftp|file):\/\/\S+|\b[\w.+-]+@[\w-]+\.[\w.]+|(?:\.{0,2}\/)?(?:[\w.-]+\/)+[\w.-]*/g;
const TOKEN = /[A-Za-z][A-Za-z0-9']*(?:[-_][A-Za-z0-9']+)*/g;

/**
 * Split a code name into words: camelCase, PascalCase, snake_case,
 * kebab-case, SCREAMING_CASE. Returns [word, offset] pairs.
 */
export function splitName(token: string): [string, number][] {
  const out: [string, number][] = [];
  const re = /[A-Z]{2,}(?=[A-Z][a-z]|[^A-Za-z]|$)|[A-Z]?[a-z]+|[A-Z]+|'[a-z]+/g;
  for (const m of token.matchAll(re)) out.push([m[0], m.index ?? 0]);
  return out;
}

/** Words worth checking: 4+ letters, not all caps under 5, no digits. */
export function worthChecking(word: string): boolean {
  if (word.length < 4 || /\d/.test(word)) return false;
  if (/^[A-Z]+$/.test(word) && word.length < 5) return false;
  return true;
}

export interface Found {
  word: string;
  from: number;
  to: number;
}

/** Words in `text` (starting at document offset `base`). */
export function wordsIn(text: string, base: number): Found[] {
  // Blank out URLs, emails, paths and hex so they aren't split into words.
  const clean = text
    .replace(URLISH, (m) => " ".repeat(m.length))
    .replace(/\b(?:0x)?[0-9a-f]{7,}\b/gi, (m) => " ".repeat(m.length));
  const out: Found[] = [];
  for (const m of clean.matchAll(TOKEN)) {
    const tok = m[0];
    const at = m.index ?? 0;
    for (const [w, off] of splitName(tok)) {
      const word = w.replace(/^'+|'+$/g, "");
      if (!worthChecking(word)) continue;
      const from = base + at + off + (w.startsWith("'") ? 1 : 0);
      out.push({ word, from, to: from + word.length });
    }
  }
  return out;
}

const COMMENT = /comment/i;
const STRING = /string|template/i;

/** Ranges of checkable text inside [from, to). */
function textRanges(
  state: EditorState,
  from: number,
  to: number,
  scope: SpellScope,
  prose: boolean,
) {
  if (prose || scope === "all") return [{ from, to }];
  const ranges: { from: number; to: number }[] = [];
  syntaxTree(state).iterate({
    from,
    to,
    enter: (n) => {
      const isComment = COMMENT.test(n.name);
      const isString =
        scope === "commentsAndStrings" &&
        STRING.test(n.name) &&
        !/Template.*Expression|Interpolation/.test(n.name);
      if (isComment || isString) {
        ranges.push({ from: Math.max(from, n.from), to: Math.min(to, n.to) });
        return false;
      }
      return undefined;
    },
  });
  return ranges;
}

function addWordAction(word: string, project: boolean) {
  return {
    name: project ? "Add to project words" : "Add to user words",
    apply: (view: EditorView) => {
      assistsIpc
        .spellAddWord(word, project)
        .then(() => {
          cache.set(word, null);
          // Re-check what's shown, without the new word.
          recheck.get(view)?.();
        })
        .catch((e) => showToast(errorMessage(e), "error"));
    },
  };
}

const recheck = new WeakMap<EditorView, () => void>();

function diagnosticsFor(found: Found[]): Diagnostic[] {
  const out: Diagnostic[] = [];
  for (const f of found) {
    const sugg = cache.get(f.word);
    if (!sugg) continue;
    out.push({
      from: f.from,
      to: f.to,
      severity: "info",
      source: "spelling",
      message: `"${f.word}" is not in the dictionary.`,
      actions: [
        ...sugg.slice(0, 3).map((s) => ({
          name: s,
          apply: (view: EditorView, from: number, to: number) => {
            const orig = view.state.sliceDoc(from, to);
            const fixed = /^[A-Z]/.test(orig) ? s.charAt(0).toUpperCase() + s.slice(1) : s;
            view.dispatch({ changes: { from, to, insert: fixed }, userEvent: "input.spell" });
          },
        })),
        addWordAction(f.word, true),
        addWordAction(f.word, false),
      ],
    });
  }
  return out;
}

export function spellCheck(scope: SpellScope): Extension {
  return ViewPlugin.fromClass(
    class {
      timer: ReturnType<typeof setTimeout> | undefined;
      disposed = false;
      constructor(readonly view: EditorView) {
        recheck.set(view, () => this.run());
        this.schedule(IDLE_MS);
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.viewportChanged) this.schedule(IDLE_MS);
      }
      schedule(ms: number) {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => this.run(), ms);
      }
      async run() {
        if (this.disposed) return;
        const view = this.view;
        const ctx = view.state.facet(fileCtx);
        if (!ctx) return;
        const prose = isProse(ctx.langId, ctx.path);
        const found: Found[] = [];
        for (const vr of view.visibleRanges) {
          for (const r of textRanges(view.state, vr.from, vr.to, scope, prose)) {
            found.push(...wordsIn(view.state.sliceDoc(r.from, r.to), r.from));
          }
        }
        const unknown = [...new Set(found.map((f) => f.word).filter((w) => !cache.has(w)))];
        if (unknown.length) {
          try {
            const bad = await assistsIpc.spellCheck(unknown.slice(0, 2000));
            const badMap = new Map(bad.map((m) => [m.word, m.suggestions]));
            for (const w of unknown) cache.set(w, badMap.get(w) ?? null);
          } catch {
            return;
          }
        }
        if (this.disposed) return;
        const doc = view.state.doc;
        // Typed meanwhile: drop ranges that no longer hold their word.
        const still = found.filter(
          (f) => f.to <= doc.length && doc.sliceString(f.from, f.to) === f.word,
        );
        view.dispatch(publishDiagnostics(view.state, "spell", diagnosticsFor(still)));
      }
      destroy() {
        this.disposed = true;
        clearTimeout(this.timer);
      }
    },
  );
}
