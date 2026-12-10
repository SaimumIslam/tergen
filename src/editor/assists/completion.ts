/**
 * F4 — completion host, and feature 2: path completion (editor-plan.md).
 * Sources: the language's own completions, words in the file, file paths,
 * package names, and (when on) the language server. Tab or Enter accepts,
 * Esc closes.
 */
import {
  acceptCompletion,
  autocompletion,
  type CompletionContext,
  type CompletionResult,
  type CompletionSource,
  completeAnyWord,
  completionKeymap,
  startCompletion,
} from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import { EditorState, type Extension, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { EVENTS, ipc, listen } from "../../ipc";
import { fileCtx, isScript } from "./context";

// ---------- directory cache ----------

type Listing = { name: string; dir: boolean }[];
const dirCache = new Map<string, Promise<Listing>>();
let pkgCache: Promise<string[]> | null = null;
let listening = false;

function watchFs() {
  if (listening) return;
  listening = true;
  void listen<{ changed: { path: string }[]; removed: string[]; rescan: boolean }>(
    EVENTS.fsChanged,
    (e) => {
      if (e.rescan) {
        dirCache.clear();
        pkgCache = null;
        return;
      }
      for (const p of [...e.changed.map((c) => c.path), ...e.removed]) {
        dirCache.delete(parentOf(p));
        if (p === "package.json" || p.endsWith("/package.json")) pkgCache = null;
      }
    },
  );
}

const parentOf = (p: string) => {
  const i = p.lastIndexOf("/");
  return i < 0 ? "" : p.slice(0, i);
};

function listDir(dir: string): Promise<Listing> {
  watchFs();
  let p = dirCache.get(dir);
  if (!p) {
    p = ipc
      .listDir(dir)
      .then((entries) => entries.map((e) => ({ name: e.name, dir: e.kind === "dir" })))
      .catch(() => []);
    dirCache.set(dir, p);
  }
  return p;
}

function packageNames(): Promise<string[]> {
  watchFs();
  pkgCache ??= ipc
    .readText("project", "package.json")
    .then((c) => {
      if (c.kind !== "text") return [];
      const j = JSON.parse(c.content) as Record<string, Record<string, string> | undefined>;
      return [
        ...Object.keys(j.dependencies ?? {}),
        ...Object.keys(j.devDependencies ?? {}),
        ...Object.keys(j.peerDependencies ?? {}),
      ].sort();
    })
    .catch(() => []);
  return pkgCache;
}

// ---------- path resolution ----------

/** Normalise `a/./b/../c` → `a/c`; null if it climbs out of the project. */
export function normalize(path: string): string | null {
  const out: string[] = [];
  for (const part of path.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!out.length) return null;
      out.pop();
    } else out.push(part);
  }
  return out.join("/");
}

/**
 * The project folder to list for `typed` (the string so far), written in
 * the file at `filePath`. `/` means the project root. Null: not a path we
 * complete (bare names, `~/`, URLs).
 */
export function folderFor(
  filePath: string,
  typed: string,
): { dir: string; partial: string } | null {
  let base: string;
  let rest: string;
  if (typed.startsWith("./") || typed.startsWith("../") || typed === "." || typed === "..") {
    base = parentOf(filePath);
    rest = typed;
  } else if (typed.startsWith("/") && !typed.startsWith("//")) {
    base = "";
    rest = typed.slice(1);
  } else return null;
  const slash = rest.lastIndexOf("/");
  const dirPart = slash < 0 ? "" : rest.slice(0, slash);
  const partial = slash < 0 ? rest : rest.slice(slash + 1);
  if (partial === "." || partial === "..") return null;
  const dir = normalize(base ? `${base}/${dirPart}` : dirPart);
  return dir === null ? null : { dir, partial };
}

const HIDDEN_DIRS = new Set(["node_modules", ".git"]);
const SCRIPT_EXT = /\.(?:[mc]?[jt]sx?)$/;

/** What to insert for a file in a JS/TS import: no extension, no /index. */
export function importLabel(name: string): string {
  return name.replace(SCRIPT_EXT, "");
}

