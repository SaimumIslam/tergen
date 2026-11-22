/** Built-in commands available in Phase 0. */
import { createSignal } from "solid-js";
import { defaultKeybindings } from "../commands/defaults";
import { Keymap } from "../commands/keybindings";
import { CommandRegistry } from "../commands/registry";
import { errorMessage, ipc } from "../ipc";
import { focusActiveTerminal, terminalCommands } from "../terminal/commands";
import {
  focusArea,
  paletteOpen,
  platform,
  setPaletteOpen,
  setSidebarTab,
  setSidebarVisible,
  setTerminalVisible,
  showToast,
  sidebarVisible,
  terminalVisible,
} from "./state";

export const registry = new CommandRegistry();

/** keybindings.json is loaded from disk in Phase 9; defaults until then. */
const [keymap] = createSignal(new Keymap(platform, defaultKeybindings(platform)));

export { keymap };

export function registerBuiltinCommands(): void {
  const cmds = [
    {
      id: "quickOpen.show",
      title: "Search Files and Commands",
      hidden: true,
      run: () => void setPaletteOpen(!paletteOpen()),
    },
    {
      id: "layout.toggleTerminal",
      category: "View",
      title: "Toggle Terminal",
      run: () => void setTerminalVisible(!terminalVisible()),
    },
    {
      id: "layout.toggleExplorer",
      category: "View",
      title: "Toggle Sidebar",
      run: () => void setSidebarVisible(!sidebarVisible()),
    },
    {
      id: "focus.editor",
      category: "View",
      title: "Focus Editor",
      run: () => focusArea("editor"),
    },
    {
      id: "focus.terminal",
      category: "View",
      title: "Focus Terminal",
      run: () => {
        setTerminalVisible(true);
        queueMicrotask(() => focusActiveTerminal() || focusArea("terminal"));
      },
    },
    {
      id: "git.openChanges",
      category: "Git",
      title: "Open Changes",
      run: () => {
        setSidebarVisible(true);
        setSidebarTab("changes");
      },
    },
    {
      id: "settings.open",
      category: "Preferences",
      title: "Open Settings (JSON)",
      run: async () => {
        try {
          await ipc.settingsOpen();
        } catch (e) {
          showToast(`Couldn't open settings: ${errorMessage(e)}`, "error");
        }
      },
    },
  ];
  for (const c of [...cmds, ...terminalCommands]) registry.register(c);
}
