/**
 * Agent status per terminal session (plan.md Phase 7): polled from the
 * backend, which reads the agent's own transcript files. Sessions without a
 * recognised agent simply have no status.
 */
import { createEffect, createRoot, createSignal, on, onCleanup } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { type AgentStatus, type HistoryEntry, ipc } from "../ipc";
import { project } from "../project/store";
import { type Session, sessionName, sessions } from "../terminal/sessions";

const POLL_MS = 1500;
const HIDDEN_POLL_MS = 6000;

const [statuses, setStatuses] = createStore<Record<string, AgentStatus | undefined>>({});
const [history, setHistory] = createSignal<HistoryEntry[]>([]);
/** Plans the user closed the card for, by plan id. */
const [dismissed, setDismissed] = createSignal<ReadonlySet<string>>(new Set());

export { history };

export const agentStatus = (sessionId: string): AgentStatus | undefined => statuses[sessionId];

/** The plan waiting for approval in a session, unless its card was closed. */
export function pendingPlan(sessionId: string): AgentStatus["plan"] {
  const plan = statuses[sessionId]?.plan;
  return plan && !dismissed().has(plan.id) ? plan : null;
}

export function dismissPlan(id: string): void {
  setDismissed((s) => new Set([...s, id]));
}

let historyQueued = false;
export function refreshHistory(): void {
  if (historyQueued) return;
  historyQueued = true;
  queueMicrotask(() => {
    historyQueued = false;
    ipc
      .agentHistory()
      .then(setHistory)
      .catch(() => {});
  });
}

const versions = new Map<string, number>();
let inFlight = false;

async function pollOnce(): Promise<void> {
  if (inFlight || !project()) return;
  inFlight = true;
  try {
    const live = sessions().filter(
      (s): s is Session & { backendId: number } =>
        s.status === "running" && s.backendId !== undefined,
    );
    const results = await Promise.all(
      live.map((s) =>
        ipc
          .agentPoll(s.backendId, s.id, sessionName(s), s.cwd)
          .then((st) => [s.id, st] as const)
          .catch(() => [s.id, null] as const),
      ),
    );
    let historyChanged = false;
    const next: Record<string, AgentStatus | undefined> = {};
    for (const [id, st] of results) {
      if (!st?.bound) continue;
      next[id] = st;
      const key = `${id}:${st.kind}`;
      if (versions.get(key) !== st.promptsVersion) {
        versions.set(key, st.promptsVersion);
        historyChanged = true;
      }
    }
    setStatuses(reconcile(next));
    if (historyChanged) refreshHistory();
  } finally {
    inFlight = false;
  }
}

createRoot(() => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const loop = () => {
    void pollOnce().finally(() => {
      timer = setTimeout(loop, document.visibilityState === "visible" ? POLL_MS : HIDDEN_POLL_MS);
    });
  };
  timer = setTimeout(loop, POLL_MS);
  onCleanup(() => clearTimeout(timer));

  createEffect(
    on(
      () => project()?.root,
      (root) => {
        clearAgents();
        if (root) refreshHistory();
      },
    ),
  );
});

/** Forget everything (project closed). */
export function clearAgents(): void {
  setStatuses(reconcile({}));
  setHistory([]);
  versions.clear();
}
