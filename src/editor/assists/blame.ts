/**
 * Feature 4 — inline blame on the cursor line (GitLens). Blame is read from
 * git when the file opens, saves, or HEAD moves (cached in the backend by
 * path + HEAD + mtime); edits since then are tracked here, so changed lines
 * say "Not committed yet" without asking git again.
 */
import { type EditorState, type Extension, StateEffect, StateField } from "@codemirror/state";
import { type EditorView, ViewPlugin } from "@codemirror/view";
import { createEffect, createRoot, on } from "solid-js";
import { showToast } from "../../app/state";
import { gitVersion } from "../../git/store";
import { ipc } from "../../ipc";
import { assistsIpc, type Blame, type BlameCommit } from "../../ipc/assists";
import { showMenu } from "../../layout/Menu";
import { onSaved, tabs } from "../tabs";
import { fileCtx } from "./context";
import { type Hint, hintProvider } from "./inlineHints";

/** Line → commit index; -1 = changed since the blame was read. */
interface BlameState {
  commits: BlameCommit[];
  lines: number[];
}

const setBlame = StateEffect.define<Blame | null>();

export const blameField = StateField.define<BlameState | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) {
      if (e.is(setBlame)) {
        const b = e.value;
        if (!b) return null;
        const lines = b.lines.slice(0, tr.state.doc.lines);
        while (lines.length < tr.state.doc.lines) lines.push(-1);
        return { commits: b.commits, lines };
      }
    }
    if (!value || !tr.docChanged) return value;
    // Shift line entries through the edit; touched lines become -1.
    let lines = value.lines;
    const edits: { fromLine: number; toLine: number; newLines: number }[] = [];
    tr.changes.iterChanges((fromA, toA, fromB, toB) => {
      const fromLine = tr.startState.doc.lineAt(fromA).number;
      const toLine = tr.startState.doc.lineAt(toA).number;
      const newLines = tr.state.doc.lineAt(toB).number - tr.state.doc.lineAt(fromB).number + 1;
      edits.push({ fromLine, toLine, newLines });
    });
    // Apply from the end so earlier line numbers stay valid.
    lines = lines.slice();
    for (const e of edits.reverse()) {
      lines.splice(e.fromLine - 1, e.toLine - e.fromLine + 1, ...Array(e.newLines).fill(-1));
    }
    return { commits: value.commits, lines };
  },
});

const DAY = 86_400;

/** "3 days ago", "2 months ago". */
export function ago(at: number, now = Date.now() / 1000): string {
  const s = Math.max(0, now - at);
  const unit = (n: number, u: string) => `${n} ${u}${n === 1 ? "" : "s"} ago`;
  if (s < 60) return "just now";
  if (s < 3600) return unit(Math.floor(s / 60), "minute");
  if (s < DAY) return unit(Math.floor(s / 3600), "hour");
  if (s < 30 * DAY) return unit(Math.floor(s / DAY), "day");
  if (s < 365 * DAY) return unit(Math.floor(s / (30 * DAY)), "month");
  return unit(Math.floor(s / (365 * DAY)), "year");
}

/** The text shown for one line's commit. */
export function blameText(c: BlameCommit | null): string {
  if (!c || c.uncommitted) return "You · Not committed yet";
  const who = c.mine ? "You" : c.author;
  const summary = c.summary.length > 60 ? `${c.summary.slice(0, 57)}…` : c.summary;
  return `${who} · ${ago(c.at)} · ${summary}`;
}

function blameDetail(c: BlameCommit): string {
  const date = new Date(c.at * 1000).toLocaleString();
  return `${c.summary}\n\n${c.author} <${c.authorMail}>\n${date}\n${c.hash.slice(0, 10)}\n\nClick for actions`;
}

function menuFor(view: EditorView, e: MouseEvent, c: BlameCommit, line: number) {
  const ctx = view.state.facet(fileCtx);
  if (!ctx) return;
  showMenu(e.clientX, e.clientY, [
    {
      label: "Open Commit",
      hint: c.hash.slice(0, 7),
      run: () =>
        void import("../../git/FileHistory").then((m) => m.openFileHistory(ctx.path, c.hash)),
    },
    {
      label: "Copy Commit Hash",
      run: () =>
        void ipc
          .clipboardWrite(c.hash)
          .then(() => showToast(`Copied ${c.hash.slice(0, 10)}`))
          .catch(() => {}),
    },
    {
      label: "Open on Remote",
      run: () =>
        void ipc
          .gitPermalink(ctx.path, line, line)
          .then((url) => (url ? ipc.openUrl(url) : showToast("No remote to open.", "warn")))
          .catch(() => showToast("No remote to open.", "warn")),
    },
  ]);
}

function cursorHint(state: EditorState): Hint[] {
  const b = state.field(blameField, false);
  if (!b || !state.selection.main.empty) return [];
  const pos = state.selection.main.head;
  const line = state.doc.lineAt(pos).number;
  const idx = b.lines[line - 1] ?? -1;
  const c = idx >= 0 ? (b.commits[idx] ?? null) : null;
  return [
    {
      pos,
      kind: "blame",
      text: blameText(c),
      detail: c && !c.uncommitted ? blameDetail(c) : "Changed since the last commit",
      onClick: c && !c.uncommitted ? (view, e) => menuFor(view, e, c, line) : undefined,
    },
  ];
}

const loader = ViewPlugin.fromClass(
  class {
    dispose: () => void;
    disposed = false;
    constructor(readonly view: EditorView) {
      const ctx = view.state.facet(fileCtx);
      const path = ctx?.path;
      const load = () => {
        if (!path || this.disposed) return;
        // Blame describes the disk: with unsaved edits, keep the tracked lines.
        if (tabs().find((t) => t.id === ctx?.tabId)?.dirty) return;
        assistsIpc
          .gitBlame(path)
          .then((b) => {
            if (this.disposed || view.state.facet(fileCtx)?.path !== path) return;
            // Blame describes the disk; edits typed since show as uncommitted.
            view.dispatch({ effects: setBlame.of(b.lines.length ? b : null) });
          })
          .catch(() => {});
      };
      const offSave = onSaved((p) => p === path && load());
      const offGit = createRoot((d) => {
        createEffect(on(gitVersion, load, { defer: true }));
        return d;
      });
      this.dispose = () => {
        offSave();
        offGit();
      };
      // Opening a tab is not urgent: let the text paint first.
      setTimeout(load, 150);
    }
    destroy() {
      this.disposed = true;
      this.dispose();
    }
  },
);

export const inlineBlame: Extension = [blameField, hintProvider.of(cursorHint), loader];
