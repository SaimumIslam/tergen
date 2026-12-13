/**
 * Feature 12 — merge conflict actions: tints `<<<<<<<` … `=======` …
 * `>>>>>>>` blocks (diff3 `|||||||` too) and puts Accept Current / Incoming /
 * Both above each. It edits the text only (one undoable change) and never
 * runs git. Re-parsed 300 ms after edits; positions are mapped meanwhile.
 */
import {
  type EditorState,
  type Extension,
  RangeSetBuilder,
  StateEffect,
  StateField,
  type Text,
  type TransactionSpec,
} from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import { rulerMarks } from "./rulerMarks";

/** One conflict block, as line numbers (1-based) of its marker lines. */
export interface Conflict {
  start: number;
  /** `|||||||` line (diff3), if any. */
  base: number | null;
  sep: number;
  end: number;
}

const START = /^<{7}(?:\s|$)/;
const BASE = /^\|{7}(?:\s|$)/;
const SEP = /^={7}\s*$/;
const END = /^>{7}(?:\s|$)/;

/** Conflict blocks in `doc`. Unterminated or malformed blocks are skipped. */
export function parseConflicts(doc: Text): Conflict[] {
  const out: Conflict[] = [];
  let cur: { start: number; base: number | null; sep: number | null } | null = null;
  let n = 0;
  for (const iter = doc.iterLines(); !iter.next().done; ) {
    n++;
    const line = iter.value;
    const c = line.charCodeAt(0);
    // Fast path: only lines starting with a marker character matter.
    if (c !== 60 && c !== 124 && c !== 61 && c !== 62) continue;
    if (START.test(line)) cur = { start: n, base: null, sep: null };
    else if (!cur) continue;
    else if (BASE.test(line) && cur.sep === null && cur.base === null) cur.base = n;
    else if (SEP.test(line) && cur.sep === null) cur.sep = n;
    else if (END.test(line) && cur.sep !== null) {
      out.push({ start: cur.start, base: cur.base, sep: cur.sep, end: n });
      cur = null;
    }
  }
  return out;
}

export type Choice = "current" | "incoming" | "both";

function linesOf(doc: Text, from: number, to: number): string[] {
  const out: string[] = [];
  for (let i = from; i <= to; i++) out.push(doc.line(i).text);
  return out;
}

/** The change that resolves `c` with `choice`. */
export function resolveChange(
  doc: Text,
  c: Conflict,
  choice: Choice,
): { from: number; to: number; insert: string } {
  const current = linesOf(doc, c.start + 1, (c.base ?? c.sep) - 1);
  const incoming = linesOf(doc, c.sep + 1, c.end - 1);
  const keep =
    choice === "current" ? current : choice === "incoming" ? incoming : [...current, ...incoming];
  let from = doc.line(c.start).from;
  const last = c.end >= doc.lines;
  const to = last ? doc.line(c.end).to : doc.line(c.end + 1).from;
  let insert = keep.map((l) => `${l}\n`).join("");
  if (last) {
    insert = insert.replace(/\n$/, "");
    // Removing the final block entirely: also drop the line break before it.
    if (!keep.length && from > 0) from -= 1;
  }
  return { from, to, insert };
}

// ---------- state ----------

/** Conflicts as document offsets of their marker lines, mapped through edits. */
interface Block {
  start: number;
  base: number | null;
  sep: number;
  end: number;
}

const setBlocks = StateEffect.define<Block[]>();

const blocksField = StateField.define<Block[]>({
  create: (state) => toBlocks(state.doc, parseConflicts(state.doc)),
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setBlocks)) return e.value;
    if (!tr.docChanged || !v.length) return v;
    const m = (p: number) => tr.changes.mapPos(p, -1);
    return v.map((b) => ({
      start: m(b.start),
      base: b.base === null ? null : m(b.base),
      sep: m(b.sep),
      end: m(b.end),
    }));
  },
});

function toBlocks(doc: Text, list: Conflict[]): Block[] {
  return list.map((c) => ({
    start: doc.line(c.start).from,
    base: c.base === null ? null : doc.line(c.base).from,
    sep: doc.line(c.sep).from,
    end: doc.line(c.end).from,
  }));
}

function toConflict(doc: Text, b: Block): Conflict {
  return {
    start: doc.lineAt(b.start).number,
    base: b.base === null ? null : doc.lineAt(b.base).number,
    sep: doc.lineAt(b.sep).number,
    end: doc.lineAt(b.end).number,
  };
}

/** The conflicts of `state`, as line numbers. */
export function conflictsOf(state: EditorState): Conflict[] {
  const blocks = state.field(blocksField, false) ?? [];
  return blocks.map((b) => toConflict(state.doc, b));
}

function resolveSpec(state: EditorState, list: Conflict[], choice: Choice): TransactionSpec {
  const changes = list.map((c) => resolveChange(state.doc, c, choice));
  return {
    changes,
    userEvent: "input.resolve",
    scrollIntoView: true,
  };
}

