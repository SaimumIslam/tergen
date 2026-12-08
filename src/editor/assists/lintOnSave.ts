/**
 * Feature 5 — project linters on open and save (eslint, biome, ruff, clippy), when
 * the project already has them. Results go to the lint layer as source
 * "lint". They live in the tab's editor state, so switching tabs keeps them.
 */
import type { Extension } from "@codemirror/state";
import { type EditorView, ViewPlugin } from "@codemirror/view";
import { assistsIpc, type LintResult } from "../../ipc/assists";
import { onSaved, tabs } from "../tabs";
import { fileCtx } from "./context";
import { type Diagnostic, lineColRange, publishDiagnostics } from "./diagnostics";

/** A linter that failed to run is reported once per session, not per save. */
const failed = new Set<string>();
/** Tabs linted since they opened (the first view of a tab lints it once). */
const linted = new Set<string>();

function toDiagnostics(view: EditorView, r: LintResult): Diagnostic[] {
  return r.diagnostics.map((d) => {
    const { from, to } = lineColRange(view.state, d.line, d.col, d.endLine, d.endCol);
    return {
      from,
      to,
      severity: d.severity,
      message: d.message,
      source: d.code ? `${r.tool} ${d.code}` : r.tool,
    };
  });
}

const plugin = ViewPlugin.fromClass(
  class {
    disposed = false;
    off: () => void;
    constructor(readonly view: EditorView) {
      const ctx = view.state.facet(fileCtx);
      const path = ctx?.path;
      const show = (r: LintResult | undefined) => {
        if (this.disposed || !path || view.state.facet(fileCtx)?.path !== path) return;
        view.dispatch(publishDiagnostics(view.state, "lint", r ? toDiagnostics(view, r) : []));
      };
      const run = () => {
        if (!path) return;
        assistsIpc
          .lintFile(path)
          .then((r) => {
            // Typed while linting: positions no longer match; the next save fixes it.
            if (tabs().find((t) => t.id === ctx?.tabId)?.dirty) return;
            show(r ?? undefined);
          })
          .catch((e) => {
            const key = `${path.split(".").pop()}`;
            if (!failed.has(key)) {
              failed.add(key);
              console.warn("linter failed", e);
            }
          });
      };
      this.off = onSaved((p) => p === path && run());
      if (ctx && !linted.has(ctx.tabId)) {
        linted.add(ctx.tabId);
        setTimeout(() => !this.disposed && run(), 400);
      }
    }
    destroy() {
      this.disposed = true;
      this.off();
    }
  },
);

export const lintOnSave: Extension = plugin;
