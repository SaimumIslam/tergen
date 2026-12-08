/**
 * F2 — one owner for the end of a line (editor-plan.md §2). Blame, problems,
 * import cost and runtime logs all publish hints here; each line shows only
 * the highest-priority one, faded, after the text. Hovering shows them all.
 */
import {
  type EditorState,
  type Extension,
  Facet,
  MapMode,
  RangeSetBuilder,
  StateEffect,
  StateField,
} from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";

export type HintKind = "error" | "log" | "warning" | "cost" | "blame";

/** error > runtime log > warning > import cost > blame. */
export const PRIORITY: Record<HintKind, number> = {
  error: 50,
  log: 40,
  warning: 30,
  cost: 20,
  blame: 10,
};

export interface Hint {
  /** Any position on the line. */
  pos: number;
  kind: HintKind;
  text: string;
  /** Extra class, e.g. a size colour. */
  tone?: string;
  /** Longer text for the hover. */
  detail?: string;
  onClick?: (view: EditorView, e: MouseEvent) => void;
}

/** Replace one source's hints ("lint", "cost", "log"…). */
export const setHints = StateEffect.define<{ source: string; hints: Hint[] }>();

const hintStore = StateField.define<Map<string, Hint[]>>({
  create: () => new Map(),
  update(value, tr) {
    let next = value;
    if (tr.docChanged) {
      next = new Map();
      for (const [source, hints] of value) {
        const mapped: Hint[] = [];
        for (const h of hints) {
          const pos = tr.changes.mapPos(h.pos, 1, MapMode.TrackDel);
          if (pos === h.pos) mapped.push(h);
          else if (pos !== null) mapped.push({ ...h, pos });
        }
        next.set(source, mapped);
      }
    }
    for (const e of tr.effects) {
      if (!e.is(setHints)) continue;
      if (next === value) next = new Map(value);
      next.set(e.value.source, e.value.hints);
    }
    return next;
  },
});

/** Hints computed from state on every update (the cursor line's blame). */
export const hintProvider = Facet.define<(state: EditorState) => Hint[]>();

class HintWidget extends WidgetType {
  constructor(
    readonly hint: Hint,
    readonly all: Hint[],
  ) {
    super();
  }
  eq(other: HintWidget) {
    return (
      other.hint.text === this.hint.text &&
      other.hint.kind === this.hint.kind &&
      other.hint.tone === this.hint.tone &&
      other.all.length === this.all.length &&
      other.all.every((h, i) => h.text === this.all[i]?.text)
    );
  }
  toDOM(view: EditorView) {
    const el = document.createElement("span");
    el.className = `cm-inline-hint cm-inline-hint-${this.hint.kind}${this.hint.tone ? ` ${this.hint.tone}` : ""}`;
    el.textContent = this.hint.text;
    el.title = this.all.map((h) => h.detail ?? h.text).join("\n\n");
    if (this.hint.onClick) {
      el.classList.add("clickable");
      const click = this.hint.onClick;
      el.onmousedown = (e) => {
        e.preventDefault();
        e.stopPropagation();
        click(view, e);
      };
    }
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

function build(state: EditorState): DecorationSet {
  const byLine = new Map<number, Hint[]>();
  const add = (h: Hint) => {
    if (h.pos < 0 || h.pos > state.doc.length) return;
    const n = state.doc.lineAt(h.pos).number;
    const list = byLine.get(n);
    if (list) list.push(h);
    else byLine.set(n, [h]);
  };
  for (const hints of state.field(hintStore).values()) for (const h of hints) add(h);
  for (const p of state.facet(hintProvider)) for (const h of p(state)) add(h);
  if (byLine.size === 0) return Decoration.none;
  // Lines with a selection show nothing (the hint would sit in the way).
  const selected = new Set<number>();
  for (const r of state.selection.ranges) {
    if (r.empty) continue;
    const a = state.doc.lineAt(r.from).number;
    const b = state.doc.lineAt(r.to).number;
    for (let n = a; n <= b && n - a < 10_000; n++) selected.add(n);
  }
  const b = new RangeSetBuilder<Decoration>();
  for (const n of [...byLine.keys()].sort((x, y) => x - y)) {
    if (selected.has(n)) continue;
    const list = (byLine.get(n) ?? []).sort((x, y) => PRIORITY[y.kind] - PRIORITY[x.kind]);
    const top = list[0];
    if (!top) continue;
    const end = state.doc.line(n).to;
    b.add(end, end, Decoration.widget({ widget: new HintWidget(top, list), side: 1 }));
  }
  return b.finish();
}

const hintDecorations = StateField.define<DecorationSet>({
  create: (s) => build(s),
  update(deco, tr) {
    const before = tr.startState;
    const after = tr.state;
    if (
      tr.effects.some((e) => e.is(setHints)) ||
      before.facet(hintProvider) !== after.facet(hintProvider) ||
      before.doc.lines !== after.doc.lines
    )
      return build(after);
    if (tr.selection || tr.docChanged) {
      // Selected lines hide their hint; providers follow the cursor line.
      const ranged = (st: EditorState) => st.selection.ranges.some((r) => !r.empty);
      const headLine = (st: EditorState) => st.doc.lineAt(st.selection.main.head).number;
      if (
        ranged(before) ||
        ranged(after) ||
        (after.facet(hintProvider).length > 0 && headLine(before) !== headLine(after))
      )
        return build(after);
    }
    // Typing within a line: the widgets stay at their lines' ends.
    return tr.docChanged ? deco.map(tr.changes) : deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const theme = EditorView.baseTheme({
  ".cm-inline-hint": {
    marginLeft: "2.5em",
    fontSize: "0.92em",
    fontStyle: "italic",
    opacity: "0.55",
    color: "var(--ui-text-subtle)",
    whiteSpace: "pre",
    userSelect: "none",
    pointerEvents: "auto",
  },
  ".cm-inline-hint.clickable": { cursor: "pointer" },
  ".cm-inline-hint.clickable:hover": { opacity: "0.9", textDecoration: "underline" },
  ".cm-inline-hint-error": {
    color: "var(--ui-accent-danger)",
    opacity: "0.8",
    fontStyle: "normal",
  },
  ".cm-inline-hint-warning": {
    color: "var(--ui-accent-attention)",
    opacity: "0.75",
    fontStyle: "normal",
  },
  ".cm-inline-hint-log": { color: "var(--ui-accent-focus)", opacity: "0.8", fontStyle: "normal" },
  ".cm-inline-hint-cost.small": { color: "var(--ui-accent-success, var(--syntax-string))" },
  ".cm-inline-hint-cost.medium": { color: "var(--ui-accent-attention)" },
  ".cm-inline-hint-cost.large": { color: "var(--ui-accent-danger)" },
});

export const inlineHints: Extension = [hintStore, hintDecorations, theme];

/** Lines of `state` that have a hint from `source` (for tests). */
export function hintsOf(state: EditorState, source: string): Hint[] {
  return state.field(hintStore, false)?.get(source) ?? [];
}

/** Every visible hint, top one per line, in line order (for tests). */
export function shownHints(state: EditorState): { line: number; text: string }[] {
  const out: { line: number; text: string }[] = [];
  const deco = state.field(hintDecorations, false);
  if (!deco) return out;
  const it = deco.iter();
  while (it.value) {
    const w = it.value.spec.widget as HintWidget;
    out.push({ line: state.doc.lineAt(it.from).number, text: w.hint.text });
    it.next();
  }
  return out;
}
