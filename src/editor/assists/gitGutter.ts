/**
 * Feature 4 — change gutter: stripes for lines added, changed or removed
 * since the index, kept live while typing (diffed here against the staged
 * text). Clicking a stripe offers Stage / Discard for its hunk, reusing the
 * Source Control actions, so discard undo works as it does there.
 */
import { Chunk } from "@codemirror/merge";
import {
  type EditorState,
  type Extension,
  type RangeSet,
  RangeSetBuilder,
  StateEffect,
  StateField,
  Text,
} from "@codemirror/state";
import { EditorView, GutterMarker, gutter, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { createEffect, createRoot, on } from "solid-js";
import { showToast } from "../../app/state";
import { discardHunk, gitVersion, stageHunk } from "../../git/store";
import { errorMessage, ipc } from "../../ipc";
import { assistsIpc } from "../../ipc/assists";
import { showMenu } from "../../layout/Menu";
import { onSaved, openDiff, tabs } from "../tabs";
import { fileCtx } from "./context";
import { rulerMarks } from "./rulerMarks";

export type ChangeKind = "added" | "changed" | "removed";

export interface LineChange {
  /** 1-based first line in the current text. */
  from: number;
  /** Last line (equal to `from` for removals). */
  to: number;
  kind: ChangeKind;
}

/** Changes from `base` to `doc`, by line. */
export function lineChanges(base: Text, doc: Text): LineChange[] {
  const out: LineChange[] = [];
  for (const c of Chunk.build(base, doc, { scanLimit: 3000, timeout: 200 })) {
    const fromLine = doc.lineAt(c.fromB).number;
    if (c.fromB === c.toB) {
      out.push({ from: fromLine, to: fromLine, kind: "removed" });
      continue;
    }
    const toLine = doc.lineAt(c.endB).number;
    out.push({ from: fromLine, to: toLine, kind: c.fromA === c.toA ? "added" : "changed" });
  }
  return out;
}

const setBase = StateEffect.define<Text | null>();
const setChanges = StateEffect.define<LineChange[]>();

const baseField = StateField.define<Text | null>({
  create: () => null,
  update: (v, tr) => {
    for (const e of tr.effects) if (e.is(setBase)) return e.value;
    return v;
  },
});

const changesField = StateField.define<LineChange[]>({
  create: () => [],
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setChanges)) return e.value;
    if (!tr.docChanged || !v.length) return v;
    // Until the next diff, keep stripes on their lines.
    return v.flatMap((c) => {
      const a = tr.changes.mapPos(
        tr.startState.doc.line(Math.min(c.from, tr.startState.doc.lines)).from,
        1,
      );
      const b = tr.changes.mapPos(
        tr.startState.doc.line(Math.min(c.to, tr.startState.doc.lines)).from,
        1,
      );
      return [{ ...c, from: tr.state.doc.lineAt(a).number, to: tr.state.doc.lineAt(b).number }];
    });
  },
});

class Stripe extends GutterMarker {
  constructor(readonly kind: ChangeKind) {
    super();
  }
  eq(o: Stripe) {
    return o.kind === this.kind;
  }
  elementClass = "";
  toDOM() {
    const el = document.createElement("div");
    el.className = `cm-git-stripe ${this.kind}`;
    return el;
  }
}
const STRIPES = {
  added: new Stripe("added"),
  changed: new Stripe("changed"),
  removed: new Stripe("removed"),
};

function markers(state: EditorState): RangeSet<GutterMarker> {
  const b = new RangeSetBuilder<GutterMarker>();
  const doc = state.doc;
  for (const c of state.field(changesField)) {
    for (let n = c.from; n <= c.to && n <= doc.lines; n++)
      b.add(doc.line(n).from, doc.line(n).from, STRIPES[c.kind]);
  }
  return b.finish();
}

const markerField = StateField.define<RangeSet<GutterMarker>>({
  create: markers,
  // `false`: the transaction that adds the assists starts from a state without them.
  update: (v, tr) =>
    tr.startState.field(changesField, false) !== tr.state.field(changesField)
      ? markers(tr.state)
      : v,
});

