/**
 * Key chords: parsing user strings ("cmd+shift+]"), normalizing keyboard
 * events, and formatting labels. Keys come from `KeyboardEvent.code`, so
 * chords work the same on every keyboard layout and Shift does not change
 * the key ("shift+]" stays "]", never "}").
 */

export type Platform = "mac" | "linux" | "windows";

export interface Chord {
  cmd: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  key: string;
}

const MODIFIER_ALIASES: Record<string, keyof Omit<Chord, "key">> = {
  cmd: "cmd",
  command: "cmd",
  meta: "cmd",
  super: "cmd",
  win: "cmd",
  ctrl: "ctrl",
  control: "ctrl",
  alt: "alt",
  option: "alt",
  opt: "alt",
  shift: "shift",
};

const KEY_ALIASES: Record<string, string> = {
  return: "enter",
  esc: "escape",
  del: "delete",
  spacebar: "space",
  " ": "space",
  arrowup: "up",
  arrowdown: "down",
  arrowleft: "left",
  arrowright: "right",
  plus: "=",
};

const CODE_TO_KEY: Record<string, string> = {
  BracketLeft: "[",
  BracketRight: "]",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Backquote: "`",
  Minus: "-",
  Equal: "=",
  Enter: "enter",
  NumpadEnter: "enter",
  Backspace: "backspace",
  Delete: "delete",
  Escape: "escape",
  Tab: "tab",
  Space: "space",
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  Home: "home",
  End: "end",
  PageUp: "pageup",
  PageDown: "pagedown",
};

/** Parse "Cmd+Shift+]" → Chord. Returns null for an invalid chord. */
export function parseChord(text: string): Chord | null {
  const chord: Chord = { cmd: false, ctrl: false, alt: false, shift: false, key: "" };
  // Split on "+" but allow "+" itself as the final key ("ctrl++").
  const parts = text
    .trim()
    .toLowerCase()
    .split(/\+(?!$)/);
  for (const [i, raw] of parts.entries()) {
    const part = raw.trim();
    const mod = MODIFIER_ALIASES[part];
    if (mod && i < parts.length - 1) {
      chord[mod] = true;
    } else if (i === parts.length - 1) {
      chord.key = KEY_ALIASES[part] ?? part;
    } else {
      return null;
    }
  }
  return chord.key ? chord : null;
}

export function chordToString(c: Chord): string {
  return [c.cmd && "cmd", c.ctrl && "ctrl", c.alt && "alt", c.shift && "shift", c.key]
    .filter(Boolean)
    .join("+");
}

/** Canonical form of a user chord string, or null if invalid. */
export function normalizeChord(text: string): string | null {
  const c = parseChord(text);
  return c ? chordToString(c) : null;
}

/** Event fields we need; a subset of KeyboardEvent so tests can pass plain objects. */
export interface KeyEventLike {
  code: string;
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

const MODIFIER_CODES = /^(Meta|Control|Alt|Shift|OS|CapsLock|Fn)/;

/** Keyboard event → canonical chord string, or null for a bare modifier press. */
export function eventToChord(e: KeyEventLike): string | null {
  if (MODIFIER_CODES.test(e.code)) return null;
  let key: string | undefined;
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3).toLowerCase();
  else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
  else if (/^Numpad\d$/.test(e.code)) key = e.code.slice(6);
  else if (/^F\d{1,2}$/.test(e.code)) key = e.code.toLowerCase();
  else key = CODE_TO_KEY[e.code];
  // Unknown code (e.g. IntlBackslash): fall back to the produced character.
  if (!key) key = e.key.length === 1 ? e.key.toLowerCase() : e.key.toLowerCase();
  if (!key) return null;
  return chordToString({
    cmd: e.metaKey,
    ctrl: e.ctrlKey,
    alt: e.altKey,
    shift: e.shiftKey,
    key,
  });
}

const MAC_SYMBOLS: Record<string, string> = {
  enter: "↵",
  backspace: "⌫",
  delete: "⌦",
  escape: "esc",
  tab: "⇥",
  up: "↑",
  down: "↓",
  left: "←",
  right: "→",
  space: "Space",
};

/** Human label: "⌘⇧P" on macOS, "Ctrl+Shift+P" elsewhere. */
export function formatChord(chord: string, platform: Platform): string {
  const c = parseChord(chord);
  if (!c) return chord;
  const keyLabel = (k: string) =>
    k.length === 1 ? k.toUpperCase() : k.charAt(0).toUpperCase() + k.slice(1);
  if (platform === "mac") {
    const key = MAC_SYMBOLS[c.key] ?? keyLabel(c.key);
    return `${c.ctrl ? "⌃" : ""}${c.alt ? "⌥" : ""}${c.shift ? "⇧" : ""}${c.cmd ? "⌘" : ""}${key}`;
  }
  const parts = [c.ctrl && "Ctrl", c.cmd && "Win", c.alt && "Alt", c.shift && "Shift"];
  return [...parts.filter(Boolean), keyLabel(c.key)].join("+");
}

export function detectPlatform(nav: { userAgent: string } = navigator): Platform {
  const ua = nav.userAgent;
  if (/Mac|iPhone|iPad/.test(ua)) return "mac";
  if (/Win/.test(ua)) return "windows";
  return "linux";
}
