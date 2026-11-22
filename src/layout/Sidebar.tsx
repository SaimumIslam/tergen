import { For, Match, Switch } from "solid-js";
import { type SidebarTab, setSidebarTab, sidebarTab } from "../app/state";

const TABS: { id: SidebarTab; label: string }[] = [
  { id: "files", label: "Files" },
  { id: "changes", label: "Changes" },
  { id: "history", label: "History" },
];

export function Sidebar() {
  return (
    <aside class="sidebar">
      <div class="sidebar-tabs" role="tablist">
        <For each={TABS}>
          {(t) => (
            <button
              type="button"
              role="tab"
              aria-selected={sidebarTab() === t.id}
              classList={{ "sidebar-tab": true, active: sidebarTab() === t.id }}
              onClick={() => setSidebarTab(t.id)}
            >
              {t.label}
            </button>
          )}
        </For>
      </div>
      <Switch>
        <Match when={sidebarTab() === "files"}>
          <section class="sidebar-body empty" data-scope="explorer" tabIndex={-1}>
            <p>No folder open.</p>
            <p class="hint">Open a folder to browse its files.</p>
          </section>
        </Match>
        <Match when={sidebarTab() === "changes"}>
          <section class="sidebar-body empty" data-scope="changes" tabIndex={-1}>
            <p>No changes.</p>
            <p class="hint">Edits made by you or an agent show up here.</p>
          </section>
        </Match>
        <Match when={sidebarTab() === "history"}>
          <section class="sidebar-body empty" tabIndex={-1}>
            <p>No agent history.</p>
            <p class="hint">Prompts from agent sessions are listed here.</p>
          </section>
        </Match>
      </Switch>
      <footer class="sidebar-footer">Discards are reversible</footer>
    </aside>
  );
}
