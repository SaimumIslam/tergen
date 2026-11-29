/**
 * File explorer state (features.md §5.2). Folders load lazily when expanded;
 * nothing is scanned up front.
 */
import { createMemo, createRoot, createSignal } from "solid-js";
import { createStore, produce, reconcile } from "solid-js/store";
import { platform, showToast } from "../app/state";
import { openFile, removePath, renamePath } from "../editor/tabs";
import { type DirEntry, errorMessage, ipc } from "../ipc";
import { settings } from "../settings/store";

interface DirState {
  entries: DirEntry[] | null;
  error?: string;
}

const [dirs, setDirs] = createStore<Record<string, DirState>>({});
const [expanded, setExpanded] = createSignal<ReadonlySet<string>>(new Set());
const [selected, setSelected] = createSignal<string | null>(null);

export type Editing =
  | { mode: "rename"; path: string; kind: DirEntry["kind"] }
  | { mode: "newFile" | "newDir"; parent: string };

const [editing, setEditing] = createSignal<Editing | null>(null);

export { dirs, editing, expanded, selected, setEditing, setSelected };

export const parentOf = (path: string) => {
  const i = path.lastIndexOf("/");
  return i < 0 ? "" : path.slice(0, i);
};
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
const trashName = () => (platform === "windows" ? "Recycle Bin" : "Trash");

export async function loadDir(path: string): Promise<void> {
  try {
    const entries = await ipc.listDir(path);
    setDirs(path, reconcile({ entries }, { key: "path" }));
  } catch (e) {
    setDirs(path, { entries: [], error: errorMessage(e) });
    // A folder that vanished is no longer expanded.
    if (path) collapse(path);
  }
}

export function isExpanded(path: string): boolean {
  return expanded().has(path);
}

export async function expand(path: string): Promise<void> {
  if (!isExpanded(path)) setExpanded((s) => new Set(s).add(path));
  if (!dirs[path]?.entries) await loadDir(path);
}

export function collapse(path: string): void {
  if (!isExpanded(path)) return;
  setExpanded((s) => {
    const next = new Set(s);
    next.delete(path);
    return next;
  });
}

export function toggle(path: string): void {
  if (isExpanded(path)) collapse(path);
  else void expand(path);
}

export function collapseAll(): void {
  setExpanded(new Set([""]));
}

/**
 * Re-list every visible folder and forget cached collapsed ones (manual
 * refresh, lost watcher events, or no watcher).
 */
export async function refresh(): Promise<void> {
  const visible = [...expanded()].filter((p) => dirs[p]?.entries);
  setDirs(
    produce((d) => {
      for (const k of Object.keys(d)) if (!expanded().has(k)) delete d[k];
    }),
  );
  await Promise.all(visible.map(loadDir));
}

/**
 * Follow a file watcher batch (features.md §6): re-list only the loaded
 * folders whose entries changed.
 */
export async function applyFsChanges(changed: string[], removed: string[]): Promise<void> {
  const reload = new Set<string>();
  const touch = (path: string) => {
    // Closest loaded folder above `path`; re-list it if `path` (or the folder
    // leading to it) is new to that listing, or if it is the direct parent.
    let child = path;
    let dir = parentOf(path);
    for (;;) {
      const listing = dirs[dir]?.entries;
      if (listing) {
        if (dir === parentOf(path) || !listing.some((e) => e.path === child)) reload.add(dir);
        return;
      }
      if (dir === "") return;
      child = dir;
      dir = parentOf(dir);
    }
  };
  for (const p of changed) touch(p);
  for (const p of removed) {
    touch(p);
    // Forget cached listings below a removed folder.
    const prefix = `${p}/`;
    if (dirs[p] || Object.keys(dirs).some((k) => k.startsWith(prefix))) {
      setDirs(
        produce((d) => {
          for (const k of Object.keys(d)) if (k === p || k.startsWith(prefix)) delete d[k];
        }),
      );
      setExpanded((s) => {
        const next = new Set([...s].filter((k) => k !== p && !k.startsWith(prefix)));
        return next.size === s.size ? s : next;
      });
    }
    const sel = selected();
    if (sel && (sel === p || sel.startsWith(prefix))) setSelected(null);
  }
  await Promise.all([...reload].map(loadDir));
}

/** Open a project's tree, restoring expanded folders. */
export async function resetTree(expandedPaths: string[] = []): Promise<void> {
  setDirs(reconcile({}));
  setSelected(null);
  setEditing(null);
  setExpanded(new Set(["", ...expandedPaths]));
  await loadDir("");
  await Promise.all(expandedPaths.map(loadDir));
}

export function clearTree(): void {
  setDirs(reconcile({}));
  setExpanded(new Set<string>());
  setSelected(null);
  setEditing(null);
}

export function expandedPaths(): string[] {
  return [...expanded()].filter((p) => p !== "");
}

/** Expand the folders above `path` and select it. */
export async function revealInTree(path: string): Promise<void> {
  const parts = path.split("/");
  for (let i = 1; i < parts.length; i++) await expand(parts.slice(0, i).join("/"));
  setSelected(path);
}

// ---------- visible rows ----------

export type Row =
  | { type: "entry"; entry: DirEntry; depth: number }
  | { type: "new"; mode: "newFile" | "newDir"; parent: string; depth: number };

export const rows = createRoot(() =>
  createMemo<Row[]>(() => {
    const hide = settings()["explorer.ignoredFiles"] === "hide";
    const ed = editing();
    const out: Row[] = [];
    const walk = (dir: string, depth: number) => {
      if (ed && ed.mode !== "rename" && ed.parent === dir) {
        out.push({ type: "new", mode: ed.mode, parent: dir, depth });
      }
      for (const entry of dirs[dir]?.entries ?? []) {
        if (hide && entry.ignored) continue;
        out.push({ type: "entry", entry, depth });
        if (entry.kind === "dir" && expanded().has(entry.path)) walk(entry.path, depth + 1);
      }
    };
    if (expanded().has("")) walk("", 0);
    return out;
  }),
);

