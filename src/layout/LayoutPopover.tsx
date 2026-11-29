/** Title-bar layout button and its popover (design: Show / Terminal position). */
import { For, Show } from "solid-js";
import { keymap, setTerminalPosition } from "../app/commands";
import { type LayoutView, layoutView, platform, setLayoutView } from "../app/state";
import { formatChord } from "../commands/keys";
import { settings } from "../settings/store";
import type { Settings } from "../settings/types";
import { createPopover } from "./popover";

type Position = Settings["layout.terminalPosition"];

const VIEWS: { id: LayoutView; label: string }[] = [
  { id: "both", label: "Both" },
  { id: "code", label: "Code" },
  { id: "terminal", label: "Terminal" },
];

const POSITIONS: { id: Position; label: string }[] = [
  { id: "left", label: "Left" },
  { id: "bottom", label: "Bottom" },
  { id: "right", label: "Right" },
];

export function LayoutPopover() {
  const pop = createPopover();
  const position = () => settings()["layout.terminalPosition"];
  const view = layoutView;
  const toggleKey = () => formatChord(keymap().chordFor("layout.toggleTerminal") ?? "", platform);
  /** Button glyph: the terminal's side while both show, filled in "Terminal". */
  const glyph = () => (view() === "both" ? `at-${position()}` : `view-${view()}`);

  return (
    <div class="layout-menu" ref={pop.ref}>
      <button
        type="button"
        class="icon-button"
        classList={{ open: pop.open() }}
        title="Layout"
        aria-haspopup="dialog"
        aria-expanded={pop.open()}
        onClick={pop.toggle}
      >
        <span class={`glyph-layout ${glyph()}`} aria-hidden="true" />
      </button>
      <Show when={pop.open()}>
        <div class="layout-popover" role="dialog" aria-label="Layout">
          <div class="layout-group">
            <span class="layout-label">Show</span>
            <div class="layout-options">
              <For each={VIEWS}>
                {(v) => (
                  <button
                    type="button"
                    class="layout-option"
                    classList={{ on: view() === v.id }}
                    aria-pressed={view() === v.id}
                    onClick={() => setLayoutView(v.id)}
                  >
                    <span class={`layout-thumb view-${v.id}`} aria-hidden="true" />
                    <span>{v.label}</span>
                  </button>
                )}
              </For>
            </div>
          </div>
          <div class="layout-sep" />
          <div class="layout-group">
            <span class="layout-label">Terminal position</span>
            <div class="layout-options">
              <For each={POSITIONS}>
                {(p) => (
                  <button
                    type="button"
                    class="layout-option"
                    classList={{ on: position() === p.id }}
                    aria-pressed={position() === p.id}
                    onClick={() => setTerminalPosition(p.id)}
                  >
                    <span class={`layout-thumb at-${p.id}`} aria-hidden="true" />
                    <span>{p.label}</span>
                  </button>
                )}
              </For>
            </div>
          </div>
          <div class="layout-foot">
            <span>Toggle terminal</span>
            <span class="mono">{toggleKey()}</span>
          </div>
        </div>
      </Show>
    </div>
  );
}
