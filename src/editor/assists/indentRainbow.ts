/**
 * Feature 18 — indent rainbow: faint alternating tints for each indent level
 * of the visible lines. Indentation that isn't a whole number of indent units
 * is tinted as an error.
 */
import { getIndentUnit } from "@codemirror/language";
import { type EditorState, type Extension, RangeSetBuilder } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";

const LEVELS = 4;
const MAX_LEVELS = 24;

export type IndentSpan =
  | { from: number; to: number; level: number }
  | { from: number; to: number; error: true };

/**
 * Indent spans of one line, as offsets into it. `unit` is the indent width
 * in spaces; a tab is always one level.
 */
export function indentSpans(line: string, unit: number): IndentSpan[] {
  const ws = /^[ \t]*/.exec(line)?.[0] ?? "";
  // Blank lines and whitespace-only lines get nothing.
  if (!ws || ws.length === line.length) return [];
  const out: IndentSpan[] = [];
  let i = 0;
  let level = 0;
  while (i < ws.length && level < MAX_LEVELS) {
    if (ws[i] === "\t") {
      out.push({ from: i, to: i + 1, level: level++ % LEVELS });
      i++;
      continue;
    }
    let n = 0;
    while (i + n < ws.length && ws[i + n] === " " && n < unit) n++;
    if (n < unit) {
      // A partial unit: odd indentation. (A lone space before `*` continues a block comment.)
      if (!(n === 1 && line[i + 1] === "*")) out.push({ from: i, to: i + n, error: true });
      break;
    }
    out.push({ from: i, to: i + n, level: level++ % LEVELS });
    i += n;
  }
  return out;
}

const marks = Array.from({ length: LEVELS }, (_, i) =>
  Decoration.mark({ class: `cm-indent-rainbow cm-indent-rainbow-${i}` }),
);
const errorMark = Decoration.mark({ class: "cm-indent-rainbow cm-indent-rainbow-error" });

function unitOf(state: EditorState): number {
  const u = getIndentUnit(state);
  return u > 0 ? u : state.tabSize;
}

function build(view: EditorView): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  const { doc } = view.state;
  const unit = unitOf(view.state);
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to; ) {
      const line = doc.lineAt(pos);
      for (const s of indentSpans(line.text, unit)) {
        b.add(
          line.from + s.from,
          line.from + s.to,
          "error" in s ? errorMark : (marks[s.level] ?? errorMark),
        );
      }
      pos = line.to + 1;
    }
  }
  return b.finish();
}

const plugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || u.startState.tabSize !== u.state.tabSize)
        this.decorations = build(u.view);
    }
  },
  { decorations: (p) => p.decorations },
);

const tint = (color: string, pct: number) =>
  `color-mix(in srgb, var(${color}) ${pct}%, transparent)`;

export const indentRainbow: Extension = [
  plugin,
  EditorView.baseTheme({
    ".cm-indent-rainbow-0": { backgroundColor: tint("--ui-accent-attention", 7) },
    ".cm-indent-rainbow-1": { backgroundColor: tint("--ui-accent-success", 7) },
    ".cm-indent-rainbow-2": { backgroundColor: tint("--ui-accent-focus", 7) },
    ".cm-indent-rainbow-3": { backgroundColor: tint("--syntax-keyword", 7) },
    ".cm-indent-rainbow-error": { backgroundColor: tint("--ui-accent-danger", 18) },
  }),
];
