import { Show } from "solid-js";
import { registry } from "../app/commands";
import { snapshot } from "../settings/store";

export function StatusBar(props: { version: string }) {
  const err = () => snapshot().error;
  const warnings = () => snapshot().warnings;
  return (
    <footer class="statusbar">
      <div class="status-left">
        <span class="status-item muted">No project</span>
      </div>
      <div class="status-right">
        <Show when={err()}>
          {(e) => (
            <button
              type="button"
              class="status-item warn"
              title={`${e().message}. Using the last valid settings.`}
              onClick={() => registry.execute("settings.open")}
            >
              settings.json not applied · line {e().line}
            </button>
          )}
        </Show>
        <Show when={!err() && warnings().length > 0}>
          <button
            type="button"
            class="status-item warn"
            title={warnings().join("\n")}
            onClick={() => registry.execute("settings.open")}
          >
            {warnings().length} settings warning{warnings().length > 1 ? "s" : ""}
          </button>
        </Show>
        <span class="status-item muted">tergen {props.version}</span>
      </div>
    </footer>
  );
}
