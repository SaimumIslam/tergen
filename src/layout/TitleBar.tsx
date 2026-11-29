import { Show } from "solid-js";
import { keymap, registry } from "../app/commands";
import { platform, sidebarVisible } from "../app/state";
import { formatChord } from "../commands/keys";
import { ProjectSwitcher } from "../project/ProjectSwitcher";
import { project } from "../project/store";
import { AttentionPill } from "../terminal/AttentionPill";
import { UpdatePill } from "../updates/UpdatePill";
import { LayoutPopover } from "./LayoutPopover";

export function TitleBar() {
  const searchKey = () => formatChord(keymap().chordFor("quickOpen.show") ?? "", platform);
  return (
    <header class="titlebar" classList={{ mac: platform === "mac" }} data-tauri-drag-region>
      <div class="titlebar-left" data-tauri-drag-region>
        <ProjectSwitcher />
      </div>
      <button
        type="button"
        class="search-trigger"
        onClick={() => registry.execute("quickOpen.show")}
        title="Search files and commands"
      >
        <span class="search-icon" aria-hidden="true">
          ⌕
        </span>
        <span class="search-label">Search files and commands</span>
        <kbd>{searchKey()}</kbd>
      </button>
      <div class="titlebar-right" data-tauri-drag-region>
        <UpdatePill />
        <AttentionPill />
        <Show when={project()}>
          <button
            type="button"
            class="icon-button"
            classList={{ active: sidebarVisible() }}
            onClick={() => registry.execute("layout.toggleExplorer")}
            title="Toggle sidebar"
            aria-pressed={sidebarVisible()}
          >
            <span class="glyph-sidebar" />
          </button>
          <LayoutPopover />
        </Show>
      </div>
    </header>
  );
}
