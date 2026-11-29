/**
 * Remote and commit actions shared by the Source Control view (header and
 * graph buttons, the Commit split button).
 */
import { createSignal } from "solid-js";
import { showToast } from "../app/state";
import { errorMessage, ipc } from "../ipc";
import { ask } from "../layout/Confirm";
import { canCommit, commitStaged, message, stagedCount } from "./commit";
import { gitStatus, refreshGit, stageAll } from "./store";

const [running, setRunning] = createSignal<string | null>(null);

export { running };

/** Bumped after anything that moves refs, so the graph reloads. */
const [refsVersion, setRefsVersion] = createSignal(0);

export { refsVersion };

export const ahead = (): number => gitStatus()?.branch.ahead ?? 0;
export const behind = (): number => gitStatus()?.branch.behind ?? 0;
export const upstream = (): string | null => gitStatus()?.branch.upstream ?? null;
export const branchName = (): string => gitStatus()?.branch.head ?? "";

export async function runGit(
  label: string,
  fn: () => Promise<unknown>,
  done: string,
): Promise<boolean> {
  if (running()) return false;
  setRunning(label);
  try {
    await fn();
    showToast(done);
    return true;
  } catch (e) {
    showToast(errorMessage(e), "error", 8000);
    return false;
  } finally {
    setRunning(null);
    await refreshGit();
    setRefsVersion((v) => v + 1);
  }
}

export const fetchRemote = () => runGit("Fetching", () => ipc.gitFetch(), "Fetched");
export const pull = () => runGit("Pulling", () => ipc.gitSync(false, true, !!upstream()), "Pulled");
export const push = () =>
  upstream()
    ? runGit("Pushing", () => ipc.gitSync(true, false, true), "Pushed")
    : runGit("Publishing", () => ipc.gitSync(false, false, false), `Published ${branchName()}`);
export const sync = () =>
  upstream()
    ? runGit("Syncing", () => ipc.gitSync(ahead() > 0, behind() > 0, true), "Synced")
    : push();
export const stash = () => runGit("Stashing", () => ipc.gitStash(), "Stashed changes");

/** Nothing staged: offer to stage everything first (VS Code "smart commit"). */
async function stageIfNeeded(): Promise<boolean> {
  if (stagedCount() > 0) return true;
  const s = gitStatus();
  if (!s || s.unstaged.length + s.untracked.length === 0) {
    showToast("No changes to commit.", "warn");
    return false;
  }
  const yes = await ask({
    title: "There are no staged changes to commit.",
    body: "Stage all your changes and commit them?",
    buttons: [
      { label: "Cancel", value: false },
      { label: "Stage All & Commit", value: true, tone: "primary", default: true },
    ],
    cancelValue: false,
  });
  if (!yes) return false;
  if (s.unstaged.length) await stageAll("unstaged");
  if (s.untracked.length) await stageAll("untracked");
  return stagedCount() > 0;
}

/** Commit, then optionally push or sync. */
export async function commit(then?: "push" | "sync"): Promise<void> {
  if (!message().trim()) {
    showToast("Write a commit message first.", "warn");
    return;
  }
  if (!(await stageIfNeeded()) || !canCommit()) return;
  const before = gitStatus()?.branch.oid;
  await commitStaged();
  setRefsVersion((v) => v + 1);
  if (gitStatus()?.branch.oid === before) return; // commit failed
  if (then === "push") await push();
  else if (then === "sync") await sync();
}
