/**
 * Containers view (activity bar), after VS Code's Container Tools: trees of
 * containers (grouped by compose project), images (grouped by repository),
 * registries, networks and volumes, each section with its own toolbar
 * (prune, filter, configure, refresh, help, collapse). Uses the docker CLI;
 * polls while the view is open.
 */
import { createMemo, createSignal, For, type JSX, onCleanup, onMount, Show } from "solid-js";
import { setTerminalVisible, showToast } from "../app/state";
import {
  type DockerContainer,
  type DockerImage,
  type DockerKind,
  type DockerNetwork,
  type DockerSnapshot,
  type DockerVolume,
  errorMessage,
  ipc,
} from "../ipc";
import { ask } from "../layout/Confirm";
import { type MenuItem, showMenu, showMenuAt } from "../layout/Menu";
import { runInTerminal } from "../terminal/sessions";
import { dockerAgo } from "./format";

const POLL_MS = 5000;
const HELP = "https://docs.docker.com/";

// ---------- state (module level: survives switching views) ----------

const [snap, setSnap] = createSignal<DockerSnapshot | null>(null);
const [loading, setLoading] = createSignal(false);
const [busyId, setBusyId] = createSignal<string | null>(null);
/** Expanded tree nodes ("c:<group>", "c:<id>", "i:<repo>"). Groups start open. */
const [expanded, setExpanded] = createSignal<Set<string>>(new Set());
const [folded, setFolded] = createSignal<Set<string>>(new Set());
const [showDangling, setShowDangling] = createSignal(false);
const [creatingNetwork, setCreatingNetwork] = createSignal(false);

type Section = "containers" | "images" | "networks" | "volumes";
const [filters, setFilters] = createSignal<Record<Section, string | null>>({
  containers: null,
  images: null,
  networks: null,
  volumes: null,
});
type ContainerGroup = "project" | "image" | "none";
type ContainerLabel = "image" | "name";
type Sort = "name" | "created";
const [config, setConfig] = createSignal({
  containerGroup: "project" as ContainerGroup,
  containerLabel: "image" as ContainerLabel,
  imageGroup: true,
  networkSort: "created" as Sort,
  volumeGroup: false,
});

async function refresh() {
  if (loading()) return;
  setLoading(true);
  try {
    setSnap(await ipc.dockerSnapshot());
  } catch (e) {
    setSnap({ state: "error", message: errorMessage(e) });
  } finally {
    setLoading(false);
  }
}

const toggle = (set: typeof setExpanded, key: string) =>
  set((s) => {
    const n = new Set(s);
    if (n.has(key)) n.delete(key);
    else n.add(key);
    return n;
  });
/** Groups are open unless folded; leaves are closed unless expanded. */
const groupOpen = (key: string) => !folded().has(key);
const leafOpen = (key: string) => expanded().has(key);

function collapseAll(prefix: string, groups: string[]) {
  setExpanded((s) => new Set([...s].filter((k) => !k.startsWith(prefix))));
  setFolded((s) => new Set([...s, ...groups]));
}

const setFilter = (s: Section, v: string | null) => setFilters((f) => ({ ...f, [s]: v }));
const matchesFilter = (s: Section, ...texts: string[]) => {
  const q = filters()[s]?.trim().toLowerCase();
  return !q || texts.some((t) => t.toLowerCase().includes(q));
};

