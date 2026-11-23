/**
 * The theme in effect (features.md §10): the picker's preview while browsing,
 * else the OS light/dark pair when `theme.followSystem`, else `theme`.
 */
import { createMemo, createRoot, createSignal } from "solid-js";
import { showToast } from "../app/state";
import { errorMessage, ipc } from "../ipc";
import { settings } from "../settings/store";
import { BUILTIN_THEMES, resolveTheme } from ".";
import type { Theme } from "./schema";

const query =
  typeof window !== "undefined" && window.matchMedia
    ? window.matchMedia("(prefers-color-scheme: dark)")
    : null;
const [osDark, setOsDark] = createSignal(query?.matches ?? true);
query?.addEventListener("change", (e) => setOsDark(e.matches));

const [preview, setPreview] = createSignal<string | null>(null);

export { preview, setPreview };

/** Pure choice, for tests. */
export function pickThemeId(
  s: { theme: string; "theme.followSystem": boolean; "theme.dark": string; "theme.light": string },
  dark: boolean,
  previewId: string | null,
): string {
  if (previewId) return previewId;
  if (s["theme.followSystem"]) return dark ? s["theme.dark"] : s["theme.light"];
  return s.theme;
}

export const activeThemeId = (): string => pickThemeId(settings(), osDark(), preview());

export const activeTheme = createRoot(() => createMemo((): Theme => resolveTheme(activeThemeId())));

export const themeList = (): Theme[] => Object.values(BUILTIN_THEMES);

/**
 * Keep a picked theme. With OS-follow on, it becomes the dark or light half
 * of the pair (by its type), so the choice sticks for that appearance.
 */
export async function chooseTheme(id: string): Promise<void> {
  const t = BUILTIN_THEMES[id];
  if (!t) return;
  const key = settings()["theme.followSystem"]
    ? t.type === "dark"
      ? "theme.dark"
      : "theme.light"
    : "theme";
  try {
    await ipc.settingsSet(key, id);
  } catch (e) {
    showToast(errorMessage(e), "error", 8000);
  } finally {
    setPreview(null);
  }
}
