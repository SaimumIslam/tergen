/**
 * Plan card (plan.md Phase 7): the plan an agent is waiting to have
 * approved, as a checklist with risky steps flagged. Informational only:
 * approving or rejecting still happens in the agent's own prompt, so the
 * button just focuses the session.
 */
import { createMemo, For, Show } from "solid-js";
import { activate, type Session } from "../terminal/sessions";
import { parsePlan, RISK_LABEL } from "./plan";
import { dismissPlan, pendingPlan } from "./store";

export function PlanCard(props: { session: Session }) {
  const plan = () => pendingPlan(props.session.id);
  return (
    <Show when={plan()} keyed>
      {(p) => {
        const parsed = createMemo(() => parsePlan(p.markdown));
        const risky = () => parsed().steps.filter((s) => s.risks.length > 0).length;
        return (
          <section class="plan-card" aria-label="Plan waiting for approval">
            <header class="plan-head">
              <span class="plan-glyph" aria-hidden="true">
                ✦
              </span>
              <div class="plan-titles">
                <span class="plan-kicker">Plan · {props.session.profile}</span>
                <span class="plan-title">{parsed().title}</span>
              </div>
              <span class="plan-pill">
                <span class="plan-pill-dot" />
                Waiting for approval
              </span>
            </header>
            <div class="plan-body">
              <Show
                when={parsed().steps.length > 0}
                fallback={<p class="plan-summary">{parsed().summary || p.markdown}</p>}
              >
                <ol class="plan-steps">
                  <For each={parsed().steps}>
                    {(s, i) => (
                      <li class="plan-step" style={{ "padding-left": `${8 + s.depth * 18}px` }}>
                        <span class="plan-step-mark" aria-hidden="true" />
                        <div class="plan-step-main">
                          <span class="plan-step-text">{s.text}</span>
                          <Show when={s.files.length > 0 || s.risks.length > 0}>
                            <div class="plan-step-meta">
                              <For each={s.files}>{(f) => <span class="plan-file">{f}</span>}</For>
                              <For each={s.risks}>
                                {(r) => <span class="plan-risk">! {RISK_LABEL[r]}</span>}
                              </For>
                            </div>
                          </Show>
                        </div>
                        <span class="plan-step-no">{i() + 1}</span>
                      </li>
                    )}
                  </For>
                </ol>
              </Show>
            </div>
            <footer class="plan-foot">
              <span class="plan-note">
                {parsed().steps.length} step{parsed().steps.length === 1 ? "" : "s"}
                <Show when={risky() > 0}>
                  {" "}
                  · <span class="plan-risk-count">{risky()} flagged</span>
                </Show>{" "}
                · answer in the terminal
              </span>
              <button type="button" class="plan-btn ghost" onClick={() => dismissPlan(p.id)}>
                Hide
              </button>
              <button
                type="button"
                class="plan-btn reject"
                title="Reject in the agent's prompt"
                onClick={() => activate(props.session.id)}
              >
                Reject
              </button>
              <button
                type="button"
                class="plan-btn soft"
                title="Ask the agent to revise in its prompt"
                onClick={() => activate(props.session.id)}
              >
                Ask to revise
              </button>
              <button
                type="button"
                class="plan-btn primary"
                title="Approve in the agent's prompt (focuses the session)"
                onClick={() => activate(props.session.id)}
              >
                Approve
              </button>
            </footer>
          </section>
        );
      }}
    </Show>
  );
}
