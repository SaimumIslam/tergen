/** Built-in commands. */
import { createMemo, createRoot } from "solid-js";
import { defaultKeybindings } from "../commands/defaults";
import { Keymap } from "../commands/keybindings";
import { CommandRegistry } from "../commands/registry";
import { userKeys } from "../commands/userKeys";
import { assistCommands } from "../editor/assistCommands";
import { editorCommands } from "../editor/commands";
import { openFile } from "../editor/tabs";
import { explorerCommands } from "../explorer/commands";
import { commitCommands } from "../git/commit";
import { reviewCommands } from "../git/review";
import { errorMessage, ipc } from "../ipc";
import { projectCommands } from "../project/commands";
import { project } from "../project/store";
import { openSearch } from "../search/store";
import { hideSettings, settingsScreen, showSettings } from "../settings/screen";
import { setSetting, settings } from "../settings/store";
import type { Settings } from "../settings/types";
import { focusActiveTerminal, terminalCommands } from "../terminal/commands";
import { sendCommands } from "../terminal/send";
import { checkNow } from "../updates/store";
import {
  afterPaint,
  focusArea,
  paletteOpen,
  platform,
  setEditorVisible,
  setLayoutView,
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

/**
 * One registry for the page's lifetime. Dev hot reload re-runs this module
 * (and its importers); a fresh empty registry would leave every button that
 * runs a command dead until a full reload, so the instance lives on
 * globalThis and re-registration replaces the old commands.
 */
const g = globalThis as { __tergenRegistry?: CommandRegistry };
g.__tergenRegistry ??= new CommandRegistry();
export const registry: CommandRegistry = g.__tergenRegistry;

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
    ...zoomCommands(),
    {
      id: "layout.toggleTerminal",
      category: "View",
      title: "Toggle Terminal",
      run: () => {
        // Hiding the terminal in the "Terminal" view would leave nothing: show code.
        if (terminalVisible()) setEditorVisible(true);
        setTerminalVisible(!terminalVisible());
      },
    },
    ...(
      [
        ["both", "Show Code and Terminal"],
        ["code", "Show Code Only"],
        ["terminal", "Show Terminal Only"],
      ] as const
    ).map(([v, title]) => ({
      id: `layout.view${capitalize(v)}`,
      category: "View",
      title,
      run: () => setLayoutView(v),
    })),
    ...(["left", "bottom", "right"] as const).map((pos) => ({
      id: `layout.terminal${capitalize(pos)}`,
      category: "View",
      title: `Terminal ${capitalize(pos)}`,
      run: () => setTerminalPosition(pos),
    })),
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
      id: "search.findInFiles",
      category: "Search",
      title: "Find in Files",
      run: () => {
        if (project()) openSearch();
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
      run: () => checkNow(),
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
      id: "settings.show",
      category: "Preferences",
      title: "Settings",
      run: () => (settingsScreen() ? hideSettings() : showSettings()),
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
    ...assistCommands,
    ...explorerCommands,
    ...projectCommands,
    ...reviewCommands,
    ...commitCommands,
    ...sendCommands,
  ])
    registry.register(c, !!import.meta.hot);
}

/** Move the terminal pane; saved in settings.json so every project uses it. */
export function setTerminalPosition(pos: Settings["layout.terminalPosition"]): void {
  // Picking a side means "show both" (design).
  setLayoutView("both");
  if (settings()["layout.terminalPosition"] !== pos)
    void setSetting("layout.terminalPosition", pos);
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

// ---------- zoom (the whole window, like a browser) ----------

const ZOOM_KEY = "tergen.zoom";
const ZOOM_STEPS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];

function savedZoom(): number {
  try {
    const z = Number(localStorage.getItem(ZOOM_KEY));
    return ZOOM_STEPS.includes(z) ? z : 1;
  } catch {
    return 1;
  }
}

let zoom = savedZoom();

async function setZoom(z: number): Promise<void> {
  zoom = z;
  try {
    localStorage.setItem(ZOOM_KEY, String(z));
  } catch {
    // Private mode / blocked storage: zoom just isn't remembered.
  }
  try {
    const { getCurrentWebview } = await import("@tauri-apps/api/webview");
    await getCurrentWebview().setZoom(z);
  } catch {
    // Outside the app (browser dev): no webview zoom.
  }
}

/** Re-apply the saved zoom at startup. */
export function restoreZoom(): void {
  if (zoom !== 1) void setZoom(zoom);
}

function zoomCommands() {
  const step = (dir: 1 | -1) => {
    const i = ZOOM_STEPS.indexOf(zoom);
    const next = ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, Math.max(0, i + dir))];
    if (next !== undefined && next !== zoom) void setZoom(next);
  };
  return [
    { id: "view.zoomIn", category: "View", title: "Zoom In", run: () => step(1) },
    { id: "view.zoomOut", category: "View", title: "Zoom Out", run: () => step(-1) },
    { id: "view.zoomReset", category: "View", title: "Reset Zoom", run: () => void setZoom(1) },
  ];
}
