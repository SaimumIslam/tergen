import { platform, setSidebarTab, setSidebarVisible, showToast } from "../app/state";
import type { Command } from "../commands/registry";
import { revealLabel } from "../editor/format";
import { activeTab } from "../editor/tabs";
import { errorMessage, ipc } from "../ipc";
import { project } from "../project/store";
import { focusTree } from "./Explorer";
import {
  clipboard,
  copyEntry,
  cutEntry,
  duplicate,
  openInDefaultApp,
  openInTerminal,
  pasteInto,
} from "./fileOps";
import {
  collapseAll,
  editing,
  entryAt,
  parentOf,
  refresh,
  revealInTree,
  selected,
  startCreate,
  startRename,
  trashPath,
} from "./tree";

const hasProject = () => !!project();
const hasSelection = () => hasProject() && !!selected() && !editing();

/** Folder a paste lands in: the selected folder, a selected file's folder, or the root. */
export const pasteTarget = (): string => {
  const sel = selected();
  if (!sel) return "";
  return entryAt(sel)?.kind === "dir" ? sel : parentOf(sel);
};

async function copyText(text: Promise<string> | string) {
  try {
    await ipc.clipboardWrite(await text);
  } catch (e) {
    showToast(errorMessage(e), "error");
  }
}

/** Commands on the selected entry (context menu + explorer keys). */
const onSelected = (id: string, title: string, run: (path: string) => unknown): Command => ({
  id: `explorer.${id}`,
  category: "Explorer",
  title,
  hidden: true,
  enabled: hasSelection,
  run: () => {
    const p = selected();
    if (p !== null) void run(p);
  },
});

export const explorerCommands: Command[] = [
  onSelected("copy", "Copy", copyEntry),
  onSelected("cut", "Cut", cutEntry),
  {
    id: "explorer.paste",
    category: "Explorer",
    title: "Paste",
    hidden: true,
    enabled: () => hasProject() && !!clipboard() && !editing(),
    run: () => pasteInto(pasteTarget()),
  },
  onSelected("duplicate", "Duplicate", duplicate),
  onSelected("copyPath", "Copy Path", (p) => copyText(ipc.absolutePath(p))),
  onSelected("copyRelativePath", "Copy Relative Path", (p) => copyText(p)),
  onSelected("reveal", revealLabel(platform), (p) =>
    ipc.reveal(p).catch((e) => showToast(errorMessage(e), "error")),
  ),
  onSelected("openInDefaultApp", "Open in Default App", openInDefaultApp),
  onSelected("openInTerminal", "Open in Terminal", openInTerminal),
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
