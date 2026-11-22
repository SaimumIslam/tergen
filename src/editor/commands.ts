import { setPaletteOpen, setPaletteQuery } from "../app/state";
import type { Command } from "../commands/registry";
import {
  activeTab,
  closeTab,
  cycleTab,
  editorView,
  openFind,
  saveTab,
  tabs,
  togglePin,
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
    id: "editor.goToLine",
    category: "Go",
    title: "Go to Line…",
    enabled: () => textTab() && !!editorView(),
    run: () => {
      setPaletteQuery(":");
      setPaletteOpen(true);
    },
  },
];
