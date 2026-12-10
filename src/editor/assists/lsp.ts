/**
 * Feature 9 — language intelligence from installed language servers
 * (opt-in, `lsp.enabled`). Documents sync in full, debounced to 150 ms.
 * Diagnostics go to the lint layer; completion to the completion host;
 * hover, go to definition (F12, ⌘/Ctrl-click) and find references here.
 * No refactoring (features.md §15).
 */
import type {
  CompletionContext,
  CompletionResult,
  CompletionSource,
} from "@codemirror/autocomplete";
import type { EditorState, Extension } from "@codemirror/state";
import { EditorView, hoverTooltip, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { createEffect, createRoot, on } from "solid-js";
import { showToast } from "../../app/state";
import { EVENTS, errorMessage, listen } from "../../ipc";
import { assistsIpc, type LspDiagnostic, type LspLocation, type LspRange } from "../../ipc/assists";
import { showMenu } from "../../layout/Menu";
import { project } from "../../project/store";
import { settings } from "../../settings/store";
import { onLspStopped, refreshLspStatus, stopLspServer } from "../lspStatus";
import { onSaved, onTabClosed, openFile } from "../tabs";
import { fileCtx } from "./context";
import { type Diagnostic, publishDiagnostics } from "./diagnostics";

const SYNC_MS = 150;
/** After a server fails to start, wait this long before trying again. */
const RETRY_MS = 60_000;
/** Languages without an installed server in this project. */
const noServer = new Set<string>();
/** Languages whose server failed to start, with when. */
const failedAt = new Map<string, number>();
/** Latest diagnostics per project-relative path. */
const latest = new Map<string, LspDiagnostic[]>();
/** Views showing a file, to push diagnostics into. */
const views = new Map<string, Set<EditorView>>();
/** Documents opened on a server, with their language. */
const opened = new Map<string, string>();

const canOpen = (lang: string) =>
  settings()["lsp.enabled"] &&
  !noServer.has(lang) &&
  Date.now() - (failedAt.get(lang) ?? -Infinity) > RETRY_MS;

/** Slashes, and an upper-case drive letter: servers often send `c:/…`. */
const normPath = (p: string) =>
  p.replace(/\\/g, "/").replace(/^([a-z]):/, (_, d: string) => `${d.toUpperCase()}:`);

const relPath = (abs: string): string | null => {
  const root = project()?.root;
  if (!root) return null;
  const a = normPath(abs);
  const r = normPath(root).replace(/\/$/, "");
  return a.startsWith(`${r}/`) ? a.slice(r.length + 1) : null;
};

/** Forget every document and server verdict (servers stopped, project changed). */
function forget() {
  opened.clear();
  noServer.clear();
  failedAt.clear();
}

/** LSP position (0-based line, UTF-16 character) ↔ document offset. */
export function toOffset(state: EditorState, line: number, character: number): number {
  const doc = state.doc;
  const l = doc.line(Math.min(Math.max(1, line + 1), doc.lines));
  return Math.min(l.from + character, l.to);
}

export function toPosition(state: EditorState, pos: number): { line: number; character: number } {
  const l = state.doc.lineAt(pos);
  return { line: l.number - 1, character: pos - l.from };
}

const SEVERITY = ["error", "error", "warning", "info", "hint"] as const;

export function toDiagnostics(state: EditorState, list: LspDiagnostic[]): Diagnostic[] {
  return list.map((d) => {
    const from = toOffset(state, d.range.line, d.range.character);
    const to = Math.max(from, toOffset(state, d.range.endLine, d.range.endCharacter));
    return {
      from,
      to,
      severity: SEVERITY[d.severity] ?? "error",
      message: d.message,
      source: [d.source, d.code].filter(Boolean).join(" ") || "lsp",
    };
  });
}

function push(path: string) {
  for (const v of views.get(path) ?? []) {
    v.dispatch(publishDiagnostics(v.state, "lsp", toDiagnostics(v.state, latest.get(path) ?? [])));
  }
}

let listening = false;
function startListening() {
  if (listening) return;
  listening = true;
  void listen<{ path: string; diagnostics: LspDiagnostic[] }>(EVENTS.lspDiagnostics, (e) => {
    const rel = relPath(e.path);
    if (!rel) return;
    latest.set(rel, e.diagnostics);
    push(rel);
  });
  onSaved((path) => {
    const lang = opened.get(path);
    if (lang) void assistsIpc.lspSaved(path, lang).catch(() => {});
  });
  onTabClosed((t) => {
    const lang = opened.get(t.path);
    if (!lang || t.source !== "project") return;
    opened.delete(t.path);
    latest.delete(t.path);
    void assistsIpc.lspClose(t.path, lang).catch(() => {});
  });
  // Stopped servers no longer hold our documents; the next edit reopens them.
  onLspStopped(forget);
  createRoot(() => {
    // Another project: its servers and installed tools differ.
    createEffect(
      on(
        () => project()?.root,
        () => {
          forget();
          latest.clear();
        },
        { defer: true },
      ),
    );
    // Turned back on: open what's on screen again.
    createEffect(
      on(
        () => settings()["lsp.enabled"],
        (enabled) => {
          if (!enabled) return;
          forget();
          for (const set of views.values()) {
            const [v] = set;
            v?.plugin(client)?.open();
          }
        },
        { defer: true },
      ),
    );
  });
}

const client = ViewPlugin.fromClass(
  class {
    timer: ReturnType<typeof setTimeout> | undefined;
    path: string | null;
    lang: string | null;
    constructor(readonly view: EditorView) {
      startListening();
      const ctx = view.state.facet(fileCtx);
      this.path = ctx?.path ?? null;
      this.lang = ctx?.langId ?? null;
      if (!this.path || !this.lang || noServer.has(this.lang)) return;
      const set = views.get(this.path) ?? new Set<EditorView>();
      views.set(this.path, set);
      set.add(view);
      if (latest.has(this.path)) queueMicrotask(() => this.path && push(this.path));
      if (!opened.has(this.path)) this.open();
    }
    open() {
      const { path, lang } = this;
      if (!path || !lang || opened.has(path) || !canOpen(lang)) return;
      opened.set(path, lang);
      assistsIpc
        .lspOpen(path, lang, this.view.state.doc.toString())
        .then((ok) => {
          if (!ok) {
            opened.delete(path);
            if (!noServer.has(lang)) {
              noServer.add(lang);
              showToast(
                `No language server for ${this.view.state.facet(fileCtx)?.langName ?? lang} is installed. Add one in "lsp.servers".`,
                "info",
                6000,
              );
            }
          }
          void refreshLspStatus();
        })
        .catch((e) => {
          // Maybe a slow or broken start: try again later, not never.
          opened.delete(path);
          failedAt.set(lang, Date.now());
          showToast(errorMessage(e), "error", 8000);
        });
    }
    /** Send the text; a server that lost the document (stopped, crashed) gets it reopened. */
    sync() {
      const { path, lang } = this;
      if (!path || !lang) return;
      if (!opened.has(path)) {
        this.open();
        return;
      }
      void assistsIpc
        .lspChange(path, lang, this.view.state.doc.toString())
        .then((known) => {
          if (known || opened.get(path) !== lang) return;
          opened.delete(path);
          this.open();
        })
        .catch(() => {});
    }
    update(u: ViewUpdate) {
      if (!u.docChanged || !this.path || !this.lang) return;
      if (!opened.has(this.path) && !canOpen(this.lang)) return;
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.sync(), SYNC_MS);
    }
    destroy() {
      // The tab may only be hidden: send pending text, keep the document open.
      if (this.timer && this.path && this.lang && opened.has(this.path)) {
        clearTimeout(this.timer);
        void assistsIpc
          .lspChange(this.path, this.lang, this.view.state.doc.toString())
          .catch(() => {});
      }
      if (this.path) views.get(this.path)?.delete(this.view);
    }
  },
);

