import type { Theme } from "./schema";
import minimalDark from "./themes/minimal-dark.json";

/** Built-in themes. Phase 9 adds the rest of the spec set. */
export const BUILTIN_THEMES: Record<string, Theme> = {
  "minimal-dark": minimalDark as Theme,
};

export const DEFAULT_THEME_ID = "minimal-dark";

export function resolveTheme(id: string): Theme {
  return BUILTIN_THEMES[id] ?? (BUILTIN_THEMES[DEFAULT_THEME_ID] as Theme);
}

/** `bg.window` → `--ui-bg-window`; `added.bg` in diff → `--diff-added-bg`. */
export function cssVarName(section: string, key: string): string {
  return `--${section}-${key.replace(/\./g, "-").replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
}

export function themeToCssVars(theme: Theme): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const section of ["ui", "terminal", "diff", "syntax"] as const) {
    for (const [k, v] of Object.entries(theme[section])) vars[cssVarName(section, k)] = v;
  }
  return vars;
}

export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): void {
  for (const [name, value] of Object.entries(themeToCssVars(theme))) {
    root.style.setProperty(name, value);
  }
  root.dataset.themeType = theme.type;
  root.style.colorScheme = theme.type;
}
