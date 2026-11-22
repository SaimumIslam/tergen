import { keymap, registry } from "../app/commands";
import { platform, sidebarVisible, terminalVisible } from "../app/state";
import { formatChord } from "../commands/keys";

export function TitleBar() {
  const searchKey = () => formatChord(keymap().chordFor("quickOpen.show") ?? "", platform);
  return (
    <header class="titlebar" classList={{ mac: platform === "mac" }} data-tauri-drag-region>
      <div class="titlebar-left" data-tauri-drag-region>
        <span class="project-name">No project</span>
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
        <button
          type="button"
          class="icon-button"
          classList={{ active: terminalVisible() }}
          onClick={() => registry.execute("layout.toggleTerminal")}
          title="Toggle terminal"
          aria-pressed={terminalVisible()}
        >
          <span class="glyph-terminal" />
        </button>
      </div>
    </header>
  );
}
