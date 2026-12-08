/**
 * Right-click menu on the editor text (Zed's layout, limited to what tergen
 * can do: no language server, so no Go to Definition / Rename Symbol).
 */
import type { EditorView } from "@codemirror/view";
import { keymap, registry } from "../app/commands";
import { platform, showToast } from "../app/state";
import { openInTerminal } from "../explorer/fileOps";
import { openFileHistory } from "../git/FileHistory";
import { openLocalHistory } from "../git/localHistoryOpen";
import { gitState } from "../git/store";
import { errorMessage, ipc } from "../ipc";
import { type MenuItem, showMenu } from "../layout/Menu";
import { settings } from "../settings/store";
import { revealLabel } from "./format";
import { activeTab, editorView } from "./tabs";

const mod = platform === "mac" ? "cmd" : "ctrl";

/** Selected text, with the shared leading indentation removed (Zed's Copy and Trim). */
export function trimIndent(text: string): string {
  const lines = text.split("\n");
  const indents = lines.filter((l) => l.trim()).map((l) => l.match(/^[ \t]*/)?.[0].length ?? 0);
  const cut = indents.length ? Math.min(...indents) : 0;
  return lines
    .map((l) => l.slice(Math.min(cut, l.match(/^[ \t]*/)?.[0].length ?? 0)))
    .join("\n")
    .trim();
}

const selectedText = (v: EditorView) =>
  v.state.selection.ranges.map((r) => v.state.sliceDoc(r.from, r.to)).join("\n");

async function copy(text: string, done?: string) {
  try {
    await ipc.clipboardWrite(text);
    if (done) showToast(done);
  } catch (e) {
    showToast(errorMessage(e), "error");
  }
}

async function cut(v: EditorView) {
  await copy(selectedText(v));
  v.dispatch(v.state.replaceSelection(""), { userEvent: "delete.cut", scrollIntoView: true });
  v.focus();
}

async function paste(v: EditorView) {
  try {
    const text = await ipc.clipboardRead();
    v.dispatch(v.state.replaceSelection(text), { userEvent: "input.paste", scrollIntoView: true });
    v.focus();
  } catch (e) {
    showToast(errorMessage(e), "error");
  }
}

async function copyPermalink(path: string, v: EditorView) {
  const sel = v.state.selection.main;
  const start = v.state.doc.lineAt(sel.from).number;
  // A selection ending at a line start doesn't include that line.
  const endLine = v.state.doc.lineAt(sel.to);
  const end = sel.to > sel.from && endLine.from === sel.to ? endLine.number - 1 : endLine.number;
  try {
    const url = await ipc.gitPermalink(path, start, Math.max(start, end));
    if (url) await copy(url, "Copied permalink");
    else showToast("This repository has no remote to link to.", "error");
  } catch (e) {
    showToast(errorMessage(e), "error");
  }
}

/** Show the menu for a right-click on the editor text. */
export function showEditorMenu(e: MouseEvent): void {
  const v = editorView();
  const t = activeTab();
  if (!v || !t || t.kind !== "text") return;
  e.preventDefault();

  // Like Zed / VS Code: a click outside the selection moves the cursor there.
  const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
  if (pos !== null && !v.state.selection.ranges.some((r) => r.from <= pos && pos <= r.to))
    v.dispatch({ selection: { anchor: pos }, userEvent: "select" });

  // Selection commands only run on a focused editor; the menu takes focus.
  v.focus();

  const chord = (id: string) => keymap().chordFor(id, "editor") ?? keymap().chordFor(id);
  const cmd = (id: string, label: string): MenuItem => ({
    label,
    chord: chord(id),
    disabled: !registry.isRunnable(id),
    run: () => {
      v.focus();
      registry.execute(id);
    },
  });
  const hasSel = v.state.selection.ranges.some((r) => !r.empty);
  const readOnly = v.state.readOnly || !!t.readOnly;
  const project = t.source === "project" && !t.diff;
  const repo = project && gitState()?.state === "repo";
  const sep: MenuItem = { separator: true };

  const items: MenuItem[] = [
    cmd("editor.find", "Find"),
    cmd("editor.replace", "Replace"),
    cmd("editor.goToLine", "Go to Line…"),
    sep,
    cmd("selection.toggleComment", "Toggle Line Comment"),
    cmd("selection.allOccurrences", "Select All Occurrences"),
    cmd("selection.expand", "Expand Selection"),
    sep,
    hasSel
      ? cmd("agent.sendSelection", "Send Selection to Agent")
      : cmd("agent.sendPath", "Send File Path to Agent"),
    sep,
    {
      label: "Cut",
      chord: `${mod}+x`,
      disabled: !hasSel || readOnly,
      run: () => void cut(v),
    },
    { label: "Copy", chord: `${mod}+c`, disabled: !hasSel, run: () => void copy(selectedText(v)) },
    {
      label: "Copy and Trim",
      disabled: !hasSel,
      run: () => void copy(trimIndent(selectedText(v))),
    },
    { label: "Paste", chord: `${mod}+v`, disabled: readOnly, run: () => void paste(v) },
  ];
  if (project) {
    items.push(
      sep,
      {
        label: revealLabel(platform),
        run: () => ipc.reveal(t.path).catch((err) => showToast(errorMessage(err), "error")),
      },
      { label: "Open in Terminal", run: () => void openInTerminal(t.path) },
      {
        label: "Copy Path",
        run: () =>
          void ipc
            .absolutePath(t.path)
            .then((p) => copy(p))
            .catch((err) => showToast(errorMessage(err), "error")),
      },
      { label: "Copy Relative Path", run: () => void copy(t.path) },
    );
    if (repo)
      items.push(
        { label: "Copy Permalink to Line", run: () => void copyPermalink(t.path, v) },
        { label: "View File History", run: () => openFileHistory(t.path) },
      );
    if (settings()["localHistory.enabled"])
      items.push({ label: "Open Local History", run: () => openLocalHistory(t.path) });
  }
  showMenu(e.clientX, e.clientY, items);
}
