/**
 * Feature 10 — inline runtime logs (Console Ninja). `console.*` values from
 * Node programs in plain shell sessions (when `runtimeLogs.enabled`) show at
 * the end of the line that logged them; hovering lists the last values.
 * Values are dropped when their session ends or restarts.
 */
import type { Extension } from "@codemirror/state";
import { type EditorView, ViewPlugin } from "@codemirror/view";
import { EVENTS, listen } from "../../ipc";
import { project } from "../../project/store";
import { fileCtx } from "./context";
import { type Hint, setHints } from "./inlineHints";

interface Entry {
  session: number;
  file: string;
  line: number;
  col: number;
  level: string;
  text: string;
  ts: number;
}

/** Project path → line → newest-last entries. */
const store = new Map<string, Map<number, Entry[]>>();
const views = new Map<string, Set<EditorView>>();
let listening = false;
let maxPerLine = 20;

function relPath(abs: string): string | null {
  const root = project()?.root?.replace(/\\/g, "/").replace(/\/$/, "");
  const a = abs.replace(/\\/g, "/");
  return root && a.startsWith(`${root}/`) ? a.slice(root.length + 1) : null;
}

const time = (ts: number) => new Date(ts).toLocaleTimeString(undefined, { hour12: false });

export function hintsFor(view: EditorView, path: string): Hint[] {
  const lines = store.get(path);
  if (!lines) return [];
  const doc = view.state.doc;
  const out: Hint[] = [];
  for (const [line, list] of lines) {
    const last = list[list.length - 1];
    if (!last || line < 1 || line > doc.lines) continue;
    const text = last.text.replace(/\s+/g, " ");
    out.push({
      pos: doc.line(line).from,
      kind: last.level === "error" ? "error" : "log",
      text: `▸ ${text.length > 100 ? `${text.slice(0, 99)}…` : text}${list.length > 1 ? `  ×${list.length}` : ""}`,
      detail: list
        .slice()
        .reverse()
        .map((e) => `${time(e.ts)}  ${e.level === "log" ? "" : `[${e.level}] `}${e.text}`)
        .join("\n"),
    });
  }
  return out;
}

function refresh(path: string) {
  for (const v of views.get(path) ?? []) {
    v.dispatch({ effects: setHints.of({ source: "log", hints: hintsFor(v, path) }) });
  }
}

let pending = new Set<string>();
let frame = 0;
function schedule(path: string) {
  pending.add(path);
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    const paths = pending;
    pending = new Set();
    for (const p of paths) refresh(p);
  });
}

function start() {
  if (listening) return;
  listening = true;
  void listen<Entry>(EVENTS.runtimeLog, (e) => {
    const rel = relPath(e.file);
    if (!rel) return;
    const lines = store.get(rel) ?? new Map<number, Entry[]>();
    store.set(rel, lines);
    const list = lines.get(e.line) ?? [];
    list.push(e);
    if (list.length > maxPerLine) list.splice(0, list.length - maxPerLine);
    lines.set(e.line, list);
    if (views.has(rel)) schedule(rel);
  });
  void listen<{ id: number }>(EVENTS.sessionExit, (e) => {
    for (const [path, lines] of store) {
      let changed = false;
      for (const [line, list] of lines) {
        const kept = list.filter((x) => x.session !== e.id);
        if (kept.length !== list.length) {
          changed = true;
          if (kept.length) lines.set(line, kept);
          else lines.delete(line);
        }
      }
      if (changed && views.has(path)) schedule(path);
    }
  });
}

export const runtimeLogs: Extension = ViewPlugin.fromClass(
  class {
    path: string | null;
    constructor(readonly view: EditorView) {
      start();
      const ctx = view.state.facet(fileCtx);
      this.path = ctx?.path ?? null;
      if (ctx) maxPerLine = ctx.settings["runtimeLogs.maxPerLine"];
      if (!this.path) return;
      const set = views.get(this.path) ?? new Set<EditorView>();
      views.set(this.path, set);
      set.add(view);
      if (store.has(this.path)) schedule(this.path);
    }
    destroy() {
      if (this.path) views.get(this.path)?.delete(this.view);
    }
  },
);
