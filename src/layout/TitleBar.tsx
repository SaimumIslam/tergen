import { Show } from "solid-js";
import { keymap, registry, setTerminalPosition } from "../app/commands";
import { platform, sidebarVisible, terminalVisible } from "../app/state";
import { formatChord } from "../commands/keys";
import {
  closeProject,
  loadRecents,
  openProject,
  pickAndOpen,
  project,
  recents,
} from "../project/store";
import { settings } from "../settings/store";
import { AttentionPill } from "../terminal/AttentionPill";
import { UpdatePill } from "../updates/UpdatePill";
import { type MenuItem, showMenuAt } from "./Menu";

async function projectMenu(el: HTMLElement) {
  await loadRecents();
  const current = project()?.root;
  const others = recents()
    .filter((r) => r.exists && r.path !== current)
    .slice(0, 8);
  const items: MenuItem[] = [
    {
      label: "Open Folder…",
      run: () => void pickAndOpen(),
      chord: keymap().chordFor("project.open"),
    },
  ];
  if (others.length) {
    items.push({ separator: true });
    for (const r of others)
      items.push({ label: r.name, hint: r.path, run: () => void openProject(r.path) });
  }
  if (current) {
    items.push({ separator: true }, { label: "Close Folder", run: () => void closeProject() });
  }
  showMenuAt(el, items);
}

function layoutMenu(el: HTMLElement) {
  const current = settings()["layout.terminalPosition"];
  const items: MenuItem[] = (["left", "bottom", "right"] as const).map((pos) => ({
    label: `Terminal ${capitalize(pos)}`,
    hint: pos === current ? "✓" : undefined,
    run: () => setTerminalPosition(pos),
  }));
  items.push(
    { separator: true },
    {
      label: terminalVisible() ? "Hide Terminal" : "Show Terminal",
      run: () => registry.execute("layout.toggleTerminal"),
      chord: keymap().chordFor("layout.toggleTerminal"),
    },
  );
  showMenuAt(el, items);
}

export function TitleBar() {
  const searchKey = () => formatChord(keymap().chordFor("quickOpen.show") ?? "", platform);
  return (
    <header class="titlebar" classList={{ mac: platform === "mac" }} data-tauri-drag-region>
      <div class="titlebar-left" data-tauri-drag-region>
        <button
          type="button"
          class="project-switcher"
          title={project()?.root ?? "Open a folder"}
          onClick={(e) => void projectMenu(e.currentTarget)}
        >
          <span class="project-name">{project()?.name ?? "No project"}</span>
          <span class="caret" aria-hidden="true">
            ▾
          </span>
        </button>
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
          <button
            type="button"
            class="icon-button"
            classList={{ active: terminalVisible() }}
            onClick={() => registry.execute("layout.toggleTerminal")}
            onContextMenu={(e) => {
              e.preventDefault();
              layoutMenu(e.currentTarget);
            }}
            title="Toggle terminal (right-click: position)"
            aria-pressed={terminalVisible()}
          >
            <span class={`glyph-terminal at-${settings()["layout.terminalPosition"]}`} />
          </button>
        </Show>
      </div>
    </header>
  );
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
