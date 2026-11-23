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
  ["layout.toggleTerminal", "cmd+j", "ctrl+shift+j"],
  ["session.new", "cmd+t", "ctrl+shift+t"],
  ["session.split", "cmd+\\", "ctrl+shift+\\"],
  ["session.unsplit", "cmd+shift+\\", "ctrl+shift+alt+\\"],
  ["session.newWithProfile", "cmd+shift+t", "ctrl+shift+alt+t"],
  ["session.next", "cmd+shift+]", "ctrl+shift+]"],
  ["session.previous", "cmd+shift+[", "ctrl+shift+["],
  ["focus.editor", "cmd+1", "ctrl+shift+1"],
  ["focus.terminal", "cmd+2", "ctrl+shift+2"],
  ["layout.toggleExplorer", "cmd+b", "ctrl+shift+b"],
  ["git.openChanges", "cmd+shift+g", "ctrl+shift+g"],
  ["search.findInFiles", "cmd+shift+f", "ctrl+shift+f"],
  ["settings.show", "cmd+,", "ctrl+,"],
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
  ["agent.sendSelection", "cmd+enter", "ctrl+enter", "editor"],
  ["agent.sendPath", "cmd+shift+enter", "ctrl+shift+enter", "editor"],
  // Explorer
  ["agent.sendPath", "cmd+shift+enter", "ctrl+shift+enter", "explorer"],
  ["explorer.rename", "enter", "f2", "explorer"],
  ["explorer.delete", "cmd+backspace", "delete", "explorer"],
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
];

export function defaultKeybindings(platform: Platform): KeybindingEntry[] {
  return ROWS.flatMap(([command, mac, other, when]) => {
    const key = platform === "mac" ? mac : other;
    return key ? [{ key, command, ...(when ? { when } : {}) }] : [];
  });
}
