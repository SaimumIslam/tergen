/** Built-in commands. */
import { createSignal } from "solid-js";
import { defaultKeybindings } from "../commands/defaults";
import { Keymap } from "../commands/keybindings";
import { CommandRegistry } from "../commands/registry";
import { editorCommands } from "../editor/commands";
import { openFile } from "../editor/tabs";
import { explorerCommands } from "../explorer/commands";
import { commitCommands } from "../git/commit";
import { reviewCommands } from "../git/review";
import { errorMessage, ipc } from "../ipc";
import { projectCommands } from "../project/commands";
import { project } from "../project/store";
import { focusActiveTerminal, terminalCommands } from "../terminal/commands";
import { sendCommands } from "../terminal/send";
import {
  afterPaint,
  focusArea,
  paletteOpen,
  platform,
  setPaletteOpen,
  setPaletteQuery,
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
      run: () => {
        if (paletteOpen()) return void setPaletteOpen(false);
        setPaletteQuery(project() ? "" : ">");
        setPaletteOpen(true);
      },
    },
    {
      id: "quickOpen.commands",
      title: "Show All Commands",
      hidden: true,
      run: () => {
        setPaletteQuery(">");
        setPaletteOpen(true);
      },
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
        afterPaint(() => focusArea("changes"));
      },
    },
    {
      id: "settings.open",
      category: "Preferences",
      title: "Open Settings (JSON)",
      run: async () => {
        // In the built-in editor when a project is open; else the system editor.
        if (project()) return openFile("settings.json", { source: "config" });
        try {
          await ipc.settingsOpen();
        } catch (e) {
          showToast(`Couldn't open settings: ${errorMessage(e)}`, "error");
        }
      },
    },
  ];
  for (const c of [
    ...cmds,
    ...terminalCommands,
    ...editorCommands,
    ...explorerCommands,
    ...projectCommands,
    ...reviewCommands,
    ...commitCommands,
    ...sendCommands,
  ])
    registry.register(c);
}
