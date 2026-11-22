import { Show } from "solid-js";
import { platform } from "../app/state";
import { dragHint } from "./drop";

/** Follows the pointer while a file is dragged from the explorer (design 5e). */
export function DragHint() {
  const alt = platform === "mac" ? "⌥" : "Alt";
  return (
    <Show when={dragHint()}>
      {(h) => (
        <div
          class="drag-hint"
          classList={{ over: !!h().target }}
          style={{ left: `${h().x + 14}px`, top: `${h().y + 14}px` }}
          aria-hidden="true"
        >
          <Show when={h().target} fallback={<span class="drag-path">{h().path}</span>}>
            {(t) => (
              <>
                <span>
                  {h().alt ? "Drop to insert contents of " : "Drop to insert path "}
                  <code>{h().path}</code> into {t()}
                </span>
                <Show when={!h().alt && h().lines !== null}>
                  <span class="muted">
                    hold {alt} to insert file contents ({h().lines} lines)
                  </span>
                </Show>
              </>
            )}
          </Show>
        </div>
      )}
    </Show>
  );
}
