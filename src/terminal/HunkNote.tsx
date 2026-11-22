import { createSignal, For, onMount, Show } from "solid-js";
import { platform } from "../app/state";
import { formatChord } from "../commands/keys";
import { closeNote, noteDraft, submitNote } from "./send";
import { sessionName, sessions } from "./sessions";

/** "To Claude · auth ▾" — hunk reference plus a note (design 4c). */
export function HunkNote() {
  return (
    <Show when={noteDraft()}>
      {(d) => {
        const [target, setTarget] = createSignal(d().targetId);
        let text!: HTMLTextAreaElement;
        onMount(() => text.focus());
        const live = () => sessions().filter((s) => s.status === "running");
        const submit = () => submitNote(text.value, target());
        return (
          <div
            class="overlay center"
            role="presentation"
            onPointerDown={(e) => e.target === e.currentTarget && closeNote()}
          >
            <div
              class="dialog note-composer"
              role="dialog"
              aria-label="Send hunk with note"
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.key === "Escape") {
                  e.preventDefault();
                  closeNote();
                } else if (e.key === "Enter" && (platform === "mac" ? e.metaKey : e.ctrlKey)) {
                  e.preventDefault();
                  submit();
                }
              }}
            >
              <div class="note-head">
                <span class="muted">To</span>
                <select
                  class="note-target"
                  value={target()}
                  onChange={(e) => setTarget(e.currentTarget.value)}
                  aria-label="Send to session"
                >
                  <For each={live()}>{(s) => <option value={s.id}>{sessionName(s)}</option>}</For>
                </select>
              </div>
              <code class="note-ref">{d().ref}</code>
              <textarea
                ref={text}
                class="note-text"
                rows={4}
                placeholder="Add a note for the agent (optional)"
                spellcheck={false}
              />
              <div class="note-foot">
                <span class="hint">
                  <kbd>esc</kbd> cancel
                </span>
                <button type="button" class="btn primary" onClick={submit}>
                  Send{" "}
                  <kbd>
                    {formatChord(platform === "mac" ? "cmd+enter" : "ctrl+enter", platform)}
                  </kbd>
                </button>
              </div>
            </div>
          </div>
        );
      }}
    </Show>
  );
}
