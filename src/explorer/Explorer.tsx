import { createSignal, For, type JSX, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import { keymap, registry } from "../app/commands";
import { platform, setSidebarTab, setTerminalVisible, showToast } from "../app/state";
import { revealLabel } from "../editor/format";
import { activeTab, openFile, syncAllTabs } from "../editor/tabs";
import { openFileHistory } from "../git/FileHistory";
import { openLocalHistory } from "../git/localHistoryOpen";
import { openItem } from "../git/review";
import { decorations, findItem, gitState } from "../git/store";
import { type DirEntry, errorMessage, ipc } from "../ipc";
import { type MenuItem, showMenu } from "../layout/Menu";
import { project } from "../project/store";
import { openSearch } from "../search/store";
import { settings } from "../settings/store";
import { startPathDrag } from "../terminal/drop";
import {
  addToIgnore,
  clipboard,
  copyEntry,
  cutEntry,
  duplicate,
  openInDefaultApp,
  openInTerminal,
  pasteInto,
} from "./fileOps";
import { FileIcon } from "./icons";
import {
  collapse,
  collapseAll,
  commitEdit,
  dirs,
  editing,
  entryAt,
  expand,
  expandAll,
  isExpanded,
  parentOf,
  type Row,
  refresh,
  rows,
  selected,
  setEditing,
  setSelected,
  startCreate,
  startRename,
  toggle,
  trashPath,
} from "./tree";

async function copy(text: Promise<string> | string) {
  try {
    await ipc.clipboardWrite(await text);
  } catch (e) {
    showToast(errorMessage(e), "error");
  }
}

async function expandAllFrom(from: string) {
  const r = await expandAll(from);
  if (r.truncated)
    showToast(`Expanded the first ${r.opened} folders; ignored folders stay closed.`);
}

/** Right-click menu (Zed / VS Code layout), limited to what tergen can do. */
function entryMenu(entry: DirEntry | null): MenuItem[] {
  const chord = (id: string) => keymap().chordFor(id, "explorer");
  const path = entry?.path ?? "";
  const isDir = !entry || entry.kind === "dir";
  const repo = gitState()?.state === "repo";
  const change = entry?.kind === "file" ? findItem(entry.path) : undefined;
  const clip = clipboard();
  const sep: MenuItem = { separator: true };

  const items: MenuItem[] = [
    { label: "New File…", run: () => void startCreate("newFile", dirFor(entry)) },
    { label: "New Folder…", run: () => void startCreate("newDir", dirFor(entry)) },
    sep,
    {
      label: revealLabel(platform),
      chord: entry ? chord("explorer.reveal") : undefined,
      run: () => ipc.reveal(path).catch((e) => showToast(errorMessage(e), "error")),
    },
  ];
  if (entry?.kind === "file")
    items.push({ label: "Open in Default App", run: () => void openInDefaultApp(path) });
  items.push(
    { label: "Open in Terminal", run: () => void openInTerminal(path) },
    sep,
    {
      label: entry && isDir ? "Find in Folder…" : "Find in Project…",
      chord: entry && isDir ? undefined : keymap().chordFor("search.findInFiles"),
      run: () => openSearch(entry && isDir ? path : null),
    },
    sep,
  );
  if (entry)
    items.push(
      { label: "Cut", chord: chord("explorer.cut"), run: () => cutEntry(path) },
      { label: "Copy", chord: chord("explorer.copy"), run: () => copyEntry(path) },
      { label: "Duplicate", chord: chord("explorer.duplicate"), run: () => void duplicate(path) },
    );
  items.push(
    {
      label: clip ? `Paste${clip.cut ? " (Move)" : ""}` : "Paste",
      hint: clip ? clip.path.split("/").pop() : undefined,
      chord: chord("explorer.paste"),
      disabled: !clip,
      run: () => void pasteInto(entry ? dirFor(entry) : ""),
    },
    sep,
    {
      label: "Copy Path",
      chord: entry ? chord("explorer.copyPath") : undefined,
      run: () => void copy(ipc.absolutePath(path)),
    },
    {
      label: "Copy Relative Path",
      chord: chord("explorer.copyRelativePath"),
      disabled: !entry,
      run: () => void copy(path),
    },
  );
  if (entry && (repo || change)) {
    items.push(sep);
    if (change) items.push({ label: "Open Changes", run: () => openItem(change) });
    if (repo)
      items.push(
        { label: "Add to .gitignore", run: () => void addToIgnore(path, ".gitignore") },
        {
          label: "Add to .git/info/exclude",
          hint: "only here",
          run: () => void addToIgnore(path, ".git/info/exclude"),
        },
      );
    if (repo && entry.kind === "file")
      items.push({ label: "View History", run: () => openFileHistory(path) });
    if (entry.kind === "file" && settings()["localHistory.enabled"])
      items.push({ label: "Local History", run: () => openLocalHistory(path) });
  }
  if (entry)
    items.push(
      sep,
      { label: "Rename…", run: () => startRename(path), chord: chord("explorer.rename") },
      {
        label: `Move to ${platform === "windows" ? "Recycle Bin" : "Trash"}`,
        run: () => void trashPath(path),
        chord: chord("explorer.delete"),
        danger: true,
      },
    );
  items.push(
    sep,
    {
      label: entry && isDir ? "Expand All Below" : "Expand All",
      run: () => void expandAllFrom(entry && isDir ? path : ""),
    },
    { label: "Collapse All", run: () => collapseAll() },
  );
  return items;
}

const dirFor = (entry: DirEntry | null) =>
  !entry ? "" : entry.kind === "dir" ? entry.path : parentOf(entry.path);

function NameInput(props: { initial: string; selectStem: boolean }) {
  let busy = false;
  const finish = async (el: HTMLInputElement) => {
    if (busy) return;
    busy = true;
    const ok = await commitEdit(el.value);
    busy = false;
    if (!ok) el.focus();
  };
  return (
    <input
      ref={(el) =>
        queueMicrotask(() => {
          el.focus();
          // Select the name without its extension, like Finder/VS Code.
          const dot = props.initial.lastIndexOf(".");
          if (props.selectStem && dot > 0) el.setSelectionRange(0, dot);
          else el.select();
        })
      }
      class="tree-input"
      value={props.initial}
      spellcheck={false}
      autocomplete="off"
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          void finish(e.currentTarget);
        } else if (e.key === "Escape") {
          e.preventDefault();
          setEditing(null);
          focusTree();
        }
        e.stopPropagation();
      }}
      onBlur={(e) => {
        // Clicking elsewhere commits a non-empty name, cancels an empty one.
        if (e.currentTarget.value.trim() && !busy) void finish(e.currentTarget);
        else if (!busy) setEditing(null);
      }}
      onClick={(e) => e.stopPropagation()}
    />
  );
}

