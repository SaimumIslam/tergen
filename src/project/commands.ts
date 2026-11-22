import type { Command } from "../commands/registry";
import { closeProject, pickAndOpen, project } from "./store";

export const projectCommands: Command[] = [
  {
    id: "project.open",
    category: "File",
    title: "Open Folder…",
    run: () => pickAndOpen(),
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
