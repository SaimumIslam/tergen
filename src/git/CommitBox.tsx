/**
 * Commit box under the changes list (plan.md Phase 8): message, ✦ Draft
 * (agent CLI, headless), Commit (⌘↵). Hook failures show their output.
 */
import { Show } from "solid-js";
import { keymap } from "../app/commands";
import { platform, showToast } from "../app/state";
import { formatChord } from "../commands/keys";
import { ipc } from "../ipc";
import { showMenuAt } from "../layout/Menu";
import { branchName, commit, running } from "./actions";
import {
  agents,
  cancelDraft,
  committing,
  drafting,
  draftMessage,
  failure,
  failureTitle,
  message,
  setFailure,
  setMessage,
  stagedCount,
} from "./commit";

const commitKey = () =>
  formatChord(keymap().chordFor("git.commitStaged", "changes") ?? "", platform);

/** Grow the message box with its text, up to ten lines. */
function grow(el: HTMLTextAreaElement) {
  el.style.height = "auto";
  el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
}

export const SPARKLE = () => (
  <svg class="action-icon" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M6.5 2.5 7.6 5.9 11 7 7.6 8.1 6.5 11.5 5.4 8.1 2 7l3.4-1.1zM12 10l.6 1.6 1.4.4-1.4.5L12 14l-.6-1.5-1.4-.5 1.4-.4z" />
  </svg>
);

export function CommitBox() {
  const agentTip = () => {
    const a = agents()[0];
    return a
      ? `Draft a message from the staged diff with ${a.name} (runs headless, read-only)`
      : "No agent with a headless mode found (Claude Code, Codex, Gemini CLI, OpenCode)";
  };
  const placeholder = () =>
    `Message (${commitKey()} to commit${branchName() ? ` on "${branchName()}"` : ""})`;
  const more = (el: HTMLElement) =>
    showMenuAt(el, [
      { label: "Commit", run: () => void commit() },
      { label: "Commit & Push", run: () => void commit("push") },
      { label: "Commit & Sync", run: () => void commit("sync") },
      { separator: true },
      ...agents().map((a, i) => ({
        label: `Draft Message with ${a.name}`,
        hint: i === 0 ? "default" : undefined,
        run: () => void draftMessage(a),
      })),
    ]);
  return (
    <div class="commit-box">
      <div class="commit-field">
        <textarea
          class="commit-message"
          placeholder={placeholder()}
          rows={1}
          spellcheck={true}
          value={message()}
          disabled={!!drafting()}
          onInput={(e) => {
            setMessage(e.currentTarget.value);
            grow(e.currentTarget);
          }}
          ref={(el) => queueMicrotask(() => grow(el))}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              e.stopPropagation();
              void commit();
            } else if (e.key === "Escape" && drafting()) {
              cancelDraft();
            }
          }}
          aria-label="Commit message"
        />
        <Show
          when={!drafting()}
          fallback={
            <button
              type="button"
              class="mini-button commit-sparkle"
              title="Cancel draft"
              onClick={cancelDraft}
            >
              <span class="spinner" aria-hidden="true" />
            </button>
          }
        >
          <button
            type="button"
            class="mini-button commit-sparkle"
            disabled={agents().length === 0}
            title={agentTip()}
            onClick={() => void draftMessage()}
          >
            {SPARKLE()}
          </button>
        </Show>
      </div>
      <Show when={drafting()}>
        {(a) => (
          <div class="commit-drafting" aria-live="polite">
            {a().name} is drafting…
          </div>
        )}
      </Show>
      <div class="commit-split">
        <button
          type="button"
          class="commit-main"
          disabled={committing() || !!running() || !!drafting()}
          title={`Commit${stagedCount() ? " staged changes" : ""} (${commitKey()})`}
          onClick={() => void commit()}
        >
          <svg class="action-icon" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2.5 8.5 6 12l7.5-8" />
          </svg>
          {committing() ? "Committing…" : running() ? `${running()}…` : "Commit"}
        </button>
        <button
          type="button"
          class="commit-more"
          aria-label="More commit actions"
          aria-haspopup="menu"
          onClick={(e) => more(e.currentTarget)}
        >
          <span class="tree-chevron dir expanded" />
        </button>
      </div>
      <Show when={failure()}>
        {(f) => (
          <div class="commit-failure" role="alert">
            <div class="commit-failure-head">
              <strong>{failureTitle(f())}</strong>
              <span class="commit-failure-actions">
                <button
                  type="button"
                  class="link-button"
                  onClick={() =>
                    void ipc
                      .clipboardWrite(f().output)
                      .then(() => showToast("Copied"))
                      .catch(() => {})
                  }
                >
                  Copy
                </button>
                <button type="button" class="link-button" onClick={() => setFailure(null)}>
                  Dismiss
                </button>
              </span>
            </div>
            <pre class="commit-output">{f().output || "(no output)"}</pre>
            <p class="hint">Your message is kept. Fix the problem and commit again.</p>
          </div>
        )}
      </Show>
    </div>
  );
}
