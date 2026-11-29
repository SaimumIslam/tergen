/**
 * The open project (features.md §5.1). One project per window. Per-project UI
 * state (tabs, expanded folders) lives in app data, never in the project.
 */
import { createEffect, createRoot, createSignal, on } from "solid-js";
import { setSidebarTab, showToast } from "../app/state";
import {
  closeAllTabs,
  restoreTabs,
  type SavedTabs,
  serializeTabs,
  syncAllTabs,
  syncFiles,
  tabs,
} from "../editor/tabs";
import {
  applyFsChanges,
  clearTree,
  expanded,
  expandedPaths,
  refresh,
  resetTree,
} from "../explorer/tree";
import { clearBaselines } from "../git/baselines";
import { scheduleGitRefresh, setGitProject } from "../git/store";
import {
  EVENTS,
  errorMessage,
  type FsBatch,
  inTauri,
  ipc,
  listen,
  type ProjectInfo,
  type RecentProject,
} from "../ipc";
import { ask } from "../layout/Confirm";
import { settings } from "../settings/store";
import { defaultProfile, loadProfiles } from "../terminal/profiles";
import {
  activate as activateSession,
  activeId,
  closeSession,
  newSession,
  sessions,
} from "../terminal/sessions";

interface SavedSession {
  profile: string;
  name?: string;
  cwd?: string;
  /** Worktree checkout the session ran in (Phase 11). */
  worktree?: string;
}

interface SavedState {
  version: 1;
  explorer: { expanded: string[] };
  editor: SavedTabs;
  /** Terminal tabs at close (design 1d). Processes are never restarted. */
  sessions?: { list: SavedSession[]; active: number; at: number };
}

const [project, setProject] = createSignal<ProjectInfo | null>(null);
const [recents, setRecents] = createSignal<RecentProject[]>([]);
/** True while switching projects, so a second request can't interleave. */
let switching = false;

/** Welcome screen shows the clone form (plan.md Phase 10). */
const [cloneOpen, setCloneOpen] = createSignal(false);

export { cloneOpen, project, recents, setCloneOpen };

// ---------- live file sync (features.md §6) ----------

function onFsBatch(batch: FsBatch) {
  const p = project();
  // A late batch from a project that was closed or switched.
  if (!p || batch.root !== p.root) return;
  if (batch.rescan) {
    void refresh();
    syncAllTabs();
  }
  if (batch.rescan || batch.git || batch.changed.length || batch.removed.length) {
    scheduleGitRefresh();
  }
  if (batch.changed.length || batch.removed.length) {
    void applyFsChanges(
      batch.changed.map((c) => c.path),
      batch.removed,
    );
    syncFiles("project", batch.changed, batch.removed);
  }
}

let following = false;
/** Listen for watcher batches (once per app; batches are filtered by root). */
function followFileChanges() {
  if (following) return;
  following = true;
  void listen<FsBatch>(EVENTS.fsChanged, onFsBatch);
}

export async function loadRecents(): Promise<void> {
  try {
    setRecents(await ipc.recentList());
  } catch (e) {
    console.warn("recent projects unavailable", e);
  }
}

export async function forgetRecent(path: string): Promise<void> {
  await ipc.recentRemove(path).catch(() => {});
  await loadRecents();
}

/** Show the folder picker and open the chosen folder. */
export async function pickAndOpen(): Promise<void> {
  const path = await ipc.pickFolder();
  if (path) await openProject(path);
}

/** New empty project: name a folder, create it, open it. */
export async function createAndOpen(): Promise<void> {
  const near = recents()
    .find((r) => r.exists)
    ?.path.replace(/[\\/][^\\/]+[\\/]?$/, "");
  const path = await ipc.pickNewFolder(near ? `${near}/untitled` : undefined);
  if (!path) return;
  try {
    await ipc.projectCreate(path);
  } catch (e) {
    showToast(`Couldn't create ${path}: ${errorMessage(e)}`, "error", 6000);
    return;
  }
  await openProject(path);
}

