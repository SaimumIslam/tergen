/**
 * Background servers (design: status bar): non-agent sessions whose process
 * tree listens on a TCP port. Polled from the OS every few seconds.
 */
import { createEffect, createRoot, createSignal, onCleanup } from "solid-js";
import { agentStatus } from "../agents/store";
import { inTauri, ipc } from "../ipc";
import { project } from "../project/store";
import { type Session, sessions } from "./sessions";

export interface Server {
  session: Session;
  ports: number[];
  program: string | null;
}

const POLL_MS = 4000;
const [found, setFound] = createSignal<{ id: string; ports: number[]; program: string | null }[]>(
  [],
);

/** Live servers, in tab order. */
export function servers(): Server[] {
  const byId = new Map(found().map((f) => [f.id, f]));
  return sessions()
    .filter((s) => s.status === "running" && byId.has(s.id))
    .map((s) => {
      const f = byId.get(s.id);
      return { session: s, ports: f?.ports ?? [], program: f?.program ?? null };
    });
}

async function poll() {
  const list = sessions().filter(
    (s) => s.status === "running" && s.backendId !== undefined && !agentStatus(s.id),
  );
  if (!list.length) {
    setFound([]);
    return;
  }
  const byBackend = new Map(list.map((s) => [s.backendId as number, s.id]));
  try {
    const res = await ipc.sessionPorts([...byBackend.keys()]);
    setFound(
      res.flatMap((r) => {
        const id = byBackend.get(r.id);
        return id ? [{ id, ports: r.ports, program: r.program }] : [];
      }),
    );
  } catch {
    setFound([]);
  }
}

createRoot(() => {
  createEffect(() => {
    if (!inTauri || !project()) {
      setFound([]);
      return;
    }
    void poll();
    const t = setInterval(() => void poll(), POLL_MS);
    onCleanup(() => clearInterval(t));
  });
});
