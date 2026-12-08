/**
 * F3 — the lint layer (editor-plan.md §2). Several sources publish
 * diagnostics (spelling, linters, language servers); each replaces only its
 * own. They feed @codemirror/lint's underlines, the inline hints (errors and
 * warnings) and the status-bar problem count.
 */
import {
  type Diagnostic,
  forEachDiagnostic,
  linter,
  lintGutter,
  nextDiagnostic,
  openLintPanel,
  previousDiagnostic,
  setDiagnostics,
} from "@codemirror/lint";
import {
  type EditorState,
  type Extension,
  MapMode,
  StateEffect,
  StateField,
  type TransactionSpec,
} from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { setProblemCount } from "../problems";
import { fileCtx } from "./context";
import { type Hint, setHints } from "./inlineHints";

export type { Diagnostic };

const publish = StateEffect.define<{ source: string; diagnostics: Diagnostic[] }>();

/** Per-source diagnostics, kept in step with edits. */
const bySource = StateField.define<Map<string, Diagnostic[]>>({
  create: () => new Map(),
  update(value, tr) {
    let next = value;
    if (tr.docChanged) {
      next = new Map();
      for (const [s, list] of value) {
        const mapped: Diagnostic[] = [];
        for (const d of list) {
          const from = tr.changes.mapPos(d.from, 1, MapMode.TrackDel);
          if (from === null) continue;
          const to = Math.max(from, tr.changes.mapPos(d.to, -1));
          mapped.push({ ...d, from, to });
        }
        next.set(s, mapped);
      }
    }
    for (const e of tr.effects) {
      if (!e.is(publish)) continue;
      if (next === value) next = new Map(value);
      next.set(e.value.source, e.value.diagnostics);
    }
    return next;
  },
});

const merged = (m: Map<string, Diagnostic[]>, inlineOn: boolean, state: EditorState) => {
  const all: Diagnostic[] = [];
  for (const list of m.values()) all.push(...list);
  const len = state.doc.length;
  const clean = all
    .map((d) => ({ ...d, from: Math.min(d.from, len), to: Math.min(Math.max(d.to, d.from), len) }))
    .sort((a, b) => a.from - b.from);
  const hints: Hint[] = [];
  if (inlineOn) {
    for (const d of clean) {
      if (d.severity !== "error" && d.severity !== "warning") continue;
      const text = d.source ? `${d.message} (${d.source})` : d.message;
      hints.push({ pos: d.from, kind: d.severity, text: firstLine(d.message), detail: text });
    }
  }
  return { all: clean, hints };
};

const firstLine = (s: string) => {
  const l = s.split("\n", 1)[0] ?? s;
  return l.length > 120 ? `${l.slice(0, 117)}…` : l;
};

/**
 * A transaction that sets `source`'s diagnostics on `state`. Dispatch it on
 * the view that shows `state`.
 */
export function publishDiagnostics(
  state: EditorState,
  source: string,
  diagnostics: Diagnostic[],
): TransactionSpec {
  const next = new Map(state.field(bySource, false) ?? []);
  next.set(source, diagnostics);
  const inlineOn = state.facet(fileCtx)?.settings["editor.inlineDiagnostics"] ?? true;
  const { all, hints } = merged(next, inlineOn, state);
  const lint = setDiagnostics(state, all).effects;
  return {
    effects: [
      publish.of({ source, diagnostics }),
      ...(lint ? [lint].flat() : []),
      setHints.of({ source: "diagnostics", hints }),
    ],
  };
}

function countProblems(state: EditorState) {
  let errors = 0;
  let warnings = 0;
  forEachDiagnostic(state, (d) => {
    if (d.severity === "error") errors++;
    else if (d.severity === "warning") warnings++;
  });
  return { errors, warnings };
}

/** Keeps the status-bar count in step with the visible tab. */
const counter = EditorView.updateListener.of((u) => {
  const ctx = u.state.facet(fileCtx);
  if (!ctx) return;
  const changed =
    u.transactions.some((t) => t.effects.some((e) => e.is(publish))) ||
    u.startState.field(bySource, false) !== u.state.field(bySource, false);
  if (changed || u.docChanged) setProblemCount(ctx.tabId, countProblems(u.state));
});

const theme = EditorView.baseTheme({
  ".cm-lintRange-info": {
    backgroundImage: "none",
    textDecoration: "underline wavy color-mix(in srgb, var(--ui-accent-focus) 70%, transparent)",
    textDecorationSkipInk: "none",
    textUnderlineOffset: "3px",
  },
  ".cm-tooltip.cm-tooltip-lint": {
    backgroundColor: "var(--ui-bg-panel)",
    border: "1px solid var(--ui-border-strong)",
    borderRadius: "6px",
    color: "var(--ui-text)",
    fontFamily: "var(--font-ui)",
    fontSize: "12px",
  },
  ".cm-diagnosticAction": {
    backgroundColor: "var(--ui-bg-window)",
    color: "var(--ui-text-strong)",
    border: "1px solid var(--ui-border-strong)",
    borderRadius: "4px",
    padding: "1px 6px",
  },
  ".cm-panel.cm-panel-lint ul": { maxHeight: "160px" },
});

/** The lint layer: no linter of its own, only what sources publish. */
export function diagnosticsLayer(showGutter: boolean): Extension {
  return [
    bySource,
    // `linter(null)` installs the state without a lint source.
    linter(null, { delay: 300 }),
    showGutter ? lintGutter() : [],
    counter,
    theme,
  ];
}

export { nextDiagnostic, openLintPanel, previousDiagnostic };

/** The diagnostics of `source` (for tests). */
export function diagnosticsOf(state: EditorState, source: string): Diagnostic[] {
  return state.field(bySource, false)?.get(source) ?? [];
}

/** 1-based line/col (UTF-16) → document offsets, clamped. */
export function lineColRange(
  state: EditorState,
  line: number,
  col: number,
  endLine: number,
  endCol: number,
): { from: number; to: number } {
  const doc = state.doc;
  const at = (l: number, c: number) => {
    const ln = doc.line(Math.min(Math.max(1, l), doc.lines));
    return Math.min(ln.from + Math.max(0, c - 1), ln.to);
  };
  const from = at(line, col);
  let to = at(endLine, endCol);
  if (to <= from) {
    // Zero width: underline the word at `from`, or one character.
    const ln = doc.lineAt(from);
    const m = /^[\w$]+/.exec(doc.sliceString(from, ln.to));
    to = Math.min(ln.to, from + (m ? m[0].length : 1));
  }
  return { from, to };
}
