/**
 * Git review state (features.md §8): status of the open project, the
 * changes-list selection, and every git action. Status refreshes after file
 * events (debounced), after git's own state changes, on window focus, and
 * after every action.
 */
import { createMemo, createRoot, createSignal } from "solid-js";
import { showToast } from "../app/state";
import { onSaved } from "../editor/tabs";
import {
  type Discard,
  errorMessage,
  type GitChange,
  type GitState,
  type GitStatus,
  ipc,
  isIpcError,
} from "../ipc";
import { baselineKey, sinceChanges } from "./filter";

/** "session": changed since the filter's baseline (features.md §8.2). */
export type Group = "staged" | "unstaged" | "untracked" | "session";

/** One row of the changes list. */
export interface Item {
  group: Group;
  change: GitChange;
}

const [gitState, setGitState] = createSignal<GitState | null>(null);
/** Bumped after every status read, so open diffs re-read too. */
const [gitVersion, setGitVersion] = createSignal(0);
const [selectedItem, setSelectedItem] = createSignal<{ group: Group; path: string } | null>(null);
/** A failed undo, shown in the changes panel until dealt with (design 6c). */
const [undoFailure, setUndoFailure] = createSignal<{ entry: Discard; reason: string } | null>(null);
/** A git action is running (buttons disable, keys wait). */
const [busy, setBusy] = createSignal(false);

export { busy, gitState, gitVersion, selectedItem, setSelectedItem, setUndoFailure, undoFailure };

export const gitStatus = (): GitStatus | null => {
  const s = gitState();
  return s?.state === "repo" ? s.status : null;
};

export const discards = (): Discard[] => {
  const s = gitState();
  return s?.state === "repo" ? s.discards : [];
};

/** Changes list order: staged, unstaged, untracked. */
export const items = createRoot(() =>
  createMemo<Item[]>(() => {
    if (baselineKey()) {
      return (sinceChanges()?.changes ?? []).map((change) => ({
        group: "session" as const,
        change,
      }));
    }
    const st = gitStatus();
    if (!st) return [];
    return [
      ...st.staged.map((change) => ({ group: "staged" as const, change })),
      ...st.unstaged.map((change) => ({ group: "unstaged" as const, change })),
      ...st.untracked.map((change) => ({ group: "untracked" as const, change })),
    ];
  }),
);

/** Distinct files with changes (the sidebar tab count). */
export const changedFileCount = createRoot(() =>
  createMemo(() => new Set(items().map((i) => i.change.path)).size),
);

export const totals = createRoot(() =>
  createMemo(() => {
    let added = 0;
    let removed = 0;
    for (const i of items()) {
      added += i.change.added ?? 0;
      removed += i.change.removed ?? 0;
    }
    return { added, removed };
  }),
);

/**
 * Explorer decorations: file → status letter (work tree wins over index), and
 * every folder that contains a change.
 */
export const decorations = createRoot(() =>
  createMemo(() => {
    const files = new Map<string, string>();
    const dirs = new Set<string>();
    const st = gitStatus();
    if (!st) return { files, dirs };
    for (const c of [...st.staged, ...st.unstaged, ...st.untracked]) {
      files.set(c.path, c.status === "?" ? "U" : c.status === "U" ? "!" : c.status);
      const parts = c.path.split("/");
      for (let i = 1; i < parts.length; i++) dirs.add(parts.slice(0, i).join("/"));
    }
    // Untracked shows as "U" (VS Code style) — conflicts as "!".
    return { files, dirs };
  }),
);

export function findItem(path: string, group?: Group): Item | undefined {
  return items().find((i) => i.change.path === path && (!group || i.group === group));
}

// ---------- refresh ----------

let active = false;
let running: Promise<void> | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | undefined;

async function readOnce() {
  try {
    const next = await ipc.gitStatus();
    if (!active) return;
    setGitState(next);
    setGitVersion((v) => v + 1);
    // Keep the selection on a row that still exists.
    const sel = selectedItem();
    if (sel && !findItem(sel.path, sel.group)) {
      const other = findItem(sel.path);
      setSelectedItem(other ? { group: other.group, path: sel.path } : null);
    }
  } catch (e) {
    if (active) setGitState({ state: "error", message: errorMessage(e) });
  }
}

/** Read status now (coalesces with a read already running). */
export function refreshGit(): Promise<void> {
  clearTimeout(timer);
  if (!active) return Promise.resolve();
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      await readOnce();
    } while (again && active);
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Read status soon; bursts of file events collapse into one read. */
export function scheduleGitRefresh(ms = 150): void {
  if (!active) return;
  clearTimeout(timer);
  timer = setTimeout(() => void refreshGit(), ms);
}

