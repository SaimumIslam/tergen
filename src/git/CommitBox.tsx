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
import {
  agents,
  canCommit,
  cancelDraft,
  commitStaged,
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

export function CommitBox() {
  const agentTip = () => {
    const a = agents()[0];
    return a
      ? `Draft a message from the staged diff with ${a.name} (runs headless, read-only)`
      : "No agent with a headless mode found (Claude Code, Codex, Gemini CLI, OpenCode)";
  };
  return (
    <div class="commit-box" classList={{ empty: stagedCount() === 0 }}>
      <Show
        when={stagedCount() > 0}
        fallback={<p class="hint commit-hint">Stage changes to commit them.</p>}
      >
        <div class="commit-field">
          <textarea
            class="commit-message"
            placeholder="Commit message"
            rows={2}
            spellcheck={true}
            value={message()}
            disabled={!!drafting()}
            onInput={(e) => setMessage(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                e.stopPropagation();
                void commitStaged();
              } else if (e.key === "Escape" && drafting()) {
                cancelDraft();
              }
            }}
            aria-label="Commit message"
          />
          <Show when={drafting()}>
            {(a) => (
              <div class="commit-drafting" aria-live="polite">
                <span class="spinner" aria-hidden="true" />
                {a().name} is drafting…
              </div>
            )}
          </Show>
          <div class="commit-actions">
            <Show
              when={!drafting()}
              fallback={
                <button type="button" class="btn small ghost" onClick={cancelDraft}>
                  Cancel
                </button>
              }
            >
              <span class="split-button">
                <button
                  type="button"
                  class="btn small ghost"
                  disabled={agents().length === 0}
                  title={agentTip()}
                  onClick={() => void draftMessage()}
                >
                  ✦ Draft
                </button>
                <Show when={agents().length > 1}>
                  <button
                    type="button"
                    class="btn small ghost split-caret"
                    aria-label="Draft with another agent"
                    aria-haspopup="menu"
                    onClick={(e) =>
                      showMenuAt(
                        e.currentTarget,
                        agents().map((a, i) => ({
                          label: `Draft with ${a.name}`,
                          hint: i === 0 ? "default" : undefined,
                          run: () => void draftMessage(a),
                        })),
                      )
                    }
                  >
                    ▾
                  </button>
                </Show>
              </span>
            </Show>
            <span class="commit-note">{stagedCount()} staged</span>
            <button
              type="button"
              class="btn small primary"
              disabled={!canCommit()}
              title={`Commit staged changes (${commitKey()})`}
              onClick={() => void commitStaged()}
            >
              {committing() ? "Committing…" : "Commit"}
            </button>
          </div>
        </div>
      </Show>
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
