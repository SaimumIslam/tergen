import type { Command } from "../commands/registry";
import { project } from "../project/store";
import {
  activeSession,
  closeSession,
  copySelection,
  cycle,
  focusActiveTerminal,
  newSession,
  pasteClipboard,
  restartSession,
  sessions,
  setRenamingId,
} from "./sessions";

const hasActive = () => !!activeSession();

export const terminalCommands: Command[] = [
  {
    id: "session.new",
    category: "Terminal",
    title: "New Session",
    // Sessions start in the project folder.
    run: () => void newSession({ cwd: project()?.root }),
  },
  {
    id: "session.next",
    category: "Terminal",
    title: "Next Session",
    enabled: () => sessions().length > 1,
    run: () => cycle(1),
  },
  {
    id: "session.previous",
    category: "Terminal",
    title: "Previous Session",
    enabled: () => sessions().length > 1,
    run: () => cycle(-1),
  },
  {
    id: "session.close",
    category: "Terminal",
    title: "Close Session",
    enabled: hasActive,
    run: () => {
      const s = activeSession();
      if (s) void closeSession(s.id);
    },
  },
  {
    id: "session.restart",
    category: "Terminal",
    title: "Restart Session",
    enabled: () => {
      const st = activeSession()?.status;
      return st === "exited" || st === "failed";
    },
    run: () => {
      const s = activeSession();
      if (s) restartSession(s.id);
    },
  },
  {
    id: "session.rename",
    category: "Terminal",
    title: "Rename Session",
    enabled: hasActive,
    run: () => setRenamingId(activeSession()?.id ?? null),
  },
  {
    id: "terminal.copy",
    category: "Terminal",
    title: "Copy Selection",
    hidden: true,
    enabled: hasActive,
    run: () => copySelection(),
  },
  {
    id: "terminal.paste",
    category: "Terminal",
    title: "Paste",
    hidden: true,
    enabled: hasActive,
    run: () => pasteClipboard(),
  },
];

export { focusActiveTerminal };
