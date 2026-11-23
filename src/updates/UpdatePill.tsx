import { For, onCleanup, onMount, Show } from "solid-js";
import {
  download,
  later,
  popoverOpen,
  restart,
  setPopoverOpen,
  showUpdatePill,
  updateInfo,
  updatePhase,
} from "./store";

/** Release notes → short lines ("- Added x" → "Added x"), at most 6. */
function noteLines(notes: string | null | undefined): string[] {
  if (!notes) return [];
  return notes
    .split(/\r?\n/)
    .map((l) => l.replace(/^\s*(?:[-*+•]|\d+\.)\s+/, "").trim())
    .filter((l) => l && !l.startsWith("#"))
    .slice(0, 6);
}

/** Title-bar "Update" pill and its popover (design: update available). */
export function UpdatePill() {
  let root!: HTMLDivElement;
  onMount(() => {
    const close = (e: MouseEvent) => {
      if (popoverOpen() && !root.contains(e.target as Node)) setPopoverOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape" && popoverOpen()) setPopoverOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    onCleanup(() => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc);
    });
  });

  const label = () =>
    ({
      available: "Update",
      downloading: "Downloading…",
      ready: "Restart to update",
      installing: "Installing…",
    })[updatePhase()];

  return (
    <Show when={showUpdatePill()}>
      <div class="update" ref={root}>
        <button
          type="button"
          class="update-pill"
          classList={{ open: popoverOpen() }}
          title={`tergen ${updateInfo()?.available} is available`}
          aria-haspopup="dialog"
          aria-expanded={popoverOpen()}
          onClick={() => setPopoverOpen(!popoverOpen())}
        >
          <span class="update-dot" aria-hidden="true" />
          <span>{label()}</span>
        </button>
        <Show when={popoverOpen()}>
          <div class="update-popover" role="dialog" aria-label="Update available">
            <div class="update-head">
              <span class="update-version">tergen {updateInfo()?.available}</span>
              <span class="muted">you have {updateInfo()?.current}</span>
            </div>
            <Show when={noteLines(updateInfo()?.notes).length}>
              <ul class="update-notes">
                <For each={noteLines(updateInfo()?.notes)}>{(l) => <li>{l}</li>}</For>
              </ul>
            </Show>
            <p class="update-note muted">
              {updatePhase() === "ready"
                ? "Downloaded and verified. Restarting asks about unsaved files and running sessions first."
                : "Downloads in the background. Sessions keep working — restart when you're ready."}
            </p>
            <div class="update-actions">
              <button type="button" class="btn" onClick={later}>
                Later
              </button>
              <Show
                when={updatePhase() === "ready"}
                fallback={
                  <button
                    type="button"
                    class="btn primary"
                    disabled={updatePhase() !== "available"}
                    onClick={() => void download()}
                  >
                    {updatePhase() === "downloading" ? "Downloading…" : "Download"}
                  </button>
                }
              >
                <button type="button" class="btn primary" onClick={() => void restart()}>
                  Restart now
                </button>
              </Show>
            </div>
          </div>
        </Show>
      </div>
    </Show>
  );
}
