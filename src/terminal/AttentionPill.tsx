import { Show } from "solid-js";
import { activate, attentionSessions, sessionName } from "./sessions";

/** "Claude · auth needs input" in the title bar (design 2f). */
export function AttentionPill() {
  const first = () => attentionSessions()[0];
  const more = () => attentionSessions().length - 1;
  return (
    <Show when={first()}>
      {(s) => (
        <button
          type="button"
          class="attention-pill"
          title={`Show ${sessionName(s())}`}
          onClick={() => activate(s().id)}
        >
          <span class="attention-badge" aria-hidden="true" />
          <span class="attention-name">{sessionName(s())}</span>
          <span class="muted">{s().attention?.message}</span>
          <Show when={more() > 0}>
            <span class="attention-more">+{more()}</span>
          </Show>
        </button>
      )}
    </Show>
  );
}
