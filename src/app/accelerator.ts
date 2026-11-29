/** Keybinding chords as native menu accelerators (src/app/menu.ts). */

/** Commands whose key may be a native accelerator: the same action
 *  wherever focus is (see src/app/menu.ts). */
export const NATIVE_KEYS = new Set([
  "quickOpen.show",
  "quickOpen.commands",
  "project.open",
  "project.clone",
  "project.new",
  "layout.toggleTerminal",
  "layout.toggleExplorer",
  "session.new",
  "session.newWithProfile",
  "session.split",
  "session.unsplit",
  "session.next",
  "session.previous",
  "git.openChanges",
  "search.findInFiles",
  "settings.show",
  "view.zoomIn",
  "view.zoomOut",
  "view.zoomReset",
  "editor.save",
  "editor.saveAll",
]);

const KEY_NAMES: Record<string, string> = {
  up: "ArrowUp",
  down: "ArrowDown",
  left: "ArrowLeft",
  right: "ArrowRight",
  enter: "Enter",
  escape: "Escape",
  tab: "Tab",
  backspace: "Backspace",
  delete: "Delete",
  space: "Space",
};

/** "cmd+shift+p" → "Cmd+Shift+P" (Tauri accelerator syntax). */
export function toAccelerator(chord: string): string | undefined {
  const parts = chord.split("+");
  // "cmd+=" and "cmd+-" style keys: the key itself may be "+"/"-"/"=".
  const key = parts.pop();
  if (!key) return undefined;
  const mods = parts.map(
    (m) => ({ cmd: "Cmd", ctrl: "Ctrl", alt: "Alt", shift: "Shift" })[m] ?? null,
  );
  if (mods.some((m) => m === null)) return undefined;
  const k = KEY_NAMES[key] ?? (key.length === 1 ? key.toUpperCase() : key);
  return [...(mods as string[]), k].join("+");
}
