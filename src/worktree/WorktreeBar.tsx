/** Strip above a worktree session's terminal: branch, what changed, actions. */
import { createEffect, createSignal, on, onCleanup } from "solid-js";
import { platform, showToast } from "../app/state";
import { revealLabel } from "../editor/format";
import { errorMessage, ipc, type Worktree } from "../ipc";
import { bringChanges, refreshWorktree, removeWorktree, worktreeStatus } from "./store";

const POLL_MS = 8000;

export function WorktreeBar(props: { worktree: Worktree; visible: boolean }) {
  const w = () => props.worktree;
  const [bringing, setBringing] = createSignal(false);
  const st = () => worktreeStatus(w().path);

  // Poll while on screen; git work happens off the UI thread.
  createEffect(
    on(
      () => props.visible,
      (visible) => {
        if (!visible) return;
        void refreshWorktree(w().path);
        const t = setInterval(() => {
          if (!document.hidden) void refreshWorktree(w().path);
        }, POLL_MS);
        onCleanup(() => clearInterval(t));
      },
    ),
  );

  const summary = () => {
    const s = st();
    if (!s) return "…";
    if ("error" in s) return s.error;
    if (!s.files.length) return "no changes yet";
    const parts = [`${s.files.length} file${s.files.length === 1 ? "" : "s"} changed`];
    if (s.commits) parts.push(`${s.commits} commit${s.commits === 1 ? "" : "s"}`);
    return parts.join(" · ");
  };
  const hasChanges = () => {
    const s = st();
    return !!s && "files" in s && s.files.length > 0;
  };

  return (
    <div class="worktree-bar">
      <span
        class="worktree-branch"
        title={`${w().path}\nstarted from ${w().baseBranch ?? w().base ?? "?"}`}
      >
        <span class="glyph-branch" aria-hidden="true" />
        {w().branch}
      </span>
      <span
        class="worktree-summary"
        classList={{ error: !!st() && "error" in (st() as object) }}
        title={(() => {
          const s = st();
          return s && "files" in s ? s.files.join("\n") : "";
        })()}
      >
        {summary()}
      </span>
      <span class="viewer-tools-gap" />
      <button
        type="button"
        class="btn small"
        disabled={bringing() || !hasChanges()}
        title="Apply this worktree's changes to the project as unstaged changes, then review them in Changes"
        onClick={async () => {
          setBringing(true);
          await bringChanges(w());
          setBringing(false);
        }}
      >
        {bringing() ? "Bringing…" : "Bring changes into project"}
      </button>
      <button
        type="button"
        class="btn small"
        onClick={() =>
          ipc.worktreeReveal(w().path).catch((e) => showToast(errorMessage(e), "error"))
        }
        title={w().path}
      >
        {revealLabel(platform)}
      </button>
      <button type="button" class="btn small" onClick={() => void removeWorktree(w())}>
        Remove…
      </button>
    </div>
  );
}
