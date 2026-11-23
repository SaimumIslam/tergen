import { For, Index, onMount, Show } from "solid-js";
import { keymap } from "../app/commands";
import { platform } from "../app/state";
import { formatChord } from "../commands/keys";
import { focusTree } from "../explorer/Explorer";
import type { LineHit } from "../ipc";
import {
  busy,
  closeSearch,
  collapsed,
  cursor,
  error,
  fileHits,
  flatRows,
  followChanges,
  moveCursor,
  nameHits,
  openRow,
  options,
  query,
  scope,
  searching,
  setCursor,
  setQuery,
  setScope,
  setSearchInput,
  summary,
  toggleCollapsed,
  toggleOption,
} from "./store";

const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const dirName = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

/** Search box at the top of the Files tab. */
export function SearchBox() {
  onMount(followChanges);
  const key = () => formatChord(keymap().chordFor("search.findInFiles") ?? "", platform);
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      closeSearch();
      focusTree();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      moveCursor(e.key === "ArrowDown" ? 1 : -1);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const row = flatRows()[cursor()];
      // Enter keeps focus here so the next result is one ↓ away; ⌘/Ctrl+Enter moves into the editor.
      if (row) openRow(row, e.metaKey || e.ctrlKey);
    } else return;
  };
  const opt = (k: "caseSensitive" | "wholeWord" | "regex", label: string, title: string) => (
    <button
      type="button"
      class="search-opt"
      classList={{ on: options()[k] }}
      title={title}
      aria-pressed={options()[k]}
      onClick={() => toggleOption(k)}
    >
      {label}
    </button>
  );
  return (
    <div class="search-box-wrap">
      <div class="search-box" classList={{ active: searching(), invalid: !!error() }}>
        <span class="search-icon" aria-hidden="true">
          ⌕
        </span>
        <input
          ref={setSearchInput}
          class="search-input"
          value={query()}
          onInput={(e) => setQuery(e.currentTarget.value)}
          onKeyDown={onKey}
          placeholder={
            scope() ? `Search in ${baseName(scope() ?? "")}` : "Search files and contents"
          }
          spellcheck={false}
          autocomplete="off"
          aria-label="Search files and contents"
        />
        <Show when={searching()} fallback={<kbd class="search-key">{key()}</kbd>}>
          {opt("caseSensitive", "Aa", "Match case")}
          {opt("wholeWord", "ab", "Whole word")}
          {opt("regex", ".*", "Regular expression")}
        </Show>
      </div>
      <Show when={scope()}>
        <div class="search-scope">
          <span class="muted">in</span>
          <span class="search-scope-path">{scope()}/</span>
          <button type="button" title="Search whole project" onClick={() => setScope(null)}>
            ×
          </button>
        </div>
      </Show>
    </div>
  );
}

function Highlighted(props: { hit: LineHit }) {
  const parts = () => {
    const { text, ranges } = props.hit;
    const out: { t: string; hit: boolean }[] = [];
    let at = 0;
    for (const [s, e] of ranges) {
      if (s > at) out.push({ t: text.slice(at, s), hit: false });
      out.push({ t: text.slice(s, e), hit: true });
      at = e;
    }
    if (at < text.length) out.push({ t: text.slice(at), hit: false });
    return out;
  };
  return (
    <span class="search-line-text">
      <Index each={parts()}>{(p) => (p().hit ? <mark>{p().t}</mark> : p().t)}</Index>
    </span>
  );
}

/** Results shown instead of the tree while the box has text. */
export function SearchResults() {
  const total = () => summary().matches;
  const fileCount = () => fileHits().length;
  return (
    <div class="sidebar-body search-results" role="listbox" aria-label="Search results">
      <Show when={error()}>
        <div class="search-error">{error()}</div>
      </Show>
      <Show when={nameHits().length}>
        <div class="search-section">
          <span>Files</span>
          <span class="muted">{nameHits().length}</span>
        </div>
        <For each={nameHits()}>
          {(m, i) => (
            <div
              role="option"
              tabIndex={-1}
              aria-selected={cursor() === i()}
              class="search-row name-hit"
              classList={{ selected: cursor() === i() }}
              title={m.path}
              onClick={() => {
                setCursor(i());
                openRow({ kind: "name", path: m.path }, false);
              }}
              onKeyDown={() => {}}
            >
              <span class="search-name">{baseName(m.path)}</span>
              <span class="search-dir">{dirName(m.path)}</span>
            </div>
          )}
        </For>
      </Show>
      <Show when={fileCount()}>
        <div class="search-section">
          <span>In files</span>
          <span class="muted">
            {total()} {total() === 1 ? "match" : "matches"} in {fileCount()}{" "}
            {fileCount() === 1 ? "file" : "files"}
            {summary().truncated ? " (more not shown)" : ""}
          </span>
        </div>
        <ResultGroups base={nameHits().length} />
      </Show>
      <Show when={!busy() && !error() && !nameHits().length && !fileCount()}>
        <div class="empty search-empty">
          <p>
            No files or matches for “{query()}”{scope() ? ` in ${scope()}/` : ""}.
          </p>
          <Show when={scope()}>
            <button type="button" class="btn ghost" onClick={() => setScope(null)}>
              Search whole project
            </button>
          </Show>
        </div>
      </Show>
    </div>
  );
}

/** Files with their matching lines; row indices continue after the name hits. */
function ResultGroups(props: { base: number }) {
  const offsets = () => {
    const folded = collapsed();
    let at = props.base;
    return fileHits().map((f) => {
      const start = at;
      at += 1 + (folded.has(f.path) ? 0 : f.lines.length);
      return start;
    });
  };
  return (
    <For each={fileHits()}>
      {(f, i) => {
        const start = () => offsets()[i()] ?? 0;
        const open = () => !collapsed().has(f.path);
        return (
          <div class="search-group">
            <div
              role="option"
              tabIndex={-1}
              aria-selected={cursor() === start()}
              class="search-row search-file"
              classList={{ selected: cursor() === start() }}
              title={f.path}
              onClick={() => {
                setCursor(start());
                toggleCollapsed(f.path);
              }}
              onKeyDown={() => {}}
            >
              <span class="tree-chevron dir" classList={{ expanded: open() }} />
              <span class="search-name">{baseName(f.path)}</span>
              <span class="search-dir">{dirName(f.path)}</span>
              <span class="search-count">{f.matches}</span>
            </div>
            <Show when={open()}>
              <For each={f.lines}>
                {(l, j) => {
                  const row = () => start() + 1 + j();
                  return (
                    <div
                      role="option"
                      tabIndex={-1}
                      aria-selected={cursor() === row()}
                      class="search-row search-line"
                      classList={{ selected: cursor() === row() }}
                      onClick={() => {
                        setCursor(row());
                        const [s, e] = l.ranges[0] ?? [0, 0];
                        openRow(
                          { kind: "line", path: f.path, line: l.line, col: l.col, length: e - s },
                          false,
                        );
                      }}
                      onKeyDown={() => {}}
                    >
                      <span class="search-lno">{l.line}</span>
                      <Highlighted hit={l} />
                    </div>
                  );
                }}
              </For>
            </Show>
          </div>
        );
      }}
    </For>
  );
}
