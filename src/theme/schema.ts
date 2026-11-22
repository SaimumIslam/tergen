/**
 * Theme format. Themes are plain JSON so custom theme files (V2) need no new
 * format. One theme covers UI, terminal ANSI palette, diff, and syntax colors.
 */

export const UI_KEYS = [
  "bg.window",
  "bg.chrome",
  "bg.bar",
  "bg.panel",
  "bg.hover",
  "bg.active",
  "border",
  "border.strong",
  "border.overlay",
  "text",
  "text.strong",
  "text.muted",
  "text.subtle",
  "text.faint",
  "accent.attention",
  "accent.focus",
  "accent.success",
  "accent.danger",
  "button.primary.bg",
  "button.primary.fg",
  "scrollbar",
  "selection",
  "shadow",
] as const;

export const TERMINAL_KEYS = [
  "background",
  "foreground",
  "cursor",
  "selection",
  "black",
  "red",
  "green",
  "yellow",
  "blue",
  "magenta",
  "cyan",
  "white",
  "brightBlack",
  "brightRed",
  "brightGreen",
  "brightYellow",
  "brightBlue",
  "brightMagenta",
  "brightCyan",
  "brightWhite",
] as const;

export const DIFF_KEYS = [
  "added.bg",
  "added.word",
  "added.stripe",
  "removed.bg",
  "removed.word",
  "removed.stripe",
  "lineNumber",
] as const;

export const SYNTAX_KEYS = [
  "keyword",
  "string",
  "number",
  "function",
  "type",
  "property",
  "variable",
  "comment",
  "punctuation",
  "operator",
] as const;

export type UiKey = (typeof UI_KEYS)[number];
export type TerminalKey = (typeof TERMINAL_KEYS)[number];
export type DiffKey = (typeof DIFF_KEYS)[number];
export type SyntaxKey = (typeof SYNTAX_KEYS)[number];

export interface Theme {
  id: string;
  name: string;
  type: "dark" | "light";
  ui: Record<UiKey, string>;
  terminal: Record<TerminalKey, string>;
  diff: Record<DiffKey, string>;
  syntax: Record<SyntaxKey, string>;
}

/** Returns the keys missing from a theme section, for validating theme files. */
export function missingKeys(theme: Partial<Theme>): string[] {
  const sections: [string, readonly string[], Record<string, string> | undefined][] = [
    ["ui", UI_KEYS, theme.ui],
    ["terminal", TERMINAL_KEYS, theme.terminal],
    ["diff", DIFF_KEYS, theme.diff],
    ["syntax", SYNTAX_KEYS, theme.syntax],
  ];
  return sections.flatMap(([name, keys, values]) =>
    keys.filter((k) => !values?.[k]).map((k) => `${name}.${k}`),
  );
}
