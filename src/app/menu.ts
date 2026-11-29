/**
 * The macOS menu bar. Every item runs a registered command, so the menus,
 * Quick Open and keybindings all do the same thing. Rebuilt when the
 * keybindings or the recent projects change.
 *
 * Shortcuts: only commands that do the same thing wherever focus is get a
 * native accelerator (global bindings, Save). Focus-dependent ones (Close
 * Editor, Find, the Selection menu) get none, so a key the webview didn't
 * handle can't fall through to the menu and, say, move editor lines while
 * you're typing in the terminal.
 *
 * Windows and Linux use tergen's own title bar, so there is no native menu.
 */
import type {
  MenuItemOptions,
  PredefinedMenuItemOptions,
  SubmenuOptions,
} from "@tauri-apps/api/menu";
import { createEffect, createRoot, on } from "solid-js";
import { inTauri } from "../ipc";
import { openProject, project, recents } from "../project/store";
import { NATIVE_KEYS, toAccelerator } from "./accelerator";
import { keymap, registry } from "./commands";
import { platform } from "./state";

type Item = MenuItemOptions | PredefinedMenuItemOptions | SubmenuOptions;

const SEP: PredefinedMenuItemOptions = { item: "Separator" };

/** A menu item that runs a command. */
function cmd(id: string, text?: string): MenuItemOptions {
  const chord = NATIVE_KEYS.has(id) ? keymap().chordFor(id) : undefined;
  return {
    id: `cmd:${id}`,
    text: text ?? registry.get(id)?.title ?? id,
    accelerator: chord ? toAccelerator(chord) : undefined,
    action: () => {
      // The key dispatcher may already have run it for this same keypress.
      const last = registry.lastRun;
      if (last?.id === id && Date.now() - last.at < 300) return;
      registry.execute(id);
    },
  };
}

/** Selection commands (CodeMirror's own keys work in the editor; no accelerator here). */
const sel = (id: string, text: string): MenuItemOptions => cmd(`selection.${id}`, text);

function recentMenu(): SubmenuOptions {
  const open = project()?.root;
  const list = recents()
    .filter((r) => r.exists && r.path !== open)
    .slice(0, 10);
  return {
    text: "Open Recent",
    items: list.length
      ? list.map(
          (r): MenuItemOptions => ({
            text: r.name,
            action: () => void openProject(r.path),
          }),
        )
      : [{ text: "No Recent Projects", enabled: false }],
  };
}

function closeWindow(): MenuItemOptions {
  return {
    text: "Close Window",
    accelerator: "Cmd+Shift+W",
    action: () =>
      void import("@tauri-apps/api/window").then(({ getCurrentWindow }) =>
        getCurrentWindow().close(),
      ),
  };
}

