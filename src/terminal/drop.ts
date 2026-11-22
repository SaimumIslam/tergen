/**
 * Dropping files on a terminal (features.md §4, design 5e): inserts the
 * quoted path; holding ⌥/Alt inserts the file's contents instead.
 *
 * Explorer rows use a pointer drag (HTML5 drag-and-drop is unreliable inside
 * the webview while native file drops are enabled). Files from the OS arrive
 * as Tauri drag-drop events.
 */
import { createSignal } from "solid-js";
import { inTauri, ipc } from "../ipc";
import { project } from "../project/store";
import { shellQuote } from "./context";
import { send, sendContents, sendPath } from "./send";
import { sessionAt, sessionName } from "./sessions";

export interface DragHint {
  x: number;
  y: number;
  path: string;
  /** Over a running session: its name. */
  target: string | null;
  lines: number | null;
  alt: boolean;
}
const [dragHint, setDragHint] = createSignal<DragHint | null>(null);

export { dragHint };

let altDown = false;
window.addEventListener("keydown", (e) => {
  if (e.key === "Alt") altDown = true;
});
window.addEventListener("keyup", (e) => {
  if (e.key === "Alt") altDown = false;
});
window.addEventListener("blur", () => {
  altDown = false;
});

const lineCounts = new Map<string, Promise<number | null>>();
function lineCount(path: string): Promise<number | null> {
  let p = lineCounts.get(path);
  if (!p) {
    p = ipc
      .readText("project", path)
      .then((f) =>
        f.kind === "text" ? f.content.split("\n").length - (f.finalNewline ? 1 : 0) : null,
      )
      .catch(() => null);
    lineCounts.set(path, p);
    setTimeout(() => lineCounts.delete(path), 10_000);
  }
  return p;
}

/**
 * Start dragging a project path from the explorer on pointerdown. Returns
 * nothing; the drag only begins after the pointer moves a few pixels.
 */
export function startPathDrag(e: PointerEvent, path: string, isDir: boolean): void {
  if (e.button !== 0) return;
  const x0 = e.clientX;
  const y0 = e.clientY;
  let dragging = false;
  let lines: number | null = null;

  const move = (ev: PointerEvent) => {
    if (!dragging) {
      if (Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      dragging = true;
      document.body.classList.add("dragging-path");
      if (!isDir) void lineCount(path).then((n) => (lines = n));
    }
    const target = sessionAt(ev.clientX, ev.clientY);
    setDragHint({
      x: ev.clientX,
      y: ev.clientY,
      path,
      target: target ? sessionName(target) : null,
      lines: isDir ? null : lines,
      alt: ev.altKey && !isDir,
    });
  };
  const up = (ev: PointerEvent) => {
    cleanup();
    if (!dragging) return;
    // Swallow the click that follows, so the row doesn't open the file.
    window.addEventListener("click", (c) => c.stopPropagation(), { capture: true, once: true });
    const target = sessionAt(ev.clientX, ev.clientY);
    if (!target) return;
    if (ev.altKey && !isDir) void sendContents(path, target);
    else sendPath(path, target);
  };
  const key = (ev: KeyboardEvent) => {
    if (ev.key === "Escape") cleanup();
  };
  function cleanup() {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("keydown", key, true);
    document.body.classList.remove("dragging-path");
    setDragHint(null);
  }
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("keydown", key, true);
}

function relativeToProject(abs: string): string | null {
  const root = project()?.root.replace(/\\/g, "/").replace(/\/+$/, "");
  const p = abs.replace(/\\/g, "/");
  if (!root) return null;
  const lower = /^[a-z]:/i.test(p);
  const inside = lower
    ? p.toLowerCase().startsWith(`${root.toLowerCase()}/`)
    : p.startsWith(`${root}/`);
  return inside ? p.slice(root.length + 1) : null;
}

/** OS file drops onto a terminal session. */
export async function installTerminalFileDrop(): Promise<() => void> {
  if (!inTauri) return () => {};
  const { getCurrentWebview } = await import("@tauri-apps/api/webview");
  return getCurrentWebview().onDragDropEvent((e) => {
    if (e.payload.type !== "drop" || !project()) return;
    const ratio = window.devicePixelRatio || 1;
    const { x, y } = e.payload.position;
    const target = sessionAt(x / ratio, y / ratio);
    if (!target) return;
    const paths = e.payload.paths;
    const [first] = paths;
    if (paths.length === 1 && first && altDown) {
      const rel = relativeToProject(first);
      if (rel) {
        void sendContents(rel, target);
        return;
      }
    }
    if (paths.length === 1 && first) {
      const rel = relativeToProject(first);
      if (rel) {
        sendPath(rel, target);
        return;
      }
    }
    const text = paths.map((p) => shellQuote(relativeToProject(p) ?? p)).join(" ");
    send(`${text} `, paths.length === 1 ? text : `${paths.length} paths`, target);
  });
}