function request(view: EditorView, pos: number) {
  const ctx = view.state.facet(fileCtx);
  if (!ctx?.langId || !opened.has(ctx.path)) return null;
  const p = toPosition(view.state, pos);
  return { path: ctx.path, lang: ctx.langId, ...p };
}

const hover = hoverTooltip(
  async (view, pos) => {
    const r = request(view, pos);
    if (!r) return null;
    const text = await assistsIpc.lspHover(r.path, r.lang, r.line, r.character).catch(() => null);
    if (!text) return null;
    return {
      pos,
      above: true,
      create: () => {
        const dom = document.createElement("div");
        dom.className = "cm-lsp-hover";
        // Shown as text: code fences and markdown stay readable without a renderer.
        dom.textContent = text.replace(/^```\w*\n?|```$/gm, "").trim();
        return { dom };
      },
    };
  },
  { hoverTime: 400 },
);

/** Jump to a location (in the project) or say where it is. */
function jump(loc: LspLocation) {
  const rel = relPath(loc.path);
  if (!rel) {
    showToast(`Defined outside the project: ${loc.path}:${loc.range.line + 1}`, "info", 6000);
    return;
  }
  void openFile(rel, { line: loc.range.line + 1, col: loc.range.character + 1 });
}

export async function goToDefinition(
  view: EditorView,
  pos = view.state.selection.main.head,
): Promise<void> {
  const r = request(view, pos);
  if (!r) {
    showToast("No language server for this file.", "info");
    return;
  }
  try {
    const locs = await assistsIpc.lspDefinition(r.path, r.lang, r.line, r.character);
    const first = locs[0];
    if (!first) showToast("No definition found.", "info");
    else jump(first);
  } catch (e) {
    showToast(errorMessage(e), "error");
  }
}

