/**
 * Editor tab bar actions (right of the tabs) and the breadcrumbs row below
 * them: back / forward, preview, git changes, and a "more" menu.
 */
import { For, type JSX, Show } from "solid-js";
import { keymap, registry } from "../app/commands";
import { platform, setSidebarTab, setSidebarVisible, showToast } from "../app/state";
import { formatChord } from "../commands/keys";
import { focusTree } from "../explorer/Explorer";
import { FileIcon } from "../explorer/icons";
import { revealInTree } from "../explorer/tree";
import { errorMessage, ipc } from "../ipc";
import { type MenuItem, showMenuAt } from "../layout/Menu";
import { viewerFor } from "../viewers/kinds";
import { revealLabel } from "./format";
import { activeTab, closeTab, type Tab, tabDoc, tabs, togglePin, viewMode } from "./tabs";

const key = (command: string) => formatChord(keymap().chordFor(command) ?? "", platform);

async function copy(text: Promise<string> | string) {
  try {
    await ipc.clipboardWrite(await text);
  } catch (e) {
    showToast(errorMessage(e), "error");
  }
}

/** Close every unpinned tab the predicate picks; stops if the user cancels. */
async function closeWhere(pick: (t: Tab) => boolean) {
  for (const t of tabs().filter((x) => !x.pinned && pick(x))) {
    if (!(await closeTab(t.id))) return;
  }
}

/** Items shared by a tab's context menu and the toolbar's "more" menu. */
export function tabMenuItems(t: Tab): MenuItem[] {
  const project = t.source === "project";
  const isActive = activeTab()?.id === t.id;
  return [
    { label: "Close", run: () => void closeTab(t.id), chord: keymap().chordFor("editor.closeTab") },
    { label: "Close Others", run: () => void closeWhere((x) => x.id !== t.id) },
    { label: "Close Saved", run: () => void closeWhere((x) => !x.dirty) },
    { label: "Close All", run: () => void closeWhere(() => true) },
    { separator: true },
    { label: t.pinned ? "Unpin" : "Pin", run: () => togglePin(t.id) },
    { separator: true },
    {
      label: "Show Changes",
      disabled: !!t.diff || !isActive || !registry.isRunnable("git.openFileChanges"),
      run: () => registry.execute("git.openFileChanges"),
      chord: keymap().chordFor("git.openFileChanges"),
    },
    { label: "Copy Path", disabled: !project, run: () => void copy(ipc.absolutePath(t.path)) },
    { label: "Copy Relative Path", disabled: !project, run: () => void copy(t.path) },
    { separator: true },
    {
      label: "Reveal in Explorer",
      disabled: !project,
      run: () => void revealInExplorer(t.path),
    },
    {
      label: revealLabel(platform),
      disabled: !project,
      run: () => ipc.reveal(t.path).catch((err) => showToast(errorMessage(err), "error")),
    },
  ];
}

async function revealInExplorer(path: string) {
  setSidebarVisible(true);
  setSidebarTab("files");
  await revealInTree(path);
  queueMicrotask(() => {
    focusTree();
    document.getElementById(`tree-${path}`)?.scrollIntoView({ block: "center" });
  });
}

/* ---------- Icons (16 × 16, stroked like the terminal toolbar) ---------- */

