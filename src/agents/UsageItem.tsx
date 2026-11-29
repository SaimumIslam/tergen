/**
 * Terminal footer: context meter and cost of an agent session, with the
 * design's usage popover (context window, tokens, plan limit), and the
 * plan-window reset chip. Cost is the agent's own figure when it reports one,
 * else estimated from token counts at list prices ("≈").
 */
import { createSignal, onCleanup, Show } from "solid-js";
import type { AgentStatus } from "../ipc";
import { createPopover } from "../layout/popover";
import {
  contextNote,
  contextPercent,
  formatCost,
  formatLeft,
  formatResetAt,
  formatTokens,
  limitName,
  shortModel,
} from "./format";

const [now, setNow] = createSignal(Date.now());
let ticking = 0;
let timer: ReturnType<typeof setInterval> | undefined;
/** One shared 15 s clock while any footer is mounted. */
function useClock() {
  if (ticking++ === 0) timer = setInterval(() => setNow(Date.now()), 15_000);
  onCleanup(() => {
    if (--ticking === 0) clearInterval(timer);
  });
}

const tone = (p: number) => (p >= 80 ? "high" : p >= 60 ? "mid" : "low");

function costText(st: AgentStatus): string | null {
  if (st.costUsd === null) return null;
  return `${st.costEstimated ? "≈" : ""}${formatCost(st.costUsd)}`;
}

export function UsageButton(props: { name: string; status: AgentStatus }) {
  const pop = createPopover();
  const st = () => props.status;
  const pct = () => contextPercent(st().contextTokens, st().contextWindow);
  const cost = () => costText(st());
  const costTip = () => {
    const t = st();
    if (t.costUsd === null) return "No price known for this model";
    return t.costEstimated
      ? `Estimated at API list prices${t.costPartial ? " (some models unpriced)" : ""}. Subscription plans aren't billed per token.`
      : "Reported by the agent";
  };
  const limit = () => st().limit;

  return (
    <div class="usage" ref={pop.ref}>
      <button
        type="button"
        class="footer-btn usage-btn"
        classList={{ open: pop.open() }}
        title="Agent usage"
        aria-haspopup="dialog"
        aria-expanded={pop.open()}
        onClick={pop.toggle}
      >
        <Show when={pct() !== null} fallback={<span>{shortModel(st().model) || st().agent}</span>}>
          <span class="ctx-meter" data-tone={tone(pct() ?? 0)} aria-hidden="true">
            <span style={{ width: `${pct()}%` }} />
          </span>
          <span class="mono">{pct()}%</span>
        </Show>
        <Show when={cost()}>
          <span class="sep">·</span>
          <span class="mono">{cost()}</span>
        </Show>
      </button>
      <Show when={pop.open()}>
        <div class="usage-popover" role="dialog" aria-label="Agent usage">
          <div class="usage-head">
            <span class="usage-name">{props.name}</span>
            <span class="mono muted">{shortModel(st().model) || st().agent}</span>
          </div>
          <div class="usage-block">
            <div class="usage-row">
              <span>Context window</span>
              <span class="mono strong">
                <Show when={st().contextTokens !== null} fallback="not reported yet">
                  {formatTokens(st().contextTokens ?? 0)}
                  <Show when={st().contextWindow}>{(w) => ` / ${formatTokens(w())}`}</Show>
                </Show>
              </span>
            </div>
            <Show when={pct() !== null}>
              <span class="usage-bar" data-tone={tone(pct() ?? 0)}>
                <span class="usage-fill" style={{ width: `${pct()}%` }} />
              </span>
              <span class="usage-note">{contextNote(pct() ?? 0)}</span>
            </Show>
          </div>
          <div class="usage-tokens">
            <div>
              <span class="usage-note">Input</span>
              <span class="mono">{formatTokens(st().usage.input)}</span>
            </div>
            <div>
              <span class="usage-note">Output</span>
              <span class="mono">{formatTokens(st().usage.output)}</span>
            </div>
            <div>
              <span class="usage-note">Cached</span>
              <span class="mono">{formatTokens(st().usage.cacheRead + st().usage.cacheWrite)}</span>
            </div>
          </div>
          <div class="usage-sep" />
          <Show
            when={limit()}
            fallback={
              <div class="usage-row usage-note">
                <span>
                  {st().promptCount} prompt{st().promptCount === 1 ? "" : "s"}
                </span>
                <span title={costTip()}>Session cost {cost() ?? "—"}</span>
              </div>
            }
          >
            {(l) => (
              <div class="usage-block">
                <div class="usage-row">
                  <span>{limitName(l().plan, l().windowMinutes)}</span>
                  <span class="mono strong">{Math.round(l().usedPercent)}%</span>
                </div>
                <span class="usage-bar plan">
                  <span
                    class="usage-fill"
                    style={{ width: `${Math.min(100, l().usedPercent)}%` }}
                  />
                </span>
                <div class="usage-row usage-note">
                  <span>
                    {l().resetsAt ? `Resets ${formatResetAt((l().resetsAt ?? 0) * 1000)}` : ""}
                  </span>
                  <span title={costTip()}>Session cost {cost() ?? "—"}</span>
                </div>
              </div>
            )}
          </Show>
        </div>
      </Show>
    </div>
  );
}

/** Pie of the plan window used and time to its reset (design: reset chip). */
export function ResetChip(props: { status: AgentStatus }) {
  useClock();
  const info = () => {
    const l = props.status.limit;
    if (!l?.resetsAt) return null;
    const at = l.resetsAt * 1000;
    const left = at - now();
    if (left <= 0) return null;
    const span = (l.windowMinutes ?? 0) * 60_000;
    const used = span ? Math.min(1, Math.max(0, 1 - left / span)) : 0;
    return { at, left, deg: Math.round(used * 360), soon: left < 15 * 60_000, l };
  };
  return (
    <Show when={info()}>
      {(i) => (
        <span
          class="reset-chip"
          classList={{ soon: i().soon }}
          title={`Next usage window in ${formatLeft(i().left)} · ${limitName(i().l.plan, i().l.windowMinutes)} · starts ${formatResetAt(i().at)}`}
        >
          <span class="reset-pie" style={{ "--deg": `${i().deg}deg` }} />
          <span class="mono">{formatLeft(i().left)}</span>
        </span>
      )}
    </Show>
  );
}
