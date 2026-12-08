/** VS Code-style sidebar: activity bar (views) + the active view's panel. */
import { For, type JSX, lazy, Match, Show, Switch } from "solid-js";
import { AgentsView } from "../agents/AgentsView";
import { HistoryPanel } from "../agents/HistoryPanel";
import { keymap } from "../app/commands";
import {
  platform,
  type SidebarTab,
  setSidebarTab,
  setSidebarVisible,
  sidebarTab,
  sidebarVisible,
} from "../app/state";
import { formatChord } from "../commands/keys";
import { ContainersView } from "../containers/ContainersView";
import { Explorer } from "../explorer/Explorer";
import { ChangesPanel, DiscardFooter } from "../git/ChangesPanel";
import { changedFileCount } from "../git/store";
import { SEARCH_ACTIONS, SearchBox, SearchResults } from "../search/SearchPanel";
import {
  clearSearch,
  collapseAllResults,
  openSearch,
  refreshSearch,
  searching,
} from "../search/store";
import { showSettings } from "../settings/screen";
import { settings } from "../settings/store";

/** Loads when the Todos view first opens. */
const TodosView = lazy(() => import("../todos/TodosView").then((m) => ({ default: m.TodosView })));

const svg = (children: () => JSX.Element) => () => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    {children()}
  </svg>
);

const ICONS: Record<SidebarTab, () => JSX.Element> = {
  files: svg(() => (
    <>
      <path d="M8 3h7l4 4v11a1 1 0 0 1-1 1H8a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
      <path d="M15 3v4h4" />
      <path d="M4 7v13a1 1 0 0 0 1 1h10" />
    </>
  )),
  search: svg(() => (
    <>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="M15 15l5.5 5.5" />
    </>
  )),
  changes: svg(() => (
    <>
      <circle cx="6" cy="5.5" r="2.2" />
      <circle cx="6" cy="18.5" r="2.2" />
      <circle cx="18" cy="8.5" r="2.2" />
      <path d="M6 7.7v8.6" />
      <path d="M18 10.7c0 4-6 3.5-11 6" />
    </>
  )),
  todos: svg(() => (
    <>
      <path d="M4 6.5l1.6 1.6L8.5 5.2M4 12.5l1.6 1.6 2.9-2.9M4 18.5l1.6 1.6 2.9-2.9" />
      <path d="M11.5 7h8.5M11.5 13h8.5M11.5 19h8.5" />
    </>
  )),
  containers: svg(() => (
    <>
      <path d="M12 2.8 20.5 7v10L12 21.2 3.5 17V7z" />
      <path d="M3.5 7 12 11.2 20.5 7M12 11.2v10" />
      <path d="M15 9.6v4.6M17.5 8.4V13" />
    </>
  )),
  agents: svg(() => (
    <>
      <path d="M12 3v18M3 12h18M5.6 5.6l12.8 12.8M18.4 5.6 5.6 18.4" />
    </>
  )),
  history: svg(() => (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  )),
};

const SETTINGS_ICON = svg(() => (
  <>
    <path d="M10.3 3.2a1.8 1.8 0 0 1 3.4 0l.3.9a1.8 1.8 0 0 0 2.4 1l.9-.4a1.8 1.8 0 0 1 2.4 2.4l-.4.9a1.8 1.8 0 0 0 1 2.4l.9.3a1.8 1.8 0 0 1 0 3.4l-.9.3a1.8 1.8 0 0 0-1 2.4l.4.9a1.8 1.8 0 0 1-2.4 2.4l-.9-.4a1.8 1.8 0 0 0-2.4 1l-.3.9a1.8 1.8 0 0 1-3.4 0l-.3-.9a1.8 1.8 0 0 0-2.4-1l-.9.4a1.8 1.8 0 0 1-2.4-2.4l.4-.9a1.8 1.8 0 0 0-1-2.4l-.9-.3a1.8 1.8 0 0 1 0-3.4l.9-.3a1.8 1.8 0 0 0 1-2.4l-.4-.9a1.8 1.8 0 0 1 2.4-2.4l.9.4a1.8 1.8 0 0 0 2.4-1z" />
    <circle cx="12" cy="12" r="3" />
  </>
));

