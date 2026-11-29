/**
 * Project search in the Files tab (plan.md Phase 10, design "Find in
 * project"): file-name hits from the Quick Open list plus text matches from
 * the backend (ripgrep's libraries, no index). Runs as you type, debounced;
 * a newer query cancels the one in flight.
 */
import { createSignal } from "solid-js";
import { afterPaint, setSidebarTab, setSidebarVisible, showToast } from "../app/state";
import { openFile, tabs } from "../editor/tabs";
import {
  EVENTS,
  errorMessage,
  type FileHits,
  type FileMatch,
  type FsBatch,
  ipc,
  listen,
} from "../ipc";
import { ask } from "../layout/Confirm";

export interface SearchOptions {
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
}

const [query, setQueryRaw] = createSignal("");
const [options, setOptions] = createSignal<SearchOptions>({
  caseSensitive: false,
  wholeWord: false,
  regex: false,
});
const [scope, setScopeRaw] = createSignal<string | null>(null);
const [nameHits, setNameHits] = createSignal<FileMatch[]>([]);
const [fileHits, setFileHits] = createSignal<FileHits[]>([]);
const [summary, setSummary] = createSignal({ matches: 0, truncated: false });
const [busy, setBusy] = createSignal(false);
const [error, setError] = createSignal<string | null>(null);
/** Files whose matches are folded. */
const [collapsed, setCollapsed] = createSignal<Set<string>>(new Set());
/** Index into `flatRows()` moved with ↑/↓ in the search box. */
const [cursor, setCursor] = createSignal(0);
/** Replace row and "…" (include / exclude) row shown. */
const [replaceOpen, setReplaceOpen] = createSignal(false);
const [detailsOpen, setDetailsOpen] = createSignal(false);
const [replacement, setReplacement] = createSignal("");
const [preserveCase, setPreserveCase] = createSignal(false);
const [include, setIncludeRaw] = createSignal("");
const [exclude, setExcludeRaw] = createSignal("");

export {
  busy,
  collapsed,
  cursor,
  detailsOpen,
  error,
  exclude,
  fileHits,
  include,
  nameHits,
  options,
  preserveCase,
  query,
  replacement,
  replaceOpen,
  scope,
  setCursor,
  setDetailsOpen,
  setPreserveCase,
  setReplacement,
  setReplaceOpen,
  summary,
};

export function setInclude(v: string): void {
  setIncludeRaw(v);
  if (query()) schedule();
}

export function setExclude(v: string): void {
  setExcludeRaw(v);
  if (query()) schedule();
}

/** Re-run the current search (view title "Refresh"). */
export function refreshSearch(): void {
  if (query()) schedule(0);
}

/** "Clear Search Results": empty the box, keep options and globs. */
export function clearSearch(): void {
  setQueryRaw("");
  clear();
}

export function collapseAllResults(): void {
  const all = fileHits().map((f) => f.path);
  const c = collapsed();
  // Second click expands again (VS Code toggles between the two).
  setCollapsed(all.every((p) => c.has(p)) ? new Set<string>() : new Set(all));
}

const textQuery = () => ({
  text: query(),
  ...options(),
  scope: scope(),
  include: include(),
  exclude: exclude(),
});

export const searching = (): boolean => query().length > 0;

const NAME_LIMIT = 8;
const DEBOUNCE_MS = 150;
let timer: ReturnType<typeof setTimeout> | undefined;
let seq = 0;

let inputEl: HTMLInputElement | undefined;
export const setSearchInput = (el: HTMLInputElement) => {
  inputEl = el;
};

function schedule(delay = DEBOUNCE_MS) {
  clearTimeout(timer);
  timer = setTimeout(() => void run(), delay);
}

export function setQuery(q: string): void {
  setQueryRaw(q);
  setCursor(0);
  if (q) schedule();
  else clear();
}

export function toggleOption(key: keyof SearchOptions): void {
  setOptions((o) => ({ ...o, [key]: !o[key] }));
  if (query()) schedule(0);
}

export function setScope(path: string | null): void {
  setScopeRaw(path || null);
  if (query()) schedule(0);
}

function clear() {
  clearTimeout(timer);
  seq++;
  void ipc.searchCancel();
  setNameHits([]);
  setFileHits([]);
  setSummary({ matches: 0, truncated: false });
  setError(null);
  setBusy(false);
}

/** Esc in the search box: back to the tree. */
export function closeSearch(): void {
  setQueryRaw("");
  setScopeRaw(null);
  clear();
}

/** Name hits inside the scope folder only. */
const inScope = (path: string) => {
  const s = scope();
  return !s || path.startsWith(`${s}/`);
};

