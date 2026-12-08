/** UI layout state. Persisted per project in Phase 9 (layout restore). */
import { createSignal } from "solid-js";
import { detectPlatform } from "../commands/keys";

export const platform = detectPlatform();

export type SidebarTab =
  | "files"
  | "search"
  | "changes"
  | "todos"
  | "history"
  | "containers"
  | "agents";

export const [sidebarVisible, setSidebarVisible] = createSignal(true);
export const [terminalVisible, setTerminalVisible] = createSignal(true);
/** False in the design's "Terminal" view: the editor pane is hidden, not unmounted. */
export const [editorVisible, setEditorVisible] = createSignal(true);

/** What the main area shows (design: layout popover → Show). */
export type LayoutView = "both" | "code" | "terminal";

export function layoutView(): LayoutView {
  if (!terminalVisible()) return "code";
  if (!editorVisible()) return "terminal";
  return "both";
}

export function setLayoutView(v: LayoutView): void {
  setTerminalVisible(v !== "code");
  setEditorVisible(v !== "terminal");
}
export const [sidebarTab, setSidebarTab] = createSignal<SidebarTab>("files");
/** Share of the main area used by the terminal pane. */
export const [terminalRatio, setTerminalRatio] = createSignal(0.5);
export const [paletteOpen, setPaletteOpen] = createSignal(false);
/** What the palette lists: files/commands/lines, or a picker (theme). */
export const [paletteMode, setPaletteMode] = createSignal<"default" | "theme" | "language">(
  "default",
);
/** Text the palette starts with: "" files, ">" commands, ":" go to line. */
export const [paletteQuery, setPaletteQuery] = createSignal("");

export interface ToastAction {
  label: string;
  run: () => void;
}

export interface Toast {
  id: number;
  text: string;
  tone: "info" | "warn" | "error";
  action?: ToastAction;
}

const [toasts, setToasts] = createSignal<Toast[]>([]);

export { toasts };

let nextToast = 1;

export function dismissToast(id: number): void {
  setToasts((t) => t.filter((x) => x.id !== id));
}

export function showToast(
  text: string,
  tone: Toast["tone"] = "info",
  ms = 3200,
  action?: ToastAction,
): void {
  // The same message already on screen: don't stack copies (e.g. a retry loop).
  if (!action && toasts().some((t) => t.text === text && t.tone === tone && !t.action)) return;
  const id = nextToast++;
  setToasts((t) => [...t, { id, text, tone, action }]);
  setTimeout(() => dismissToast(id), action ? Math.max(ms, 6000) : ms);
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
