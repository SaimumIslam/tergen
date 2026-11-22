/**
 * Window-level key handling. Runs in the capture phase, before xterm.js or
 * CodeMirror see the key, and consumes it only when a binding runs.
 */
import type { Keymap, Scope } from "./keybindings";
import { SCOPES } from "./keybindings";
import { eventToChord } from "./keys";
import type { CommandRegistry } from "./registry";

/** Focus area of an element: nearest ancestor with `data-scope`. */
export function scopeOf(el: Element | null): Scope | null {
  const scope = el?.closest<HTMLElement>("[data-scope]")?.dataset.scope;
  return scope && (SCOPES as readonly string[]).includes(scope) ? (scope as Scope) : null;
}

function isPlainTextInput(el: Element | null): boolean {
  return (
    el instanceof HTMLInputElement ||
    el instanceof HTMLTextAreaElement ||
    (el instanceof HTMLElement && el.isContentEditable)
  );
}

export function installKeyDispatcher(
  getKeymap: () => Keymap,
  registry: CommandRegistry,
  target: Window = window,
): () => void {
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing) return;
    const chord = eventToChord(e);
    if (!chord) return;
    const active = document.activeElement;
    const scope = scopeOf(active);
    // Outside a known area (e.g. a dialog's text field), don't steal plain typing.
    const hasModifier = e.metaKey || e.ctrlKey || e.altKey;
    if (!scope && !hasModifier && isPlainTextInput(active)) return;

    for (const command of getKeymap().resolve(chord, scope)) {
      if (registry.execute(command)) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
    }
  };
  target.addEventListener("keydown", onKeyDown, { capture: true });
  return () => target.removeEventListener("keydown", onKeyDown, { capture: true });
}