const VIEWS: { id: SidebarTab; label: string; title: string; command?: string }[] = [
  { id: "files", label: "Explorer", title: "EXPLORER", command: "focus.explorer" },
  { id: "search", label: "Search", title: "SEARCH", command: "search.findInFiles" },
  { id: "changes", label: "Source Control", title: "SOURCE CONTROL", command: "git.openChanges" },
  { id: "todos", label: "Todos", title: "TODOS", command: "todos.show" },
  { id: "history", label: "History", title: "HISTORY" },
  { id: "containers", label: "Containers", title: "CONTAINERS" },
  { id: "agents", label: "Agents", title: "AGENTS" },
];

function pick(id: SidebarTab) {
  // Clicking the open view hides the sidebar (VS Code).
  if (sidebarVisible() && sidebarTab() === id) {
    setSidebarVisible(false);
    return;
  }
  if (id === "search") openSearch();
  else {
    setSidebarTab(id);
    setSidebarVisible(true);
  }
}

/** Narrow icon column on the far left; stays when the sidebar is hidden. */
export function ActivityBar() {
  const tip = (v: (typeof VIEWS)[number]) => {
    const c = v.command ? keymap().chordFor(v.command) : undefined;
    return c ? `${v.label} (${formatChord(c, platform)})` : v.label;
  };
  return (
    <nav class="activity-bar" aria-label="Views">
      <For each={VIEWS.filter((v) => v.id !== "todos" || settings()["todo.enabled"])}>
        {(v) => (
          <button
            type="button"
            class="activity-item"
            classList={{ active: sidebarVisible() && sidebarTab() === v.id }}
            title={tip(v)}
            aria-label={v.label}
            aria-pressed={sidebarVisible() && sidebarTab() === v.id}
            onClick={() => pick(v.id)}
          >
            {ICONS[v.id]()}
            <Show when={v.id === "changes" && changedFileCount() > 0}>
              <span class="activity-badge">{changedFileCount()}</span>
            </Show>
          </button>
        )}
      </For>
      <span class="grow" />
      <button
        type="button"
        class="activity-item"
        title="Settings"
        aria-label="Settings"
        onClick={() => showSettings()}
      >
        {SETTINGS_ICON()}
      </button>
    </nav>
  );
}

function SearchView() {
  return (
    <section class="explorer search-view">
      <div class="view-title">
        <span>SEARCH</span>
        <div class="view-actions">
          <button
            type="button"
            class="mini-button"
            title="Refresh"
            disabled={!searching()}
            onClick={refreshSearch}
          >
            {SEARCH_ACTIONS.refresh()}
          </button>
          <button
            type="button"
            class="mini-button"
            title="Clear Search Results"
            disabled={!searching()}
            onClick={clearSearch}
          >
            {SEARCH_ACTIONS.clear()}
          </button>
          <button
            type="button"
            class="mini-button"
            title="Collapse All"
            disabled={!searching()}
            onClick={collapseAllResults}
          >
            {SEARCH_ACTIONS.collapse()}
          </button>
        </div>
      </div>
      <SearchBox />
      <Show
        when={searching()}
        fallback={<p class="search-hint">Search file names and contents in this project.</p>}
      >
        <SearchResults />
      </Show>
    </section>
  );
}

export function Sidebar() {
  const view = () => VIEWS.find((v) => v.id === sidebarTab()) ?? VIEWS[0];
  return (
    <aside class="sidebar">
      <Show
        when={sidebarTab() !== "files" && sidebarTab() !== "search" && sidebarTab() !== "todos"}
      >
        <div class="view-title">{view()?.title}</div>
      </Show>
      <Switch>
        <Match when={sidebarTab() === "files"}>
          <Explorer />
        </Match>
        <Match when={sidebarTab() === "search"}>
          <SearchView />
        </Match>
        <Match when={sidebarTab() === "changes"}>
          <ChangesPanel />
        </Match>
        <Match when={sidebarTab() === "todos"}>
          <TodosView />
        </Match>
        <Match when={sidebarTab() === "history"}>
          <HistoryPanel />
        </Match>
        <Match when={sidebarTab() === "containers"}>
          <ContainersView />
        </Match>
        <Match when={sidebarTab() === "agents"}>
          <AgentsView />
        </Match>
      </Switch>
      <Show when={sidebarTab() === "changes"}>
        <footer class="sidebar-footer">
          <DiscardFooter />
        </footer>
      </Show>
    </aside>
  );
}