let treeEl: HTMLElement | undefined;
const focusTree = () => treeEl?.focus();

/** Header action icons (VS Code style: outline, 16px, 1px stroke). */
const icon = (d: string, extra?: () => JSX.Element) => () => (
  <svg class="action-icon" viewBox="0 0 16 16" aria-hidden="true">
    <path d={d} />
    {extra?.()}
  </svg>
);
const plusBadge = () => (
  <>
    <circle cx="11.5" cy="11.5" r="3.5" class="fill" />
    <path d="M11.5 9.6v3.8M9.6 11.5h3.8" class="on-fill" />
  </>
);
const ACTION_ICONS = {
  newFile: icon(
    "M8.5 14.5H3.5a1 1 0 0 1-1-1v-11a1 1 0 0 1 1-1h5l3.5 3.5v2.5M8.5 1.5v3.5H12",
    plusBadge,
  ),
  newFolder: icon(
    "M7.5 13.5h-5a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h3.6l1.5 1.5h5.4a1 1 0 0 1 1 1v2.5",
    plusBadge,
  ),
  refresh: icon("M13.5 8a5.5 5.5 0 1 1-1.6-3.9M12.5 1.5v3h-3"),
  collapse: icon(
    "M4.5 2.5h8a1 1 0 0 1 1 1v8M2.5 4.5h8a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1M4.5 9h5",
  ),
};

/** Tree indentation: left padding, then per nesting level. */
const INDENT_BASE = 8;
const INDENT = 12;