const icon = (children: JSX.Element) => (
  <svg class="action-icon" viewBox="0 0 16 16" aria-hidden="true">
    {children}
  </svg>
);
const ICONS = {
  search: () =>
    icon(
      <>
        <circle cx="7" cy="7" r="4.5" />
        <path d="m10.5 10.5 3 3" />
      </>,
    ),
  copy: () =>
    icon(
      <path d="M6 5.5h6.5a1 1 0 0 1 1 1V13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V6.5a1 1 0 0 1 1-1zM11 3.5V3a1 1 0 0 0-1-1H3.5a1 1 0 0 0-1 1v6.5a1 1 0 0 0 1 1H4" />,
    ),
  back: () => icon(<path d="M13 8H3M7 4 3 8l4 4" />),
  forward: () => icon(<path d="M3 8h10M9 4l4 4-4 4" />),
  preview: () =>
    icon(
      <>
        <path d="M1.5 8S3.9 3.5 8 3.5 14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" />
        <circle cx="8" cy="8" r="2" />
      </>,
    ),
  source: () => icon(<path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5" />),
  previewSide: () =>
    icon(
      <>
        <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
        <path d="M8 2.5v11M10 6h2.5M10 8.5h2.5M10 11h1.5" />
      </>,
    ),
  changes: () =>
    icon(
      <>
        <circle cx="4" cy="4" r="1.5" />
        <circle cx="12" cy="12" r="1.5" />
        <path d="M4 5.5V9a2.5 2.5 0 0 0 2.5 2.5h3M8 10l1.5 1.5L8 13M12 10.5V7a2.5 2.5 0 0 0-2.5-2.5h-3M8 6 6.5 4.5 8 3" />
      </>,
    ),
  up: () => icon(<path d="M8 13V3M4 7l4-4 4 4" />),
  down: () => icon(<path d="M8 3v10M4 9l4 4 4-4" />),
  openFile: () =>
    icon(<path d="M9.5 1.5H4a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V5zM9.5 1.5V5H13" />),
  more: () =>
    icon(
      <>
        <circle class="fill" cx="3.5" cy="8" r="1" />
        <circle class="fill" cx="8" cy="8" r="1" />
        <circle class="fill" cx="12.5" cy="8" r="1" />
      </>,
    ),
};

/** A toolbar button bound to a command: disabled when the command is. */
function CommandButton(props: {
  command: string;
  title: string;
  icon: () => JSX.Element;
  on?: boolean;
}) {
  const label = () => {
    const k = key(props.command);
    return k ? `${props.title} (${k})` : props.title;
  };
  return (
    <button
      type="button"
      class="mini-button pane-tool"
      classList={{ on: !!props.on }}
      title={label()}
      aria-label={props.title}
      aria-pressed={props.on}
      disabled={!registry.isRunnable(props.command)}
      onClick={() => registry.execute(props.command)}
    >
      {props.icon()}
    </button>
  );
}

export function EditorToolbar() {
  const t = activeTab;
  const textTab = () => {
    const x = t();
    return x?.kind === "text" && !x.diff ? x : undefined;
  };
  const mode = () => {
    const x = textTab();
    return x ? viewMode(x) : null;
  };
  const markdown = () => {
    const x = textTab();
    return !!x && viewerFor(x.path) === "markdown";
  };
  return (
    <div class="pane-toolbar editor-toolbar">
      <CommandButton command="editor.navigateBack" title="Go Back" icon={ICONS.back} />
      <CommandButton command="editor.navigateForward" title="Go Forward" icon={ICONS.forward} />
      <Show when={t()}>
        <span class="toolbar-sep" aria-hidden="true" />
      </Show>
      <Show when={mode()}>
        {(m) => (
          <CommandButton
            command="editor.togglePreview"
            title={m() === "source" ? "Show Preview" : "Show Source"}
            icon={m() === "source" ? ICONS.preview : ICONS.source}
          />
        )}
      </Show>
      <Show when={markdown()}>
        <CommandButton
          command="editor.previewToSide"
          title="Open Preview to the Side"
          icon={ICONS.previewSide}
          on={mode() === "split"}
        />
      </Show>
      <Show when={textTab()}>
        <CommandButton command="git.openFileChanges" title="Open Changes" icon={ICONS.changes} />
      </Show>
      <Show when={t()?.diff}>
        <CommandButton command="diff.previousHunk" title="Previous Change" icon={ICONS.up} />
        <CommandButton command="diff.nextHunk" title="Next Change" icon={ICONS.down} />
        <CommandButton command="diff.openFileAtHunk" title="Open File" icon={ICONS.openFile} />
      </Show>
      <Show when={t()}>
        {(x) => (
          <button
            type="button"
            class="mini-button pane-tool"
            title="More Actions…"
            aria-label="More actions"
            aria-haspopup="menu"
            onClick={(e) => showMenuAt(e.currentTarget, tabMenuItems(x()))}
          >
            {ICONS.more()}
          </button>
        )}
      </Show>
    </div>
  );
}

/** The whole file's text (as in the editor, unsaved edits included). */
async function copyContents(t: Tab) {
  const text = tabDoc(t.id);
  if (text === null) return;
  try {
    await ipc.clipboardWrite(text);
    const lines = text.split("\n").length;
    showToast(`Copied ${lines} line${lines === 1 ? "" : "s"}`);
  } catch (e) {
    showToast(errorMessage(e), "error");
  }
}

/** Path of the active tab: folders reveal in the explorer, the file reveals itself. */
export function Breadcrumbs() {
  const crumbs = () => {
    const x = activeTab();
    if (!x) return null;
    if (x.source !== "project") return { tab: x, dirs: [] as string[], name: "tergen settings" };
    const parts = x.path.split("/");
    return { tab: x, dirs: parts.slice(0, -1), name: parts.at(-1) ?? x.path };
  };
  return (
    <Show when={crumbs()}>
      {(c) => (
        <nav class="breadcrumbs" aria-label="File path">
          <For each={c().dirs}>
            {(dir, i) => (
              <>
                <button
                  type="button"
                  class="crumb"
                  title={c()
                    .dirs.slice(0, i() + 1)
                    .join("/")}
                  onClick={() =>
                    void revealInExplorer(
                      c()
                        .dirs.slice(0, i() + 1)
                        .join("/"),
                    )
                  }
                >
                  {dir}
                </button>
                <span class="crumb-sep" aria-hidden="true">
                  ›
                </span>
              </>
            )}
          </For>
          <button
            type="button"
            class="crumb current"
            title={c().tab.path}
            disabled={c().tab.source !== "project"}
            onClick={() => void revealInExplorer(c().tab.path)}
          >
            <FileIcon name={c().name} />
            {c().name}
            <Show when={c().tab.diff}>
              <span class="crumb-flag">{c().tab.diff?.staged ? "staged changes" : "changes"}</span>
            </Show>
          </button>
          <Show when={c().tab.kind === "text" && !c().tab.diff}>
            <span class="crumb-gap" />
            <button
              type="button"
              class="mini-button"
              title={`Find in File${key("editor.find") ? ` (${key("editor.find")})` : ""}`}
              aria-label="Find in file"
              onClick={() => registry.execute("editor.find")}
            >
              {ICONS.search()}
            </button>
            <button
              type="button"
              class="mini-button"
              title="Copy File Contents"
              aria-label="Copy file contents"
              onClick={() => void copyContents(c().tab)}
            >
              {ICONS.copy()}
            </button>
          </Show>
        </nav>
      )}
    </Show>
  );
}
