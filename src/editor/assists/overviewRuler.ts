/**
 * Feature 13 — scrollbar markers (overview ruler): a thin canvas over the
 * scrollbar track with git changes, problems, search hits, merge conflicts
 * and the cursor. Features register marks through `rulerMarks`; problems
 * and search hits are read here. Drawn in a measure pass, once per frame.
 * It ignores the pointer, so the scrollbar still works under it.
 */
import { forEachDiagnostic } from "@codemirror/lint";
import { getSearchQuery, type SearchQuery, searchPanelOpen } from "@codemirror/search";
import type { EditorState, Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { type RulerKind, type RulerMark, rulerMarks } from "./rulerMarks";

const MAX_SEARCH = 2000;
const WIDTH = 10;

/** Lane (x from, width as a share of the ruler) and colour per kind. */
const STYLE: Record<RulerKind, { x: number; w: number; color: string }> = {
  added: { x: 0, w: 0.35, color: "--diff-added-stripe, --ui-accent-success" },
  changed: { x: 0, w: 0.35, color: "--ui-accent-focus" },
  removed: { x: 0, w: 0.35, color: "--diff-removed-stripe, --ui-accent-danger" },
  search: { x: 0.3, w: 0.4, color: "--ui-accent-attention" },
  conflict: { x: 0, w: 1, color: "--syntax-keyword" },
  warning: { x: 0.65, w: 0.35, color: "--ui-accent-attention" },
  error: { x: 0.65, w: 0.35, color: "--ui-accent-danger" },
  cursor: { x: 0, w: 1, color: "--ui-text-muted" },
};
/** Drawn in this order, so problems and the cursor end on top. */
const ORDER: RulerKind[] = [
  "conflict",
  "added",
  "changed",
  "removed",
  "search",
  "warning",
  "error",
  "cursor",
];

function searchMarks(state: EditorState, query: SearchQuery): RulerMark[] {
  const out: RulerMark[] = [];
  if (!query.valid || !query.search) return out;
  const cursor = query.getCursor(state) as Iterator<{ from: number; to: number }>;
  for (let r = cursor.next(); !r.done && out.length < MAX_SEARCH; r = cursor.next())
    out.push({ from: r.value.from, to: r.value.from, kind: "search" });
  return out;
}

const ruler = ViewPlugin.fromClass(
  class {
    canvas: HTMLCanvasElement;
    colors = new Map<string, string>();
    /** Search hits, kept until the query changes or the text settles after edits. */
    search: { query: SearchQuery; marks: RulerMark[] } | null = null;
    searchTimer: ReturnType<typeof setTimeout> | undefined;

    constructor(readonly view: EditorView) {
      this.canvas = document.createElement("canvas");
      this.canvas.className = "cm-overview-ruler";
      this.canvas.setAttribute("aria-hidden", "true");
      view.dom.appendChild(this.canvas);
      this.schedule();
    }

    update(u: ViewUpdate) {
      if (u.docChanged && this.search) {
        // Re-run the search a moment after typing stops.
        clearTimeout(this.searchTimer);
        this.searchTimer = setTimeout(() => {
          this.search = null;
          this.schedule();
        }, 300);
      }
      if (
        u.docChanged ||
        u.geometryChanged ||
        u.selectionSet ||
        u.transactions.some((t) => t.effects.length)
      )
        this.schedule();
    }

    schedule() {
      this.view.requestMeasure({
        key: this,
        read: (view) => ({
          height: view.scrollDOM.clientHeight,
          scrollHeight: Math.max(view.contentHeight, view.scrollDOM.scrollHeight),
          // The ruler sits over the vertical scrollbar, if there is one.
          bar: view.scrollDOM.offsetWidth - view.scrollDOM.clientWidth,
        }),
        write: (m, view) => this.draw(view, m.height, m.scrollHeight, m.bar),
      });
    }

    color(name: string): string {
      let c = this.colors.get(name);
      if (!c) {
        const style = getComputedStyle(this.view.dom);
        c =
          name
            .split(",")
            .map((v) => style.getPropertyValue(v.trim()).trim())
            .find(Boolean) ?? "#888";
        this.colors.set(name, c);
      }
      return c;
    }

    marks(): RulerMark[] {
      const { state } = this.view;
      const out: RulerMark[] = [];
      for (const src of state.facet(rulerMarks)) out.push(...src(state));
      forEachDiagnostic(state, (d) => {
        if (d.severity === "error" || d.severity === "warning")
          out.push({ from: d.from, to: d.from, kind: d.severity });
      });
      if (searchPanelOpen(state)) {
        const query = getSearchQuery(state);
        if (!this.search?.query.eq(query))
          this.search = { query, marks: searchMarks(state, query) };
        out.push(...this.search.marks.filter((m) => m.from <= state.doc.length));
      } else this.search = null;
      const head = state.selection.main.head;
      out.push({ from: head, to: head, kind: "cursor" });
      return out;
    }

    draw(view: EditorView, height: number, scrollHeight: number, bar: number) {
      const c = this.canvas;
      // No scrollbar (short file): nothing to map onto.
      if (bar <= 0 || height <= 0 || scrollHeight <= height + 1) {
        c.style.display = "none";
        return;
      }
      this.colors.clear(); // theme may have changed
      const dpr = window.devicePixelRatio || 1;
      const w = Math.max(WIDTH, bar);
      c.style.display = "";
      c.style.width = `${w}px`;
      c.style.height = `${height}px`;
      c.style.top = `${view.scrollDOM.offsetTop}px`;
      c.width = Math.round(w * dpr);
      c.height = Math.round(height * dpr);
      const ctx = c.getContext("2d");
      if (!ctx) return;
      ctx.scale(dpr, dpr);
      const total = view.contentHeight || 1;
      const scale = height / total;
      const marks = this.marks();
      const byKind = new Map<RulerKind, RulerMark[]>();
      for (const m of marks) {
        const list = byKind.get(m.kind);
        if (list) list.push(m);
        else byKind.set(m.kind, [m]);
      }
      for (const kind of ORDER) {
        const list = byKind.get(kind);
        if (!list) continue;
        const s = STYLE[kind];
        ctx.fillStyle = this.color(s.color);
        ctx.globalAlpha = kind === "cursor" ? 0.8 : 0.9;
        for (const m of list) {
          const top = view.lineBlockAt(Math.min(m.from, view.state.doc.length)).top;
          const bottom = view.lineBlockAt(Math.min(m.to, view.state.doc.length)).bottom;
          const y = Math.floor(top * scale);
          const h = Math.max(kind === "cursor" ? 2 : 3, Math.ceil((bottom - top) * scale));
          ctx.fillRect(Math.floor(s.x * w), y, Math.ceil(s.w * w), h);
        }
      }
    }

    destroy() {
      clearTimeout(this.searchTimer);
      this.canvas.remove();
    }
  },
);

export const overviewRuler: Extension = [
  ruler,
  EditorView.baseTheme({
    ".cm-overview-ruler": {
      position: "absolute",
      right: "0",
      pointerEvents: "none",
      zIndex: "3",
      opacity: "0.85",
    },
  }),
];
