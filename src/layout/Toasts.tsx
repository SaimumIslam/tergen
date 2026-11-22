import { For } from "solid-js";
import { toasts } from "../app/state";

export function Toasts() {
  return (
    <div class="toasts" aria-live="polite">
      <For each={toasts()}>{(t) => <div class={`toast ${t.tone}`}>{t.text}</div>}</For>
    </div>
  );
}
