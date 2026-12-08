import { createEffect, createSignal, For, on, onCleanup, Show } from "solid-js";
import { keybindingProblems, registry } from "../app/commands";
import { layoutView, setLayoutView } from "../app/state";
import { lspServers, stopLspServer } from "../editor/lspStatus";
import { problemCount } from "../editor/problems";
import { activeTab, cursorInfo } from "../editor/tabs";
import { GitStatusItem } from "../git/GitPopover";
import { reviewSession } from "../git/review";
import { sessionSummary } from "../git/sessionSummary";
import { ipc } from "../ipc";
import { project } from "../project/store";
import { snapshot } from "../settings/store";
import { formatClock } from "../terminal/format";
import { type Server, servers } from "../terminal/servers";
import {
  activate,
  activeSession,
  interruptSession,
  restartServer,
  sessionName,
} from "../terminal/sessions";
import { showMenuAt } from "./Menu";
import { createPopover } from "./popover";

const EOL_LABEL = { lf: "LF", crlf: "CRLF", mixed: "Mixed EOL", none: "LF" } as const;

/** "12m", "1h 05m" */
function ago(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60000));
  if (m < 1) return "just now";
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

/** Session cwd relative to the project root ("." at root, "~/…" outside). */
function relCwd(cwd: string | undefined, root: string | undefined): string | undefined {
  if (!cwd) return undefined;
  if (root && cwd === root) return ".";
  if (root && cwd.startsWith(`${root}/`)) return cwd.slice(root.length + 1);
  const home = cwd.match(/^\/Users\/[^/]+/)?.[0];
  return home ? `~${cwd.slice(home.length)}` : cwd;
}

/** Active terminal at a glance when it hasn't changed any files yet. */
function SessionItem() {
  const [now, setNow] = createSignal(Date.now());
  const t = setInterval(() => setNow(Date.now()), 30_000);
  onCleanup(() => clearInterval(t));
  return (
    <Show when={activeSession()}>
      {(s) => {
        const dir = () => relCwd(s().cwd, project()?.root);
        const state = () => {
          const e = s().exit;
          if (e) return e.signal ? `killed (${e.signal})` : `exited ${e.code ?? "?"}`;
          const at = s().startedAt;
          return at ? `up ${ago(now() - at)}` : s().status;
        };
        return (
          <button
            type="button"
            class="status-item status-summary"
            classList={{ warn: !!s().exit && s().exit?.code !== 0 }}
            title={`${s().cwd ?? ""}${s().command ? `\n${s().command}` : ""}\nClick to focus terminal`}
            onClick={() => {
              if (layoutView() === "code") setLayoutView("both");
              activate(s().id);
            }}
          >
            {sessionName(s())}
            <Show when={s().worktree}>{(w) => <span class="muted"> · ⎇ {w().branch}</span>}</Show>
            <Show when={dir()}>{(d) => <span class="muted mono"> · {d()}</span>}</Show>
            <span class="muted"> · {state()}</span>
          </button>
        );
      }}
    </Show>
  );
}

function SummaryItem() {
  return (
    <Show when={sessionSummary()?.files ? sessionSummary() : undefined} fallback={<SessionItem />}>
      {(m) => (
        <button
          type="button"
          class="status-item status-summary"
          title="Review what changed since this session started"
          onClick={() => reviewSession(m().session.id)}
        >
          Since {m().name} started · {m().files} file{m().files === 1 ? "" : "s"}
          <Show when={m().added || m().removed}>
            {"  "}
            <span class="add">+{m().added}</span> <span class="del">−{m().removed}</span>
          </Show>
        </button>
      )}
    </Show>
  );
}

