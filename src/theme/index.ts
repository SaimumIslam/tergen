import type { Theme } from "./schema";
import catppuccinLatte from "./themes/catppuccin-latte.json";
import catppuccinMocha from "./themes/catppuccin-mocha.json";
import gruvboxDark from "./themes/gruvbox-dark.json";
import light from "./themes/light.json";
import minimalDark from "./themes/minimal-dark.json";
import nord from "./themes/nord.json";
import tokyoNight from "./themes/tokyo-night.json";

/** Built-in themes (features.md §10), in picker order. */
export const BUILTIN_THEMES: Record<string, Theme> = {
  "minimal-dark": minimalDark as Theme,
  light: light as Theme,
  "tokyo-night": tokyoNight as Theme,
  "catppuccin-mocha": catppuccinMocha as Theme,
  "catppuccin-latte": catppuccinLatte as Theme,
  "gruvbox-dark": gruvboxDark as Theme,
  nord: nord as Theme,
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
