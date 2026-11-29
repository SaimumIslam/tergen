import type { Command } from "../commands/registry";
import {
  closeProject,
  createAndOpen,
  openProject,
  pickAndOpen,
  project,
  recents,
  setCloneOpen,
} from "./store";

/** Cmd+1–4 on the welcome screen open the first four recent folders. */
const openRecent = (n: number): Command => ({
  id: `project.openRecent${n}`,
  category: "File",
  title: `Open Recent Folder ${n}`,
  hidden: true,
  enabled: () => !project() && !!recents()[n - 1]?.exists,
  run: async () => {
    const r = recents()[n - 1];
    if (r) await openProject(r.path);
  },
});

export const projectCommands: Command[] = [
  {
    id: "project.open",
    category: "File",
    title: "Open Folder…",
    run: () => pickAndOpen(),
  },
  {
    id: "project.clone",
    category: "File",
    title: "Clone Repository…",
    run: async () => {
      // The clone form lives on the welcome screen.
      if (project() && !(await closeProject())) return;
      setCloneOpen(true);
    },
  },
  {
    id: "project.new",
    category: "File",
    title: "New Empty Project…",
    // The open project closes only once a folder is chosen (openProject).
    run: () => createAndOpen(),
  },
  {
    id: "project.close",
    category: "File",
    title: "Close Folder",
    enabled: () => !!project(),
    run: async () => {
      await closeProject();
    },
  },
  ...[1, 2, 3, 4].map(openRecent),
];
