/**
 * Keyboard review (features.md §8.4): which hunk is current in each diff tab,
 * moving between hunks and files, and the git.* / diff.* commands.
 */
import { createSignal } from "solid-js";
import { createStore } from "solid-js/store";
import { afterPaint, focusArea, setSidebarTab, setSidebarVisible } from "../app/state";
import { scopeOf } from "../commands/dispatcher";
import type { Command } from "../commands/registry";
import { activeTab, openDiff, openFile } from "../editor/tabs";
import type { FileDiff } from "../ipc";
import { baselineInfo } from "./baselines";
import { baselineKey, setChangesFilter, sinceChanges } from "./filter";
import { hunkTargetLine } from "./hunks";
import {
  busy,
  discardFile,
  discardHunk,
  discards,
  findItem,
  gitStatus,
  type Item,
  items,
  revertFile,
  revertHunk,
  selectedItem,
  setSelectedItem,
  stageFile,
  stageHunk,
  undoDiscard,
} from "./store";

export type DiffLayout = "unified" | "split";

const LAYOUT_KEY = "tergen.diffLayout";
function storedLayout(): DiffLayout {
  try {
    return localStorage.getItem(LAYOUT_KEY) === "split" ? "split" : "unified";
  } catch {
    return "unified";
  }
}
const [diffLayout, setLayout] = createSignal<DiffLayout>(storedLayout());

export { diffLayout };

export function setDiffLayout(l: DiffLayout): void {
  setLayout(l);
  try {
    localStorage.setItem(LAYOUT_KEY, l);
  } catch {
    // Per-viewer convenience only.
  }
}

/** Per diff tab: the loaded diff and the current hunk. */
interface DiffState {
  diff: FileDiff | null;
  hunk: number;
  /** Where to land when the diff loads: first or last hunk. */
  enterAt?: "first" | "last";
}
const [diffStates, setDiffStates] = createStore<Record<string, DiffState>>({});

export { diffStates };

export function setDiffData(tabId: string, diff: FileDiff | null): void {
  const prev = diffStates[tabId];
  const n = diff?.hunks.length ?? 0;
  let hunk = prev?.hunk ?? 0;
  if (prev?.enterAt === "last") hunk = n - 1;
  else if (prev?.enterAt === "first") hunk = 0;
  setDiffStates(tabId, { diff, hunk: Math.max(0, Math.min(hunk, n - 1)), enterAt: undefined });
}

export function setCurrentHunk(tabId: string, hunk: number): void {
  if (diffStates[tabId]) setDiffStates(tabId, "hunk", hunk);
}

export function forgetDiff(tabId: string): void {
  setDiffStates(tabId, undefined as unknown as DiffState);
}

/** The diff tab on screen, with its state. */
export function current(): {
  tabId: string;
  path: string;
  staged: boolean;
  /** Diff since this session baseline instead of against the index. */
  baseline?: string;
  state: DiffState;
} | null {
  const t = activeTab();
  if (!t?.diff) return null;
  const state = diffStates[t.id];
  if (!state) return null;
  return { tabId: t.id, path: t.path, staged: t.diff.staged, baseline: t.diff.baseline, state };
}

const viewGroup = (it: Item) => it.group === "staged";

/** Open an item's diff; `at` chooses the hunk to land on. Focus moves to the diff. */
/**
 * "Review →" (design): Changes filtered to what the session changed since it
 * started, and the first changed file opened.
 */
export function reviewSession(sessionId: string): void {
  setChangesFilter(baselineInfo(sessionId) ? sessionId : "all");
  setSidebarVisible(true);
  setSidebarTab("changes");
  // The filtered list loads asynchronously; open the first file once it's there.
  let tries = 0;
  const openFirst = () => {
    const first = items()[0];
    if (first) openItem(first, "first", false);
    else if (++tries < 10) setTimeout(openFirst, 100);
  };
  afterPaint(openFirst);
}