function EntryRow(props: { entry: DirEntry; depth: number }) {
  const e = () => props.entry;
  const isDir = () => e().kind === "dir";
  const renaming = () => {
    const ed = editing();
    return ed?.mode === "rename" && ed.path === e().path;
  };
  /** Status letter for files, "dir" for folders containing changes. */
  const gitMark = () => {
    const d = decorations();
    if (isDir()) return d.dirs.has(e().path) ? "dir" : undefined;
    return d.files.get(e().path);
  };
  const open = () => {
    if (isDir()) toggle(e().path);
    else void openFile(e().path, { focus: false });
  };
  return (
    // Keyboard handling lives on the tree (aria-activedescendant pattern).
    // biome-ignore lint/a11y/useKeyWithClickEvents: the tree container handles keys
    <div
      role="treeitem"
      tabIndex={-1}
      id={`tree-${e().path}`}
      aria-expanded={isDir() ? isExpanded(e().path) : undefined}
      aria-selected={selected() === e().path}
      classList={{
        "tree-row": true,
        selected: selected() === e().path,
        ignored: e().ignored,
        open: activeTab()?.source === "project" && activeTab()?.path === e().path,
      }}
      data-git={gitMark()}
      style={{ "padding-left": `${INDENT_BASE + props.depth * INDENT}px` }}
      title={e().path}
      onClick={() => {
        setSelected(e().path);
        open();
      }}
      onPointerDown={(ev) => {
        if (!renaming()) startPathDrag(ev, e().path, isDir());
      }}
      onContextMenu={(ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        setSelected(e().path);
        showMenu(ev.clientX, ev.clientY, entryMenu(e()));
      }}
    >
      <For each={Array.from({ length: props.depth }, (_, i) => i)}>
        {(i) => <span class="tree-guide" style={{ left: `${INDENT_BASE + i * INDENT + 8}px` }} />}
      </For>
      <span
        class="tree-chevron"
        classList={{ dir: isDir(), expanded: isDir() && isExpanded(e().path) }}
      />
      <FileIcon name={e().name} dir={isDir()} open={isDir() && isExpanded(e().path)} />
      <Show when={renaming()} fallback={<span class="tree-name">{e().name}</span>}>
        <NameInput initial={e().name} selectStem={!isDir()} />
      </Show>
      <Show when={e().symlink}>
        <span class="tree-badge" title="Symbolic link">
          ↗
        </span>
      </Show>
      <Show when={gitMark()}>
        {(m) => (
          <span class="tree-git" data-mark={m()} title="Changed (git)">
            {m() === "dir" ? "" : m()}
          </span>
        )}
      </Show>
    </div>
  );
}

function moveSelection(delta: number) {
  const list = rows().filter((r): r is Extract<Row, { type: "entry" }> => r.type === "entry");
  if (!list.length) return;
  const i = list.findIndex((r) => r.entry.path === selected());
  const next = list[Math.max(0, Math.min(list.length - 1, i < 0 ? 0 : i + delta))];
  if (next) {
    setSelected(next.entry.path);
    document.getElementById(`tree-${next.entry.path}`)?.scrollIntoView({ block: "nearest" });
  }
}

function onTreeKey(e: KeyboardEvent) {
  if (editing()) return;
  const sel = selected();
  const entry = sel ? entryAt(sel) : undefined;
  const openEntry = () => {
    if (!entry) return;
    if (entry.kind === "dir") toggle(entry.path);
    else void openFile(entry.path);
  };
  if (e.key === "ArrowDown") moveSelection(1);
  else if (e.key === "ArrowUp") moveSelection(-1);
  else if (e.key === "Home") moveSelection(-Infinity);
  else if (e.key === "End") moveSelection(Infinity);
  else if (e.key === "ArrowRight") {
    if (entry?.kind === "dir") {
      if (!isExpanded(entry.path)) void expand(entry.path);
      else moveSelection(1);
    }
  } else if (e.key === "ArrowLeft") {
    if (entry?.kind === "dir" && isExpanded(entry.path)) collapse(entry.path);
    else if (sel && parentOf(sel)) setSelected(parentOf(sel));
  } else if (e.key === " " || (e.key === "ArrowDown" && e.metaKey)) openEntry();
  // macOS: Enter renames (bound in keybindings, like Finder). Elsewhere it opens.
  else if (e.key === "Enter") openEntry();
  else if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
    const el = sel ? document.getElementById(`tree-${sel}`) : null;
    const r = el?.getBoundingClientRect();
    showMenu(r?.left ?? 40, r?.bottom ?? 80, entryMenu(entry ?? null));
  } else return;
  e.preventDefault();
}