async function build(): Promise<void> {
  const { Menu, Submenu } = await import("@tauri-apps/api/menu");
  const { getVersion } = await import("@tauri-apps/api/app");
  const version = await getVersion().catch(() => undefined);

  const app: Item[] = [
    { item: { About: { name: "tergen", version } } },
    SEP,
    cmd("app.checkForUpdates", "Check for Updates…"),
    SEP,
    cmd("settings.show", "Settings…"),
    cmd("keybindings.open", "Keyboard Shortcuts"),
    cmd("theme.select", "Color Theme…"),
    SEP,
    { item: "Services" },
    SEP,
    { item: "Hide" },
    { item: "HideOthers" },
    { item: "ShowAll" },
    SEP,
    { item: "Quit" },
  ];

  const file: Item[] = [
    cmd("session.new", "New Session"),
    cmd("session.newWithProfile", "New Session with Profile…"),
    cmd("session.newInWorktree", "New Session in Worktree…"),
    SEP,
    cmd("explorer.newFile", "New File…"),
    cmd("explorer.newFolder", "New Folder…"),
    cmd("project.new", "New Empty Project…"),
    SEP,
    cmd("project.open", "Open Folder…"),
    recentMenu(),
    cmd("project.clone", "Clone Repository…"),
    SEP,
    cmd("editor.save", "Save"),
    cmd("editor.saveAll", "Save All"),
    SEP,
    cmd("editor.closeTab", "Close Editor"),
    cmd("session.close", "Close Session"),
    cmd("project.close", "Close Folder"),
    closeWindow(),
  ];

  const edit: Item[] = [
    { item: "Undo" },
    { item: "Redo" },
    SEP,
    { item: "Cut" },
    { item: "Copy" },
    { item: "Paste" },
    SEP,
    cmd("editor.find", "Find"),
    cmd("editor.replace", "Replace"),
    cmd("search.findInFiles", "Find in Files"),
    SEP,
    cmd("agent.sendSelection", "Send Selection to Agent"),
    cmd("agent.sendPath", "Send File Path to Agent"),
  ];

  const selection: Item[] = [
    { item: "SelectAll" },
    sel("expand", "Expand Selection"),
    sel("shrink", "Shrink to Single Selection"),
    sel("line", "Select Line"),
    SEP,
    sel("cursorAbove", "Add Cursor Above"),
    sel("cursorBelow", "Add Cursor Below"),
    sel("nextOccurrence", "Add Next Occurrence"),
    sel("allOccurrences", "Select All Occurrences"),
    SEP,
    sel("moveLineUp", "Move Line Up"),
    sel("moveLineDown", "Move Line Down"),
    sel("copyLineUp", "Copy Line Up"),
    sel("copyLineDown", "Copy Line Down"),
    sel("deleteLine", "Delete Line"),
    SEP,
    sel("toggleComment", "Toggle Line Comment"),
    sel("indent", "Indent"),
    sel("outdent", "Outdent"),
  ];

  const view: Item[] = [
    cmd("quickOpen.commands", "Command Palette…"),
    SEP,
    cmd("view.zoomIn", "Zoom In"),
    cmd("view.zoomOut", "Zoom Out"),
    cmd("view.zoomReset", "Reset Zoom"),
    SEP,
    cmd("layout.toggleExplorer", "Toggle Sidebar"),
    cmd("layout.toggleTerminal", "Toggle Terminal"),
    {
      text: "Editor Layout",
      items: [
        cmd("layout.viewBoth", "Code and Terminal"),
        cmd("layout.viewCode", "Code Only"),
        cmd("layout.viewTerminal", "Terminal Only"),
        SEP,
        cmd("layout.terminalLeft", "Terminal on the Left"),
        cmd("layout.terminalBottom", "Terminal at the Bottom"),
        cmd("layout.terminalRight", "Terminal on the Right"),
      ],
    },
    SEP,
    cmd("focus.explorer", "Explorer"),
    cmd("search.findInFiles", "Search"),
    cmd("git.openChanges", "Source Control"),
    SEP,
    cmd("theme.select", "Color Theme…"),
    cmd("theme.toggleFollowSystem", "Follow System Light/Dark"),
    SEP,
    { item: "Fullscreen" },
  ];

  const go: Item[] = [
    cmd("editor.navigateBack", "Back"),
    cmd("editor.navigateForward", "Forward"),
    SEP,
    cmd("quickOpen.show", "Go to File…"),
    cmd("editor.goToLine", "Go to Line…"),
    cmd("explorer.revealActiveFile", "Reveal Active File"),
    SEP,
    cmd("editor.nextTab", "Next Editor"),
    cmd("editor.previousTab", "Previous Editor"),
    cmd("session.next", "Next Session"),
    cmd("session.previous", "Previous Session"),
    SEP,
    cmd("git.nextChange", "Next Changed File"),
    cmd("git.previousChange", "Previous Changed File"),
  ];

  const terminal: Item[] = [
    cmd("session.new", "New Session"),
    cmd("session.newShell", "New Shell Session"),
    cmd("session.split", "Split Terminal"),
    cmd("session.unsplit", "Unsplit Terminal"),
    SEP,
    cmd("session.rename", "Rename Session…"),
    cmd("session.restart", "Restart Session"),
    cmd("session.close", "Close Session"),
    SEP,
    cmd("session.moveLeft", "Move Session Left"),
    cmd("session.moveRight", "Move Session Right"),
    SEP,
    cmd("session.bringWorktree", "Bring Worktree Changes into Project"),
    cmd("session.removeWorktree", "Remove Session's Worktree…"),
  ];

  const git: Item[] = [
    cmd("git.openChanges", "Open Changes"),
    cmd("git.openFileChanges", "Show Changes in Current File"),
    SEP,
    cmd("git.commitStaged", "Commit Staged Changes"),
    cmd("git.draftCommitMessage", "Draft Commit Message with Agent"),
    SEP,
    cmd("git.undoDiscard", "Undo Last Discard"),
  ];

  const windowMenu = await Submenu.new({
    text: "Window",
    items: [{ item: "Minimize" }, { item: "Maximize" }, SEP, { item: "BringAllToFront" }],
  });
  const help = await Submenu.new({
    text: "Help",
    items: [
      cmd("quickOpen.commands", "Show All Commands"),
      cmd("keybindings.open", "Keyboard Shortcuts (JSON)"),
      cmd("settings.open", "Settings (JSON)"),
      SEP,
      cmd("app.checkForUpdates", "Check for Updates…"),
    ],
  });

  const menu = await Menu.new({
    items: [
      { text: "tergen", items: app },
      { text: "File", items: file },
      { text: "Edit", items: edit },
      { text: "Selection", items: selection },
      { text: "View", items: view },
      { text: "Go", items: go },
      { text: "Terminal", items: terminal },
      { text: "Git", items: git },
      windowMenu,
      help,
    ],
  });
  const previous = await menu.setAsAppMenu();
  await windowMenu.setAsWindowsMenuForNSApp();
  await help.setAsHelpMenuForNSApp();
  await previous?.close().catch(() => {});
}

/** Install the menu bar (macOS app only) and keep it current. */
export function installAppMenu(): void {
  if (platform !== "mac" || !inTauri) return;
  createRoot(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    createEffect(
      on([keymap, recents, () => project()?.root], () => {
        clearTimeout(timer);
        timer = setTimeout(() => build().catch((e) => console.error("menu failed", e)), 150);
      }),
    );
  });
}