function accept(view: EditorView, index: number, choice: Choice) {
  const c = conflictsOf(view.state)[index];
  if (!c) return;
  view.dispatch(resolveSpec(view.state, [c], choice));
  view.focus();
}

/** Resolve every conflict in the file the same way. */
export function acceptAll(view: EditorView, choice: Choice): number {
  const list = conflictsOf(view.state);
  if (list.length) view.dispatch(resolveSpec(view.state, list, choice));
  return list.length;
}

/** Move the cursor to the next conflict after it (wrapping). */
export function nextConflict(view: EditorView): boolean {
  const blocks = view.state.field(blocksField, false) ?? [];
  if (!blocks.length) return false;
  const head = view.state.selection.main.head;
  const next = blocks.find((b) => b.start > head) ?? blocks[0];
  if (!next) return false;
  view.dispatch({ selection: { anchor: next.start }, scrollIntoView: true });
  view.focus();
  return true;
}

// ---------- view ----------

class Actions extends WidgetType {
  constructor(readonly index: number) {
    super();
  }
  eq(o: Actions) {
    return o.index === this.index;
  }
  toDOM(view: EditorView) {
    const bar = document.createElement("div");
    bar.className = "cm-conflict-actions";
    const add = (label: string, choice: Choice, title: string) => {
      const a = document.createElement("button");
      a.type = "button";
      a.textContent = label;
      a.title = title;
      a.onmousedown = (e) => {
        e.preventDefault();
        accept(view, this.index, choice);
      };
      bar.appendChild(a);
    };
    add("Accept Current", "current", "Keep the lines between <<<<<<< and =======");
    add("Accept Incoming", "incoming", "Keep the lines between ======= and >>>>>>>");
    add("Accept Both", "both", "Keep both, current first");
    return bar;
  }
  ignoreEvent() {
    return true;
  }
}

const marker = Decoration.line({ class: "cm-conflict-marker" });
const currentLine = Decoration.line({ class: "cm-conflict-current" });
const baseLine = Decoration.line({ class: "cm-conflict-base" });
const incomingLine = Decoration.line({ class: "cm-conflict-incoming" });

function decorate(state: EditorState): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  const doc = state.doc;
  conflictsOf(state).forEach((c, i) => {
    const at = (n: number) => doc.line(n).from;
    b.add(
      at(c.start),
      at(c.start),
      Decoration.widget({ widget: new Actions(i), block: true, side: -1 }),
    );
    for (let n = c.start; n <= c.end; n++) {
      const deco =
        n === c.start || n === c.base || n === c.sep || n === c.end
          ? marker
          : n < (c.base ?? c.sep)
            ? currentLine
            : n < c.sep
              ? baseLine
              : incomingLine;
      b.add(at(n), at(n), deco);
    }
  });
  return b.finish();
}

const decoField = StateField.define<DecorationSet>({
  create: decorate,
  // `false`: the transaction that adds the assists starts from a state without them.
  update: (v, tr) =>
    tr.startState.field(blocksField, false) === tr.state.field(blocksField)
      ? v
      : decorate(tr.state),
  provide: (f) => EditorView.decorations.from(f),
});

/** Re-parse a moment after edits stop. */
const reparse = ViewPlugin.fromClass(
  class {
    timer: ReturnType<typeof setTimeout> | undefined;
    constructor(readonly view: EditorView) {}
    update(u: ViewUpdate) {
      if (!u.docChanged) return;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        const { doc } = this.view.state;
        const blocks = toBlocks(doc, parseConflicts(doc));
        const old = this.view.state.field(blocksField);
        if (!blocks.length && !old.length) return;
        this.view.dispatch({ effects: setBlocks.of(blocks) });
      }, 300);
    }
    destroy() {
      clearTimeout(this.timer);
    }
  },
);

const tint = (v: string, pct: number) => `color-mix(in srgb, var(${v}) ${pct}%, transparent)`;

export const mergeConflict: Extension = [
  blocksField,
  decoField,
  reparse,
  rulerMarks.of((state) =>
    (state.field(blocksField, false) ?? []).map((b) => ({
      from: b.start,
      to: b.end,
      kind: "conflict" as const,
    })),
  ),
  EditorView.baseTheme({
    ".cm-conflict-current": { backgroundColor: tint("--ui-accent-success", 12) },
    ".cm-conflict-incoming": { backgroundColor: tint("--ui-accent-focus", 12) },
    ".cm-conflict-base": { backgroundColor: tint("--ui-text-muted", 8) },
    ".cm-conflict-marker": {
      backgroundColor: tint("--ui-text-muted", 14),
      color: "var(--ui-text-muted)",
    },
    ".cm-conflict-actions": {
      display: "flex",
      gap: "12px",
      padding: "2px 0 1px 6px",
      font: "11px var(--font-ui)",
    },
    ".cm-conflict-actions button": {
      background: "none",
      border: "none",
      padding: "0",
      color: "var(--ui-text-subtle)",
      cursor: "pointer",
      font: "inherit",
    },
    ".cm-conflict-actions button:hover": {
      color: "var(--ui-accent-focus)",
      textDecoration: "underline",
    },
  }),
];