/** The project-root section is open (VS Code: collapsible folder header). */
const [rootOpen, setRootOpen] = createSignal(true);

export function Explorer() {
  onMount(() => {
    // Without a file watcher (it failed to start), catch up on window focus.
    const onFocus = () => {
      if (project()?.watching) return;
      void refresh();
      syncAllTabs();
    };
    window.addEventListener("focus", onFocus);
    onCleanup(() => window.removeEventListener("focus", onFocus));
  });

  const rootEmpty = () => dirs[""]?.entries?.length === 0 && !editing();

  return (
    <section class="explorer">
      <div class="view-title">EXPLORER</div>
      <div class="explorer-header">
        <button
          type="button"
          class="explorer-root"
          title={project()?.root}
          aria-expanded={rootOpen()}
          onClick={() => setRootOpen(!rootOpen())}
        >
          <span class="tree-chevron dir" classList={{ expanded: rootOpen() }} />
          <span class="explorer-title">{project()?.name}</span>
        </button>
        <div class="explorer-actions">
          <button
            type="button"
            class="mini-button"
            title="New File"
            onClick={() => void startCreate("newFile")}
          >
            {ACTION_ICONS.newFile()}
          </button>
          <button
            type="button"
            class="mini-button"
            title="New Folder"
            onClick={() => void startCreate("newDir")}
          >
            {ACTION_ICONS.newFolder()}
          </button>
          <button type="button" class="mini-button" title="Refresh" onClick={() => void refresh()}>
            {ACTION_ICONS.refresh()}
          </button>
          <button type="button" class="mini-button" title="Collapse Folders" onClick={collapseAll}>
            {ACTION_ICONS.collapse()}
          </button>
        </div>
      </div>
      <div
        ref={(el) => {
          treeEl = el;
        }}
        style={{ display: rootOpen() ? undefined : "none" }}
        class="sidebar-body tree"
        role="tree"
        aria-label="Files"
        data-scope="explorer"
        tabIndex={0}
        aria-activedescendant={selected() ? `tree-${selected()}` : undefined}
        onKeyDown={onTreeKey}
        onContextMenu={(e) => {
          e.preventDefault();
          setSelected(null);
          showMenu(e.clientX, e.clientY, entryMenu(null));
        }}
      >
        <Show
          when={!rootEmpty()}
          fallback={
            <div class="empty">
              <p>This folder is empty.</p>
              <div class="empty-actions">
                <button type="button" class="btn" onClick={() => void startCreate("newFile", "")}>
                  New file
                </button>
                <button
                  type="button"
                  class="btn"
                  title="Start the default agent in a new terminal session"
                  onClick={() => {
                    setTerminalVisible(true);
                    registry.execute("session.new");
                  }}
                >
                  Ask an agent to scaffold…
                </button>
                <Show when={gitState()?.state === "notRepo"}>
                  <button
                    type="button"
                    class="btn ghost"
                    onClick={() => {
                      setSidebarTab("changes");
                    }}
                  >
                    Initialize repository
                  </button>
                </Show>
              </div>
            </div>
          }
        >
          <For each={rows()}>
            {(row) => (
              <Switch>
                <Match when={row.type === "entry" && row}>
                  {(r) => <EntryRow entry={r().entry} depth={r().depth} />}
                </Match>
                <Match when={row.type === "new" && row}>
                  {(r) => (
                    <div
                      class="tree-row editing"
                      style={{ "padding-left": `${INDENT_BASE + r().depth * INDENT}px` }}
                    >
                      <span class="tree-chevron" classList={{ dir: r().mode === "newDir" }} />
                      <NameInput initial="" selectStem={false} />
                    </div>
                  )}
                </Match>
              </Switch>
            )}
          </For>
        </Show>
      </div>
    </section>
  );
}

export { focusTree };
