/**
 * Default keybindings (features.md §11.2). Commands that are not registered
 * yet (later phases) are harmless: their keys are not consumed.
 */
import type { KeybindingEntry } from "./keybindings";
import type { Platform } from "./keys";

type Row = [command: string, mac: string, other: string, when?: KeybindingEntry["when"]];

const ROWS: Row[] = [
  // Global
  ["quickOpen.show", "cmd+p", "ctrl+shift+p"],
  ["quickOpen.commands", "cmd+shift+p", "ctrl+shift+alt+p"],
  ["project.open", "cmd+o", "ctrl+shift+o"],
  ["project.clone", "cmd+shift+o", "ctrl+shift+alt+o"],
  ["project.new", "cmd+n", "ctrl+shift+n"],
  ["layout.toggleTerminal", "cmd+j", "ctrl+shift+j"],
  ["session.new", "cmd+t", "ctrl+shift+t"],
  ["session.split", "cmd+\\", "ctrl+shift+\\"],
  ["session.unsplit", "cmd+shift+\\", "ctrl+shift+alt+\\"],
  ["session.newWithProfile", "cmd+shift+t", "ctrl+shift+alt+t"],
  ["session.next", "cmd+shift+]", "ctrl+shift+]"],
  ["session.previous", "cmd+shift+[", "ctrl+shift+["],
  ["focus.editor", "cmd+1", "ctrl+shift+1"],
  ["focus.terminal", "cmd+2", "ctrl+shift+2"],
  // Welcome screen only (enabled when no project is open); listed after the
  // focus keys so they win there.
  ["project.openRecent1", "cmd+1", "ctrl+shift+1"],
  ["project.openRecent2", "cmd+2", "ctrl+shift+2"],
  ["project.openRecent3", "cmd+3", "ctrl+shift+3"],
  ["project.openRecent4", "cmd+4", "ctrl+shift+4"],
  ["layout.toggleExplorer", "cmd+b", "ctrl+shift+b"],
  ["git.openChanges", "cmd+shift+g", "ctrl+shift+g"],
  ["search.findInFiles", "cmd+shift+f", "ctrl+shift+f"],
  ["settings.show", "cmd+,", "ctrl+,"],
  ["view.zoomIn", "cmd+=", "ctrl+shift+="],
  ["view.zoomOut", "cmd+-", "ctrl+shift+-"],
  ["view.zoomReset", "cmd+0", "ctrl+shift+0"],
  // Terminal (must be terminal-safe: Cmd on macOS, Ctrl+Shift elsewhere).
  // macOS copy/paste come from the Edit menu, so they have no binding here.
  ["session.restart", "cmd+r", "ctrl+shift+r", "terminal"],
  ["terminal.copy", "", "ctrl+shift+c", "terminal"],
  ["terminal.paste", "", "ctrl+shift+v", "terminal"],
  // Editor
  ["editor.save", "cmd+s", "ctrl+s", "editor"],
  ["editor.saveAll", "cmd+alt+s", "ctrl+alt+s", "editor"],
  ["editor.closeTab", "cmd+w", "ctrl+w", "editor"],
  ["editor.nextTab", "ctrl+tab", "ctrl+tab", "editor"],
  ["editor.previousTab", "ctrl+shift+tab", "ctrl+shift+tab", "editor"],
  ["editor.find", "cmd+f", "ctrl+f", "editor"],
  ["editor.replace", "cmd+alt+f", "ctrl+h", "editor"],
  ["editor.goToLine", "cmd+l", "ctrl+g", "editor"],
  ["editor.togglePreview", "cmd+shift+v", "ctrl+shift+v", "editor"],
  ["editor.navigateBack", "ctrl+-", "alt+left", "editor"],
  ["editor.navigateForward", "ctrl+shift+-", "alt+right", "editor"],
  ["editor.formatDocument", "shift+alt+f", "shift+alt+f", "editor"],
  ["editor.nextProblem", "f8", "f8", "editor"],
  ["editor.previousProblem", "shift+f8", "shift+f8", "editor"],
  ["editor.goToDefinition", "f12", "f12", "editor"],
  ["editor.findReferences", "shift+f12", "shift+f12", "editor"],
  ["agent.sendSelection", "cmd+enter", "ctrl+enter", "editor"],
  ["agent.sendPath", "cmd+shift+enter", "ctrl+shift+enter", "editor"],
  // Explorer
  ["agent.sendPath", "cmd+shift+enter", "ctrl+shift+enter", "explorer"],
  ["explorer.rename", "enter", "f2", "explorer"],
  ["explorer.delete", "cmd+backspace", "delete", "explorer"],
  // File clipboard: commands are off while a rename box is open, so these
  // keys still reach the text field then.
  ["explorer.copy", "cmd+c", "ctrl+c", "explorer"],
  ["explorer.cut", "cmd+x", "ctrl+x", "explorer"],
  ["explorer.paste", "cmd+v", "ctrl+v", "explorer"],
  ["explorer.duplicate", "cmd+d", "ctrl+d", "explorer"],
  ["explorer.copyPath", "cmd+alt+c", "ctrl+alt+c", "explorer"],
  ["explorer.copyRelativePath", "cmd+alt+shift+c", "ctrl+alt+shift+c", "explorer"],
  ["explorer.reveal", "cmd+alt+r", "ctrl+alt+r", "explorer"],
  // Changes panel (a list, not a text field, so single keys are safe)
  ["git.commitStaged", "cmd+enter", "ctrl+enter", "changes"],
  ["changes.openSelected", "enter", "enter", "changes"],
  ["git.stageFile", "s", "s", "changes"],
  ["git.discardFile", "x", "x", "changes"],
  ["git.undoDiscard", "u", "u", "changes"],
  // Diff view (read-only, so single keys are safe)
  ["diff.nextHunk", "j", "j", "diff"],
  ["diff.previousHunk", "k", "k", "diff"],
  ["git.stageHunk", "s", "s", "diff"],
  ["git.discardHunk", "x", "x", "diff"],
  ["git.stageFile", "shift+s", "shift+s", "diff"],
  ["git.discardFile", "shift+x", "shift+x", "diff"],
  ["git.undoDiscard", "u", "u", "diff"],
  ["agent.sendHunk", "a", "a", "diff"],
  ["agent.sendHunkWithNote", "shift+a", "shift+a", "diff"],
  ["diff.openFileAtHunk", "enter", "enter", "diff"],
  ["git.focusChanges", "escape", "escape", "diff"],
  ["editor.closeTab", "cmd+w", "ctrl+w", "diff"],
  ["editor.nextTab", "ctrl+tab", "ctrl+tab", "diff"],
  ["editor.previousTab", "ctrl+shift+tab", "ctrl+shift+tab", "diff"],
  ["editor.navigateBack", "ctrl+-", "alt+left", "diff"],
  ["editor.navigateForward", "ctrl+shift+-", "alt+right", "diff"],
];

export function defaultKeybindings(platform: Platform): KeybindingEntry[] {
  return ROWS.flatMap(([command, mac, other, when]) => {
    const key = platform === "mac" ? mac : other;
    return key ? [{ key, command, ...(when ? { when } : {}) }] : [];
  });
}
