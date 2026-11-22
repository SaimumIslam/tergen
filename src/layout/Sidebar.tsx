import { For, Match, Show, Switch } from "solid-js";
import { type SidebarTab, setSidebarTab, sidebarTab } from "../app/state";
import { Explorer } from "../explorer/Explorer";
import { ChangesPanel, DiscardFooter } from "../git/ChangesPanel";
import { changedFileCount } from "../git/store";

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
              <Show when={t.id === "changes" && changedFileCount() > 0}>
                <span class="tab-count">{changedFileCount()}</span>
              </Show>
            </button>
          )}
        </For>
      </div>
      <Switch>
        <Match when={sidebarTab() === "files"}>
          <Explorer />
        </Match>
        <Match when={sidebarTab() === "changes"}>
          <ChangesPanel />
        </Match>
        <Match when={sidebarTab() === "history"}>
          <section class="sidebar-body empty" tabIndex={-1}>
            <p>No agent history.</p>
            <p class="hint">Prompts from agent sessions are listed here.</p>
          </section>
        </Match>
      </Switch>
      <footer class="sidebar-footer">
        <DiscardFooter />
      </footer>
    </aside>
  );
}
