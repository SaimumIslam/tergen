import type { ITheme } from "@xterm/xterm";
import type { Theme } from "../theme/schema";

/** `#rgb` / `#rrggbb` → rgba() with alpha `a`; other formats pass through. */
export function withAlpha(color: string, a: number): string {
  let h = color.trim().replace(/^#/, "");
  if (h.length === 3) h = [...h].map((c) => c + c).join("");
  if (!/^[0-9a-f]{6}([0-9a-f]{2})?$/i.test(h)) return color;
  const n = (i: number) => Number.parseInt(h.slice(i, i + 2), 16);
  return `rgba(${n(0)}, ${n(2)}, ${n(4)}, ${a})`;
}

export function xtermTheme(theme: Theme): ITheme {
  const t = theme.terminal;
  return {
    // Same translucent pill as the app's own scrollbars (app.css).
    scrollbarSliderBackground: withAlpha(t.foreground, 0.18),
    scrollbarSliderHoverBackground: withAlpha(t.foreground, 0.32),
    scrollbarSliderActiveBackground: withAlpha(t.foreground, 0.42),
    background: t.background,
    foreground: t.foreground,
    cursor: t.cursor,
    cursorAccent: t.background,
    selectionBackground: t.selection,
    black: t.black,
    red: t.red,
    green: t.green,
    yellow: t.yellow,
    blue: t.blue,
    magenta: t.magenta,
    cyan: t.cyan,
    white: t.white,
    brightBlack: t.brightBlack,
    brightRed: t.brightRed,
    brightGreen: t.brightGreen,
    brightYellow: t.brightYellow,
    brightBlue: t.brightBlue,
    brightMagenta: t.brightMagenta,
    brightCyan: t.brightCyan,
    brightWhite: t.brightWhite,
  };
}