/** The string literal around the cursor: its text so far and where it starts. */
function stringBefore(ctx: CompletionContext): { from: number; text: string; node: string } | null {
  const node = syntaxTree(ctx.state).resolveInner(ctx.pos, -1);
  const name = node.name;
  const isString = /String|AttributeValue|ParenthesizedContent/.test(name);
  if (!isString) return null;
  const start = node.from;
  const raw = ctx.state.sliceDoc(start, ctx.pos);
  const quote = /^['"`]/.test(raw) ? 1 : 0;
  return { from: start + quote, text: raw.slice(quote), node: name };
}

/** `import … from "`, `require("`, `src=`, `href=`, `url(` just before `from`. */
function inImportish(state: EditorState, from: number): boolean {
  const before = state.sliceDoc(Math.max(0, from - 40), from);
  return /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*|\bsrc\s*=\s*|\bhref\s*=\s*|\burl\(\s*|@import\s+)['"]?$/.test(
    before,
  );
}

export const pathSource: CompletionSource = async (ctx) => {
  const fc = ctx.state.facet(fileCtx);
  if (fc?.source !== "project") return null;
  const s = stringBefore(ctx);
  if (!s) return null;
  const typed = s.text;
  const script = isScript(fc.langId);
  // Bare package names in imports: `from "re`.
  if (
    script &&
    /^[@\w][\w./@-]*$/.test(typed) &&
    !typed.includes("/") &&
    inImportish(ctx.state, s.from)
  ) {
    const names = await packageNames();
    if (!names.length) return null;
    return {
      from: s.from,
      options: names.map((n) => ({ label: n, type: "module" })),
      validFor: /^[@\w./-]*$/,
    };
  }
  const where = folderFor(fc.path, typed);
  if (!where) return null;
  const list = await listDir(where.dir);
  if (ctx.aborted) return null;
  const dot = where.partial.startsWith(".");
  const options = list
    .filter(
      (e) =>
        (dot || !e.name.startsWith(".")) &&
        // node_modules and .git only once their name is being typed.
        (!HIDDEN_DIRS.has(e.name) ||
          (where.partial.length > 1 && e.name.startsWith(where.partial))),
    )
    .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name))
    .map((e, i) => {
      const label = e.dir
        ? `${e.name}/`
        : script && inImportish(ctx.state, s.from)
          ? importLabel(e.name)
          : e.name;
      return {
        label,
        type: e.dir ? "folder" : "file",
        boost: e.dir ? 1 : 0,
        sortText: String(i).padStart(4, "0"),
        // Picking a folder reopens the list inside it.
        apply: e.dir
          ? (view: EditorView, _c: unknown, from: number, to: number) => {
              view.dispatch({
                changes: { from, to, insert: label },
                selection: { anchor: from + label.length },
                userEvent: "input.complete",
              });
              queueMicrotask(() => startCompletion(view));
            }
          : undefined,
      };
    })
    // `index` resolves from its folder in JS/TS imports.
    .filter((o) => !(script && o.label === "index" && o.type === "file"));
  return {
    from: s.from + typed.length - where.partial.length,
    options,
    validFor: /^[^/'"`]*$/,
  };
};

/** Words from the file, after the language's own suggestions. */
const anyWord: CompletionSource = (
  ctx: CompletionContext,
): CompletionResult | null | Promise<CompletionResult | null> => {
  // Not inside strings or comments: those are prose, not identifiers.
  const name = syntaxTree(ctx.state).resolveInner(ctx.pos, -1).name;
  if (/Comment|String/.test(name)) return null;
  return completeAnyWord(ctx);
};

export interface CompletionOptions {
  words: boolean;
  paths: boolean;
  /** Extra sources (the language server). */
  extra?: CompletionSource[];
}

export function completion(o: CompletionOptions): Extension {
  const data: Record<string, unknown>[] = [];
  if (o.words) data.push({ autocomplete: anyWord });
  if (o.paths) data.push({ autocomplete: pathSource });
  for (const s of o.extra ?? []) data.push({ autocomplete: s });
  return [
    autocompletion({ activateOnTyping: true, icons: false, maxRenderedOptions: 60 }),
    EditorState.languageData.of(() => data),
    Prec.highest(keymap.of([{ key: "Tab", run: acceptCompletion }, ...completionKeymap])),
    EditorView.baseTheme({
      ".cm-tooltip.cm-tooltip-autocomplete": {
        backgroundColor: "var(--ui-bg-panel)",
        border: "1px solid var(--ui-border-strong)",
        borderRadius: "6px",
        fontFamily: "var(--font-editor)",
        fontSize: "var(--editor-font-size)",
      },
      ".cm-tooltip-autocomplete ul li[aria-selected]": {
        backgroundColor: "var(--ui-selection)",
        color: "var(--ui-text-strong)",
      },
      ".cm-completionDetail": { opacity: "0.6", marginLeft: "8px", fontStyle: "normal" },
      ".cm-completionMatchedText": { textDecoration: "none", color: "var(--ui-accent-focus)" },
    }),
  ];
}

export const __testing = { listDir, dirCache };
