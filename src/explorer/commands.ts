import { setSidebarTab, setSidebarVisible } from "../app/state";
import type { Command } from "../commands/registry";
import { activeTab } from "../editor/tabs";
import { project } from "../project/store";
import { focusTree } from "./Explorer";
import {
  collapseAll,
  editing,
  refresh,
  revealInTree,
  selected,
  startCreate,
  startRename,
  trashPath,
} from "./tree";

const hasProject = () => !!project();
const hasSelection = () => hasProject() && !!selected() && !editing();

export const explorerCommands: Command[] = [
  {
    id: "explorer.newFile",
    category: "File",
    title: "New File…",
    enabled: hasProject,
    run: async () => {
      setSidebarVisible(true);
      setSidebarTab("files");
      await startCreate("newFile");
    },
  },
  {
    id: "explorer.newFolder",
    category: "File",
    title: "New Folder…",
    enabled: hasProject,
    run: async () => {
      setSidebarVisible(true);
      setSidebarTab("files");
      await startCreate("newDir");
    },
  },
  {
    id: "explorer.rename",
    category: "Explorer",
    title: "Rename",
    hidden: true,
    enabled: hasSelection,
    run: () => startRename(),
  },
  {
    id: "explorer.delete",
    category: "Explorer",
    title: "Move to Trash",
    hidden: true,
    enabled: hasSelection,
    run: () => trashPath(),
  },
  {
    id: "explorer.refresh",
    category: "Explorer",
    title: "Refresh",
    enabled: hasProject,
    run: () => refresh(),
  },
  {
    id: "explorer.collapseAll",
    category: "Explorer",
    title: "Collapse Folders",
    enabled: hasProject,
    run: () => collapseAll(),
  },
  {
    id: "explorer.revealActiveFile",
    category: "Explorer",
    title: "Reveal Active File in Explorer",
    enabled: () => activeTab()?.source === "project",
    run: async () => {
      const t = activeTab();
      if (!t) return;
      setSidebarVisible(true);
      setSidebarTab("files");
      await revealInTree(t.path);
      queueMicrotask(() => {
        focusTree();
        document.getElementById(`tree-${t.path}`)?.scrollIntoView({ block: "center" });
      });
    },
  },
  {
    id: "focus.explorer",
    category: "View",
    title: "Focus Explorer",
    enabled: hasProject,
    run: () => {
      setSidebarVisible(true);
      setSidebarTab("files");
      queueMicrotask(focusTree);
    },
  },
];
