import { For, Show } from "solid-js";
import { dismissToast, toasts } from "../app/state";

export function Toasts() {
  return (
    <div class="toasts" aria-live="polite">
      <For each={toasts()}>
        {(t) => (
          <div class={`toast ${t.tone}`}>
            <span>{t.text}</span>
            <Show when={t.action}>
              {(a) => (
                <button
                  type="button"
                  class="toast-action"
                  onClick={() => {
                    dismissToast(t.id);
                    a().run();
                  }}
                >
                  {a().label}
                </button>
              )}
            </Show>
          </div>
        )}
      </For>
    </div>
  );
}
