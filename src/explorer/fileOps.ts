/**
 * Explorer file operations behind the context menu and its keys: a file
 * clipboard (copy / cut → paste), duplicate, open in a terminal, and
 * ignore-file entries. Everything stays inside the project (the backend
 * checks), and nothing is ever overwritten: a taken name becomes "… copy".
 */
import { createSignal } from "solid-js";
import { setTerminalVisible, showToast } from "../app/state";
import { syncAllTabs } from "../editor/tabs";
import { errorMessage, ipc } from "../ipc";
import { project } from "../project/store";
import { newSession } from "../terminal/sessions";
import { copyInto, entryAt, movePath, parentOf } from "./tree";

interface Clip {
  path: string;
  cut: boolean;
  /** Project it was taken from: `path` means nothing in another one. */
  root: string | undefined;
}

const [clip, setClipboard] = createSignal<Clip | null>(null);

/** The entry waiting for Paste, if it belongs to the open project. */
export function clipboard(): Clip | null {
  const c = clip();
  return c && c.root === project()?.root ? c : null;
}

const nameOf = (path: string) => path.split("/").pop() ?? path;
const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

export function copyEntry(path: string): void {
  setClipboard({ path, cut: false, root: project()?.root });
}

export function cutEntry(path: string): void {
  setClipboard({ path, cut: true, root: project()?.root });
}

/** Paste the clipboard entry into `dir` (a folder path, "" = project root). */
export async function pasteInto(dir: string): Promise<void> {
  const c = clipboard();
  if (!c) return;
  const to = join(dir, nameOf(c.path));
  try {
    if (c.cut) {
      if (parentOf(c.path) === dir) {
        setClipboard(null); // same place: nothing to do
        return;
      }
      if (dir === c.path || dir.startsWith(`${c.path}/`)) {
        showToast(`Can't move ${nameOf(c.path)} into itself.`, "error");
        return;
      }
      await movePath(c.path, to);
      setClipboard(null);
    } else {
      await copyInto(c.path, to);
    }
  } catch (e) {
    showToast(errorMessage(e), "error", 6000);
  }
}

export async function duplicate(path: string): Promise<void> {
  try {
    await copyInto(path, path);
  } catch (e) {
    showToast(errorMessage(e), "error", 6000);
  }
}

/** A new shell session in the folder (a file's own folder). */
export async function openInTerminal(path: string): Promise<void> {
  const dir = entryAt(path)?.kind === "dir" || path === "" ? path : parentOf(path);
  try {
    const cwd = await ipc.absolutePath(dir);
    setTerminalVisible(true);
    newSession({ cwd, profile: "shell" });
  } catch (e) {
    showToast(errorMessage(e), "error");
  }
}

export async function openInDefaultApp(path: string): Promise<void> {
  await ipc.openExternal(path).catch((e) => showToast(errorMessage(e), "error"));
}

/** Anchored ignore pattern matching exactly `path`: glob characters escaped. */
export function ignorePattern(path: string, isDir: boolean): string {
  const literal = path
    .replace(/[\\*?[\]]/g, "\\$&")
    // git drops unescaped trailing spaces.
    .replace(/ +$/, (spaces) => "\\ ".repeat(spaces.length));
  return `/${literal}${isDir ? "/" : ""}`;
}

/**
 * Append an anchored pattern for `path` to an ignore file (".gitignore" or
 * ".git/info/exclude"), creating it if needed; skipped if already listed.
 */
export async function addToIgnore(
  path: string,
  file: ".gitignore" | ".git/info/exclude",
): Promise<void> {
  const isDir = entryAt(path)?.kind === "dir";
  const pattern = ignorePattern(path, isDir);
  try {
    let text = "";
    try {
      const c = await ipc.readText("project", file);
      if (c.kind === "text") text = c.content;
    } catch {
      // Missing: created below.
    }
    const lines = text.split(/\r?\n/).map((l) => l.trim());
    if (lines.includes(pattern) || lines.includes(pattern.slice(1))) {
      showToast(`${pattern} is already in ${file}`);
      return;
    }
    const sep = text && !text.endsWith("\n") ? "\n" : "";
    await ipc.writeText({
      source: "project",
      path: file,
      content: `${text}${sep}${pattern}\n`,
      lineEnding: "lf",
      bom: false,
    });
    syncAllTabs(); // an open .gitignore tab shows the new line
    showToast(`Added ${pattern} to ${file}`);
  } catch (e) {
    showToast(errorMessage(e), "error", 6000);
  }
}
