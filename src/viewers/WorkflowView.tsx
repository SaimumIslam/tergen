import { createMemo, createSignal, For, Show } from "solid-js";
import { revealLine, type Tab } from "../editor/tabs";
import { sendLines } from "../terminal/send";
import type { Workflow, WorkflowJob } from "./workflow";

export function WorkflowView(props: { tab: Tab; workflow: Workflow }) {
  const [selId, setSelId] = createSignal<string | null>(null);
  const job = createMemo<WorkflowJob | undefined>(
    () => props.workflow.jobs.find((j) => j.id === selId()) ?? props.workflow.jobs[0],
  );
  const go = (line: number) => revealLine(props.tab.id, line);

  return (
    <div class="viewer-scroll wf">
      <header class="wf-head">
        <div class="wf-title">{props.workflow.name || props.tab.path.split("/").pop()}</div>
        <div class="wf-triggers">
          <For each={props.workflow.triggers}>
            {(t) => (
              <button
                type="button"
                class="chip"
                title={`Line ${t.line}`}
                onClick={() => go(t.line)}
              >
                {t.event}
                <Show when={t.detail}>
                  <span class="muted"> · {t.detail}</span>
                </Show>
              </button>
            )}
          </For>
          <Show when={!props.workflow.triggers.length}>
            <span class="muted">No triggers (`on:`)</span>
          </Show>
        </div>
      </header>
      <For each={props.workflow.problems}>{(p) => <div class="viewer-hint warn">{p}</div>}</For>
      <Show
        when={props.workflow.jobs.length}
        fallback={<p class="muted viewer-pad">No jobs in this workflow.</p>}
      >
        <div class="wf-graph">
          <For each={props.workflow.columns}>
            {(col, ci) => (
              <div class="wf-col">
                <Show when={ci() > 0}>
                  <span class="wf-arrow" aria-hidden="true">
                    →
                  </span>
                </Show>
                <div class="wf-jobs">
                  <For each={col}>
                    {(j) => (
                      <button
                        type="button"
                        class="wf-job"
                        classList={{ selected: job()?.id === j.id }}
                        onClick={() => setSelId(j.id)}
                        onDblClick={() => go(j.line)}
                      >
                        <span class="wf-job-name">{j.name}</span>
                        <span class="wf-job-sub">
                          {j.cond
                            ? `if ${j.cond}`
                            : j.matrix
                              ? j.matrix
                              : j.uses
                                ? j.uses
                                : j.runsOn}
                        </span>
                        <Show when={!j.uses}>
                          <span class="wf-job-meta">
                            {j.steps.length} step{j.steps.length === 1 ? "" : "s"}
                          </span>
                        </Show>
                      </button>
                    )}
                  </For>
                </div>
              </div>
            )}
          </For>
        </div>
        <Show when={job()}>
          {(j) => (
            <section class="wf-detail">
              <div class="wf-detail-head">
                <div>
                  <div class="wf-detail-name">{j().name}</div>
                  <div class="muted">
                    {[
                      j().runsOn && `runs on ${j().runsOn}`,
                      j().needs.length && `needs ${j().needs.join(", ")}`,
                      j().matrix && `matrix ${j().matrix}`,
                      j().services.length && `+ ${j().services.join(", ")}`,
                      j().cond && `if ${j().cond}`,
                      j().uses && `uses ${j().uses}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </div>
                </div>
                <span class="viewer-tools-gap" />
                <button type="button" class="btn small" onClick={() => go(j().line)}>
                  Show in source
                </button>
                <button
                  type="button"
                  class="btn small"
                  title="Insert a reference to this job into the agent session"
                  onClick={() => sendLines(props.tab.path, j().line)}
                >
                  Send to agent
                </button>
              </div>
              <ol class="wf-steps">
                <For each={j().steps}>
                  {(s, i) => (
                    <li>
                      <button type="button" class="wf-step" onClick={() => go(s.line)}>
                        <span class="wf-step-no">{i() + 1}</span>
                        <span class={`wf-step-kind ${s.kind}`}>
                          {s.kind === "uses" ? "uses" : s.kind === "run" ? "run" : ""}
                        </span>
                        <span class="wf-step-label">{s.label}</span>
                        <Show when={s.cond}>
                          <span class="muted"> if {s.cond}</span>
                        </Show>
                        <span class="wf-step-line">:{s.line}</span>
                      </button>
                    </li>
                  )}
                </For>
              </ol>
            </section>
          )}
        </Show>
      </Show>
    </div>
  );
}