export async function openProject(path: string): Promise<boolean> {
  if (switching) return false;
  switching = true;
  try {
    if (project() && !(await closeProject())) return false;
    let info: ProjectInfo;
    try {
      info = await ipc.projectOpen(path);
    } catch (e) {
      showToast(`Couldn't open ${path}: ${errorMessage(e)}`, "error", 6000);
      void loadRecents();
      return false;
    }
    const saved = await ipc.projectStateGet<SavedState>().catch(() => null);
    setProject(info);
    followFileChanges();
    setGitProject(true);
    if (!info.watching)
      showToast(
        "File watching is unavailable, so changes made outside tergen show up when the window is focused.",
        "warn",
        8000,
      );
    setSidebarTab("files");
    await resetTree(saved?.explorer?.expanded ?? []);
    restoreTabs(saved?.editor);
    await loadProfiles();
    const last = saved?.sessions;
    if (settings()["sessions.restore"] === "ask" && last?.list.length) {
      // Worktree sessions come back in their worktree if it's still there.
      const trees = last.list.some((x) => x.worktree)
        ? await ipc
            .worktreeList()
            .then((r) => r.worktrees)
            .catch(() => [])
        : [];
      // Last run's tabs come back waiting for Start; nothing runs on its own.
      const ids = last.list.map((x) => {
        const worktree = trees.find((w) => w.path === x.worktree && !w.missing);
        return newSession({
          cwd: x.worktree && !worktree ? info.root : (x.cwd ?? info.root),
          profile: x.profile,
          customName: x.name,
          restoredAt: last.at,
          worktree,
        });
      });
      const active = ids[last.active] ?? ids[0];
      if (active) activateSession(active);
    } else {
      newSession({ cwd: info.root, profile: defaultProfile().id });
    }
    void loadRecents();
    document.title = `${info.name} — tergen`;
    return true;
  } finally {
    switching = false;
  }
}

/**
 * Close the project: asks about unsaved files and busy terminals first.
 * Resolves false if the user cancelled.
 */
export async function closeProject(): Promise<boolean> {
  if (!project()) return true;
  const busy: string[] = [];
  for (const s of sessions()) {
    if (s.status !== "running" || s.backendId === undefined) continue;
    const program = await ipc.sessionBusy(s.backendId).catch(() => null);
    if (program) busy.push(program);
  }
  if (busy.length) {
    const ok = await ask({
      title: busy.length === 1 ? `Stop ${busy[0]}?` : `Stop ${busy.length} running programs?`,
      body: `Closing the project stops ${busy.join(", ")}. Files already written stay on disk.`,
      buttons: [
        { label: "Cancel", value: false, default: true },
        { label: "Stop and close", value: true, tone: "danger" },
      ],
      cancelValue: false,
    });
    if (!ok) return false;
  }
  await persistNow();
  if (!(await closeAllTabs())) return false;
  for (const s of [...sessions()]) await closeSession(s.id, true, true);
  clearTree();
  setGitProject(false);
  clearBaselines();
  await ipc.projectClose();
  setProject(null);
  document.title = "tergen";
  void loadRecents();
  return true;
}

// ---------- persistence ----------

function snapshot(): SavedState {
  const list = sessions();
  return {
    version: 1,
    explorer: { expanded: expandedPaths() },
    editor: serializeTabs(),
    sessions: {
      list: list.map((s) => ({
        profile: s.profileId,
        name: s.customName,
        cwd: s.startCwd ?? s.cwd,
        worktree: s.worktree?.path,
      })),
      active: Math.max(
        0,
        list.findIndex((s) => s.id === activeId()),
      ),
      at: Date.now(),
    },
  };
}

async function persistNow(): Promise<void> {
  if (!project()) return;
  clearTimeout(timer);
  await ipc.projectStateSet(snapshot()).catch((e) => console.warn("saving project state", e));
}

let timer: ReturnType<typeof setTimeout> | undefined;

// Save shortly after tabs or folders change.
createRoot(() =>
  createEffect(
    on(
      () => [
        expanded(),
        tabs()
          .map((t) => `${t.source}:${t.path}:${t.pinned}`)
          .join("|"),
        serializeTabs().active,
        sessions()
          .map((s) => `${s.profileId}:${s.customName ?? ""}`)
          .join("|"),
        activeId(),
      ],
      () => {
        if (!project() || switching) return;
        clearTimeout(timer);
        timer = setTimeout(() => void persistNow(), 400);
      },
      { defer: true },
    ),
  ),
);

/** On startup: `tergen <folder>` opens that folder. */
export async function openLaunchProject(): Promise<void> {
  const path = await ipc.projectLaunchPath().catch(() => null);
  if (path) await openProject(path);
}

/**
 * Closing the window goes through `closeProject`, so unsaved files and busy
 * terminals are asked about first (features.md §7, §14.3).
 */
export async function installCloseGuard(): Promise<() => void> {
  if (!inTauri) return () => {};
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const win = getCurrentWindow();
  return win.onCloseRequested(async (e) => {
    if (!project()) return;
    e.preventDefault();
    if (await closeProject()) await win.destroy();
  });
}
