import type { Command } from "../commands/registry";
import { closeProject, pickAndOpen, project, setCloneOpen } from "./store";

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
    id: "project.close",
    category: "File",
    title: "Close Folder",
    enabled: () => !!project(),
    run: async () => {
      await closeProject();
    },
  },
];
