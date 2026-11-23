import { For, Match, onCleanup, onMount, Show, Switch } from "solid-js";
import { keymap, registry } from "../app/commands";
import { platform, setSidebarTab, setTerminalVisible, showToast } from "../app/state";
import { revealLabel } from "../editor/format";
import { activeTab, openFile, syncAllTabs } from "../editor/tabs";
import { openItem } from "../git/review";
import { decorations, findItem, gitState } from "../git/store";
import { type DirEntry, errorMessage, ipc } from "../ipc";
import { type MenuItem, showMenu } from "../layout/Menu";
import { project } from "../project/store";
import { SearchBox, SearchResults } from "../search/SearchPanel";
import { openSearch, searching } from "../search/store";
import { startPathDrag } from "../terminal/drop";
import {
  collapse,
  collapseAll,
  commitEdit,
  dirs,
  editing,
  entryAt,
  expand,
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

function entryMenu(entry: DirEntry | null): MenuItem[] {
  const chord = (id: string) => keymap().chordFor(id);
  const items: MenuItem[] = [
    { label: "New File…", run: () => void startCreate("newFile", dirFor(entry)) },
    { label: "New Folder…", run: () => void startCreate("newDir", dirFor(entry)) },
  ];
  const change = entry?.kind === "file" ? findItem(entry.path) : undefined;
  if (change)
    items.push({ separator: true }, { label: "Open Changes", run: () => openItem(change) });
  if (entry) {
    items.push(
      { separator: true },
      { label: "Rename…", run: () => startRename(entry.path), chord: chord("explorer.rename") },
      {
        label: `Move to ${platform === "windows" ? "Recycle Bin" : "Trash"}`,
        run: () => void trashPath(entry.path),
        chord: chord("explorer.delete"),
        danger: true,
      },
    );
  }
  const path = entry?.path ?? "";
  items.push(
    { separator: true },
    {
      label: entry && entry.kind === "dir" ? "Find in Folder…" : "Find in Project…",
      run: () => openSearch(entry?.kind === "dir" ? entry.path : null),
      chord: entry?.kind === "dir" ? undefined : chord("search.findInFiles"),
    },
    { separator: true },
    { label: "Copy Path", run: () => void copy(ipc.absolutePath(path)) },
    { label: "Copy Relative Path", disabled: !entry, run: () => void copy(path) },
    {
      label: revealLabel(platform),
      run: () => ipc.reveal(path).catch((e) => showToast(errorMessage(e), "error")),
    },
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
      style={{ "padding-left": `${10 + props.depth * 12}px` }}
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
      <span
        class="tree-chevron"
        classList={{ dir: isDir(), expanded: isDir() && isExpanded(e().path) }}
      />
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
      <div class="explorer-header">
        <span class="explorer-title" title={project()?.root}>
          {project()?.name}
        </span>
        <div class="explorer-actions">
          <button
            type="button"
            class="mini-button"
            title="New File"
            onClick={() => void startCreate("newFile")}
          >
            <span class="glyph-new-file" />
          </button>
          <button
            type="button"
            class="mini-button"
            title="New Folder"
            onClick={() => void startCreate("newDir")}
          >
            <span class="glyph-new-folder" />
          </button>
          <button type="button" class="mini-button" title="Refresh" onClick={() => void refresh()}>
            ↻
          </button>
          <button type="button" class="mini-button" title="Collapse Folders" onClick={collapseAll}>
            <span class="glyph-collapse" />
          </button>
        </div>
      </div>
      <SearchBox />
      <Show when={searching()}>
        <SearchResults />
      </Show>
      <div
        ref={(el) => {
          treeEl = el;
        }}
        style={{ display: searching() ? "none" : undefined }}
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
                      style={{ "padding-left": `${10 + r().depth * 12}px` }}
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
