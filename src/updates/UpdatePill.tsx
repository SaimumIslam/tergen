import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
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
      ready: "Restart to Update",
      installing: "Installing…",
    })[updatePhase()];

  // × hides the pill for this run (a pending download stays installed next launch).
  const [closed, setClosed] = createSignal<string | null>(null);
  const visible = () => showUpdatePill() && closed() !== updateInfo()?.available;
  const close = () => {
    setPopoverOpen(false);
    if (updatePhase() === "available") later();
    setClosed(updateInfo()?.available ?? null);
  };

  return (
    <Show when={visible()}>
      <div class="update" ref={root}>
        <div class="update-pill" classList={{ open: popoverOpen() }}>
          <button
            type="button"
            class="update-main"
            title={
              updatePhase() === "ready"
                ? `Restart into tergen ${updateInfo()?.available}`
                : `tergen ${updateInfo()?.available} is available`
            }
            aria-haspopup={updatePhase() === "ready" ? undefined : "dialog"}
            aria-expanded={updatePhase() === "ready" ? undefined : popoverOpen()}
            disabled={updatePhase() === "installing"}
            onClick={() =>
              updatePhase() === "ready" ? void restart() : setPopoverOpen(!popoverOpen())
            }
          >
            <svg class="update-icon" viewBox="0 0 16 16" aria-hidden="true">
              <path
                d="M8 2v8m0 0-3-3m3 3 3-3M3 12.5v.5a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1v-.5"
                fill="none"
                stroke="currentColor"
                stroke-width="1.4"
                stroke-linecap="round"
                stroke-linejoin="round"
              />
            </svg>
            <span>{label()}</span>
          </button>
          <button type="button" class="update-close" title="Dismiss" onClick={close}>
            ×
          </button>
        </div>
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
