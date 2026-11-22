import { describe, expect, it } from "vitest";
import { BUILTIN_THEMES, cssVarName, resolveTheme, themeToCssVars } from ".";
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
});
