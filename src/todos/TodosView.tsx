/** Todos sidebar view (editor-plan.md feature 3). */
import { For, onMount, Show } from "solid-js";
import { openFile } from "../editor/tabs";
import { FileIcon } from "../explorer/icons";
import {
  changedOnly,
  collapsed,
  error,
  filter,
  groups,
  openTodos,
  scanAll,
  scanned,
  scanning,
  setChangedOnly,
  setFilter,
  toggleCollapsed,
  truncated,
} from "./store";

const baseName = (p: string) => p.slice(p.lastIndexOf("/") + 1);
const dirName = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

export function TodosView() {
  onMount(openTodos);
  return (
    <section class="explorer todos-view">
      <div class="view-title">
        <span>TODOS</span>
        <div class="view-actions">
          <button
            type="button"
            class="mini-button"
            classList={{ on: changedOnly() }}
            title="Only Files With Changes"
            aria-pressed={changedOnly()}
            onClick={() => setChangedOnly(!changedOnly())}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="3.2" />
              <path d="M12 3v5.8M12 15.2V21" />
            </svg>
          </button>
          <button
            type="button"
            class="mini-button"
            title="Rescan"
            disabled={scanning()}
            onClick={() => void scanAll()}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />
            </svg>
          </button>
        </div>
      </div>
      <div class="search-box todos-filter">
        <input
          class="search-input"
          type="text"
          placeholder="Filter"
          spellcheck={false}
          value={filter()}
          onInput={(e) => setFilter(e.currentTarget.value)}
        />
      </div>
      <div class="sidebar-body search-results" role="listbox" aria-label="Todos">
        <Show when={error()}>
          <div class="search-error">{error()}</div>
        </Show>
        <For each={groups()}>
          {(g) => {
            const open = () => !collapsed().has(g.tag);
            return (
              <div class="search-group">
                <div
                  role="option"
                  tabIndex={-1}
                  aria-selected={false}
                  class="search-section todos-tag"
                  onClick={() => toggleCollapsed(g.tag)}
                  onKeyDown={() => {}}
                >
                  <span class="tree-chevron dir" classList={{ expanded: open() }} />
                  <span class={`todo-tag todo-tag-${g.tag.toLowerCase()}`}>{g.tag}</span>
                  <span class="muted">{g.count}</span>
                </div>
                <Show when={open()}>
                  <For each={g.files}>
                    {(f) => {
                      const key = `${g.tag}:${f.path}`;
                      const fileOpen = () => !collapsed().has(key);
                      return (
                        <>
                          <div
                            role="option"
                            tabIndex={-1}
                            aria-selected={false}
                            class="search-row search-file"
                            title={f.path}
                            onClick={() => toggleCollapsed(key)}
                            onKeyDown={() => {}}
                          >
                            <span class="tree-chevron dir" classList={{ expanded: fileOpen() }} />
                            <FileIcon name={baseName(f.path)} />
                            <span class="search-name">{baseName(f.path)}</span>
                            <span class="search-dir">{dirName(f.path)}</span>
                            <span class="search-count">{f.items.length}</span>
                          </div>
                          <Show when={fileOpen()}>
                            <For each={f.items}>
                              {(it) => (
                                <div
                                  role="option"
                                  tabIndex={-1}
                                  aria-selected={false}
                                  class="search-row search-line"
                                  title={`${it.path}:${it.line}`}
                                  onClick={() =>
                                    void openFile(it.path, {
                                      line: it.line,
                                      col: it.col,
                                      length: it.tag.length,
                                    })
                                  }
                                  onKeyDown={() => {}}
                                >
                                  <span class="search-lno">{it.line}</span>
                                  <span class="search-line-text">{it.text}</span>
                                </div>
                              )}
                            </For>
                          </Show>
                        </>
                      );
                    }}
                  </For>
                </Show>
              </div>
            );
          }}
        </For>
        <Show when={truncated()}>
          <p class="search-hint">Showing the first 2,000. Narrow with the filter.</p>
        </Show>
        <Show when={scanned() && !groups().length && !error()}>
          <p class="search-hint">
            {filter() || changedOnly()
              ? "No todos match."
              : "No TODO, FIXME or other tags in comments."}
          </p>
        </Show>
        <Show when={scanning() && !scanned()}>
          <p class="search-hint">Scanning…</p>
        </Show>
      </div>
    </section>
  );
}