export function entryAt(path: string): DirEntry | undefined {
  return dirs[parentOf(path)]?.entries?.find((e) => e.path === path);
}

// ---------- file operations ----------

/** Folder new items go into: the selected folder, or the selected file's folder. */
function targetDir(): string {
  const sel = selected();
  if (!sel) return "";
  return entryAt(sel)?.kind === "dir" ? sel : parentOf(sel);
}

export async function startCreate(mode: "newFile" | "newDir", parent = targetDir()): Promise<void> {
  if (parent) await expand(parent);
  setEditing({ mode, parent });
}

export function startRename(path = selected()): void {
  const entry = path ? entryAt(path) : undefined;
  if (entry) setEditing({ mode: "rename", path: entry.path, kind: entry.kind });
}

function validName(name: string): string | null {
  const n = name.trim();
  if (!n) return "A name is required.";
  if (n.split("/").some((p) => p === "" || p === "." || p === ".."))
    return `"${n}" is not a valid name.`;
  if (platform === "windows" && /[<>:"\\|?*]/.test(n))
    return `"${n}" has characters Windows doesn't allow.`;
  return null;
}

/** Finish the inline name field. Returns false to keep the field open. */
export async function commitEdit(name: string): Promise<boolean> {
  const ed = editing();
  if (!ed) return true;
  const trimmed = name.trim();
  if (ed.mode === "rename" && trimmed === ed.path.split("/").pop()) {
    setEditing(null);
    return true;
  }
  const problem = validName(trimmed);
  if (problem) {
    showToast(problem, "warn");
    return false;
  }
  try {
    if (ed.mode === "rename") {
      const to = join(parentOf(ed.path), trimmed);
      await ipc.rename(ed.path, to);
      renamePath(ed.path, to);
      remapExpanded(ed.path, to);
      setEditing(null);
      await Promise.all([loadDir(parentOf(ed.path)), loadDir(parentOf(to))]);
      setSelected(to);
    } else {
      const path = join(ed.parent, trimmed);
      if (ed.mode === "newFile") await ipc.createFile(path);
      else await ipc.createDir(path);
      setEditing(null);
      // `a/b/c.ts` creates folders too: show the whole chain.
      await loadDir(ed.parent);
      await revealInTree(path);
      if (ed.mode === "newFile") void openFile(path);
    }
    return true;
  } catch (e) {
    showToast(errorMessage(e), "error");
    return false;
  }
}

function remapExpanded(from: string, to: string) {
  const prefix = `${from}/`;
  setExpanded((s) => {
    const next = new Set<string>();
    for (const p of s) {
      next.add(p === from || p.startsWith(prefix) ? to + p.slice(from.length) : p);
    }
    return next;
  });
  setDirs(
    produce((d) => {
      for (const k of Object.keys(d)) if (k === from || k.startsWith(prefix)) delete d[k];
    }),
  );
}

/** Move to the OS trash. Not permanent, so no confirmation. */
export async function trashPath(path = selected()): Promise<void> {
  if (!path) return;
  // Select a neighbour so keyboard users keep their place.
  const list = rows().filter((r): r is Extract<Row, { type: "entry" }> => r.type === "entry");
  const i = list.findIndex((r) => r.entry.path === path);
  const neighbour = list[i + 1]?.entry.path.startsWith(`${path}/`)
    ? list.find((r, j) => j > i && !r.entry.path.startsWith(`${path}/`))
    : list[i + 1];
  try {
    await ipc.trash(path);
  } catch (e) {
    showToast(errorMessage(e), "error", 6000);
    return;
  }
  removePath(path);
  remapExpanded(path, path); // drop cached children
  collapse(path);
  await loadDir(parentOf(path));
  setSelected(neighbour?.entry.path ?? list[i - 1]?.entry.path ?? null);
  showToast(`Moved ${path.split("/").pop()} to the ${trashName()}.`);
}

/** Move a file or folder (Cut + Paste); open tabs and expanded folders follow. */
export async function movePath(from: string, to: string): Promise<void> {
  await ipc.rename(from, to);
  renamePath(from, to);
  remapExpanded(from, to);
  await Promise.all([loadDir(parentOf(from)), loadDir(parentOf(to))]);
  setSelected(to);
}

/** Copy a file or folder (Duplicate, Copy + Paste); selects the copy. */
export async function copyInto(from: string, to: string): Promise<string> {
  const made = await ipc.copyPath(from, to, true);
  await loadDir(parentOf(made));
  setSelected(made);
  return made;
}

/** Folders Expand All opens at most; a huge tree stops there. */
export const EXPAND_ALL_LIMIT = 300;

/**
 * Expand `from` and every folder below it, level by level, skipping ignored
 * folders (node_modules, target, …). Resolves the number of folders opened
 * and whether it stopped at the limit.
 */
export async function expandAll(from = ""): Promise<{ opened: number; truncated: boolean }> {
  let level = [from];
  let opened = 0;
  while (level.length) {
    const room = EXPAND_ALL_LIMIT - opened;
    if (room <= 0) return { opened, truncated: true };
    const batch = level.slice(0, room);
    await Promise.all(batch.map((p) => expand(p)));
    opened += batch.length;
    if (batch.length < level.length) return { opened, truncated: true };
    level = batch.flatMap((p) =>
      (dirs[p]?.entries ?? []).filter((e) => e.kind === "dir" && !e.ignored).map((e) => e.path),
    );
  }
  return { opened, truncated: false };
}
