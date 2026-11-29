/**
 * Status bar summary (design): "Since <session> started · N files +A −D",
 * for the active session or the latest one with a baseline.
 */
import { createEffect, createRoot, createSignal, on, onCleanup } from "solid-js";
import { ipc } from "../ipc";
import { activeSession, type Session, sessionName } from "../terminal/sessions";
import { baselineInfo, baselineSessions } from "./baselines";
import { gitVersion } from "./store";

export interface SessionSummary {
  session: Session;
  name: string;
  files: number;
  added: number;
  removed: number;
}

const [summary, setSummary] = createSignal<SessionSummary | null>(null);

export { summary as sessionSummary };

function target(): Session | undefined {
  const a = activeSession();
  if (a && baselineInfo(a.id)) return a;
  const list = baselineSessions();
  return list[list.length - 1];
}

createRoot((dispose) => {
  import.meta.hot?.dispose(dispose);
  let seq = 0;
  createEffect(
    on(
      [() => target()?.id, gitVersion, () => (target() ? baselineInfo(target()?.id ?? "") : null)],
      () => {
        const s = target();
        const n = ++seq;
        if (!s) {
          setSummary(null);
          return;
        }
        const t = setTimeout(() => {
          ipc
            .baselineChanges(s.id)
            .then((c) => {
              if (n !== seq) return;
              let added = 0;
              let removed = 0;
              for (const ch of c.changes) {
                added += ch.added ?? 0;
                removed += ch.removed ?? 0;
              }
              setSummary({
                session: s,
                name: sessionName(s),
                files: c.changes.length,
                added,
                removed,
              });
            })
            .catch(() => n === seq && setSummary(null));
        }, 250);
        onCleanup(() => clearTimeout(t));
      },
    ),
  );
});