export function openItem(it: Item, at: "first" | "last" = "first", focus = true): void {
  setSelectedItem({ group: it.group, path: it.change.path });
  const key = it.group === "session" ? (baselineKey() ?? undefined) : undefined;
  if (key && sinceChanges()?.kind === "files") {
    // No git: there are no diffs, only the file (design 3b).
    if (it.change.status !== "D") void openFile(it.change.path, { focus });
    return;
  }
  const id = openDiff(it.change.path, viewGroup(it), key);
  const prev = diffStates[id];
  // Same file and view as before: keep the hunk; else land as asked.
  if (prev?.diff && prev.diff.path === it.change.path && prev.diff.staged === viewGroup(it)) {
    if (at === "last") setDiffStates(id, "hunk", Math.max(0, prev.diff.hunks.length - 1));
    else setDiffStates(id, "hunk", 0);
  } else {
    setDiffStates(id, { diff: null, hunk: 0, enterAt: at });
  }
  if (focus) afterPaint(() => focusArea("diff"));
}

/** Index of the current diff's file in the changes list. */
function currentIndex(): number {
  const c = current();
  if (!c) return -1;
  return items().findIndex(
    (i) =>
      i.change.path === c.path &&
      (i.group === "staged") === c.staged &&
      (i.group === "session") === !!c.baseline,
  );
}

/** Next/previous file in the changes list (wraps off at the ends). */
function openAdjacent(delta: 1 | -1): boolean {
  const list = items();
  if (!list.length) return false;
  const i = currentIndex();
  const next = list[i < 0 ? 0 : i + delta];
  if (!next) return false;
  openItem(next, delta === 1 ? "first" : "last");
  return true;
}

/** `j` / `k`: next or previous hunk, crossing into the next file at the ends. */
export function moveHunk(delta: 1 | -1): void {
  const c = current();
  if (!c) return;
  const n = c.state.diff?.hunks.length ?? 0;
  const next = c.state.hunk + delta;
  if (next >= 0 && next < n) setCurrentHunk(c.tabId, next);
  else openAdjacent(delta);
}

/** After an action empties the current diff, move on to the next file. */
export function advanceAfterEmpty(tabId: string, path: string, staged: boolean, at: number): void {
  const t = activeTab();
  if (t?.id !== tabId) return;
  const list = items();
  // The file may still have changes on the other side of the index.
  const other = findItem(path, staged ? "unstaged" : "staged") ?? findItem(path, "untracked");
  const next = other ?? list[Math.min(at, list.length - 1)];
  if (next) openItem(next, "first");
}

/** Where the current diff's file sits in the list now (for advanceAfterEmpty). */
export function currentListIndex(): number {
  return Math.max(0, currentIndex());
}

// ---------- commands ----------

const scope = () => scopeOf(document.activeElement);
const inChanges = () => scope() === "changes" && !!selectedItem();

function selected(): Item | undefined {
  const s = selectedItem();
  return s ? findItem(s.path, s.group) : undefined;
}

function currentHunkId(): {
  path: string;
  staged: boolean;
  baseline?: string;
  id: string;
  untracked: boolean;
} | null {
  const c = current();
  const h = c?.state.diff?.hunks[c.state.hunk];
  if (!c || !h || !c.state.diff) return null;
  return {
    path: c.path,
    staged: c.staged,
    baseline: c.baseline,
    id: h.id,
    untracked: c.state.diff.untracked,
  };
}

/** File action target: the diff on screen, or the selected changes row. */
function fileTarget(): { path: string; staged: boolean; baseline?: string } | null {
  if (inChanges()) {
    const it = selected();
    if (!it) return null;
    if (it.group === "session") {
      // Without git there is nothing to stage or revert.
      if (sinceChanges()?.kind !== "git") return null;
      return { path: it.change.path, staged: false, baseline: baselineKey() ?? undefined };
    }
    return { path: it.change.path, staged: it.group === "staged" };
  }
  const c = current();
  return c ? { path: c.path, staged: c.staged, baseline: c.baseline } : null;
}

const ready = () => !!gitStatus() && !busy();

