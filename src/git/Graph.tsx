/**
 * Source Control "Graph" section: recent commits on HEAD as a single lane,
 * with branch / remote / tag badges (VS Code's SCM graph, first-parent only).
 */
import { createEffect, createSignal, For, type JSX, on, Show } from "solid-js";
import { showToast } from "../app/state";
import { type CommitEntry, errorMessage, ipc } from "../ipc";
import { showMenuAt } from "../layout/Menu";
import { relativeTime } from "../project/format";
import { ahead, behind, fetchRemote, pull, push, refsVersion, running, upstream } from "./actions";
import { badges } from "./graphRefs";
import { gitStatus } from "./store";

const LIMIT = 100;

const icon = (children: () => JSX.Element) => () => (
  <svg class="action-icon" viewBox="0 0 16 16" aria-hidden="true">
    {children()}
  </svg>
);
export const GRAPH_ICONS = {
  fetch: icon(() => <path d="M8 2v8M5 7l3 3 3-3M3 13.5h10" />),
  pull: icon(() => (
    <>
      <path d="M8 1.5v8M5 6.5l3 3 3-3" />
      <circle cx="8" cy="13" r="1.5" />
    </>
  )),
  push: icon(() => (
    <>
      <path d="M8 14.5v-8M5 9.5l3-3 3 3" />
      <circle cx="8" cy="3" r="1.5" />
    </>
  )),
  refresh: icon(() => <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M12.5 1.5v3h-3" />),
};

export function GraphSection() {
  const [open, setOpen] = createSignal(true);
  const [log, setLog] = createSignal<CommitEntry[]>([]);
  const [error, setError] = createSignal<string | null>(null);

  const load = () =>
    void ipc
      .gitLog(LIMIT)
      .then((l) => {
        setLog(l);
        setError(null);
      })
      .catch((e) => setError(errorMessage(e)));

  // Reload when HEAD moves, upstream counts change, or an action ran.
  createEffect(
    on(
      () => [gitStatus()?.branch.oid, gitStatus()?.branch.head, ahead(), behind(), refsVersion()],
      () => {
        if (open()) load();
      },
    ),
  );
  createEffect(on(open, (o) => o && load(), { defer: true }));

  const copy = (c: CommitEntry) =>
    void ipc
      .clipboardWrite(c.hash)
      .then(() => showToast(`Copied ${c.hash}`))
      .catch(() => {});

  return (
    <section class="scm-section scm-graph" classList={{ collapsed: !open() }}>
      <div class="scm-section-head">
        <button
          type="button"
          class="scm-section-toggle"
          aria-expanded={open()}
          onClick={() => setOpen(!open())}
        >
          <span class="tree-chevron dir" classList={{ expanded: open() }} />
          <span>Graph</span>
        </button>
        <span class="view-actions scm-actions">
          <button
            type="button"
            class="mini-button"
            title="Fetch"
            disabled={!!running()}
            onClick={() => void fetchRemote()}
          >
            {GRAPH_ICONS.fetch()}
          </button>
          <button
            type="button"
            class="mini-button"
            title={`Pull${behind() ? ` (${behind()})` : ""}`}
            disabled={!!running() || !upstream()}
            onClick={() => void pull()}
          >
            {GRAPH_ICONS.pull()}
          </button>
          <button
            type="button"
            class="mini-button"
            title={upstream() ? `Push${ahead() ? ` (${ahead()})` : ""}` : "Publish Branch"}
            disabled={!!running()}
            onClick={() => void push()}
          >
            {GRAPH_ICONS.push()}
          </button>
          <button type="button" class="mini-button" title="Refresh" onClick={load}>
            {GRAPH_ICONS.refresh()}
          </button>
        </span>
      </div>
      <Show when={open()}>
        <ul class="scm-graph-list">
          <Show when={error()}>
            <li class="hint scm-graph-empty">{error()}</li>
          </Show>
          <Show when={!error() && !log().length}>
            <li class="hint scm-graph-empty">No commits yet.</li>
          </Show>
          <For each={log()}>
            {(c, i) => (
              <li
                class="graph-row"
                classList={{ head: i() === 0, last: i() === log().length - 1 }}
                title={`${c.hash} · ${c.subject}\n${relativeTime(c.at * 1000)}`}
                onContextMenu={(e) => {
                  e.preventDefault();
                  showMenuAt(e.currentTarget, [
                    { label: "Copy Commit Hash", run: () => copy(c) },
                    {
                      label: "Copy Commit Message",
                      run: () => void ipc.clipboardWrite(c.subject).catch(() => {}),
                    },
                  ]);
                }}
              >
                <span class="graph-lane" aria-hidden="true">
                  <span class="graph-dot" />
                </span>
                <span class="graph-subject">{c.subject}</span>
                <For each={badges(c.refs)}>
                  {(b) => (
                    <span class="graph-badge" data-kind={b.kind}>
                      {b.label}
                      <Show when={b.synced}>
                        <span class="graph-cloud" title="Same as its remote branch">
                          ☁
                        </span>
                      </Show>
                    </span>
                  )}
                </For>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </section>
  );
}
