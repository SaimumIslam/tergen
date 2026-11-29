/**
 * Agents view (activity bar): account usage limits the agents log, and a
 * session manager (new session, running agent sessions, recent sessions from
 * the prompt history). Claude Code doesn't write plan limits to disk, so only
 * Codex limits show; context use comes from each live session's status.
 */
import { createMemo, createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { setSidebarTab, setTerminalVisible, showToast } from "../app/state";
import { type AgentLimits, ipc, type RateLimit } from "../ipc";
import { showMenuAt } from "../layout/Menu";
import { project } from "../project/store";
import { profiles } from "../terminal/profiles";
import { activate, newSession, sessionName, sessions } from "../terminal/sessions";
import { contextPercent, formatAgo, formatResetAt, shortModel } from "./format";
import { agentStatus, history, refreshHistory } from "./store";

const LIMITS_POLL_MS = 60_000;

const [limits, setLimits] = createSignal<AgentLimits[] | null>(null);
const loadLimits = () =>
  void ipc
    .agentLimits()
    .then(setLimits)
    .catch(() => setLimits([]));

/** "Session (5hr)", "Weekly (7 day)" like Claude's own panel. */
export function windowLabel(l: RateLimit): string {
  const w = l.windowMinutes;
  if (w === 10_080) return "Weekly (7 day)";
  if (w === 1440) return "Daily";
  if (w && w % 60 === 0) return `Session (${w / 60}hr)`;
  return w ? `${w}-minute window` : "Usage";
}

function LimitRow(props: { limit: RateLimit }) {
  const reset = () => (props.limit.resetsAt ? props.limit.resetsAt * 1000 : null);
  // Past the reset time, the logged percentage no longer applies.
  const stale = () => {
    const r = reset();
    return r !== null && r < Date.now();
  };
  const pct = () => (stale() ? 0 : Math.round(props.limit.usedPercent));
  return (
    <div class="usage-limit">
      <div class="usage-limit-head">
        <span>{windowLabel(props.limit)}</span>
        <span class="num">{stale() ? "—" : `${pct()}%`}</span>
      </div>
      <div class="usage-bar plan">
        <span class="usage-fill" style={{ width: `${pct()}%` }} />
      </div>
      <div class="usage-limit-note">
        {(() => {
          const r = reset();
          if (r === null) return "";
          return stale() ? "Reset since last seen" : `Resets ${formatResetAt(r)}`;
        })()}
      </div>
    </div>
  );
}

function Section(props: { title: string; extra?: unknown; children: unknown }) {
  const [open, setOpen] = createSignal(true);
  return (
    <section class="scm-section agents-section" classList={{ collapsed: !open() }}>
      <div class="scm-section-head">
        <button
          type="button"
          class="scm-section-toggle"
          aria-expanded={open()}
          onClick={() => setOpen(!open())}
        >
          <span class="tree-chevron dir" classList={{ expanded: open() }} />
          <span>{props.title}</span>
        </button>
        {props.extra as never}
      </div>
      <Show when={open()}>
        <div class="agents-body">{props.children as never}</div>
      </Show>
    </section>
  );
}

interface PastSession {
  key: string;
  agent: string;
  title: string;
  name: string;
  at: number;
  /** When the first prompt was typed: its text is the title. */
  first: number;
  prompts: number;
}

export function AgentsView() {
  const [filter, setFilter] = createSignal("");
  const [searching, setSearching] = createSignal(false);
  onMount(() => {
    loadLimits();
    refreshHistory();
    const t = setInterval(loadLimits, LIMITS_POLL_MS);
    onCleanup(() => clearInterval(t));
  });

  const agentProfiles = () => profiles().filter((p) => p.kind !== "shell");
  const start = (profile: string) => {
    setTerminalVisible(true);
    newSession({ cwd: project()?.root, profile });
  };
  const newMenu = (el: HTMLElement) => {
    const list = agentProfiles();
    if (!list.length) {
      showToast("No agent profiles found. Install Claude Code or Codex.", "warn");
      return;
    }
    showMenuAt(
      el,
      list.map((p) => ({
        label: p.name,
        hint: p.available ? (p.isDefault ? "default" : undefined) : "not installed",
        disabled: !p.available,
        run: () => start(p.id),
      })),
    );
  };

  const match = (s: string) => !filter() || s.toLowerCase().includes(filter().toLowerCase());
  const active = () =>
    sessions().filter(
      (s) => s.profileId !== "shell" && s.status !== "exited" && match(sessionName(s)),
    );

  const past = createMemo<PastSession[]>(() => {
    const by = new Map<string, PastSession>();
    for (const e of history()) {
      const key = `${e.sessionKey}@${e.sessionStarted}`;
      const cur = by.get(key);
      if (cur) {
        cur.prompts++;
        if (e.at > cur.at) cur.at = e.at;
        if (e.at < cur.first) {
          cur.first = e.at;
          cur.title = e.text;
        }
        continue;
      }
      by.set(key, {
        key,
        agent: e.agent === "claude" ? "Claude" : "Codex",
        title: e.text,
        name: e.session,
        at: e.at,
        first: e.at,
        prompts: 1,
      });
    }
    return [...by.values()]
      .filter((p) => match(p.title) || match(p.name))
      .sort((a, b) => b.at - a.at)
      .slice(0, 50);
  });

  return (
    <div class="sidebar-body agents-view">
      <Section title="Account & Usage">
        <Show
          when={limits()?.length}
          fallback={
            <p class="hint agents-hint">
              <Show when={limits()} fallback="Reading usage…">
                Plan limits show here after a Codex session. Claude Code doesn't record its plan
                limits locally: run <code>/usage</code> in a Claude session to see them.
              </Show>
            </p>
          }
        >
          <For each={limits() ?? []}>
            {(a) => (
              <div class="usage-account">
                <div class="usage-account-head">
                  <span class="agents-label">{a.agent}</span>
                  <Show when={a.limits[0]?.plan}>
                    {(p) => <span class="agents-plan">{p()}</span>}
                  </Show>
                </div>
                <For each={a.limits}>{(l) => <LimitRow limit={l} />}</For>
                <div class="usage-limit-note">As of {formatAgo(a.observedAt)}</div>
              </div>
            )}
          </For>
        </Show>
      </Section>
      <Section
        title="Session Manager"
        extra={
          <span class="view-actions scm-actions">
            <button
              type="button"
              class="mini-button"
              classList={{ on: searching() }}
              title="Filter Sessions"
              onClick={() => {
                setSearching(!searching());
                if (!searching()) setFilter("");
              }}
            >
              <svg class="action-icon" viewBox="0 0 16 16" aria-hidden="true">
                <circle cx="7" cy="7" r="4.5" />
                <path d="M10.5 10.5 14 14" />
              </svg>
            </button>
          </span>
        }
      >
        <button
          type="button"
          class="agents-new"
          onClick={(e) => newMenu(e.currentTarget)}
          aria-haspopup="menu"
        >
          <span class="agents-plus">+</span> New session
        </button>
        <Show when={searching()}>
          <div class="agents-filter">
            <div class="search-box">
              <input
                class="search-input"
                placeholder="Filter sessions"
                value={filter()}
                ref={(el) => queueMicrotask(() => el.focus())}
                onInput={(e) => setFilter(e.currentTarget.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setFilter("");
                    setSearching(false);
                  }
                }}
              />
            </div>
          </div>
        </Show>
        <div class="agents-group-head">
          <span>Active · {active().length}</span>
        </div>
        <For each={active()}>
          {(s) => {
            const st = () => agentStatus(s.id);
            const pct = () => {
              const a = st();
              return a ? contextPercent(a.contextTokens, a.contextWindow) : null;
            };
            return (
              <button
                type="button"
                class="agents-row"
                title={`${sessionName(s)} · ${s.status}`}
                onClick={() => {
                  setTerminalVisible(true);
                  activate(s.id);
                }}
              >
                <span class="docker-dot" data-state={s.status === "running" ? "running" : "idle"} />
                <span class="agents-row-title">{sessionName(s)}</span>
                <span class="agents-row-meta">
                  {[shortModel(st()?.model ?? null), pct() !== null ? `${pct()}%` : ""]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </button>
            );
          }}
        </For>
        <Show when={!active().length}>
          <p class="hint agents-hint">No agent sessions running.</p>
        </Show>
        <div class="agents-group-head">
          <span>Recent sessions</span>
          <Show when={past().length}>
            <span class="count-badge">{past().length}</span>
          </Show>
        </div>
        <For each={past()}>
          {(p) => (
            <button
              type="button"
              class="agents-row"
              title={`${p.name} · ${p.agent} · ${p.prompts} prompt${p.prompts === 1 ? "" : "s"}\n${p.title}`}
              onClick={() => setSidebarTab("history")}
            >
              <span class="agents-row-title">{p.title.split("\n")[0]}</span>
              <span class="agents-row-meta">{formatAgo(p.at)}</span>
            </button>
          )}
        </For>
        <Show when={!past().length}>
          <p class="hint agents-hint">Prompts from the last 7 days show up here.</p>
        </Show>
      </Section>
    </div>
  );
}
