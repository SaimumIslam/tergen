/**
 * Worktree sessions (Phase 11): an agent on its own branch in its own
 * checkout. Its changes come back into the project as unstaged changes, so
 * the usual Changes review (hunks, discard, undo) applies to them.
 */
import { createRoot, createSignal } from "solid-js";
import { setSidebarTab, showToast } from "../app/state";
import { refreshGit } from "../git/store";
import { errorMessage, ipc, type Worktree, type WorktreeStatus } from "../ipc";
import { ask } from "../layout/Confirm";
import { closeSession, onSessionClosed, type Session, sessions } from "../terminal/sessions";

const [dialogOpen, setDialogOpen] = createSignal(false);

export { dialogOpen, setDialogOpen };

export const openWorktreeDialog = (): void => {
  setDialogOpen(true);
};

/** Last known status per worktree path. */
const [statuses, setStatuses] = createSignal<Record<string, WorktreeStatus | { error: string }>>(
  {},
);
export const worktreeStatus = (path: string) => statuses()[path];

const inflight = new Set<string>();

export async function refreshWorktree(path: string): Promise<void> {
  if (inflight.has(path)) return;
  inflight.add(path);
  try {
    const st = await ipc.worktreeStatus(path);
    setStatuses((m) => ({ ...m, [path]: st }));
  } catch (e) {
    setStatuses((m) => ({ ...m, [path]: { error: errorMessage(e) } }));
  } finally {
    inflight.delete(path);
  }
}

/** Apply the worktree's changes to the project (unstaged) and show them. */
export async function bringChanges(w: Worktree): Promise<boolean> {
  try {
    const r = await ipc.worktreeBring(w.path);
    await refreshGit();
    setSidebarTab("changes");
    showToast(
      r.threeWay ? r.message : `Brought ${w.branch} into the project: ${r.message}`,
      r.threeWay ? "warn" : "info",
      r.threeWay ? 12000 : 6000,
    );
    void refreshWorktree(w.path);
    return true;
  } catch (e) {
    showToast(`Couldn't bring ${w.branch} over: ${errorMessage(e)}`, "error", 10000);
    return false;
  }
}

/**
 * Remove a worktree after asking. Sessions still running in it are closed
 * first (with the usual "stop the running program?" question).
 */
export async function removeWorktree(w: Worktree): Promise<boolean> {
  let st = worktreeStatus(w.path);
  if (!w.missing) {
    await refreshWorktree(w.path);
    st = worktreeStatus(w.path);
  }
  const s = st && "files" in st ? st : null;
  const details = s
    ? [
        s.uncommitted ? `${s.uncommitted} uncommitted file${s.uncommitted === 1 ? "" : "s"}` : "",
        s.commits ? `${s.commits} commit${s.commits === 1 ? "" : "s"}` : "",
      ].filter(Boolean)
    : [];
  const choice = await ask<"cancel" | "folder" | "all">({
    title: `Remove the worktree ${w.branch}?`,
    body: `${w.missing ? "Its folder is already gone. " : `Its folder ${w.path} is deleted. `}${
      details.length
        ? `It has ${details.join(" and ")} that are lost unless you brought them into the project.`
        : "It has no changes that aren't in the project."
    } Deleting the branch too removes its commits.`,
    buttons: [
      { label: "Cancel", value: "cancel", default: true },
      { label: "Remove folder, keep branch", value: "folder" },
      { label: "Remove folder and branch", value: "all", tone: "danger" },
    ],
    cancelValue: "cancel",
  });
  if (choice === "cancel") return false;
  for (const x of sessions().filter((x) => x.worktree?.path === w.path)) {
    await closeSession(x.id, false, true);
    if (sessions().some((y) => y.id === x.id)) return false; // the user kept it running
  }
  try {
    await ipc.worktreeRemove(w.path, true, choice === "all");
    setStatuses((m) => {
      const { [w.path]: _, ...rest } = m;
      return rest;
    });
    showToast(
      `Removed ${choice === "all" ? `${w.branch} and its folder` : "the worktree folder"}.`,
    );
    return true;
  } catch (e) {
    showToast(`Couldn't remove the worktree: ${errorMessage(e)}`, "error", 8000);
    return false;
  }
}

// Closing a worktree session keeps the checkout; offer to clean it up.
createRoot(() =>
  onSessionClosed((s: Session, quiet: boolean) => {
    const w = s.worktree;
    if (!w || quiet) return;
    if (sessions().some((x) => x.worktree?.path === w.path)) return;
    showToast(`The worktree ${w.branch} stays on disk.`, "info", 8000, {
      label: "Remove…",
      run: () => void removeWorktree(w),
    });
  }),
);
