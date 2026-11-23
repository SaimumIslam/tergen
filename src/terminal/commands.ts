import { showToast } from "../app/state";
import type { Command } from "../commands/registry";
import { gitState } from "../git/store";
import { project } from "../project/store";
import { bringChanges, openWorktreeDialog, removeWorktree } from "../worktree/store";
import { defaultProfile } from "./profiles";
import {
  activeSession,
  closeSession,
  copySelection,
  cycle,
  focusActiveTerminal,
  MAX_SPLIT,
  moveActive,
  newSession,
  pasteClipboard,
  restartSession,
  sessions,
  setRenamingId,
  split,
  splitAdd,
  unsplit,
} from "./sessions";
import { profileMenu } from "./TerminalPane";

const hasActive = () => !!activeSession();

export const terminalCommands: Command[] = [
  {
    id: "session.new",
    category: "Terminal",
    title: "New Session",
    // Sessions start in the project folder, with the default profile.
    run: () => void newSession({ cwd: project()?.root, profile: defaultProfile().id }),
  },
  {
    id: "session.split",
    category: "Terminal",
    title: "Split Terminal",
    enabled: hasActive,
    run: () => {
      const ok = splitAdd(() => newSession({ cwd: project()?.root, profile: defaultProfile().id }));
      if (!ok && (split()?.length ?? 0) >= MAX_SPLIT)
        showToast(`Up to ${MAX_SPLIT} sessions can be shown side by side.`, "info");
    },
  },
  {
    id: "session.unsplit",
    category: "Terminal",
    title: "Unsplit Terminal",
    enabled: () => !!split(),
    run: unsplit,
  },
  {
    id: "session.moveLeft",
    category: "Terminal",
    title: "Move Session Left",
    enabled: () => sessions().length > 1,
    run: () => moveActive(-1),
  },
  {
    id: "session.moveRight",
    category: "Terminal",
    title: "Move Session Right",
    enabled: () => sessions().length > 1,
    run: () => moveActive(1),
  },
  {
    id: "session.newInWorktree",
    category: "Terminal",
    title: "New Session in Worktree…",
    enabled: () => !!project() && gitState()?.state === "repo",
    run: openWorktreeDialog,
  },
  {
    id: "session.bringWorktree",
    category: "Terminal",
    title: "Bring Worktree Changes into Project",
    enabled: () => !!activeSession()?.worktree,
    run: () => {
      const w = activeSession()?.worktree;
      if (w) void bringChanges(w);
    },
  },
  {
    id: "session.removeWorktree",
    category: "Terminal",
    title: "Remove Session's Worktree…",
    enabled: () => !!activeSession()?.worktree,
    run: () => {
      const w = activeSession()?.worktree;
      if (w) void removeWorktree(w);
    },
  },
  {
    id: "session.newShell",
    category: "Terminal",
    title: "New Shell Session",
    run: () => void newSession({ cwd: project()?.root, profile: "shell" }),
  },
  {
    id: "session.newWithProfile",
    category: "Terminal",
    title: "New Session with Profile…",
    run: () => {
      const el = document.querySelector<HTMLElement>(".new-session");
      if (el) void profileMenu(el);
    },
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
