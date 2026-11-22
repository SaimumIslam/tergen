/**
 * Status bar: context meter, cost and session time of the active agent
 * session (plan.md Phase 7). Cost is the agent's own figure when it reports
 * one, else estimated from token counts at list prices ("≈").
 */
import { createSignal, onCleanup, Show } from "solid-js";
import { formatDuration } from "../terminal/format";
import { activate, activeSession } from "../terminal/sessions";
import { contextPercent, formatCost, formatTokens, shortModel } from "./format";
import { agentStatus } from "./store";

const [now, setNow] = createSignal(Date.now());

export function UsageItem() {
  const timer = setInterval(() => setNow(Date.now()), 15_000);
  onCleanup(() => clearInterval(timer));

  const data = () => {
    const s = activeSession();
    const st = s ? agentStatus(s.id) : undefined;
    return s && st ? { s, st } : undefined;
  };

  return (
    <Show when={data()}>
      {(d) => {
        const st = () => d().st;
        const pct = () => contextPercent(st().contextTokens, st().contextWindow);
        const cost = () => {
          const c = st().costUsd;
          if (c === null) return null;
          return `${st().costEstimated ? "≈" : ""}${formatCost(c)}`;
        };
        const elapsed = () => {
          const at = d().s.startedAt;
          return at ? formatDuration(Math.max(0, now() - at)).replace(/ \d+s$/, "") : null;
        };
        const tone = () => {
          const p = pct() ?? 0;
          return p >= 85 ? "high" : p >= 60 ? "mid" : "low";
        };
        const tip = () => {
          const t = st();
          const u = t.usage;
          const lines = [
            `${t.agent}${t.model ? ` · ${t.model}` : ""}`,
            t.contextTokens !== null
              ? `Context: ${formatTokens(t.contextTokens)}${t.contextWindow ? ` of ${formatTokens(t.contextWindow)}` : ""}`
              : "Context: not reported yet",
            `Input ${formatTokens(u.input)} · Output ${formatTokens(u.output)}`,
            `Cache read ${formatTokens(u.cacheRead)} · Cache write ${formatTokens(u.cacheWrite)}`,
          ];
          if (t.costUsd !== null) {
            lines.push(
              t.costEstimated
                ? `Cost ≈ ${formatCost(t.costUsd)}, estimated at API list prices${t.costPartial ? " (some models unpriced)" : ""}. Subscription plans aren't billed per token.`
                : `Cost ${formatCost(t.costUsd)} (reported by the agent)`,
            );
          } else lines.push("Cost: no price known for this model");
          lines.push(`${t.promptCount} prompt${t.promptCount === 1 ? "" : "s"} this session`);
          return lines.join("\n");
        };
        return (
          <button
            type="button"
            class="status-item agent-usage"
            title={tip()}
            onClick={() => activate(d().s.id)}
          >
            <span class="muted">{shortModel(st().model) || st().agent}</span>
            <Show when={pct() !== null}>
              <span class="ctx-meter" data-tone={tone()} aria-hidden="true">
                <span style={{ width: `${pct()}%` }} />
              </span>
              <span class="mono">{pct()}%</span>
            </Show>
            <Show when={cost()}>
              <span class="sep">·</span>
              <span class="mono">{cost()}</span>
            </Show>
            <Show when={elapsed()}>
              <span class="sep">·</span>
              <span class="mono muted">{elapsed()}</span>
            </Show>
          </button>
        );
      }}
    </Show>
  );
}