const label = (l: LspLocation) => `${relPath(l.path) ?? l.path}:${l.range.line + 1}`;

export async function findReferences(view: EditorView): Promise<void> {
  const pos = view.state.selection.main.head;
  const r = request(view, pos);
  if (!r) {
    showToast("No language server for this file.", "info");
    return;
  }
  try {
    const locs = await assistsIpc.lspReferences(r.path, r.lang, r.line, r.character);
    if (!locs.length) {
      showToast("No references found.", "info");
      return;
    }
    const at = view.coordsAtPos(pos);
    showMenu(
      at?.left ?? 200,
      (at?.bottom ?? 200) + 4,
      locs.slice(0, 60).map((l) => ({ label: label(l), run: () => jump(l) })),
    );
  } catch (e) {
    showToast(errorMessage(e), "error");
  }
}

export async function stopAllServers(): Promise<void> {
  await stopLspServer();
}

const KIND: Record<number, string> = {
  2: "method",
  3: "function",
  4: "function",
  5: "property",
  6: "variable",
  7: "class",
  8: "interface",
  9: "namespace",
  10: "property",
  13: "enum",
  14: "keyword",
  21: "constant",
  22: "type",
};

/** Completion from the server; asks after a word character or `.`. */
export const lspCompletion: CompletionSource = async (
  ctx: CompletionContext,
): Promise<CompletionResult | null> => {
  const word = ctx.matchBefore(/[\w$]*/);
  const dot = ctx.state.sliceDoc(ctx.pos - 1, ctx.pos) === ".";
  if (!ctx.explicit && !dot && (!word || word.from === word.to)) return null;
  const fc = ctx.state.facet(fileCtx);
  if (!fc?.langId || !opened.has(fc.path)) return null;
  const p = toPosition(ctx.state, ctx.pos);
  const items = await assistsIpc
    .lspCompletion(fc.path, fc.langId, p.line, p.character)
    .catch(() => []);
  if (ctx.aborted || !items.length) return null;
  const from = word?.from ?? ctx.pos;
  return {
    from,
    options: items.map((it) => ({
      label: it.label,
      detail: it.detail ?? undefined,
      type: it.kind ? KIND[it.kind] : undefined,
      boost: it.sort ? -Math.min(99, it.sort.charCodeAt(0) - 48) : 0,
      apply: (view: EditorView, _c: unknown, a: number, b: number) => {
        const range = it.range;
        const start = range ? toOffset(view.state, range.line, range.character) : a;
        const end = range
          ? Math.max(b, toOffset(view.state, range.endLine, range.endCharacter))
          : b;
        view.dispatch({
          changes: { from: Math.min(start, a), to: end, insert: it.insert },
          selection: { anchor: Math.min(start, a) + it.insert.length },
          userEvent: "input.complete",
        });
      },
    })),
    validFor: /^[\w$]*$/,
  };
};

export const lspClient: Extension = [
  client,
  hover,
  EditorView.domEventHandlers({
    mousedown(e, view) {
      if (!(e.metaKey || e.ctrlKey) || e.button !== 0) return false;
      const pos = view.posAtCoords({ x: e.clientX, y: e.clientY });
      if (pos === null) return false;
      e.preventDefault();
      void goToDefinition(view, pos);
      return true;
    },
  }),
  EditorView.baseTheme({
    ".cm-lsp-hover": {
      maxWidth: "560px",
      maxHeight: "280px",
      overflow: "auto",
      whiteSpace: "pre-wrap",
      padding: "6px 10px",
      fontFamily: "var(--font-editor)",
      fontSize: "12px",
      color: "var(--ui-text)",
    },
    ".cm-tooltip-hover": {
      backgroundColor: "var(--ui-bg-panel)",
      border: "1px solid var(--ui-border-strong)",
      borderRadius: "6px",
    },
  }),
];

export type { LspRange };
