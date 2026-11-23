/** Built-in commands. */
import { createMemo, createRoot } from "solid-js";
import { defaultKeybindings } from "../commands/defaults";
import { Keymap } from "../commands/keybindings";
import { CommandRegistry } from "../commands/registry";
import { userKeys } from "../commands/userKeys";
import { editorCommands } from "../editor/commands";
import { openFile } from "../editor/tabs";
import { explorerCommands } from "../explorer/commands";
import { commitCommands } from "../git/commit";
import { reviewCommands } from "../git/review";
import { errorMessage, ipc } from "../ipc";
import { projectCommands } from "../project/commands";
import { closeProject, project } from "../project/store";
import { settings } from "../settings/store";
import { focusActiveTerminal, terminalCommands } from "../terminal/commands";
import { sendCommands } from "../terminal/send";
import {
  afterPaint,
  focusArea,
  paletteOpen,
  platform,
  setPaletteMode,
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

/** Defaults with `keybindings.json` on top; rebuilt when the file changes. */
export const keymap = createRoot(() =>
  createMemo(() => {
    const user = userKeys();
    // A broken file keeps the defaults; the error is reported separately.
    return new Keymap(platform, defaultKeybindings(platform), user?.entries ?? []);
  }),
);

/** What's wrong with keybindings.json: parse error, bad entries, clashes, unknown commands. */
export const keybindingProblems = createRoot(() =>
  createMemo((): string[] => {
    const user = userKeys();
    if (user?.error) return [`keybindings.json line ${user.error.line}: ${user.error.message}`];
    const out = keymap().problems.map((p) => p.message);
    if (Array.isArray(user?.entries)) {
      for (const e of user.entries as { command?: unknown; key?: unknown }[]) {
        if (typeof e?.command !== "string") continue;
        const id = e.command.replace(/^-/, "");
        if (!registry.get(id)) out.push(`"${String(e.key)}": unknown command ${id}`);
      }
    }
    return out;
  }),
);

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
      id: "theme.select",
      category: "Preferences",
      title: "Color Theme",
      run: () => {
        setPaletteMode("theme");
        setPaletteQuery("");
        setPaletteOpen(true);
      },
    },
    {
      id: "theme.toggleFollowSystem",
      category: "Preferences",
      title: "Toggle Follow OS Light/Dark Theme",
      run: async () => {
        const next = !settings()["theme.followSystem"];
        try {
          await ipc.settingsSet("theme.followSystem", next);
          showToast(
            next ? "Theme follows the OS light/dark mode" : "Theme no longer follows the OS",
          );
        } catch (e) {
          showToast(errorMessage(e), "error");
        }
      },
    },
    {
      id: "app.checkForUpdates",
      category: "Help",
      title: "Check for Updates",
      run: async () => {
        try {
          const u = await ipc.updateCheck();
          if (!u.supported) {
            showToast(`tergen ${u.current}. This build doesn't update itself.`, "info");
          } else if (!u.available) {
            showToast(`tergen ${u.current} is up to date.`, "info");
          } else {
            showToast(
              `tergen ${u.available} is available (you have ${u.current}).`,
              "info",
              15_000,
              {
                label: "Install and restart",
                // Restarting stops terminals: ask about unsaved files and busy sessions first.
                run: async () => {
                  if (!(await closeProject())) return;
                  await ipc.updateInstall().catch((e) => showToast(errorMessage(e), "error", 8000));
                },
              },
            );
          }
        } catch (e) {
          showToast(errorMessage(e), "error", 8000);
        }
      },
    },
    {
      id: "keybindings.open",
      category: "Preferences",
      title: "Open Keyboard Shortcuts (JSON)",
      run: async () => {
        try {
          await ipc.keybindingsEnsure();
          if (project()) return openFile("keybindings.json", { source: "config" });
          showToast("Open a folder to edit keybindings.json in tergen", "info");
        } catch (e) {
          showToast(errorMessage(e), "error");
        }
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
