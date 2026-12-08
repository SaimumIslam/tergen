/**
 * Feature 8 — import cost. On open and save, finds bare package imports in
 * a JS/TS file and shows their minified + gzipped size at the end of the
 * line (sizes come from the project's esbuild; see import_cost.rs).
 */
import { syntaxTree } from "@codemirror/language";
import type { EditorState, Extension } from "@codemirror/state";
import { type EditorView, ViewPlugin } from "@codemirror/view";
import { assistsIpc, type ImportCost, type ImportRequest } from "../../ipc/assists";
import { onSaved } from "../tabs";
import { fileCtx } from "./context";
import { type Hint, setHints } from "./inlineHints";

export interface FoundImport extends ImportRequest {
  /** Where the hint goes (end of the statement). */
  pos: number;
}

const bare = (s: string) => !!s && !/^[./~#]/.test(s) && !s.includes(":");

/** One import statement's text → what it pulls in; null to skip. */
export function parseImport(text: string): ImportRequest | null {
  const t = text.replace(/\s+/g, " ").trim();
  if (/^import type\b/.test(t) || /^export type\b/.test(t)) return null;
  const side = /^import ['"]([^'"]+)['"]/.exec(t);
  if (side?.[1])
    return bare(side[1]) ? { specifier: side[1], kind: "sideEffect", names: [] } : null;
  const from = /\bfrom ['"]([^'"]+)['"]/.exec(t);
  const spec = from?.[1];
  if (!spec || !bare(spec)) return null;
  const clause = t.replace(/^(?:import|export)\s+/, "").replace(/\s*\bfrom ['"].*$/, "");
  if (/\*\s+as\s+\w+/.test(clause) || clause === "*")
    return { specifier: spec, kind: "namespace", names: [] };
  const names: string[] = [];
  const braces = /\{([^}]*)\}/.exec(clause);
  if (braces?.[1]) {
    for (const part of braces[1].split(",")) {
      const p = part.trim();
      if (!p || p.startsWith("type ")) continue;
      const name = p.split(/\s+as\s+/)[0]?.trim();
      if (name) names.push(name);
    }
  }
  const def = /^([A-Za-z_$][\w$]*)\s*(?:,|$)/.exec(clause.replace(/^type\s+/, ""));
  if (def?.[1] && !t.startsWith("export")) names.unshift("default");
  if (!names.length) return null;
  if (names.length === 1 && names[0] === "default")
    return { specifier: spec, kind: "default", names: [] };
  return { specifier: spec, kind: "named", names };
}

/** Bare-specifier imports in a script (top-level statements, plus require/import()). */
export function findImports(state: EditorState): FoundImport[] {
  const out: FoundImport[] = [];
  const tree = syntaxTree(state);
  const top = tree.topNode;
  for (let n = top.firstChild; n; n = n.nextSibling) {
    if (
      n.name === "ImportDeclaration" ||
      (n.name === "ExportDeclaration" && /\bfrom\b/.test(state.sliceDoc(n.from, n.to)))
    ) {
      const r = parseImport(state.sliceDoc(n.from, n.to));
      if (r) out.push({ ...r, pos: n.to });
    }
  }
  // require("x") and import("x") anywhere, line by line (cheap, no tree walk).
  const re = /\b(?:require|import)\s*\(\s*(['"])([^'"]+)\1\s*\)/g;
  const text = state.doc.toString();
  if (text.length < 2_000_000) {
    for (const m of text.matchAll(re)) {
      const spec = m[2] ?? "";
      if (!bare(spec)) continue;
      const at = (m.index ?? 0) + m[0].length;
      out.push({ specifier: spec, kind: "namespace", names: [], pos: state.doc.lineAt(at).to });
    }
  }
  return out;
}

const kb = (n: number) => (n < 1024 ? `${n}B` : `${(n / 1024).toFixed(1)}k`);

export function costHint(c: ImportCost, pos: number, thresholds: [number, number]): Hint | null {
  if (!c.size) return null;
  const g = c.size.gzip / 1024;
  const tone = g < thresholds[0] ? "small" : g < thresholds[1] ? "medium" : "large";
  return {
    pos,
    kind: "cost",
    tone,
    text: `${kb(c.size.size)} (gzip ${kb(c.size.gzip)})`,
    detail: `${c.specifier}: ${kb(c.size.size)} minified, ${kb(c.size.gzip)} gzipped`,
  };
}

let missing = false;

export const importCost: Extension = ViewPlugin.fromClass(
  class {
    disposed = false;
    off: () => void;
    constructor(readonly view: EditorView) {
      const path = view.state.facet(fileCtx)?.path;
      this.off = onSaved((p) => p === path && this.run());
      setTimeout(() => this.run(), 600);
    }
    run() {
      const view = this.view;
      const ctx = view.state.facet(fileCtx);
      if (this.disposed || !ctx || missing) return;
      const found = findImports(view.state);
      if (!found.length) {
        view.dispatch({ effects: setHints.of({ source: "cost", hints: [] }) });
        return;
      }
      const path = ctx.path;
      assistsIpc
        .importCost(
          path,
          found.map(({ specifier, kind, names }) => ({ specifier, kind, names })),
        )
        .then((costs) => {
          if (this.disposed || view.state.facet(fileCtx)?.path !== path) return;
          if (!costs) {
            // No esbuild in this project: stop asking.
            missing = true;
            return;
          }
          const th = ctx.settings["importCost.thresholds"];
          const now = findImports(view.state);
          const hints: Hint[] = [];
          costs.forEach((c, i) => {
            // Positions from the fresh parse, in case the text moved.
            const at = now[i]?.specifier === c.specifier ? now[i]?.pos : found[i]?.pos;
            const h =
              at === undefined ? null : costHint(c, Math.min(at, view.state.doc.length), th);
            if (h) hints.push(h);
          });
          view.dispatch({ effects: setHints.of({ source: "cost", hints }) });
        })
        .catch(() => {});
    }
    destroy() {
      this.disposed = true;
      this.off();
    }
  },
);