/** A project was opened (true) or closed (false). */
export function setGitProject(open: boolean): void {
  active = open;
  clearTimeout(timer);
  setGitState(null);
  setSelectedItem(null);
  setUndoFailure(null);
  if (open) void refreshGit();
}

if (typeof window !== "undefined") {
  window.addEventListener("focus", () => scheduleGitRefresh(0));
}
// The watcher drops tergen's own saves; status still changes.
onSaved(() => scheduleGitRefresh());

// ---------- actions ----------

const name = (path: string) => path.split("/").pop() ?? path;

/** Run a git action; refresh after; report errors. Resolves true on success. */
async function act(fn: () => Promise<unknown>): Promise<boolean> {
  if (busy()) return false;
  setBusy(true);
  try {
    await fn();
    return true;
  } catch (e) {
    if (isIpcError(e) && e.code === "stale") showToast(e.message, "info");
    else showToast(errorMessage(e), "error", 8000);
    return false;
  } finally {
    setBusy(false);
    await refreshGit();
  }
}

export const stageHunk = (path: string, staged: boolean, id: string) =>
  act(() => (staged ? ipc.gitUnstageHunk(path, id) : ipc.gitStageHunk(path, id)));

export const stageFile = (path: string, staged: boolean) =>
  act(() => (staged ? ipc.gitUnstageFile(path) : ipc.gitStageFile(path)));

/** Stage (or unstage) every file in a group. */
export const stageAll = (group: Group) =>
  act(async () => {
    const st = gitStatus();
    if (!st) return;
    if (group === "session") return;
    const list = group === "staged" ? st.staged : group === "unstaged" ? st.unstaged : st.untracked;
    for (const c of list) {
      if (group === "staged") await ipc.gitUnstageFile(c.path);
      else await ipc.gitStageFile(c.path);
    }
  });

function discarded(d: Discard) {
  const where = d.kind === "patch" ? `${d.what} of ${name(d.path)}` : name(d.path);
  const trash = d.kind === "patch" ? "" : " (moved to Trash)";
  showToast(`Discarded ${where}${trash}.`, "info", 6000, {
    label: "Undo",
    run: () => void undoDiscard(),
  });
}

export const discardHunk = (path: string, staged: boolean, id: string) =>
  act(async () => discarded(await ipc.gitDiscardHunk(path, staged, id)));

export const discardFile = (path: string, staged: boolean) =>
  act(async () => discarded(await ipc.gitDiscardFile(path, staged)));

/** Revert one hunk to the session baseline (work tree only); undo with `u`. */
export const revertHunk = (key: string, path: string, id: string) =>
  act(async () => discarded(await ipc.baselineDiscardHunk(key, path, id)));

/** Revert a whole file to its content at the session baseline. */
export const revertFile = (key: string, path: string) =>
  act(async () => discarded(await ipc.baselineDiscardFile(key, path)));

/** `u`: put back the newest discard. */
export const undoDiscard = () =>
  act(async () => {
    const r = await ipc.gitUndoDiscard();
    if (r.outcome === "empty") showToast("Nothing to undo.", "info");
    else if (r.outcome === "restored") {
      setUndoFailure(null);
      const what = r.entry.kind === "patch" ? `${r.entry.what} of ` : "";
      showToast(`Restored ${what}${name(r.entry.path)}.`, "info");
    } else {
      setUndoFailure({ entry: r.entry, reason: r.reason });
    }
  });

/** Give up on a discard that couldn't be undone. */
export async function dropDiscard(id: string): Promise<void> {
  await ipc.gitDiscardDrop(id).catch((e) => showToast(errorMessage(e), "error"));
  setUndoFailure(null);
  await refreshGit();
}

export async function copyDiscardPatch(id: string): Promise<void> {
  try {
    await ipc.clipboardWrite(await ipc.gitDiscardText(id));
    showToast("Patch copied. Apply it with git apply.", "info");
  } catch (e) {
    showToast(errorMessage(e), "error");
  }
}

export async function restoreDiscardCopy(id: string): Promise<string | null> {
  try {
    const path = await ipc.gitDiscardRestoreCopy(id);
    setUndoFailure(null);
    showToast(`Restored as ${path}.`, "info");
    await refreshGit();
    return path;
  } catch (e) {
    showToast(errorMessage(e), "error");
    return null;
  }
}

export const initRepo = (branch: string, gitignore: string[], commit: boolean) =>
  act(async () => {
    await ipc.gitInit(branch, gitignore, commit);
    showToast("Repository initialized.", "info");
  });
