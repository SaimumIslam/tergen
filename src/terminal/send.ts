/**
 * Sending context to an agent session (features.md §4): selection, path,
 * hunk (with an optional note), and file drops. Text is inserted, never
 * submitted.
 */
import { createSignal } from "solid-js";
import { showToast } from "../app/state";
import { scopeOf } from "../commands/dispatcher";
import type { Command } from "../commands/registry";
import { activeTab, editorView } from "../editor/tabs";
import { selected as explorerSelected } from "../explorer/tree";
import { current } from "../git/review";
import { type DiffHunk, ipc } from "../ipc";
import { project } from "../project/store";
import { settings } from "../settings/store";
import { pathFrom, reference, shellQuote, withNote } from "./context";
import { insertText, type Session, sendTarget, sessionName, sessions } from "./sessions";

/** Changed lines of a hunk, in the new file's numbering. */
export function hunkLines(h: DiffHunk): [number, number] {
  let line = h.newStart;
  let first = 0;
  let last = 0;
  const mark = (n: number) => {
    if (!first) first = n;
    last = n;
  };
  for (const l of h.lines) {
    const c = l[0];
    if (c === "+") mark(line++);
    else if (c === "-") mark(Math.max(1, line));
    else if (c === " ") line++;
  }
  if (!first) return [Math.max(1, h.newStart), Math.max(1, h.newStart)];
  return [first, Math.max(first, last)];
}

function short(text: string): string {
  const one = text.split("\n")[0] ?? "";
  return one.length > 60 ? `${one.slice(0, 57)}…` : one;
}

/** Insert into `target` (default: last focused session) and say so. */
export function send(
  text: string,
  label: string,
  target: Session | undefined = sendTarget(),
): boolean {
  if (!target) {
    showToast("No running terminal session to send to.", "warn");
    return false;
  }
  if (!insertText(target.id, text)) {
    showToast(`${sessionName(target)} isn't running.`, "warn");
    return false;
  }
  showToast(`Sent ${short(label)} to ${sessionName(target)}`);
  return true;
}

/** A project path as the target session should see it. */
function pathFor(rel: string, target: Session | undefined): string {
  const root = project()?.root ?? "";
  return pathFrom(rel, root, target?.cwd);
}

/** Quoted path, ending with a space so the next word doesn't stick to it. */
export function sendPath(rel: string, target: Session | undefined = sendTarget()): boolean {
  const text = shellQuote(pathFor(rel, target));
  return send(`${text} `, text, target);
}

/** `path:12 ` (or `path:12-20 `) for a line range of a project file. */
export function sendLines(
  rel: string,
  from: number,
  to = from,
  target: Session | undefined = sendTarget(),
): boolean {
  const ref = reference(pathFor(rel, target), from, to);
  return send(`${ref} `, ref, target);
}

/** `path:12 error: message ` — a problem from the editor's lint layer. */
export function sendProblem(
  rel: string,
  line: number,
  message: string,
  target: Session | undefined = sendTarget(),
): boolean {
  const ref = reference(pathFor(rel, target), line, line);
  return send(`${ref} ${message.replace(/\s+/g, " ").trim()} `, `${ref} problem`, target);
}

export async function sendContents(
  rel: string,
  target: Session | undefined = sendTarget(),
): Promise<boolean> {
  const file = await ipc.readText("project", rel).catch(() => null);
  if (file?.kind !== "text") {
    showToast(`Can't insert ${rel}: it isn't a text file.`, "warn");
    return false;
  }
  return send(file.content, `contents of ${rel}`, target);
}

const scope = () => scopeOf(document.activeElement);

function editorSelection(): { path: string; from: number; to: number; text: string } | null {
  const t = activeTab();
  const v = editorView();
  if (!t || t.diff || t.source !== "project" || !v) return null;
  const { from, to } = v.state.selection.main;
  const doc = v.state.doc;
  const a = doc.lineAt(from).number;
  // A selection ending at the start of a line doesn't include that line.
  const endLine = doc.lineAt(to);
  const b = to > from && endLine.from === to ? endLine.number - 1 : endLine.number;
  const text = from === to ? doc.lineAt(from).text : doc.sliceString(from, to);
  return { path: t.path, from: a, to: Math.max(a, b), text };
}

/** Explorer selection or the active editor's file. */
function pathTarget(): string | null {
  if (scope() === "explorer") return explorerSelected() ?? null;
  const t = activeTab();
  return t && t.source === "project" ? t.path : null;
}

function currentHunk(): { path: string; ref: string } | null {
  const c = current();
  const h = c?.state.diff?.hunks[c.state.hunk];
  if (!c || !h) return null;
  const [a, b] = hunkLines(h);
  return { path: c.path, ref: reference(pathFor(c.path, sendTarget()), a, b) };
}

// ---------- hunk note composer (design 4c) ----------

export interface NoteDraft {
  ref: string;
  path: string;
  targetId: string;
}
const [noteDraft, setNoteDraft] = createSignal<NoteDraft | null>(null);

export { noteDraft, setNoteDraft };

/** Restore focus here after the composer closes. */
let returnFocus: HTMLElement | null = null;

export function closeNote(): void {
  setNoteDraft(null);
  returnFocus?.focus();
  returnFocus = null;
}

export function submitNote(note: string, targetId: string): void {
  const d = noteDraft();
  const target = sessions().find((s) => s.id === targetId);
  if (!d || !target) return;
  // The reference may differ for a session in another directory.
  const c = current();
  const h = c?.state.diff?.hunks[c.state.hunk];
  const ref = h && c?.path === d.path ? reference(pathFor(d.path, target), ...hunkLines(h)) : d.ref;
  if (send(withNote(ref, note), ref, target)) closeNote();
}

export const sendCommands: Command[] = [
  {
    id: "agent.sendSelection",
    category: "Agent",
    title: "Send Selection to Agent",
    enabled: () => !!editorSelection() && !!sendTarget(),
    run: () => {
      const sel = editorSelection();
      if (!sel) return;
      const target = sendTarget();
      const ref = reference(pathFor(sel.path, target), sel.from, sel.to);
      if (settings()["agent.sendSelectionAs"] === "contents") send(sel.text, ref, target);
      else send(`${ref} `, ref, target);
    },
  },
  {
    id: "agent.sendPath",
    category: "Agent",
    title: "Send File Path to Agent",
    enabled: () => !!pathTarget() && !!sendTarget(),
    run: () => {
      const p = pathTarget();
      if (p) sendPath(p);
    },
  },
  {
    id: "agent.sendHunk",
    category: "Agent",
    title: "Send Hunk to Agent",
    enabled: () => !!currentHunk() && !!sendTarget(),
    run: () => {
      const h = currentHunk();
      if (h) send(`${h.ref} `, h.ref);
    },
  },
  {
    id: "agent.sendHunkWithNote",
    category: "Agent",
    title: "Send Hunk to Agent with Note…",
    enabled: () => !!currentHunk() && !!sendTarget(),
    run: () => {
      const h = currentHunk();
      const target = sendTarget();
      if (!h || !target) return;
      returnFocus = document.activeElement as HTMLElement | null;
      setNoteDraft({ ref: h.ref, path: h.path, targetId: target.id });
    },
  },
];
