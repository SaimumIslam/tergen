/** UI layout state. Persisted per project in Phase 9 (layout restore). */
import { createSignal } from "solid-js";
import { detectPlatform } from "../commands/keys";

export const platform = detectPlatform();

export type SidebarTab = "files" | "changes" | "history";

export const [sidebarVisible, setSidebarVisible] = createSignal(true);
export const [terminalVisible, setTerminalVisible] = createSignal(true);
export const [sidebarTab, setSidebarTab] = createSignal<SidebarTab>("files");
/** Share of the main area used by the terminal pane. */
export const [terminalRatio, setTerminalRatio] = createSignal(0.5);
export const [paletteOpen, setPaletteOpen] = createSignal(false);

export interface Toast {
  id: number;
  text: string;
  tone: "info" | "warn" | "error";
}

const [toasts, setToasts] = createSignal<Toast[]>([]);

export { toasts };

let nextToast = 1;

export function showToast(text: string, tone: Toast["tone"] = "info", ms = 3200): void {
  const id = nextToast++;
  setToasts((t) => [...t, { id, text, tone }]);
  setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), ms);
}

/** Move keyboard focus into an area (`data-scope` element). */
export function focusArea(scope: string): void {
  document.querySelector<HTMLElement>(`[data-scope="${scope}"]`)?.focus();
}

/** Run `fn` after the next paint (or right away if the window is hidden, where rAF is paused). */
export function afterPaint(fn: () => void): void {
  if (document.visibilityState === "visible") requestAnimationFrame(() => setTimeout(fn));
  else setTimeout(fn);
}
