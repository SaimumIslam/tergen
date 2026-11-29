/**
 * Session baselines (features.md §8.2): every terminal session records a
 * snapshot of the project when its process starts, so the changes list can
 * show only what changed since then. Snapshots are git trees written with a
 * private index (the real index is never touched), or file lists without git.
 */
import { createEffect, createRoot, on } from "solid-js";
import { createStore } from "solid-js/store";
import { showToast } from "../app/state";
import { type BaselineInfo, errorMessage, ipc, isIpcError } from "../ipc";
import { type Session, sessionName, sessions } from "../terminal/sessions";
import { baselineKey, changesFilter, setChangesFilter, setSinceChanges } from "./filter";
import { gitState, gitVersion } from "./store";

export const HEAD_KEY = "head";

const [infos, setInfos] = createStore<Record<string, BaselineInfo>>({});
/** startedAt each baseline was taken for, so restarts take a new one. */
const takenFor = new Map<string, number>();
/** startedAt a lost baseline was re-taken for, so it is re-taken only once. */
const retakenFor = new Map<string, number>();

export const baselineInfo = (key: string): BaselineInfo | undefined => infos[key];

/** Sessions that have a baseline, oldest first. */
export const baselineSessions = (): Session[] => sessions().filter((s) => infos[s.id]);

export function filterLabel(key = baselineKey()): string {
  if (!key) return "All changes";
  if (key === HEAD_KEY) return "Since last commit";
  const s = sessions().find((x) => x.id === key);
  return s ? `Since ${sessionName(s)} started` : "Since session started";
}

async function take(id: string, startedAt: number) {
  takenFor.set(id, startedAt);
  try {
    const info = await ipc.baselineTake(id, false);
    if (takenFor.get(id) === startedAt) setInfos(id, info);
  } catch (e) {
    // No project, or git failed: the filter just won't offer this session.
    console.warn("baseline failed", errorMessage(e));
  }
}

createRoot((dispose) => {
  // HMR re-runs this module; stop the old copy's effects or they keep firing.
  import.meta.hot?.dispose(dispose);
  // Take a baseline when a session's process starts; drop it when the tab closes.
  createEffect(
    on(
      () => sessions().map((s) => [s.id, s.status, s.startedAt] as const),
      (list) => {
        const live = new Set(list.map(([id]) => id));
        for (const [id, status, startedAt] of list) {
          if (status === "running" && startedAt && takenFor.get(id) !== startedAt) {
            void take(id, startedAt);
          }
        }
        for (const id of [...takenFor.keys()]) {
          if (live.has(id)) continue;
          takenFor.delete(id);
          setInfos(id, undefined as unknown as BaselineInfo);
          void ipc.baselineDrop(id).catch(() => {});
          if (changesFilter() === id) setChangesFilter("all");
        }
      },
    ),
  );

  // Re-read the filtered list whenever git status is re-read (file events,
  // focus, actions) or the filter changes.
  let seq = 0;
  createEffect(
    on(
      [baselineKey, gitVersion, () => (baselineKey() ? infos[baselineKey() as string] : null)],
      ([key]) => {
        const n = ++seq;
        if (!key) {
          setSinceChanges(null);
          return;
        }
        if (key !== HEAD_KEY && !infos[key]) return; // still being taken
        ipc
          .baselineChanges(key)
          .then((c) => n === seq && setSinceChanges(c))
          .catch((e) => {
            if (n !== seq) return;
            setChangesFilter("all");
            if (key !== HEAD_KEY && isIpcError(e) && e.code === "not_found") {
              // The backend lost this baseline (out of sync with `infos`).
              // Forget it here too, or the no-repo effect below re-selects
              // it and this fails again in a loop; then re-take it quietly.
              setInfos(key, undefined as unknown as BaselineInfo);
              const s = sessions().find((x) => x.id === key);
              if (s?.status === "running" && s.startedAt && retakenFor.get(key) !== s.startedAt) {
                retakenFor.set(key, s.startedAt);
                void take(key, s.startedAt);
              }
              return;
            }
            showToast(errorMessage(e), "error");
          });
      },
    ),
  );

  // Without a repository "all changes" means nothing: show the latest
  // session's file list instead (design 3b). "Since last commit" needs git.
  createEffect(() => {
    const st = gitState()?.state;
    if (!st) return;
    if (st !== "repo" && changesFilter() === HEAD_KEY) setChangesFilter("all");
    const list = baselineSessions();
    const last = list[list.length - 1];
    if (st === "notRepo" && changesFilter() === "all" && last) setChangesFilter(last.id);
  });
});

/** Forget every baseline (the project closed); the backend clears its own. */
export function clearBaselines(): void {
  takenFor.clear();
  retakenFor.clear();
  for (const k of Object.keys(infos)) setInfos(k, undefined as unknown as BaselineInfo);
  setChangesFilter("all");
}

/** "Reset baseline to now" (design 3a), with Undo. */
export async function resetBaseline(key: string, hidden: number): Promise<void> {
  try {
    const info = await ipc.baselineTake(key, true);
    setInfos(key, info);
    const files = `${hidden} file${hidden === 1 ? "" : "s"}`;
    showToast(`Baseline reset · ${files} hidden`, "info", 8000, {
      label: "Undo",
      run: () => void undoReset(key),
    });
  } catch (e) {
    showToast(errorMessage(e), "error");
  }
}

async function undoReset(key: string) {
  try {
    setInfos(key, await ipc.baselineUndoReset(key));
  } catch (e) {
    showToast(errorMessage(e), "error");
  }
}