async function hunkMenu(view: EditorView, line: number, e: MouseEvent) {
  const ctx = view.state.facet(fileCtx);
  if (!ctx) return;
  const tab = tabs().find((t) => t.id === ctx.tabId);
  const change = view.state.field(changesField).find((c) => line >= c.from && line <= c.to);
  if (!change) return;
  const findHunk = async () => {
    if (tab?.dirty) {
      showToast("Save the file first: Stage and Discard work on the saved text.", "warn");
      return null;
    }
    try {
      const diff = await ipc.gitDiff(ctx.path, false);
      const h = diff.hunks.find(
        (h) => line >= h.newStart && line <= Math.max(h.newStart, h.newStart + h.newLines - 1),
      );
      if (!h) showToast("That change is already staged.", "info");
      return h ?? null;
    } catch (err) {
      showToast(errorMessage(err), "error");
      return null;
    }
  };
  showMenu(e.clientX, e.clientY, [
    {
      label: "Stage Change",
      run: () => void findHunk().then((h) => h && stageHunk(ctx.path, false, h.id)),
    },
    {
      label: "Discard Change",
      danger: true,
      run: () => void findHunk().then((h) => h && discardHunk(ctx.path, false, h.id)),
    },
    { separator: true },
    { label: "Open Diff", run: () => void openDiff(ctx.path, false) },
  ]);
}

/** Reads the staged text and re-diffs after edits (debounced). */
const differ = ViewPlugin.fromClass(
  class {
    timer: ReturnType<typeof setTimeout> | undefined;
    disposed = false;
    dispose: () => void;
    constructor(readonly view: EditorView) {
      const path = view.state.facet(fileCtx)?.path;
      const load = () => {
        if (!path) return;
        assistsIpc
          .gitIndexText(path)
          .then((t) => {
            if (this.disposed || view.state.facet(fileCtx)?.path !== path) return;
            const base = t === null ? null : Text.of(t.split(/\r?\n/));
            view.dispatch({ effects: setBase.of(base) });
            this.schedule(0);
          })
          .catch(() => {});
      };
      const offSave = onSaved((p) => p === path && load());
      const offGit = createRoot((d) => {
        createEffect(on(gitVersion, load, { defer: true }));
        return d;
      });
      this.dispose = () => {
        offSave();
        offGit();
      };
      setTimeout(load, 200);
    }
    schedule(ms = 300) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => {
        if (this.disposed) return;
        const base = this.view.state.field(baseField);
        const changes = base ? lineChanges(base, this.view.state.doc) : [];
        this.view.dispatch({ effects: setChanges.of(changes) });
      }, ms);
    }
    update(u: ViewUpdate) {
      if (u.docChanged) this.schedule();
    }
    destroy() {
      this.disposed = true;
      clearTimeout(this.timer);
      this.dispose();
    }
  },
);

export const gitGutter: Extension = [
  baseField,
  changesField,
  rulerMarks.of((state) => {
    const doc = state.doc;
    return state.field(changesField).map((c) => ({
      from: doc.line(Math.min(c.from, doc.lines)).from,
      to: doc.line(Math.min(c.to, doc.lines)).from,
      kind: c.kind,
    }));
  }),
  markerField,
  differ,
  gutter({
    class: "cm-git-gutter",
    markers: (v) => v.state.field(markerField),
    domEventHandlers: {
      mousedown(view, block, e) {
        const line = view.state.doc.lineAt(block.from).number;
        if (!view.state.field(changesField).some((c) => line >= c.from && line <= c.to))
          return false;
        void hunkMenu(view, line, e as MouseEvent);
        return true;
      },
    },
  }),
  EditorView.baseTheme({
    ".cm-git-gutter": { width: "4px", paddingLeft: "2px" },
    ".cm-git-gutter .cm-gutterElement": { cursor: "pointer" },
    ".cm-git-stripe": { width: "3px", height: "100%" },
    ".cm-git-stripe.added": { background: "var(--diff-added-stripe, var(--ui-accent-success))" },
    ".cm-git-stripe.changed": { background: "var(--ui-accent-focus)" },
    ".cm-git-stripe.removed": {
      height: "0",
      borderLeft: "4px solid var(--diff-removed-stripe, var(--ui-accent-danger))",
      borderTop: "4px solid transparent",
      borderBottom: "4px solid transparent",
      transform: "translateY(-4px)",
    },
  }),
];
