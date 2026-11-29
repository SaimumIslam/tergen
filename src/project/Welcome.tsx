import { For, onMount, Show } from "solid-js";
import { keymap } from "../app/commands";
import { platform } from "../app/state";
import { formatChord } from "../commands/keys";
import type { RecentProject } from "../ipc";
import { showSettings } from "../settings/screen";
import { loadProfiles, profiles } from "../terminal/profiles";
import { CloneForm } from "./CloneForm";
import { createTilde, relativeTime, tone } from "./format";
import {
  cloneOpen,
  createAndOpen,
  forgetRecent,
  loadRecents,
  openProject,
  pickAndOpen,
  recents,
  setCloneOpen,
} from "./store";

const key = (command: string) => formatChord(keymap().chordFor(command) ?? "", platform);

const icons = {
  folder: (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" />
    </svg>
  ),
  clone: (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3 12.5h3.5L10 4h3" />
      <path d="M6.5 12.5 9 7" />
    </svg>
  ),
  plus: (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 4v8M4 8h8" />
    </svg>
  ),
};

/** Shown when no project is open (design 1a). */
export function Welcome() {
  const tilde = createTilde();
  const agents = () => profiles().filter((p) => p.kind === "agent");
  const recentKeys = () => (platform === "mac" ? "⌘1–4" : "Ctrl+Shift+1–4");
  let openButton!: HTMLButtonElement;
  onMount(() => {
    void loadRecents();
    void loadProfiles();
    openButton.focus();
  });

  const subtitle = (r: RecentProject) => {
    const where = tilde(r.path);
    if (!r.exists) return where;
    if (!r.git) return `${where} · not a git repo`;
    return r.branch ? `${where} · ${r.branch}` : where;
  };

  return (
    <div class="welcome">
      <div class="welcome-inner">
        <div class="welcome-main">
          <header class="welcome-head">
            <h1>Tergen</h1>
            <p>Run coding agents next to your code. Open a folder to start.</p>
          </header>

          <div class="welcome-actions">
            <button
              ref={openButton}
              type="button"
              class="welcome-action primary"
              onClick={() => void pickAndOpen()}
            >
              <span class="welcome-action-icon">{icons.folder}</span>
              <span class="welcome-action-label">Open folder…</span>
              <span class="welcome-action-key">{key("project.open")}</span>
            </button>
            <button
              type="button"
              class="welcome-action"
              aria-expanded={cloneOpen()}
              onClick={() => setCloneOpen(!cloneOpen())}
            >
              <span class="welcome-action-icon">{icons.clone}</span>
              <span class="welcome-action-label">Clone repository…</span>
              <span class="welcome-action-key">{key("project.clone")}</span>
            </button>
            <button type="button" class="welcome-action" onClick={() => void createAndOpen()}>
              <span class="welcome-action-icon">{icons.plus}</span>
              <span class="welcome-action-label">New empty project…</span>
              <span class="welcome-action-key">{key("project.new")}</span>
            </button>
          </div>

          <Show when={cloneOpen()}>
            <CloneForm />
          </Show>

          <section class="welcome-agents">
            <h2>Agents on PATH</h2>
            <ul>
              <For each={agents()}>
                {(a) => (
                  <li classList={{ missing: !a.available }}>
                    <span class="agent-dot" />
                    <span class="agent-name">{a.name}</span>
                    <Show
                      when={a.available && a.resolved}
                      fallback={
                        <span class="agent-where">
                          not found ·{" "}
                          <button
                            type="button"
                            class="link"
                            onClick={() => showSettings("profiles")}
                          >
                            set path
                          </button>
                        </span>
                      }
                    >
                      {(path) => (
                        <span class="agent-where mono" title={path()}>
                          {tilde(path())}
                        </span>
                      )}
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          </section>
        </div>

        <section class="welcome-recent">
          <header>
            <h2>Recent</h2>
            <Show when={recents().length}>
              <span class="welcome-recent-keys">{recentKeys()}</span>
            </Show>
          </header>
          <Show
            when={recents().length}
            fallback={<p class="welcome-empty">Folders you open show up here.</p>}
          >
            <ul class="recent-list">
              <For each={recents()}>
                {(r) => (
                  <li class="recent-row" classList={{ missing: !r.exists }}>
                    <button
                      type="button"
                      class="recent-open"
                      disabled={!r.exists}
                      onClick={() => void openProject(r.path)}
                      title={r.path}
                    >
                      <span class={`recent-tile tone-${tone(r.name)}`}>
                        {r.name.charAt(0).toUpperCase()}
                      </span>
                      <span class="recent-text">
                        <span class="recent-name">{r.name}</span>
                        <span class="recent-path">{subtitle(r)}</span>
                      </span>
                    </button>
                    <Show
                      when={r.exists}
                      fallback={
                        <span class="recent-meta">
                          <span class="recent-missing">Folder missing</span>
                          <button
                            type="button"
                            class="recent-remove"
                            onClick={() => void forgetRecent(r.path)}
                          >
                            Remove
                          </button>
                        </span>
                      }
                    >
                      <Show
                        when={r.sessions > 0}
                        fallback={<span class="recent-meta">{relativeTime(r.openedAt)}</span>}
                      >
                        <span class="recent-meta">
                          <span class="recent-sessions">
                            {r.sessions} {r.sessions === 1 ? "session" : "sessions"} to restore
                          </span>
                        </span>
                      </Show>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          </Show>
          <p class="welcome-drop">or drop a folder anywhere in this window</p>
        </section>
      </div>
    </div>
  );
}
