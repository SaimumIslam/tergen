import { describe, expect, it } from "vitest";
import { BUILTIN_THEMES, cssVarName, resolveTheme, themeToCssVars } from ".";
import { pickThemeId } from "./active";
import { missingKeys } from "./schema";

describe("themes", () => {
  it.each(Object.values(BUILTIN_THEMES))("$id defines every key", (theme) => {
    expect(missingKeys(theme)).toEqual([]);
  });

  it("falls back to the default theme for unknown ids", () => {
    expect(resolveTheme("nope").id).toBe("minimal-dark");
  });

  it("builds css variable names", () => {
    expect(cssVarName("ui", "bg.window")).toBe("--ui-bg-window");
    expect(cssVarName("terminal", "brightBlack")).toBe("--terminal-bright-black");
    expect(themeToCssVars(resolveTheme("minimal-dark"))["--ui-accent-attention"]).toBe("#e8b04a");
  });

  it("covers the spec set", () => {
    expect(Object.keys(BUILTIN_THEMES)).toEqual([
      "minimal-dark",
      "light",
      "tokyo-night",
      "catppuccin-mocha",
      "catppuccin-latte",
      "gruvbox-dark",
      "nord",
    ]);
    for (const t of Object.values(BUILTIN_THEMES)) expect(BUILTIN_THEMES[t.id]).toBe(t);
  });

  it("picks preview, then the OS pair, then the theme", () => {
    const s = {
      theme: "nord",
      "theme.followSystem": false,
      "theme.dark": "tokyo-night",
      "theme.light": "light",
    };
    expect(pickThemeId(s, true, null)).toBe("nord");
    expect(pickThemeId({ ...s, "theme.followSystem": true }, true, null)).toBe("tokyo-night");
    expect(pickThemeId({ ...s, "theme.followSystem": true }, false, null)).toBe("light");
    expect(pickThemeId(s, true, "gruvbox-dark")).toBe("gruvbox-dark");
  });
});
