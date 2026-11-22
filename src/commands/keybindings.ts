/**
 * Keybinding resolution (features.md §11).
 *
 * - A binding without `when` is global; with `when` it applies only while
 *   that area has focus.
 * - Scoped bindings beat global ones.
 * - User bindings beat defaults; conflicts are reported, the user binding wins.
 * - A user entry with `"command": "-some.command"` removes that default.
 * - **Terminal rule:** while a terminal has focus, only "terminal-safe"
 *   global chords are captured — `Cmd+…` on macOS, `Ctrl+Shift+…` elsewhere.
 *   Every other key, including plain `Ctrl+…`, goes to the terminal.
 */

import { normalizeChord, type Platform, parseChord } from "./keys";

export const SCOPES = ["editor", "terminal", "explorer", "diff", "changes"] as const;
export type Scope = (typeof SCOPES)[number];

export interface KeybindingEntry {
  key: string;
  command: string;
  when?: Scope;
}

export interface Binding {
  chord: string;
  command: string;
  when?: Scope;
  source: "default" | "user";
}

export interface KeymapProblem {
  message: string;
  entry?: KeybindingEntry;
}

/** Global chords allowed through to us even inside the terminal (non-mac). */
const TERMINAL_SAFE_EXCEPTIONS = new Set(["ctrl+,"]);

export function isTerminalSafe(chord: string, platform: Platform): boolean {
  const c = parseChord(chord);
  if (!c) return false;
  if (platform === "mac") return c.cmd;
  return (c.ctrl && c.shift) || TERMINAL_SAFE_EXCEPTIONS.has(chord);
}

export class Keymap {
  private byChord = new Map<string, Binding[]>();
  readonly problems: KeymapProblem[] = [];

  constructor(
    readonly platform: Platform,
    defaults: KeybindingEntry[],
    user: unknown = [],
  ) {
    for (const entry of defaults) this.add(entry, "default");
    this.applyUser(user);
  }

  private add(entry: KeybindingEntry, source: Binding["source"]): Binding | null {
    const chord = normalizeChord(entry.key);
    if (!chord) {
      this.problems.push({ message: `Invalid key "${entry.key}"`, entry });
      return null;
    }
    const binding: Binding = { chord, command: entry.command, when: entry.when, source };
    const list = this.byChord.get(chord) ?? [];
    list.push(binding);
    this.byChord.set(chord, list);
    return binding;
  }

  private applyUser(user: unknown) {
    if (!Array.isArray(user)) {
      this.problems.push({ message: "keybindings.json must be an array" });
      return;
    }
    for (const raw of user) {
      const entry = validateEntry(raw);
      if (typeof entry === "string") {
        this.problems.push({ message: entry });
        continue;
      }
      if (entry.command.startsWith("-")) {
        this.remove(entry);
        continue;
      }
      const chord = normalizeChord(entry.key);
      const clashes = chord
        ? (this.byChord.get(chord) ?? []).filter(
            (b) => b.when === entry.when && b.command !== entry.command,
          )
        : [];
      for (const clash of clashes) {
        this.problems.push({
          message: `"${entry.key}"${entry.when ? ` (${entry.when})` : ""} was bound to ${clash.command}; now runs ${entry.command}.`,
          entry,
        });
      }
      // The user binding replaces clashing bindings for the same scope.
      if (chord && clashes.length) {
        this.byChord.set(
          chord,
          (this.byChord.get(chord) ?? []).filter((b) => !clashes.includes(b)),
        );
      }
      this.add(entry, "user");
    }
  }

  private remove(entry: KeybindingEntry) {
    const command = entry.command.slice(1);
    const chord = normalizeChord(entry.key);
    if (!chord) {
      this.problems.push({ message: `Invalid key "${entry.key}"`, entry });
      return;
    }
    const list = this.byChord.get(chord) ?? [];
    const kept = list.filter(
      (b) => !(b.command === command && (entry.when === undefined || b.when === entry.when)),
    );
    if (kept.length === list.length) {
      this.problems.push({ message: `Nothing to remove: ${entry.key} → ${command}`, entry });
    }
    this.byChord.set(chord, kept);
  }

  /**
   * Commands to try for a chord with `focus` active, best first. The caller
   * runs the first one that is registered and enabled.
   */
  resolve(chord: string, focus: Scope | null): string[] {
    const list = this.byChord.get(chord);
    if (!list?.length) return [];
    // Later bindings win (user after defaults), so walk from the end.
    const reversed = [...list].reverse();
    const scoped = focus ? reversed.filter((b) => b.when === focus) : [];
    let global = reversed.filter((b) => b.when === undefined);
    if (focus === "terminal" && !isTerminalSafe(chord, this.platform)) global = [];
    return [...scoped, ...global].map((b) => b.command);
  }

  /**
   * First chord bound to a command, for labels in Quick Open and tooltips.
   * With `scope`, only bindings that work there (scoped to it, or global).
   */
  chordFor(command: string, scope?: Scope): string | undefined {
    let found: Binding | undefined;
    for (const list of this.byChord.values()) {
      for (const b of list) {
        if (b.command !== command) continue;
        if (scope && b.when && b.when !== scope) continue;
        // Prefer global bindings, then user ones.
        if (!found || (found.when && !b.when) || (b.source === "user" && found.source !== "user")) {
          found = b;
        }
      }
    }
    return found?.chord;
  }
}

function validateEntry(raw: unknown): KeybindingEntry | string {
  if (typeof raw !== "object" || raw === null) return "Each keybinding must be an object";
  const { key, command, when } = raw as Record<string, unknown>;
  if (typeof key !== "string" || !key) return 'Keybinding is missing "key"';
  if (typeof command !== "string" || !command) return `Keybinding "${key}" is missing "command"`;
  if (when !== undefined && !SCOPES.includes(when as Scope)) {
    return `Keybinding "${key}": "when" must be one of ${SCOPES.join(", ")}`;
  }
  return { key, command, when: when as Scope | undefined };
}