async function run() {
  const text = query();
  if (!text) return;
  const id = ++seq;
  setBusy(true);
  const names = ipc
    .quickOpenSearch(text, NAME_LIMIT * 4)
    .then((r) => r.matches.filter((m) => inScope(m.path)).slice(0, NAME_LIMIT))
    .catch(() => [] as FileMatch[]);
  try {
    const r = await ipc.searchText(textQuery());
    if (id !== seq || r.cancelled) return;
    setFileHits(r.files);
    setSummary({ matches: r.matches, truncated: r.truncated });
    setError(null);
  } catch (e) {
    if (id !== seq) return;
    setFileHits([]);
    setSummary({ matches: 0, truncated: false });
    setError(errorMessage(e));
  }
  const n = await names;
  if (id !== seq) return;
  // Name hits only make sense for plain text.
  setNameHits(options().regex ? [] : n);
  setBusy(false);
}

export function toggleCollapsed(path: string): void {
  setCollapsed((c) => {
    const next = new Set(c);
    if (next.has(path)) next.delete(path);
    else next.add(path);
    return next;
  });
}

/** Every row that can be opened, in display order (for ↑/↓ and Enter). */
export type FlatRow =
  | { kind: "name"; path: string }
  | { kind: "file"; path: string }
  | { kind: "line"; path: string; line: number; col: number; length: number };

export function flatRows(): FlatRow[] {
  const out: FlatRow[] = nameHits().map((m) => ({ kind: "name", path: m.path }));
  const folded = collapsed();
  for (const f of fileHits()) {
    out.push({ kind: "file", path: f.path });
    if (folded.has(f.path)) continue;
    for (const l of f.lines) {
      const [s, e] = l.ranges[0] ?? [0, 0];
      out.push({ kind: "line", path: f.path, line: l.line, col: l.col, length: e - s });
    }
  }
  return out;
}

export function openRow(row: FlatRow, focus = true): void {
  if (row.kind === "file") toggleCollapsed(row.path);
  else if (row.kind === "name") void openFile(row.path, { focus });
  else void openFile(row.path, { line: row.line, col: row.col, length: row.length, focus });
}

export function moveCursor(delta: number): void {
  const n = flatRows().length;
  if (!n) return;
  setCursor((c) => Math.max(0, Math.min(n - 1, c + delta)));
  afterPaint(() =>
    document.querySelector(".search-results .selected")?.scrollIntoView({ block: "nearest" }),
  );
}

/** ⇧⌘F, or "Find in Folder…" from the explorer. */
export function openSearch(folder?: string | null): void {
  setSidebarVisible(true);
  setSidebarTab("search");
  if (folder !== undefined) setScope(folder);
  // Seed with the editor selection, like most editors.
  const sel = window.getSelection()?.toString() ?? "";
  if (sel && !sel.includes("\n") && sel.length < 200 && !query()) setQuery(sel);
  afterPaint(() => {
    inputEl?.focus();
    inputEl?.select();
  });
}

// Files changed on disk: refresh visible results (agents edit while you look).
let following = false;
export function followChanges(): void {
  if (following) return;
  following = true;
  void listen<FsBatch>(EVENTS.fsChanged, (b) => {
    if (query() && (b.rescan || b.changed.length || b.removed.length)) schedule(500);
  });
}

// ---------- replace ----------

/** Files with unsaved edits in a tab: replacing on disk would conflict. */
const dirtyPaths = () =>
  new Set(
    tabs()
      .filter((t) => t.dirty && t.source === "project")
      .map((t) => t.path),
  );

async function doReplace(paths: string[], line?: number): Promise<void> {
  const dirty = dirtyPaths();
  const blocked = paths.filter((p) => dirty.has(p));
  const todo = paths.filter((p) => !dirty.has(p));
  if (!todo.length) {
    showToast("Save or revert the open file first: it has unsaved changes.", "error");
    return;
  }
  try {
    const r = await ipc.searchReplace({
      query: textQuery(),
      replacement: replacement(),
      preserveCase: preserveCase(),
      paths: todo,
      line: line ?? null,
    });
    const skipped = blocked.length + r.skipped.length;
    showToast(
      `Replaced ${r.replaced} ${r.replaced === 1 ? "occurrence" : "occurrences"} in ${r.files} ${
        r.files === 1 ? "file" : "files"
      }${skipped ? ` · ${skipped} skipped (unsaved or binary)` : ""}.`,
      skipped ? "warn" : "info",
    );
  } catch (e) {
    showToast(errorMessage(e), "error");
  }
  schedule(0);
}

export function replaceLine(path: string, line: number): Promise<void> {
  return doReplace([path], line);
}

export function replaceFile(path: string): Promise<void> {
  return doReplace([path]);
}

/** ⌥⌘Enter / the Replace All button: asks first, there is no undo. */
export async function replaceAll(): Promise<void> {
  const files = fileHits();
  if (!query() || !files.length) return;
  const n = summary().matches;
  const ok = await ask({
    title: `Replace ${n} ${n === 1 ? "occurrence" : "occurrences"} across ${files.length} ${
      files.length === 1 ? "file" : "files"
    }?`,
    body: `With “${replacement()}”. Files are written on disk; use git to undo.${
      summary().truncated ? " Results were cut off: only the files listed are changed." : ""
    }`,
    buttons: [
      { label: "Cancel", value: false },
      { label: "Replace", value: true, tone: "danger", default: true },
    ],
    cancelValue: false,
  });
  if (ok) await doReplace(files.map((f) => f.path));
}