/** "1:24:05" */
function hms(ms: number): string {
  const t = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(t / 3600);
  const m = Math.floor(t / 60) % 60;
  const s = t % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/** Time worked in this project, pausable (design: status bar timer). */
function WorkTimer() {
  const [start, setStart] = createSignal(Date.now());
  const [pausedAt, setPausedAt] = createSignal<number | null>(null);
  const [pausedFor, setPausedFor] = createSignal(0);
  const [now, setNow] = createSignal(Date.now());
  const t = setInterval(() => setNow(Date.now()), 1000);
  onCleanup(() => clearInterval(t));
  createEffect(
    on(
      () => project()?.root,
      () => {
        setStart(Date.now());
        setPausedAt(null);
        setPausedFor(0);
      },
    ),
  );
  const elapsed = () => (pausedAt() ?? now()) - start() - pausedFor();
  const toggle = () => {
    const p = pausedAt();
    if (p !== null) {
      setPausedFor(pausedFor() + Date.now() - p);
      setPausedAt(null);
    } else setPausedAt(Date.now());
  };
  return (
    <button
      type="button"
      class="status-item work-timer"
      classList={{ paused: pausedAt() !== null }}
      title={`${pausedAt() !== null ? "Paused · " : ""}Working since ${formatClock(start())} · click to ${pausedAt() !== null ? "resume" : "pause"}`}
      onClick={toggle}
    >
      <span class="work-icon">{pausedAt() !== null ? "❚❚" : "●"}</span>
      <span class="mono">{hms(elapsed())}</span>
    </button>
  );
}

function ServersItem() {
  const pop = createPopover();
  const label = () => {
    const list = servers();
    const one = list[0];
    if (list.length !== 1 || !one) return `${list.length} servers running`;
    return `${sessionName(one.session)} · :${one.ports[0]}`;
  };
  const show = (v: Server) => {
    pop.setOpen(false);
    if (layoutView() === "code") setLayoutView("both");
    activate(v.session.id);
  };
  return (
    <Show when={servers().length > 0}>
      <div class="servers" ref={pop.ref}>
        <button
          type="button"
          class="status-item servers-btn"
          classList={{ open: pop.open() }}
          title="Background servers"
          aria-haspopup="dialog"
          aria-expanded={pop.open()}
          onClick={pop.toggle}
        >
          <span class="server-dot glow" aria-hidden="true" />
          <span>{label()}</span>
        </button>
        <Show when={pop.open()}>
          <div class="servers-popover" role="dialog" aria-label="Background servers">
            <span class="servers-label">Running in terminal</span>
            <For each={servers()}>
              {(v) => (
                <div class="server">
                  <div class="server-head">
                    <span class="server-dot" aria-hidden="true" />
                    <span class="server-name">{sessionName(v.session)}</span>
                    <span class="server-cmd">{v.program ?? v.session.command ?? ""}</span>
                    <Show when={v.session.startedAt}>
                      {(at) => <span class="server-since">since {formatClock(at())}</span>}
                    </Show>
                  </div>
                  <div class="server-actions">
                    <For each={v.ports.slice(0, 3)}>
                      {(p) => (
                        <button
                          type="button"
                          class="server-link"
                          title={`Open http://localhost:${p}`}
                          onClick={() => void ipc.openUrl(`http://localhost:${p}`)}
                        >
                          localhost:{p} ↗
                        </button>
                      )}
                    </For>
                    <span class="grow" />
                    <button type="button" class="server-btn" onClick={() => show(v)}>
                      Show
                    </button>
                    <button
                      type="button"
                      class="server-btn"
                      onClick={() => void restartServer(v.session.id)}
                    >
                      Restart
                    </button>
                    <button
                      type="button"
                      class="server-btn danger"
                      title="Send Ctrl+C"
                      onClick={() => interruptSession(v.session.id)}
                    >
                      Stop
                    </button>
                  </div>
                </div>
              )}
            </For>
          </div>
        </Show>
      </div>
    </Show>
  );
}

export function StatusBar(props: { version: string }) {
  const err = () => snapshot().error;
  const warnings = () => snapshot().warnings;
  const textTab = () => {
    const t = activeTab();
    return t?.kind === "text" ? t : undefined;
  };
  return (
    <footer class="statusbar">
      <div class="status-left">
        <Show when={project()}>
          <GitStatusItem />
          <SummaryItem />
        </Show>
      </div>
      <div class="status-right">
        <Show when={lspServers().length > 0}>
          <button
            type="button"
            class="status-item muted"
            title={`Language servers running: ${lspServers()
              .map((s) => `${s.command} (${s.openFiles} open)`)
              .join(", ")}. Click to stop.`}
            onClick={(e) =>
              showMenuAt(e.currentTarget, [
                ...lspServers().map((s) => ({
                  label: `Stop ${s.command}`,
                  run: () => void stopLspServer(s.group),
                })),
                { separator: true as const },
                { label: "Stop All Language Servers", run: () => void stopLspServer() },
              ])
            }
          >
            {lspServers().length === 1
              ? lspServers()[0]?.command
              : `${lspServers().length} servers`}
          </button>
        </Show>
        <Show when={textTab()}>
          {(t) => (
            <>
              <Show when={problemCount(t().id)}>
                {(p) => (
                  <button
                    type="button"
                    class="status-item problems"
                    title="Problems in this file · F8 next · click to list"
                    onClick={() => registry.execute("editor.showProblems")}
                  >
                    <Show when={p().errors > 0}>
                      <span class="problem-errors">⊗ {p().errors}</span>
                    </Show>
                    <Show when={p().warnings > 0}>
                      <span class="problem-warnings">⚠ {p().warnings}</span>
                    </Show>
                  </button>
                )}
              </Show>
              <Show when={cursorInfo()}>
                {(c) => (
                  <button
                    type="button"
                    class="status-item"
                    title={`Line ${c().line}, column ${c().col} · Go to line`}
                    onClick={() => registry.execute("editor.goToLine")}
                  >
                    {c().line}:{c().col}
                    <Show when={c().cursors > 1}>
                      <span class="muted"> · {c().cursors} cursors</span>
                    </Show>
                    <Show when={c().cursors === 1 && c().selected > 0}>
                      <span class="muted"> · {c().selected} selected</span>
                    </Show>
                  </button>
                )}
              </Show>
              <span class="status-item muted">
                {t().indent.tabs ? "Tabs" : `Spaces: ${t().indent.size}`}
              </span>
              <span class="status-item muted">
                {t().encoding} · {EOL_LABEL[t().lineEnding]}
              </span>
              <button
                type="button"
                class="status-item muted"
                title="Select language mode"
                onClick={() => registry.execute("editor.changeLanguage")}
              >
                {t().language ?? "Plain Text"}
              </button>
            </>
          )}
        </Show>
        <Show when={err()}>
          {(e) => (
            <button
              type="button"
              class="status-item warn"
              title={`${e().message}. Using the last valid settings.`}
              onClick={() => registry.execute("settings.open")}
            >
              settings.json not applied · line {e().line}
            </button>
          )}
        </Show>
        <Show when={!err() && warnings().length > 0}>
          <button
            type="button"
            class="status-item warn"
            title={warnings().join("\n")}
            onClick={() => registry.execute("settings.open")}
          >
            {warnings().length} settings warning{warnings().length > 1 ? "s" : ""}
          </button>
        </Show>
        <Show when={keybindingProblems().length > 0}>
          <button
            type="button"
            class="status-item warn"
            title={keybindingProblems().join("\n")}
            onClick={() => registry.execute("keybindings.open")}
          >
            {keybindingProblems().length} keybinding{" "}
            {keybindingProblems().length === 1 ? "issue" : "issues"}
          </button>
        </Show>
        <Show when={project()}>
          <WorkTimer />
          <ServersItem />
        </Show>
        <span class="status-item muted">tergen {props.version}</span>
      </div>
    </footer>
  );
}