export const reviewCommands: Command[] = [
  {
    id: "diff.nextHunk",
    category: "Diff",
    title: "Next Hunk",
    enabled: () => !!current(),
    run: () => moveHunk(1),
  },
  {
    id: "diff.previousHunk",
    category: "Diff",
    title: "Previous Hunk",
    enabled: () => !!current(),
    run: () => moveHunk(-1),
  },
  {
    id: "git.stageHunk",
    category: "Git",
    title: "Stage / Unstage Hunk",
    enabled: () => ready() && !!currentHunkId(),
    run: async () => {
      const h = currentHunkId();
      if (!h) return;
      // Session hunks don't map onto the index: stage the file.
      if (h.untracked || h.baseline) await stageFile(h.path, false);
      else await stageHunk(h.path, h.staged, h.id);
    },
  },
  {
    id: "git.discardHunk",
    category: "Git",
    title: "Discard Hunk",
    enabled: () => ready() && !!currentHunkId(),
    run: async () => {
      const h = currentHunkId();
      if (h?.baseline) await revertHunk(h.baseline, h.path, h.id);
      else if (h) await discardHunk(h.path, h.staged, h.id);
    },
  },
  {
    id: "git.stageFile",
    category: "Git",
    title: "Stage / Unstage File",
    enabled: () => ready() && !!fileTarget(),
    run: async () => {
      const t = fileTarget();
      if (t) await stageFile(t.path, t.staged);
    },
  },
  {
    id: "git.discardFile",
    category: "Git",
    title: "Discard File Changes",
    enabled: () => ready() && !!fileTarget(),
    run: async () => {
      const t = fileTarget();
      if (t?.baseline) await revertFile(t.baseline, t.path);
      else if (t) await discardFile(t.path, t.staged);
    },
  },
  {
    id: "git.undoDiscard",
    category: "Git",
    title: "Undo Last Discard",
    enabled: () => ready() && discards().length > 0,
    run: () => void undoDiscard(),
  },
  {
    id: "diff.openFileAtHunk",
    category: "Diff",
    title: "Open File at Hunk",
    enabled: () => !!current(),
    run: async () => {
      const c = current();
      if (!c) return;
      const h = c.state.diff?.hunks[c.state.hunk];
      const deleted = c.state.diff?.notes.includes("deleted");
      if (deleted) return;
      await openFile(c.path, { line: h ? hunkTargetLine(h) : 1 });
    },
  },
  {
    id: "changes.openSelected",
    category: "Git",
    title: "Open Selected Change",
    hidden: true,
    enabled: inChanges,
    run: () => {
      const it = selected();
      if (it) openItem(it);
    },
  },
  {
    id: "diff.toggleLayout",
    category: "Diff",
    title: "Toggle Unified / Split",
    run: () => setDiffLayout(diffLayout() === "unified" ? "split" : "unified"),
  },
  {
    id: "git.nextChange",
    category: "Git",
    title: "Next Changed File",
    enabled: () => items().length > 0,
    run: () => {
      if (!openAdjacent(1) && !current()) {
        const first = items()[0];
        if (first) openItem(first);
      }
    },
  },
  {
    id: "git.previousChange",
    category: "Git",
    title: "Previous Changed File",
    enabled: () => items().length > 0,
    run: () => void openAdjacent(-1),
  },
  {
    id: "git.openFileChanges",
    category: "Git",
    title: "Show Changes in Current File",
    enabled: () => {
      const t = activeTab();
      return !!t && !t.diff && t.source === "project" && !!findItem(t.path);
    },
    run: () => {
      const t = activeTab();
      if (!t) return;
      const it = findItem(t.path, "unstaged") ?? findItem(t.path);
      if (it) openItem(it);
    },
  },
  {
    id: "git.focusChanges",
    category: "Git",
    title: "Focus Changes List",
    hidden: true,
    run: () => {
      setSidebarVisible(true);
      setSidebarTab("changes");
      afterPaint(() => focusArea("changes"));
    },
  },
];