/** Single-quote for the shell. */
const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`;

function inTerminal(command: string, name: string) {
  setTerminalVisible(true);
  runInTerminal(command, name);
}

async function act(kind: DockerKind, verb: string, id: string, label: string, confirm?: string) {
  if (confirm) {
    const ok = await ask({
      title: confirm,
      body: "This can't be undone.",
      buttons: [
        { label: "Cancel", value: false },
        { label: "Remove", value: true, tone: "danger", default: true },
      ],
      cancelValue: false,
    });
    if (!ok) return;
  }
  setBusyId(id);
  try {
    await ipc.dockerAction(kind, verb, id);
    showToast(label);
  } catch (e) {
    showToast(errorMessage(e), "error", 8000);
  } finally {
    setBusyId(null);
    await refresh();
  }
}

const PRUNE_TEXT: Record<DockerKind, string> = {
  container: "Remove all stopped containers?",
  image: "Remove all dangling images?",
  network: "Remove all unused networks?",
  volume: "Remove all unused volumes? Their data is deleted.",
};

async function prune(kind: DockerKind) {
  const ok = await ask({
    title: PRUNE_TEXT[kind],
    body: "This can't be undone.",
    buttons: [
      { label: "Cancel", value: false },
      { label: "Prune", value: true, tone: "danger", default: true },
    ],
    cancelValue: false,
  });
  if (!ok) return;
  try {
    showToast(await ipc.dockerPrune(kind));
  } catch (e) {
    showToast(errorMessage(e), "error", 8000);
  }
  await refresh();
}

const help = () => void ipc.openUrl(HELP).catch(() => {});

// ---------- icons ----------

const icon =
  (children: () => JSX.Element, cls = "") =>
  () => (
    <svg class={`action-icon ${cls}`} viewBox="0 0 16 16" aria-hidden="true">
      {children()}
    </svg>
  );
const I = {
  prune: icon(() => <path d="M2 4h7M2 8h12M2 12h12M10.5 1.5l3 3M13.5 1.5l-3 3" />),
  search: icon(() => (
    <>
      <circle cx="7" cy="7" r="4.5" />
      <path d="M10.5 10.5 14 14" />
    </>
  )),
  tools: icon(() => (
    <path d="M4 1.5v4M2.5 5.5h3v2.5a1.5 1.5 0 0 1-3 0zM4 9.5v5M11.5 1.5a2.5 2.5 0 0 0-1 4.8v7a1 1 0 0 0 2 0v-7a2.5 2.5 0 0 0-1-4.8z" />
  )),
  gear: icon(() => (
    <>
      <path d="M6.9 1.8a1.1 1.1 0 0 1 2.2 0l.2.6a1.1 1.1 0 0 0 1.5.6l.6-.3a1.1 1.1 0 0 1 1.5 1.5l-.3.6a1.1 1.1 0 0 0 .6 1.5l.6.2a1.1 1.1 0 0 1 0 2.2l-.6.2a1.1 1.1 0 0 0-.6 1.5l.3.6a1.1 1.1 0 0 1-1.5 1.5l-.6-.3a1.1 1.1 0 0 0-1.5.6l-.2.6a1.1 1.1 0 0 1-2.2 0l-.2-.6a1.1 1.1 0 0 0-1.5-.6l-.6.3a1.1 1.1 0 0 1-1.5-1.5l.3-.6a1.1 1.1 0 0 0-.6-1.5l-.6-.2a1.1 1.1 0 0 1 0-2.2l.6-.2a1.1 1.1 0 0 0 .6-1.5l-.3-.6a1.1 1.1 0 0 1 1.5-1.5l.6.3a1.1 1.1 0 0 0 1.5-.6z" />
      <circle cx="8" cy="8" r="2" />
    </>
  )),
  refresh: icon(() => <path d="M13.5 8a5.5 5.5 0 1 1-1.6-3.9M12.5 1.5v3h-3" />),
  help: icon(() => (
    <>
      <circle cx="8" cy="8" r="6.5" />
      <path d="M6.2 6.2a1.9 1.9 0 1 1 2.5 1.8c-.5.2-.7.6-.7 1.1v.4M8 11.6v.2" />
    </>
  )),
  collapse: icon(() => (
    <path d="M4.5 2.5h8a1 1 0 0 1 1 1v8M2.5 4.5h8a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1M4.5 9h5" />
  )),
  eye: icon(() => (
    <>
      <path d="M1.5 9a7 7 0 0 1 13 0" />
      <circle cx="8" cy="9.5" r="2" />
    </>
  )),
  plug: icon(() => <path d="M6 1.5v3M10 1.5v3M4.5 4.5h7v3a3.5 3.5 0 0 1-7 0zM8 11v3.5" />),
  plus: icon(() => <path d="M8 2.5v11M2.5 8h11" />),
  // Tree icons
  compose: icon(() => <rect x="2.5" y="2.5" width="11" height="11" rx="3" />, "tree-icon"),
  running: icon(() => <path d="M5 3.2v9.6L12.5 8z" />, "tree-icon state-running"),
  stopped: icon(
    () => <rect x="3.5" y="3.5" width="9" height="9" rx="1.5" />,
    "tree-icon state-stopped",
  ),
  paused: icon(() => <path d="M5.5 3.5v9M10.5 3.5v9" />, "tree-icon state-paused"),
  image: icon(
    () => (
      <path d="M4 1.5h7.5a1 1 0 0 1 1 1V14l-1.7-1.3L9 14l-1.8-1.3L5.5 14 4 13V2.5a1 1 0 0 1 0-1zM6 4.5h4" />
    ),
    "tree-icon",
  ),
  tag: icon(() => <path d="M2 2.5h5.5l6.5 6.5-5 5-7-6.5zM5 5.5h.1" />, "tree-icon"),
  network: icon(
    () => (
      <>
        <circle cx="4" cy="3.5" r="1.5" />
        <circle cx="12" cy="3.5" r="1.5" />
        <circle cx="8" cy="12.5" r="1.5" />
        <path d="M4 5v1.5a2 2 0 0 0 2 2h4a2 2 0 0 0 2-2V5M8 8.5V11" />
      </>
    ),
    "tree-icon",
  ),
  volume: icon(
    () => (
      <path d="M1.5 4.5v8a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1v-7a1 1 0 0 0-1-1H8L6.5 3h-4a1 1 0 0 0-1 1.5zM5 11l3-3M5.5 8H8v2.5" />
    ),
    "tree-icon",
  ),
  info: icon(() => <path d="M8 7v5M8 4.5v.2" />, "tree-icon dim"),
  warn: icon(() => <path d="M8 2 14.5 13.5h-13zM8 6.5v3.5M8 11.6v.4" />, "tree-icon warn"),
  globe: icon(
    () => (
      <>
        <circle cx="8" cy="8" r="6.5" />
        <path d="M1.5 8h13M8 1.5c-2.2 2.4-2.2 10.6 0 13M8 1.5c2.2 2.4 2.2 10.6 0 13" />
      </>
    ),
    "tree-icon",
  ),
  start: icon(() => <path d="M5 3v10l8-5z" />),
  stop: icon(() => <rect x="4" y="4" width="8" height="8" rx="1" />),
  logs: icon(() => <path d="M3 3.5h10M3 6.5h10M3 9.5h7M3 12.5h5" />),
  shell: icon(() => (
    <>
      <rect x="1.5" y="2.5" width="13" height="11" rx="1.5" />
      <path d="M4.5 6l2 2-2 2M8 10.5h3.5" />
    </>
  )),
  remove: icon(() => <path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.7 9h5.6l.7-9" />),
};

// ---------- building blocks ----------

function Tool(props: {
  title: string;
  run: (el: HTMLElement) => void;
  on?: boolean;
  children: JSX.Element;
}) {
  return (
    <button
      type="button"
      class="mini-button"
      classList={{ on: !!props.on }}
      title={props.title}
      aria-label={props.title}
      onClick={(e) => {
        e.stopPropagation();
        props.run(e.currentTarget);
      }}
    >
      {props.children}
    </button>
  );
}

function Section(props: {
  id: string;
  title: string;
  defaultOpen?: boolean;
  grow?: boolean;
  tools: JSX.Element;
  children: JSX.Element;
}) {
  const [open, setOpen] = createSignal(props.defaultOpen ?? true);
  return (
    <section
      class="scm-section docker-section"
      classList={{ collapsed: !open(), grow: !!props.grow && open() }}
    >
      <div class="scm-section-head">
        <button
          type="button"
          class="scm-section-toggle docker-section-title"
          aria-expanded={open()}
          onClick={() => setOpen(!open())}
        >
          <span class="tree-chevron dir" classList={{ expanded: open() }} />
          <span>{props.title}</span>
        </button>
        <Show when={open()}>
          <span class="view-actions scm-actions">{props.tools}</span>
        </Show>
      </div>
      <Show when={open()}>
        <div class="docker-list">{props.children}</div>
      </Show>
    </section>
  );
}

function FilterBox(props: { section: Section; placeholder: string }) {
  return (
    <Show when={filters()[props.section] !== null}>
      <div class="docker-filter">
        <div class="search-box">
          <input
            class="search-input"
            placeholder={props.placeholder}
            value={filters()[props.section] ?? ""}
            ref={(el) => queueMicrotask(() => el.focus())}
            onInput={(e) => setFilter(props.section, e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setFilter(props.section, null);
              }
            }}
          />
        </div>
      </div>
    </Show>
  );
}

const filterTool = (s: Section) => (
  <Tool
    title="Filter"
    on={filters()[s] !== null}
    run={() => setFilter(s, filters()[s] === null ? "" : null)}
  >
    {I.search()}
  </Tool>
);

/** One tree row; `depth` 0 sits under the section header. */
function Node(props: {
  depth: number;
  open?: boolean;
  onToggle?: () => void;
  icon: JSX.Element;
  label: string;
  detail?: string;
  title?: string;
  menu?: MenuItem[];
  buttons?: JSX.Element;
}) {
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: context menu mirrors the hover buttons
    // biome-ignore lint/a11y/useKeyWithClickEvents: rows are pointer targets; actions are in the menu
    <div
      class="docker-row"
      style={{ "padding-left": `${8 + props.depth * 16}px` }}
      title={props.title}
      onClick={() => props.onToggle?.()}
      onContextMenu={(e) => {
        if (!props.menu) return;
        e.preventDefault();
        showMenu(e.clientX, e.clientY, props.menu);
      }}
    >
      <span
        class="tree-chevron"
        classList={{ dir: props.open !== undefined, expanded: !!props.open }}
      />
      {props.icon}
      <span class="docker-label">{props.label}</span>
      <Show when={props.detail}>
        <span class="docker-detail">{props.detail}</span>
      </Show>
      <Show when={props.buttons}>
        <span class="docker-actions">{props.buttons}</span>
      </Show>
    </div>
  );
}

function Btn(props: { title: string; run: () => void; children: JSX.Element; id?: string }) {
  return (
    <button
      type="button"
      class="mini-button"
      title={props.title}
      disabled={!!props.id && busyId() === props.id}
      onClick={(e) => {
        e.stopPropagation();
        props.run();
      }}
    >
      {props.children}
    </button>
  );
}

function Failed(props: { message: string }) {
  return (
    <>
      <Node depth={0} icon={I.warn()} label="Failed to connect. Is Docker running?" />
      <Node depth={1} icon={<span />} label={`Error: ${props.message}`} title={props.message} />
      <Node depth={0} icon={I.refresh()} label="Retry" onToggle={() => void refresh()} />
      <Node
        depth={0}
        icon={I.globe()}
        label="Additional Troubleshooting…"
        onToggle={() =>
          void ipc
            .openUrl("https://docs.docker.com/desktop/troubleshoot-and-support/")
            .catch(() => {})
        }
      />
    </>
  );
}

// ---------- containers ----------

function stateIcon(state: string) {
  if (state === "running") return I.running();
  if (state === "paused" || state === "restarting") return I.paused();
  return I.stopped();
}

function ContainerNode(props: { c: DockerContainer; depth: number }) {
  const c = () => props.c;
  const key = () => `c:${c().id}`;
  const running = () => c().state === "running";
  const start = () => void act("container", "start", c().id, `Started ${c().name}`);
  const stop = () => void act("container", "stop", c().id, `Stopped ${c().name}`);
  const restart = () => void act("container", "restart", c().id, `Restarted ${c().name}`);
  const logs = () => inTerminal(`docker logs -f --tail 200 ${q(c().id)}`, `logs: ${c().name}`);
  const shell = () =>
    inTerminal(
      `docker exec -it ${q(c().id)} sh -c 'command -v bash >/dev/null && exec bash || exec sh'`,
      `shell: ${c().name}`,
    );
  const remove = () =>
    void act("container", "remove", c().id, `Removed ${c().name}`, `Remove container ${c().name}?`);
  const label = () => (config().containerLabel === "image" ? c().image : c().name);
  const detail = () =>
    config().containerLabel === "image" ? `${c().name} - ${c().status}` : c().image;
  return (
    <>
      <Node
        depth={props.depth}
        open={leafOpen(key())}
        onToggle={() => toggle(setExpanded, key())}
        icon={stateIcon(c().state)}
        label={label()}
        detail={detail()}
        title={`${c().name} · ${c().image}\n${c().status}${c().ports ? `\n${c().ports}` : ""}`}
        menu={[
          running() ? { label: "Stop", run: stop } : { label: "Start", run: start },
          { label: "Restart", run: restart },
          { separator: true },
          { label: "View Logs", run: logs },
          { label: "Attach Shell", disabled: !running(), run: shell },
          { separator: true },
          {
            label: "Copy Container ID",
            run: () => void ipc.clipboardWrite(c().id).catch(() => {}),
          },
          { label: "Remove…", disabled: running(), run: remove },
        ]}
        buttons={
          <>
            <Show
              when={running()}
              fallback={
                <Btn title="Start" run={start} id={c().id}>
                  {I.start()}
                </Btn>
              }
            >
              <Btn title="Stop" run={stop} id={c().id}>
                {I.stop()}
              </Btn>
              <Btn title="Restart" run={restart} id={c().id}>
                {I.refresh()}
              </Btn>
              <Btn title="Attach Shell" run={shell}>
                {I.shell()}
              </Btn>
            </Show>
            <Btn title="View Logs" run={logs}>
              {I.logs()}
            </Btn>
          </>
        }
      />
      <Show when={leafOpen(key())}>
        <Node depth={props.depth + 1} icon={I.info()} label="Status" detail={c().status} />
        <Show when={c().ports}>
          <Node depth={props.depth + 1} icon={I.info()} label="Ports" detail={c().ports} />
        </Show>
        <Node depth={props.depth + 1} icon={I.info()} label="Name" detail={c().name} />
        <Node depth={props.depth + 1} icon={I.info()} label="ID" detail={c().id} />
        <Node
          depth={props.depth + 1}
          icon={I.info()}
          label="Created"
          detail={dockerAgo(c().created)}
        />
      </Show>
    </>
  );
}

function groupBy<T>(items: T[], key: (t: T) => string): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const k = key(it);
    const list = m.get(k);
    if (list) list.push(it);
    else m.set(k, [it]);
  }
  return [...m.entries()];
}

function ContainersSection(props: {
  s: Extract<DockerSnapshot, { state: "ok" }> | null;
  failure: string | null;
}) {
  const list = () =>
    (props.s?.containers ?? []).filter((c) =>
      matchesFilter("containers", c.name, c.image, c.project ?? ""),
    );
  const groups = createMemo(() => {
    const g = config().containerGroup;
    if (g === "none") return null;
    const by = groupBy(list(), (c) =>
      g === "project" ? (c.project ?? "Individual Containers") : c.image,
    );
    // Loose containers last.
    return by.sort(([a], [b]) =>
      a === "Individual Containers" ? 1 : b === "Individual Containers" ? -1 : a.localeCompare(b),
    );
  });
  const configure = (el: HTMLElement) => {
    const c = config();
    const radio = <T,>(cur: T, v: T) => (cur === v ? "✓" : undefined);
    showMenuAt(el, [
      {
        label: "Group by Compose Project",
        hint: radio(c.containerGroup, "project"),
        run: () => setConfig({ ...c, containerGroup: "project" }),
      },
      {
        label: "Group by Image",
        hint: radio(c.containerGroup, "image"),
        run: () => setConfig({ ...c, containerGroup: "image" }),
      },
      {
        label: "No Grouping",
        hint: radio(c.containerGroup, "none"),
        run: () => setConfig({ ...c, containerGroup: "none" }),
      },
      { separator: true },
      {
        label: "Label: Image",
        hint: radio(c.containerLabel, "image"),
        run: () => setConfig({ ...c, containerLabel: "image" }),
      },
      {
        label: "Label: Container Name",
        hint: radio(c.containerLabel, "name"),
        run: () => setConfig({ ...c, containerLabel: "name" }),
      },
    ]);
  };
  return (
    <Section
      id="containers"
      title="Containers"
      grow
      tools={
        <>
          <Tool title="Prune Containers" run={() => void prune("container")}>
            {I.prune()}
          </Tool>
          {filterTool("containers")}
          <Tool title="Configure Explorer…" run={configure}>
            {I.tools()}
          </Tool>
          <Tool title="Refresh" run={() => void refresh()}>
            {I.refresh()}
          </Tool>
          <Tool title="Help" run={help}>
            {I.help()}
          </Tool>
          <Tool
            title="Collapse All"
            run={() =>
              collapseAll(
                "c:",
                (groups() ?? []).map(([g]) => `cg:${g}`),
              )
            }
          >
            {I.collapse()}
          </Tool>
        </>
      }
    >
      <FilterBox section="containers" placeholder="Filter containers" />
      <Show when={props.failure}>{(m) => <Failed message={m()} />}</Show>
      <Show when={props.s}>
        <Show
          when={groups()}
          fallback={<For each={list()}>{(c) => <ContainerNode c={c} depth={0} />}</For>}
        >
          {(gs) => (
            <For each={gs()}>
              {([name, items]) => {
                const key = `cg:${name}`;
                return (
                  <>
                    <Node
                      depth={0}
                      open={groupOpen(key)}
                      onToggle={() => toggle(setFolded, key)}
                      icon={I.compose()}
                      label={name}
                      detail={`${items.filter((c) => c.state === "running").length}/${items.length} running`}
                    />
                    <Show when={groupOpen(key)}>
                      <For each={items}>{(c) => <ContainerNode c={c} depth={1} />}</For>
                    </Show>
                  </>
                );
              }}
            </For>
          )}
        </Show>
        <Show when={!list().length}>
          <p class="hint docker-empty">
            {filters().containers ? "No containers match." : "No containers."}
          </p>
        </Show>
      </Show>
    </Section>
  );
}

// ---------- images ----------

function ImageLeaf(props: { img: DockerImage; depth: number; label: string }) {
  const img = () => props.img;
  const ref = () => (img().repository === "<none>" ? img().id : `${img().repository}:${img().tag}`);
  const run = () => inTerminal(`docker run --rm -it ${q(ref())}`, `run: ${ref()}`);
  const remove = () =>
    void act("image", "remove", img().id, `Removed ${ref()}`, `Remove image ${ref()}?`);
  return (
    <Node
      depth={props.depth}
      icon={props.depth ? I.tag() : I.image()}
      label={props.label}
      detail={`${img().size} - ${img().created}`}
      title={`${ref()}\n${img().id}`}
      menu={[
        { label: "Run Interactive", run },
        {
          label: "Copy Image ID",
          run: () => void ipc.clipboardWrite(img().id).catch(() => {}),
        },
        { separator: true },
        { label: "Remove…", run: remove },
      ]}
      buttons={
        <>
          <Btn title="Run Interactive" run={run}>
            {I.start()}
          </Btn>
          <Btn title="Remove" run={remove} id={img().id}>
            {I.remove()}
          </Btn>
        </>
      }
    />
  );
}

function ImagesSection(props: {
  s: Extract<DockerSnapshot, { state: "ok" }> | null;
  failure: string | null;
}) {
  const list = () =>
    (props.s?.images ?? [])
      .filter((i) => showDangling() || i.repository !== "<none>")
      .filter((i) => matchesFilter("images", i.repository, i.tag, i.id))
      .sort((a, b) => a.repository.localeCompare(b.repository));
  const groups = createMemo(() => groupBy(list(), (i) => i.repository));
  return (
    <Section
      id="images"
      title="Images"
      tools={
        <>
          <Tool title="Prune Images" run={() => void prune("image")}>
            {I.prune()}
          </Tool>
          {filterTool("images")}
          <Tool
            title={showDangling() ? "Hide dangling images" : "Show dangling images"}
            on={showDangling()}
            run={() => setShowDangling(!showDangling())}
          >
            {I.eye()}
          </Tool>
          <Tool
            title="Configure Explorer…"
            run={(el) => {
              const c = config();
              showMenuAt(el, [
                {
                  label: "Group by Repository",
                  hint: c.imageGroup ? "✓" : undefined,
                  run: () => setConfig({ ...c, imageGroup: true }),
                },
                {
                  label: "No Grouping",
                  hint: c.imageGroup ? undefined : "✓",
                  run: () => setConfig({ ...c, imageGroup: false }),
                },
              ]);
            }}
          >
            {I.gear()}
          </Tool>
          <Tool title="Refresh" run={() => void refresh()}>
            {I.refresh()}
          </Tool>
          <Tool title="Help" run={help}>
            {I.help()}
          </Tool>
          <Tool title="Collapse All" run={() => collapseAll("i:", [])}>
            {I.collapse()}
          </Tool>
        </>
      }
    >
      <FilterBox section="images" placeholder="Filter images" />
      <Show when={props.failure}>{(m) => <Failed message={m()} />}</Show>
      <Show
        when={config().imageGroup}
        fallback={
          <For each={list()}>
            {(img) => (
              <ImageLeaf
                img={img}
                depth={0}
                label={img.repository === "<none>" ? img.id : `${img.repository}:${img.tag}`}
              />
            )}
          </For>
        }
      >
        <For each={groups()}>
          {([repo, imgs]) => {
            const key = `i:${repo}`;
            return (
              <>
                <Node
                  depth={0}
                  open={leafOpen(key)}
                  onToggle={() => toggle(setExpanded, key)}
                  icon={I.image()}
                  label={repo === "<none>" ? "<none> (dangling)" : repo}
                />
                <Show when={leafOpen(key)}>
                  <For each={imgs}>
                    {(img) => (
                      <ImageLeaf
                        img={img}
                        depth={1}
                        label={img.tag === "<none>" ? img.id : img.tag}
                      />
                    )}
                  </For>
                </Show>
              </>
            );
          }}
        </For>
      </Show>
      <Show when={props.s && !list().length}>
        <p class="hint docker-empty">{filters().images ? "No images match." : "No images."}</p>
      </Show>
    </Section>
  );
}

// ---------- networks / volumes ----------

function NewNetwork() {
  let input!: HTMLInputElement;
  const done = (create: boolean) => {
    const name = input.value.trim();
    setCreatingNetwork(false);
    if (create && name) void act("network", "create", name, `Created network ${name}`);
  };
  return (
    <div class="docker-filter">
      <div class="search-box">
        <input
          ref={(el) => {
            input = el;
            queueMicrotask(() => el.focus());
          }}
          class="search-input"
          placeholder="Network name (Enter to create)"
          spellcheck={false}
          onKeyDown={(e) => {
            if (e.key === "Enter") done(true);
            else if (e.key === "Escape") {
              e.stopPropagation();
              done(false);
            }
          }}
          onBlur={() => setCreatingNetwork(false)}
        />
      </div>
    </div>
  );
}

const BUILTIN_NETWORKS = new Set(["bridge", "host", "none"]);

function NetworksSection(props: { s: Extract<DockerSnapshot, { state: "ok" }> | null }) {
  const list = () => {
    const l = (props.s?.networks ?? []).filter((n) => matchesFilter("networks", n.name, n.driver));
    return config().networkSort === "name"
      ? [...l].sort((a, b) => a.name.localeCompare(b.name))
      : [...l].sort((a, b) => b.created.localeCompare(a.created));
  };
  return (
    <Section
      id="networks"
      title="Networks"
      defaultOpen={false}
      tools={
        <>
          <Tool title="Create Network…" run={() => setCreatingNetwork(true)}>
            {I.plus()}
          </Tool>
          <Tool title="Prune Networks" run={() => void prune("network")}>
            {I.prune()}
          </Tool>
          {filterTool("networks")}
          <Tool
            title="Configure Explorer…"
            run={(el) => {
              const c = config();
              showMenuAt(el, [
                {
                  label: "Sort by Created",
                  hint: c.networkSort === "created" ? "✓" : undefined,
                  run: () => setConfig({ ...c, networkSort: "created" }),
                },
                {
                  label: "Sort by Name",
                  hint: c.networkSort === "name" ? "✓" : undefined,
                  run: () => setConfig({ ...c, networkSort: "name" }),
                },
              ]);
            }}
          >
            {I.gear()}
          </Tool>
          <Tool title="Refresh" run={() => void refresh()}>
            {I.refresh()}
          </Tool>
          <Tool title="Help" run={help}>
            {I.help()}
          </Tool>
        </>
      }
    >
      <Show when={creatingNetwork()}>
        <NewNetwork />
      </Show>
      <FilterBox section="networks" placeholder="Filter networks" />
      <For each={list()}>{(n) => <NetworkNode n={n} />}</For>
    </Section>
  );
}

function NetworkNode(props: { n: DockerNetwork }) {
  const n = () => props.n;
  const builtin = () => BUILTIN_NETWORKS.has(n().name);
  const remove = () =>
    void act("network", "remove", n().id, `Removed ${n().name}`, `Remove network ${n().name}?`);
  return (
    <Node
      depth={0}
      icon={I.network()}
      label={n().name}
      detail={`${n().driver} - ${dockerAgo(n().created)}`}
      title={`${n().name}\n${n().id}`}
      menu={[
        { label: "Copy Network ID", run: () => void ipc.clipboardWrite(n().id).catch(() => {}) },
        { separator: true },
        { label: "Remove…", disabled: builtin(), run: remove },
      ]}
      buttons={
        <Show when={!builtin()}>
          <Btn title="Remove" run={remove} id={n().id}>
            {I.remove()}
          </Btn>
        </Show>
      }
    />
  );
}

function VolumeNode(props: { v: DockerVolume; depth: number }) {
  const v = () => props.v;
  const remove = () =>
    void act("volume", "remove", v().name, `Removed ${v().name}`, `Remove volume ${v().name}?`);
  return (
    <Node
      depth={props.depth}
      icon={I.volume()}
      label={v().name}
      detail={v().project ? `${v().driver} - ${v().project}` : v().driver}
      title={v().name}
      menu={[
        { label: "Copy Volume Name", run: () => void ipc.clipboardWrite(v().name).catch(() => {}) },
        { separator: true },
        { label: "Remove…", run: remove },
      ]}
      buttons={
        <Btn title="Remove" run={remove} id={v().name}>
          {I.remove()}
        </Btn>
      }
    />
  );
}

function VolumesSection(props: { s: Extract<DockerSnapshot, { state: "ok" }> | null }) {
  const list = () =>
    (props.s?.volumes ?? [])
      .filter((v) => matchesFilter("volumes", v.name, v.project ?? ""))
      // Named volumes before anonymous (64-hex) ones.
      .sort(
        (a, b) =>
          Number(/^[0-9a-f]{64}$/.test(a.name)) - Number(/^[0-9a-f]{64}$/.test(b.name)) ||
          a.name.localeCompare(b.name),
      );
  const groups = createMemo(() => groupBy(list(), (v) => v.project ?? "Other Volumes"));
  return (
    <Section
      id="volumes"
      title="Volumes"
      defaultOpen={false}
      tools={
        <>
          <Tool title="Prune Volumes" run={() => void prune("volume")}>
            {I.prune()}
          </Tool>
          {filterTool("volumes")}
          <Tool
            title="Configure Explorer…"
            run={(el) => {
              const c = config();
              showMenuAt(el, [
                {
                  label: "Group by Compose Project",
                  hint: c.volumeGroup ? "✓" : undefined,
                  run: () => setConfig({ ...c, volumeGroup: true }),
                },
                {
                  label: "No Grouping",
                  hint: c.volumeGroup ? undefined : "✓",
                  run: () => setConfig({ ...c, volumeGroup: false }),
                },
              ]);
            }}
          >
            {I.gear()}
          </Tool>
          <Tool title="Refresh" run={() => void refresh()}>
            {I.refresh()}
          </Tool>
          <Tool title="Help" run={help}>
            {I.help()}
          </Tool>
          <Tool
            title="Collapse All"
            run={() =>
              collapseAll(
                "v:",
                groups().map(([g]) => `vg:${g}`),
              )
            }
          >
            {I.collapse()}
          </Tool>
        </>
      }
    >
      <FilterBox section="volumes" placeholder="Filter volumes" />
      <Show
        when={config().volumeGroup}
        fallback={<For each={list()}>{(v) => <VolumeNode v={v} depth={0} />}</For>}
      >
        <For each={groups()}>
          {([name, vols]) => {
            const key = `vg:${name}`;
            return (
              <>
                <Node
                  depth={0}
                  open={groupOpen(key)}
                  onToggle={() => toggle(setFolded, key)}
                  icon={I.compose()}
                  label={name}
                  detail={`${vols.length}`}
                />
                <Show when={groupOpen(key)}>
                  <For each={vols}>{(v) => <VolumeNode v={v} depth={1} />}</For>
                </Show>
              </>
            );
          }}
        </For>
      </Show>
    </Section>
  );
}

// ---------- view ----------

export function ContainersView() {
  onMount(() => {
    void refresh();
    const t = setInterval(() => void refresh(), POLL_MS);
    onCleanup(() => clearInterval(t));
  });
  const ok = () => {
    const s = snap();
    return s?.state === "ok" ? s : null;
  };
  const failure = () => {
    const s = snap();
    return s?.state === "error" ? s.message : null;
  };
  return (
    <div class="sidebar-body docker-view">
      <Show when={snap()?.state === "missing"}>
        <div class="empty">
          <p>Docker isn't installed.</p>
          <p class="hint">
            Install Docker Desktop (or another runtime with a <code>docker</code> CLI), then reopen
            this view.
          </p>
          <button
            type="button"
            class="btn"
            onClick={() => void ipc.openUrl("https://docs.docker.com/get-docker/").catch(() => {})}
          >
            Get Docker
          </button>
        </div>
      </Show>
      <Show when={snap() && snap()?.state !== "missing"}>
        <ContainersSection s={ok()} failure={failure()} />
        <ImagesSection s={ok()} failure={failure()} />
        <Section
          id="registries"
          title="Registries"
          tools={
            <>
              <Tool
                title="Connect Registry…"
                run={() => inTerminal("docker login", "docker login")}
              >
                {I.plug()}
              </Tool>
              <Tool title="Refresh" run={() => void refresh()}>
                {I.refresh()}
              </Tool>
              <Tool title="Help" run={help}>
                {I.help()}
              </Tool>
            </>
          }
        >
          <Node
            depth={0}
            icon={I.plug()}
            label="Connect Registry…"
            onToggle={() => inTerminal("docker login", "docker login")}
          />
        </Section>
        <NetworksSection s={ok()} />
        <VolumesSection s={ok()} />
      </Show>
      <Show when={!snap()}>
        <p class="hint docker-empty">Connecting to Docker…</p>
      </Show>
    </div>
  );
}

export { refresh as refreshContainers };
