/** Strip under the terminal (design): status, agent usage, reset chip, Review →. */
import { Show } from "solid-js";
import { agentStatus } from "../agents/store";
import { ResetChip, UsageButton } from "../agents/UsageItem";
import { baselineInfo } from "../git/baselines";
import { reviewSession } from "../git/review";
import { createTilde } from "../project/format";
import { describeExit, formatClock } from "./format";
import { activeSession, type Session, sessionName } from "./sessions";

function status(s: Session, isAgent: boolean, tilde: (p: string) => string): string {
  if (s.status === "exited")
    return s.exit ? `Exited · ${describeExit(s.exit.code, s.exit.signal)}` : "Exited";
  if (s.status === "failed") return "Failed to start";
  if (s.status === "idle") return "Not started";
  if (s.status === "starting") return "Starting…";
  const cmd = s.command ?? s.profile;
  if (isAgent) return s.startedAt ? `${cmd} · since ${formatClock(s.startedAt)}` : cmd;
  if (s.profileId !== "shell") return `${cmd} · running`;
  return s.cwd ? tilde(s.cwd) : "Idle";
}

function dot(s: Session): string {
  if (s.attention) return "attention";
  if (s.status === "running" || s.status === "starting") return "running";
  if (s.status === "exited" && s.exit?.code !== 0) return "bad";
  return "off";
}

export function TerminalFooter() {
  const tilde = createTilde();
  return (
    <Show when={activeSession()}>
      {(s) => {
        const st = () => agentStatus(s().id);
        return (
          <div class="terminal-footer">
            <span class={`footer-dot ${dot(s())}`} aria-hidden="true" />
            <span class="footer-status" title={s().cwd ?? s().startCwd}>
              {status(s(), !!st(), tilde)}
            </span>
            <span class="grow" />
            <Show when={st()?.bound ? st() : undefined}>
              {(a) => (
                <>
                  <UsageButton name={sessionName(s())} status={a()} />
                  <ResetChip status={a()} />
                </>
              )}
            </Show>
            <Show when={st() && baselineInfo(s().id)}>
              <button
                type="button"
                class="footer-btn footer-review"
                title="Review changes"
                onClick={() => reviewSession(s().id)}
              >
                Review →
              </button>
            </Show>
          </div>
        );
      }}
    </Show>
  );
}
