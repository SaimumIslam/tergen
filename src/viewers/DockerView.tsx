import { For, Show } from "solid-js";
import { revealLine, type Tab } from "../editor/tabs";
import type { DockerSummary } from "./dockerfile";

export function DockerView(props: { tab: Tab; docker: DockerSummary }) {
  const go = (line: number) => revealLine(props.tab.id, line);
  const d = () => props.docker;
  return (
    <div class="viewer-scroll dk">
      <Show
        when={d().stages.length}
        fallback={<p class="muted viewer-pad">No FROM instruction yet.</p>}
      >
        <dl class="dk-facts">
          <div>
            <dt>Final base</dt>
            <dd>{d().finalBase || "—"}</dd>
          </div>
          <div>
            <dt>Stages</dt>
            <dd>
              {d()
                .stages.map((s) => s.name)
                .join(" → ")}
            </dd>
          </div>
          <div>
            <dt>Exposes</dt>
            <dd>{d().exposes.join(", ") || "—"}</dd>
          </div>
          <div>
            <dt>Runs</dt>
            <dd>{d().runs || "—"}</dd>
          </div>
          <div>
            <dt>User</dt>
            <dd>{d().user ?? "root"}</dd>
          </div>
        </dl>
        <For each={d().hints}>
          {(hint) => (
            <button type="button" class="viewer-hint warn" onClick={() => go(hint.line)}>
              {hint.text}
            </button>
          )}
        </For>
        <For each={d().stages}>
          {(s, i) => (
            <section class="dk-stage" classList={{ final: i() === d().stages.length - 1 }}>
              <button type="button" class="dk-stage-head" onClick={() => go(s.line)}>
                <span class="dk-stage-no">{i() + 1}</span>
                <span class="dk-stage-name">{s.name}</span>
                <span class="muted">FROM {s.base}</span>
                <Show when={s.platform}>
                  <span class="muted"> · {s.platform}</span>
                </Show>
                <Show when={i() === d().stages.length - 1}>
                  <span class="badge">final</span>
                </Show>
              </button>
              <For each={s.rows}>
                {(r) => (
                  <button
                    type="button"
                    class="dk-row"
                    title={`Line ${r.line}`}
                    onClick={() => go(r.line)}
                  >
                    <span class={`dk-ins ins-${r.ins.toLowerCase()}`}>{r.ins}</span>
                    <span class="dk-arg">{r.arg}</span>
                  </button>
                )}
              </For>
            </section>
          )}
        </For>
      </Show>
    </div>
  );
}
