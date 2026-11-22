/**
 * Commit staged changes (plan.md Phase 8). The message can be drafted by the
 * user's agent CLI run headless on the staged diff; the user edits it before
 * committing. `git commit` runs with the user's config and hooks.
 */
import { createEffect, createRoot, createSignal, on } from "solid-js";
import { setSidebarTab, setSidebarVisible, showToast } from "../app/state";
import type { Command } from "../commands/registry";
import { type CommitResult, type DraftAgent, errorMessage, ipc } from "../ipc";
import { project } from "../project/store";
import { settings } from "../settings/store";
import { busy, gitStatus, refreshGit } from "./store";

const [message, setMessage] = createSignal("");
const [agents, setAgents] = createSignal<DraftAgent[]>([]);
/** Agent drafting right now. */
const [drafting, setDrafting] = createSignal<DraftAgent | null>(null);
const [committing, setCommitting] = createSignal(false);
/** Output of a refused commit (hook or git), shown under the box. */
const [failure, setFailure] = createSignal<CommitResult | null>(null);

export { agents, committing, drafting, failure, message, setFailure, setMessage };

export const stagedCount = (): number => gitStatus()?.staged.length ?? 0;

export const canCommit = (): boolean =>
  stagedCount() > 0 && message().trim().length > 0 && !committing() && !busy() && !drafting();

export function loadAgents(): void {
  ipc
    .commitAgents()
    .then(setAgents)
    .catch(() => setAgents([]));
}

createRoot(() => {
  // Installed agents and the preferred one depend on settings.
  createEffect(
    on(
      () => [
        settings()["git.commitAgent"],
        settings()["agent.defaultProfile"],
        settings().profiles,
      ],
      () => loadAgents(),
    ),
  );
  // A new project starts with an empty box.
  createEffect(
    on(
      () => project()?.root,
      () => {
        setMessage("");
        setFailure(null);
        if (drafting()) void ipc.commitDraftCancel();
      },
    ),
  );
});

let draftSeq = 0;

/** Draft the message with `agent` (default: the preferred one). */
export async function draftMessage(agent = agents()[0]): Promise<void> {
  if (!agent || drafting()) return;
  const previous = message();
  const n = ++draftSeq;
  setDrafting(agent);
  setFailure(null);
  try {
    const text = await ipc.commitDraft(agent.id);
    if (n !== draftSeq) return;
    setMessage(text);
    if (previous.trim() && previous !== text) {
      showToast(`Message drafted by ${agent.name}`, "info", 8000, {
        label: "Undo",
        run: () => setMessage(previous),
      });
    }
    focusMessage(true);
  } catch (e) {
    if (n !== draftSeq) return;
    const msg = errorMessage(e);
    if (msg !== "Draft cancelled.") showToast(msg, "error", 10_000);
  } finally {
    if (n === draftSeq) setDrafting(null);
  }
}

export function cancelDraft(): void {
  draftSeq++;
  setDrafting(null);
  void ipc.commitDraftCancel();
}

export function focusMessage(end = false): void {
  queueMicrotask(() => {
    const el = document.querySelector<HTMLTextAreaElement>(".commit-message");
    if (!el) return;
    el.focus();
    if (end) el.setSelectionRange(el.value.length, el.value.length);
  });
}

export async function commitStaged(): Promise<void> {
  if (!canCommit()) {
    if (stagedCount() > 0 && !message().trim()) focusMessage();
    return;
  }
  setCommitting(true);
  setFailure(null);
  try {
    const r = await ipc.gitCommit(message());
    if (r.ok) {
      setMessage("");
      showToast(`Committed ${r.oid} · ${r.subject}`);
    } else {
      setFailure(r);
    }
  } catch (e) {
    showToast(errorMessage(e), "error", 8000);
  } finally {
    setCommitting(false);
    await refreshGit();
  }
}

/** Whether a refusal came from a hook (its output usually names it). */
export function failureTitle(r: CommitResult): string {
  if (/nothing (added )?to commit/i.test(r.output)) return "Nothing to commit";
  if (r.hooks.length === 1) return `The ${r.hooks[0]} hook stopped the commit`;
  if (r.hooks.length > 1) return "A git hook stopped the commit";
  return "git refused the commit";
}

export const commitCommands: Command[] = [
  {
    id: "git.commitStaged",
    category: "Git",
    title: "Commit Staged Changes",
    enabled: () => stagedCount() > 0 && !committing(),
    run: () => {
      setSidebarVisible(true);
      setSidebarTab("changes");
      void commitStaged();
    },
  },
  {
    id: "git.draftCommitMessage",
    category: "Git",
    title: "Draft Commit Message with Agent",
    enabled: () => stagedCount() > 0 && agents().length > 0 && !drafting(),
    run: () => {
      setSidebarVisible(true);
      setSidebarTab("changes");
      void draftMessage();
    },
  },
];
