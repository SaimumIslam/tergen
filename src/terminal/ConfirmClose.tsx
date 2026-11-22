import { onMount, Show } from "solid-js";
import { closeSession, confirmClose, sessionName, sessions, setConfirmClose } from "./sessions";

/** "Stop “Claude · auth”?" — shown only when a session is busy (design 2c). */
export function ConfirmClose() {
  return (
    <Show when={confirmClose()}>
      {(c) => {
        const nameOf = () => {
          const s = sessions().find((x) => x.id === c().id);
          return s ? sessionName(s) : "";
        };
        let cancel!: HTMLButtonElement;
        onMount(() => cancel.focus());
        const dismiss = () => setConfirmClose(null);
        return (
          <div
            class="overlay center"
            role="presentation"
            onPointerDown={(e) => e.target === e.currentTarget && dismiss()}
          >
            <div
              class="dialog"
              role="alertdialog"
              aria-labelledby="confirm-title"
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  dismiss();
                }
              }}
            >
              <h3 id="confirm-title">Stop “{nameOf()}”?</h3>
              <p>
                It’s running <code>{c().program}</code>. Closing the session stops it. Files it
                already wrote stay on disk.
              </p>
              <div class="dialog-actions">
                <button ref={cancel} type="button" class="btn" onClick={dismiss}>
                  Cancel
                </button>
                <button
                  type="button"
                  class="btn danger"
                  onClick={() => void closeSession(c().id, true)}
                >
                  Stop and close
                </button>
              </div>
            </div>
          </div>
        );
      }}
    </Show>
  );
}
