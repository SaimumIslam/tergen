import { For, Index, type JSX, onMount, Show } from "solid-js";
import { keymap } from "../app/commands";
import { platform, setSidebarTab } from "../app/state";
import { formatChord } from "../commands/keys";
import { focusTree } from "../explorer/Explorer";
import type { LineHit } from "../ipc";
import {
  busy,
  closeSearch,
  collapsed,
  cursor,
  detailsOpen,
  error,
  exclude,
  fileHits,
  flatRows,
  followChanges,
  include,
  moveCursor,
  nameHits,
  openRow,
  options,
  preserveCase,
  query,
  replaceAll,
  replaceFile,
  replaceLine,
  replacement,
  replaceOpen,
  scope,
  setCursor,
  setDetailsOpen,
  setExclude,
  setInclude,
  setPreserveCase,
  setQuery,
  setReplacement,
  setReplaceOpen,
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
      setSidebarTab("files");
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
  const opt = (k: "caseSensitive" | "wholeWord" | "regex", label: JSX.Element, title: string) => (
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
  const onReplaceKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && e.altKey) {
      e.preventDefault();
      void replaceAll();
    } else if (e.key === "Escape") onKey(e);
  };
  return (
    <div class="search-form">
      <button
        type="button"
        class="search-toggle"
        title="Toggle Replace"
        aria-expanded={replaceOpen()}
        onClick={() => setReplaceOpen(!replaceOpen())}
      >
        <span class="tree-chevron dir" classList={{ expanded: replaceOpen() }} />
      </button>
      <div class="search-fields">
        <div class="search-box" classList={{ invalid: !!error() }}>
          <input
            ref={setSearchInput}
            class="search-input"
            value={query()}
            onInput={(e) => setQuery(e.currentTarget.value)}
            onKeyDown={onKey}
            placeholder={scope() ? `Search in ${baseName(scope() ?? "")}` : `Search (${key()})`}
            spellcheck={false}
            autocomplete="off"
            aria-label="Search"
          />
          {opt("caseSensitive", "Aa", "Match Case")}
          {opt("wholeWord", <span class="u">ab</span>, "Match Whole Word")}
          {opt("regex", ".*", "Use Regular Expression")}
        </div>
        <Show when={replaceOpen()}>
          <div class="search-replace-row">
            <div class="search-box">
              <input
                class="search-input"
                value={replacement()}
                onInput={(e) => setReplacement(e.currentTarget.value)}
                onKeyDown={onReplaceKey}
                placeholder="Replace"
                spellcheck={false}
                autocomplete="off"
                aria-label="Replace"
              />
              <button
                type="button"
                class="search-opt"
                classList={{ on: preserveCase() }}
                title="Preserve Case"
                aria-pressed={preserveCase()}
                onClick={() => setPreserveCase(!preserveCase())}
              >
                AB
              </button>
            </div>
            <button
              type="button"
              class="mini-button"
              title="Replace All (⌥⌘Enter)"
              disabled={!fileHits().length}
              onClick={() => void replaceAll()}
            >
              {REPLACE_ALL_ICON()}
            </button>
          </div>
        </Show>
        <div class="search-details-toggle">
          <Show when={scope()}>
            <div class="search-scope">
              <span class="muted">in</span>
              <span class="search-scope-path">{scope()}/</span>
              <button type="button" title="Search whole project" onClick={() => setScope(null)}>
                ×
              </button>
            </div>
          </Show>
          <button
            type="button"
            class="mini-button"
            classList={{ on: detailsOpen() }}
            title="Toggle Search Details"
            aria-expanded={detailsOpen()}
            onClick={() => setDetailsOpen(!detailsOpen())}
          >
            ···
          </button>
        </div>
        <Show when={detailsOpen()}>
          <label class="search-glob">
            <span>files to include</span>
            <div class="search-box">
              <input
                class="search-input"
                value={include()}
                onInput={(e) => setInclude(e.currentTarget.value)}
                onKeyDown={onKey}
                placeholder="e.g. *.ts, src/**/include"
                spellcheck={false}
                autocomplete="off"
              />
            </div>
          </label>
          <label class="search-glob">
            <span>files to exclude</span>
            <div class="search-box">
              <input
                class="search-input"
                value={exclude()}
                onInput={(e) => setExclude(e.currentTarget.value)}
                onKeyDown={onKey}
                placeholder="e.g. *.ts, src/**/exclude"
                spellcheck={false}
                autocomplete="off"
              />
            </div>
          </label>
        </Show>
      </div>
    </div>
  );
}

const svg16 = (children: () => JSX.Element) => () => (
  <svg class="action-icon" viewBox="0 0 16 16" aria-hidden="true">
    {children()}
  </svg>
);
const REPLACE_ALL_ICON = svg16(() => (
  <>
    <path d="M2.5 5.5V3a1 1 0 0 1 1-1h3M5 .5 6.5 2 5 3.5" />
    <rect x="8.5" y="1.5" width="6" height="5" rx="1" />
    <rect x="1.5" y="8.5" width="6" height="5" rx="1" />
    <rect x="8.5" y="8.5" width="6" height="5" rx="1" />
  </>
));
const REPLACE_ICON = svg16(() => (
  <>
    <path d="M2.5 6V3.5a1 1 0 0 1 1-1h3M5 1 6.5 2.5 5 4" />
    <rect x="8.5" y="8.5" width="6" height="5" rx="1" />
    <path d="M9 2.5h5M9 5h3" />
  </>
));
export const SEARCH_ACTIONS = {
  refresh: svg16(() => <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M12.5 1.5v3h-3" />),
  clear: svg16(() => <path d="M2 4h7M2 8h12M2 12h12M10.5 1.5l3 3M13.5 1.5l-3 3" />),
  collapse: svg16(() => (
    <path d="M4.5 2.5h8a1 1 0 0 1 1 1v8M2.5 4.5h8a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1M4.5 9h5" />
  )),
};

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
      <Index each={parts()}>
        {(p) =>
          p().hit ? (
            <Show when={replaceOpen()} fallback={<mark>{p().t}</mark>}>
              <del>{p().t}</del>
              <ins>{replacement()}</ins>
            </Show>
          ) : (
            p().t
          )
        }
      </Index>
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
              <Show when={replaceOpen()}>
                <button
                  type="button"
                  class="mini-button search-row-action"
                  title="Replace All in File"
                  onClick={(e) => {
                    e.stopPropagation();
                    void replaceFile(f.path);
                  }}
                >
                  {REPLACE_ALL_ICON()}
                </button>
              </Show>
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
                      <Show when={replaceOpen()}>
                        <button
                          type="button"
                          class="mini-button search-row-action"
                          title="Replace"
                          onClick={(e) => {
                            e.stopPropagation();
                            void replaceLine(f.path, l.line);
                          }}
                        >
                          {REPLACE_ICON()}
                        </button>
                      </Show>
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
