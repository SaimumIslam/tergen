/**
 * The Todos view (editor-plan.md feature 3). The first scan runs when the
 * view first opens, never at startup; after that, file events rescan only
 * the files that changed.
 */
import { createEffect, createMemo, createRoot, createSignal, on } from "solid-js";
import { items as gitItems } from "../git/store";
import { EVENTS, errorMessage, listen } from "../ipc";
import { assistsIpc, type TodoItem } from "../ipc/assists";
import { project } from "../project/store";

const [items, setItems] = createSignal<TodoItem[]>([]);
const [scanning, setScanning] = createSignal(false);
const [scanned, setScanned] = createSignal(false);
const [truncated, setTruncated] = createSignal(false);
const [error, setError] = createSignal<string | null>(null);
const [filter, setFilter] = createSignal("");
/** Only files with uncommitted changes (what an agent just touched). */
const [changedOnly, setChangedOnly] = createSignal(false);
const [collapsed, setCollapsed] = createSignal<ReadonlySet<string>>(new Set());

export {
  changedOnly,
  collapsed,
  error,
  filter,
  items,
  scanned,
  scanning,
  setChangedOnly,
  setFilter,
  truncated,
};

let unlisten: (() => void) | null = null;
let pending = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;

export async function scanAll(): Promise<void> {
  setScanning(true);
  setError(null);
  try {
    const r = await assistsIpc.todoScan();
    if (r.cancelled) return;
    setItems(r.items);
    setTruncated(r.truncated);
    setScanned(true);
  } catch (e) {
    setError(errorMessage(e));
  } finally {
    setScanning(false);
  }
}

async function scanPaths(paths: string[]) {
  try {
    const r = await assistsIpc.todoScan(paths);
    const set = new Set(paths);
    setItems((prev) =>
      [...prev.filter((i) => !set.has(i.path)), ...r.items].sort(
        (a, b) => a.path.localeCompare(b.path) || a.line - b.line,
      ),
    );
  } catch {
    // The next full scan catches up.
  }
}

/** Start following the project once the view opens. */
export function openTodos(): void {
  if (!scanned() && !scanning()) void scanAll();
  if (unlisten) return;
  void listen<{ changed: { path: string; kind: string }[]; removed: string[]; rescan: boolean }>(
    EVENTS.fsChanged,
    (e) => {
      if (!scanned()) return;
      if (e.rescan) {
        void scanAll();
        return;
      }
      for (const c of e.changed) if (c.kind === "file") pending.add(c.path);
      for (const r of e.removed) {
        setItems((prev) => prev.filter((i) => i.path !== r && !i.path.startsWith(`${r}/`)));
      }
      clearTimeout(timer);
      timer = setTimeout(() => {
        const paths = [...pending];
        pending = new Set();
        if (paths.length > 200) void scanAll();
        else if (paths.length) void scanPaths(paths);
      }, 400);
    },
  ).then((u) => {
    unlisten = u;
  });
}

/** A new project: forget everything; the view rescans when it next shows. */
function resetTodos(): void {
  setItems([]);
  setScanned(false);
  setError(null);
}

createRoot(() => createEffect(on(() => project()?.root, resetTodos, { defer: true })));

export function toggleCollapsed(key: string): void {
  const next = new Set(collapsed());
  if (next.has(key)) next.delete(key);
  else next.add(key);
  setCollapsed(next);
}

export interface TodoGroup {
  tag: string;
  files: { path: string; items: TodoItem[] }[];
  count: number;
}

/** Grouped by tag, then file, after the filter box and "changed only". */
export const groups = createRoot(() =>
  createMemo<TodoGroup[]>(() => {
    const q = filter().trim().toLowerCase();
    const changed = changedOnly() ? new Set(gitItems().map((i) => i.change.path)) : null;
    const byTag = new Map<string, Map<string, TodoItem[]>>();
    for (const it of items()) {
      if (changed && !changed.has(it.path)) continue;
      if (q && !it.text.toLowerCase().includes(q) && !it.path.toLowerCase().includes(q)) continue;
      const files = byTag.get(it.tag) ?? new Map<string, TodoItem[]>();
      byTag.set(it.tag, files);
      const list = files.get(it.path);
      if (list) list.push(it);
      else files.set(it.path, [it]);
    }
    return [...byTag]
      .map(([tag, files]) => ({
        tag,
        files: [...files].map(([path, items]) => ({ path, items })),
        count: [...files.values()].reduce((n, l) => n + l.length, 0),
      }))
      .sort((a, b) => a.tag.localeCompare(b.tag));
  }),
);
