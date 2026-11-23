import { createResource, For, onMount, Show } from "solid-js";
import { keymap } from "../app/commands";
import { platform } from "../app/state";
import { formatChord } from "../commands/keys";
import { inTauri } from "../ipc";
import { CloneForm } from "./CloneForm";
import {
  cloneOpen,
  forgetRecent,
  loadRecents,
  openProject,
  pickAndOpen,
  recents,
  setCloneOpen,
} from "./store";

const key = (command: string) => formatChord(keymap().chordFor(command) ?? "", platform);

async function homeDir(): Promise<string> {
  if (!inTauri) return "";
  const { homeDir } = await import("@tauri-apps/api/path");
  return homeDir().catch(() => "");
}

function relativeTime(ms: number): string {
  const day = 86_400_000;
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  if (ms >= start.getTime()) return "today";
  if (ms >= start.getTime() - day) return "yesterday";
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Shown when no project is open (design 1a). */
export function Welcome() {
  const [home] = createResource(homeDir);
  const tilde = (p: string) => {
    const h = home()?.replace(/[\\/]$/, "");
    return h && p.startsWith(h) ? `~${p.slice(h.length)}` : p;
  };
  let openButton!: HTMLButtonElement;
  onMount(() => {
    void loadRecents();
    openButton.focus();
  });

  return (
    <div class="welcome">
      <div class="welcome-inner">
        <header class="welcome-head">
          <h1>tergen</h1>
          <p>Run coding agents next to your code. Open a folder to start.</p>
        </header>

        <div class="welcome-actions">
          <button
            ref={openButton}
            type="button"
            class="welcome-action primary"
            onClick={() => void pickAndOpen()}
          >
            <span>Open folder…</span>
            <kbd>{key("project.open")}</kbd>
          </button>
          <button
            type="button"
            class="welcome-action"
            aria-expanded={cloneOpen()}
            onClick={() => setCloneOpen(!cloneOpen())}
          >
            <span>Clone repository…</span>
          </button>
        </div>

        <Show when={cloneOpen()}>
          <CloneForm />
        </Show>

        <section class="welcome-section">
          <h2>Recent</h2>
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
                      <span class="recent-name">{r.name}</span>
                      <span class="recent-path">{tilde(r.path)}</span>
                    </button>
                    <Show
                      when={r.exists}
                      fallback={
                        <span class="recent-meta">
                          folder missing ·{" "}
                          <button
                            type="button"
                            class="link"
                            onClick={() => void forgetRecent(r.path)}
                          >
                            remove
                          </button>
                        </span>
                      }
                    >
                      <span class="recent-meta">{relativeTime(r.openedAt)}</span>
                    </Show>
                  </li>
                )}
              </For>
            </ul>
          </Show>
        </section>
        <p class="welcome-drop">or drop a folder anywhere in this window</p>
      </div>
    </div>
  );
}
