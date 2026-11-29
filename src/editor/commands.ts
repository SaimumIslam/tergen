import { setPaletteMode, setPaletteOpen, setPaletteQuery } from "../app/state";
import type { Command } from "../commands/registry";
import { defaultMode, viewerFor } from "../viewers/kinds";
import {
  activeTab,
  canGoBack,
  canGoForward,
  closeTab,
  cycleTab,
  editorView,
  navigate,
  openFind,
  saveTab,
  setViewMode,
  tabs,
  togglePin,
  viewMode,
} from "./tabs";

const textTab = () => activeTab()?.kind === "text";

export const editorCommands: Command[] = [
  {
    id: "editor.save",
    category: "File",
    title: "Save",
    enabled: () => textTab() && !activeTab()?.readOnly,
    run: async () => {
      const t = activeTab();
      if (t) await saveTab(t.id);
    },
  },
  {
    id: "editor.saveAll",
    category: "File",
    title: "Save All",
    enabled: () => tabs().some((t) => t.dirty),
    run: async () => {
      for (const t of tabs().filter((x) => x.dirty)) await saveTab(t.id);
    },
  },
  {
    id: "editor.closeTab",
    category: "File",
    title: "Close Tab",
    enabled: () => !!activeTab(),
    run: async () => {
      const t = activeTab();
      if (t) await closeTab(t.id);
    },
  },
  {
    id: "editor.pinTab",
    category: "File",
    title: "Pin / Unpin Tab",
    enabled: () => !!activeTab(),
    run: () => {
      const t = activeTab();
      if (t) togglePin(t.id);
    },
  },
  {
    id: "editor.nextTab",
    category: "File",
    title: "Next Tab",
    enabled: () => tabs().length > 1,
    run: () => cycleTab(1),
  },
  {
    id: "editor.previousTab",
    category: "File",
    title: "Previous Tab",
    enabled: () => tabs().length > 1,
    run: () => cycleTab(-1),
  },
  {
    id: "editor.find",
    category: "Edit",
    title: "Find",
    enabled: textTab,
    run: () => openFind(false),
  },
  {
    id: "editor.replace",
    category: "Edit",
    title: "Replace",
    enabled: () => textTab() && !activeTab()?.readOnly,
    run: () => openFind(true),
  },
  {
    id: "editor.togglePreview",
    category: "View",
    title: "Toggle Preview / Source",
    enabled: () => {
      const t = activeTab();
      return !!t && !!viewMode(t);
    },
    run: () => {
      const t = activeTab();
      const kind = t ? viewerFor(t.path) : null;
      if (!t || !kind) return;
      setViewMode(t.id, viewMode(t) === "source" ? defaultMode(kind) : "source");
    },
  },
  {
    id: "editor.previewToSide",
    category: "View",
    title: "Open Preview to the Side",
    enabled: () => {
      const t = activeTab();
      return !!t && viewerFor(t.path) === "markdown" && t.kind === "text";
    },
    run: () => {
      const t = activeTab();
      if (t) setViewMode(t.id, viewMode(t) === "split" ? "source" : "split");
    },
  },
  {
    id: "editor.navigateBack",
    category: "Go",
    title: "Go Back",
    enabled: canGoBack,
    run: () => navigate(-1),
  },
  {
    id: "editor.navigateForward",
    category: "Go",
    title: "Go Forward",
    enabled: canGoForward,
    run: () => navigate(1),
  },
  {
    id: "editor.goToLine",
    category: "Go",
    title: "Go to Line…",
    enabled: () => textTab() && !!editorView(),
    run: () => {
      setPaletteQuery(":");
      setPaletteOpen(true);
    },
  },
  {
    id: "editor.changeLanguage",
    category: "View",
    title: "Change Language Mode…",
    enabled: textTab,
    run: () => {
      setPaletteMode("language");
      setPaletteQuery("");
      setPaletteOpen(true);
    },
  },
  ...selectionCommands(),
];

/** The editor has keyboard focus (so a menu shortcut never edits a file
 *  you aren't looking at, e.g. ⌥↑ pressed in the terminal). */
function editorFocused(): boolean {
  return !!editorView()?.hasFocus;
}

/**
 * Selection menu: CodeMirror's own commands, run on the focused editor.
 * Their keys (noted per row) come from CodeMirror's keymap, not keybindings.json.
 */
function selectionCommands(): Command[] {
  type Cmds = typeof import("@codemirror/commands");
  type Search = typeof import("@codemirror/search");
  const cm =
    (pick: (c: Cmds & Search) => (v: NonNullable<ReturnType<typeof editorView>>) => boolean) =>
    async () => {
      const v = editorView();
      if (!v) return;
      const [c, s] = await Promise.all([
        import("@codemirror/commands"),
        import("@codemirror/search"),
      ]);
      pick({ ...c, ...s })(v);
      v.focus();
    };
  const row = (id: string, title: string, pick: Parameters<typeof cm>[0]): Command => ({
    id: `selection.${id}`,
    category: "Selection",
    title,
    enabled: editorFocused,
    run: cm(pick),
  });
  return [
    row("expand", "Expand Selection", (c) => c.selectParentSyntax), // cmd+i
    row("shrink", "Shrink to Single Selection", (c) => c.simplifySelection), // escape
    row("line", "Select Line", (c) => c.selectLine), // ctrl+l
    row("cursorAbove", "Add Cursor Above", (c) => c.addCursorAbove), // cmd+alt+up
    row("cursorBelow", "Add Cursor Below", (c) => c.addCursorBelow), // cmd+alt+down
    row("nextOccurrence", "Add Next Occurrence", (c) => c.selectNextOccurrence), // cmd+d
    row("allOccurrences", "Select All Occurrences", (c) => c.selectSelectionMatches), // cmd+shift+l
    row("moveLineUp", "Move Line Up", (c) => c.moveLineUp), // alt+up
    row("moveLineDown", "Move Line Down", (c) => c.moveLineDown), // alt+down
    row("copyLineUp", "Copy Line Up", (c) => c.copyLineUp), // shift+alt+up
    row("copyLineDown", "Copy Line Down", (c) => c.copyLineDown), // shift+alt+down
    row("deleteLine", "Delete Line", (c) => c.deleteLine), // cmd+shift+k
    row("toggleComment", "Toggle Line Comment", (c) => c.toggleComment), // cmd+/
    row("indent", "Indent", (c) => c.indentMore), // cmd+]
    row("outdent", "Outdent", (c) => c.indentLess), // cmd+[
  ];
}
