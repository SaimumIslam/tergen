/** Title-bar project switcher and its popover (design: search, this window, recent, actions). */
import { createMemo, createSignal, For, Show } from "solid-js";
import { keymap, registry } from "../app/commands";
import { platform } from "../app/state";
import { formatChord } from "../commands/keys";
import { gitState } from "../git/store";
import type { RecentProject } from "../ipc";
import { createPopover } from "../layout/popover";
import { createTilde, shortAgo, tone } from "./format";
import { loadRecents, openProject, project, recents } from "./store";

interface Action {
  icon: string;
  label: string;
  command: string;
}

const ACTIONS: Action[] = [
  { icon: "▢", label: "Open folder…", command: "project.open" },
  { icon: "⎇", label: "Clone repository…", command: "project.clone" },
  { icon: "+", label: "New empty project…", command: "project.new" },
];

export function ProjectSwitcher() {
  const pop = createPopover();
  const tilde = createTilde();
  const [query, setQuery] = createSignal("");
  const [sel, setSel] = createSignal(0);
  let input: HTMLInputElement | undefined;

  const others = createMemo(() => {
    const cur = project()?.root;
    const q = query().trim().toLowerCase();
    return recents()
      .filter((r) => r.exists && r.path !== cur)
      .filter((r) => !q || r.name.toLowerCase().includes(q));
  });

  const branch = () => {
    const s = gitState();
    return s?.state === "repo"
      ? (s.status.branch.head ?? s.status.branch.oid ?? undefined)
      : undefined;
  };

  const open = () => {
    setQuery("");
    setSel(0);
    pop.setOpen(true);
    void loadRecents();
    queueMicrotask(() => input?.focus());
  };
  const close = () => pop.setOpen(false);
  const choose = (r: RecentProject) => {
    close();
    void openProject(r.path);
  };
  const run = (a: Action) => {
    close();
    registry.execute(a.command);
  };
  const chord = (command: string) => {
    const c = keymap().chordFor(command);
    return c ? formatChord(c, platform) : "";
  };

  /** Name split around the first match, for highlighting. */
  const parts = (name: string) => {
    const q = query().trim();
    const i = q ? name.toLowerCase().indexOf(q.toLowerCase()) : -1;
    if (i < 0) return { pre: name, hit: "", post: "" };
    return {
      pre: name.slice(0, i),
      hit: name.slice(i, i + q.length),
      post: name.slice(i + q.length),
    };
  };

  const onKey = (e: KeyboardEvent) => {
    const n = others().length;
    if (e.key === "ArrowDown") setSel((s) => (n ? (s + 1) % n : 0));
    else if (e.key === "ArrowUp") setSel((s) => (n ? (s - 1 + n) % n : 0));
    else if (e.key === "Enter") {
      const r = others()[sel()];
      if (r) choose(r);
    } else return;
    e.preventDefault();
  };

  return (
    <div class="proj-switch" ref={pop.ref}>
      <button
        type="button"
        class="project-switcher"
        classList={{ open: pop.open() }}
        title={project()?.root ?? "Switch project"}
        aria-haspopup="dialog"
        aria-expanded={pop.open()}
        onClick={() => (pop.open() ? close() : open())}
      >
        <span class="project-name">{project()?.name ?? "No project"}</span>
        <span class="caret" aria-hidden="true">
          ▾
        </span>
      </button>
      <Show when={pop.open()}>
        <div class="proj-popover" role="dialog" aria-label="Switch project">
          <div class="proj-search">
            <span class="muted" aria-hidden="true">
              ⌕
            </span>
            <input
              ref={input}
              value={query()}
              placeholder="Search projects…"
              spellcheck={false}
              onInput={(e) => {
                setQuery(e.currentTarget.value);
                setSel(0);
              }}
              onKeyDown={onKey}
            />
          </div>
          <div class="proj-list">
            <Show when={project() && !query().trim()}>
              <span class="proj-label">This window</span>
              <div class="proj-row current">
                <span class="proj-tile tone-amber">{project()?.name.charAt(0).toUpperCase()}</span>
                <div class="proj-text">
                  <span class="proj-name">{project()?.name}</span>
                  <span class="proj-path">
                    {tilde(project()?.root ?? "")}
                    {branch() ? ` · ${branch()}` : ""}
                  </span>
                </div>
                <span class="proj-check" title="Current project">
                  ✓
                </span>
              </div>
              <Show when={others().length}>
                <span class="proj-label">Recent</span>
              </Show>
            </Show>
            <For each={others()}>
              {(r, i) => (
                <button
                  type="button"
                  class="proj-row"
                  classList={{ sel: sel() === i() }}
                  title={r.path}
                  onMouseEnter={() => setSel(i())}
                  onClick={() => choose(r)}
                >
                  <span class={`proj-tile tone-${tone(r.name)}`}>
                    {r.name.charAt(0).toUpperCase()}
                  </span>
                  <span class="proj-text">
                    <span class="proj-name">
                      {parts(r.name).pre}
                      <span class="proj-hit">{parts(r.name).hit}</span>
                      {parts(r.name).post}
                    </span>
                    <span class="proj-path">{tilde(r.path)}</span>
                  </span>
                  <span class="proj-when">{shortAgo(r.openedAt)}</span>
                </button>
              )}
            </For>
            <Show when={query().trim() && !others().length}>
              <div class="proj-empty">No projects match “{query().trim()}”</div>
            </Show>
          </div>
          <div class="proj-actions">
            <For each={ACTIONS}>
              {(a) => (
                <button type="button" class="proj-action" onClick={() => run(a)}>
                  <span class="proj-action-icon" aria-hidden="true">
                    {a.icon}
                  </span>
                  <span class="grow">{a.label}</span>
                  <span class="proj-action-key">{chord(a.command)}</span>
                </button>
              )}
            </For>
          </div>
        </div>
      </Show>
    </div>
  );
}
