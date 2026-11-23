import { createSignal, For, Show } from "solid-js";
import { revealLine, type Tab } from "../editor/tabs";
import { copyText } from "./common";
import { type EnvVar, envExample, isSecretKey } from "./env";

export function EnvView(props: { tab: Tab; vars: EnvVar[] }) {
  // Revealed values are per tab and never saved.
  const [shown, setShown] = createSignal<Record<string, boolean>>({});
  const empty = () => props.vars.filter((v) => !v.value);
  const go = (line: number) => revealLine(props.tab.id, line);

  return (
    <div class="viewer-col">
      <div class="viewer-tools">
        <span class="muted">Secret-looking values are hidden until you reveal them.</span>
        <span class="viewer-tools-gap" />
        <button
          type="button"
          class="btn small"
          disabled={!props.vars.length}
          onClick={() => void copyText(envExample(props.vars), "Copied as .env.example")}
        >
          Copy as .env.example
        </button>
      </div>
      <div class="viewer-scroll env">
        <Show when={empty().length}>
          <div class="viewer-hint warn">
            {empty()
              .map((v) => v.key)
              .join(", ")}{" "}
            {empty().length > 1 ? "are" : "is"} empty.
          </div>
        </Show>
        <Show
          when={props.vars.length}
          fallback={<p class="muted viewer-pad">No variables (KEY=value lines).</p>}
        >
          <div class="env-rows">
            <For each={props.vars}>
              {(v) => {
                const secret = () => isSecretKey(v.key) && !!v.value;
                const visible = () => !secret() || !!shown()[v.key];
                return (
                  <div class="env-row">
                    <button
                      type="button"
                      class="env-key"
                      title={`Line ${v.line}`}
                      onClick={() => go(v.line)}
                    >
                      <span>
                        {v.exported ? <span class="muted">export </span> : null}
                        {v.key}
                      </span>
                      <Show when={v.description}>
                        <span class="env-desc">{v.description}</span>
                      </Show>
                    </button>
                    <span
                      class="env-val"
                      classList={{ "is-empty": !v.value, "is-masked": !visible() }}
                    >
                      {!v.value
                        ? "empty"
                        : visible()
                          ? v.value
                          : "•".repeat(Math.min(18, Math.max(8, v.value.length)))}
                    </span>
                    <span class="env-actions">
                      <Show when={secret()}>
                        <button
                          type="button"
                          class="btn small"
                          onClick={() => setShown((m) => ({ ...m, [v.key]: !m[v.key] }))}
                        >
                          {shown()[v.key] ? "Hide" : "Reveal"}
                        </button>
                      </Show>
                      <button
                        type="button"
                        class="btn small"
                        disabled={!v.value}
                        onClick={() => void copyText(v.value, `Copied ${v.key}`)}
                      >
                        Copy
                      </button>
                    </span>
                  </div>
                );
              }}
            </For>
          </div>
        </Show>
      </div>
    </div>
  );
}
