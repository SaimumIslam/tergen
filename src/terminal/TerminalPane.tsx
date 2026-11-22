import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { PlanCard } from "../agents/PlanCard";
import { keymap, registry } from "../app/commands";
import { afterPaint, platform, showToast } from "../app/state";
import { formatChord } from "../commands/keys";
import { ipc } from "../ipc";
import { type MenuItem, showMenuAt } from "../layout/Menu";
import { project } from "../project/store";
import { describeExit, formatClock, formatDuration } from "./format";
import { loadProfiles, pickableProfiles, profileById } from "./profiles";
import {
  activate,
  activeId,
  attach,
  closeSession,
  newSession,
  rename,
  renamingId,
  restartSession,
  type Session,
  sessionName,
  sessions,
  setRenamingId,
} from "./sessions";

const key = (command: string) => formatChord(keymap().chordFor(command) ?? "", platform);

/** New Session ▾: installed agents and custom profiles (features.md §3.3). */
export async function profileMenu(el: HTMLElement): Promise<void> {
  await loadProfiles();
  const items: MenuItem[] = pickableProfiles().map((p) => ({
    label: p.name,
    hint: p.available ? (p.isDefault ? "default" : undefined) : "not found",
    run: () => void newSession({ cwd: project()?.root, profile: p.id }),
  }));
  items.push(
    { separator: true },
    { label: "Edit Profiles…", run: () => registry.execute("settings.open") },
  );
  showMenuAt(el, items);
}

async function copy(text: string) {
  await ipc.clipboardWrite(text).catch(() => {});
  showToast("Copied");
}

function retry(id: string) {
  // The command may have been installed since: look it up again.
  void loadProfiles().then(() => restartSession(id));
}

function statusClass(s: Session): string {
  if (s.status === "failed") return "dot failed";
  if (s.status === "exited") return s.exit?.code === 0 ? "dot exited" : "dot exited bad";
  if (s.status === "starting") return "dot starting";
  return "dot running";
}

function Tab(props: { session: Session }) {
  const s = () => props.session;
  const active = () => activeId() === s().id;
  let input!: HTMLInputElement;
  const commit = () => {
    rename(s().id, input.value);
    setRenamingId(null);
  };

  return (
    <div
      role="tab"
      tabIndex={-1}
      aria-selected={active()}
      classList={{ "session-tab": true, active: active(), attention: !!s().attention }}
      onMouseDown={(e) => {
        if (e.button === 1) {
          e.preventDefault();
          void closeSession(s().id);
        }
      }}
      onClick={() => activate(s().id)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") activate(s().id);
      }}
      onDblClick={() => setRenamingId(s().id)}
      title={
        s().attention
          ? `${sessionName(s())} ${s().attention?.message}`
          : s().command
            ? `${s().command}\n${s().cwd ?? ""}`
            : sessionName(s())
      }
    >
      <span class={statusClass(s())} />
      <Show when={s().attention}>
        <span class="attention-badge" role="img" aria-label="Needs attention" />
      </Show>
      <Show
        when={renamingId() === s().id}
        fallback={<span class="session-tab-name">{sessionName(s())}</span>}
      >
        <input
          ref={(el) => {
            input = el;
            queueMicrotask(() => {
              el.focus();
              el.select();
            });
          }}
          class="session-rename"
          value={sessionName(s())}
          placeholder={s().defaultName}
          onKeyDown={(e) => {
            if (e.key === "Enter") commit();
            else if (e.key === "Escape") setRenamingId(null);
            e.stopPropagation();
          }}
          onBlur={commit}
          onClick={(e) => e.stopPropagation()}
          spellcheck={false}
          aria-label="Session name"
        />
      </Show>
      <Show when={s().profile !== sessionName(s()) && !sessionName(s()).startsWith(s().profile)}>
        <span class="session-profile">{s().profile}</span>
      </Show>
      <button
        type="button"
        class="session-close"
        title="Close session"
        aria-label={`Close ${sessionName(s())}`}
        onClick={(e) => {
          e.stopPropagation();
          void closeSession(s().id);
        }}
      >
        ×
      </button>
    </div>
  );
}

function ExitBar(props: { session: Session }) {
  const s = () => props.session;
  const ran = () => {
    const { startedAt, exit } = s();
    return startedAt && exit ? exit.at - startedAt : 0;
  };
  return (
    <div class="exit-bar" classList={{ bad: s().exit?.code !== 0 }}>
      <span>
        Process {describeExit(s().exit?.code ?? null, s().exit?.signal ?? null)}
        <span class="muted">
          {" "}
          · {formatClock(s().exit?.at ?? Date.now())} · ran {formatDuration(ran())}
        </span>
      </span>
      <span class="exit-actions">
        <button type="button" class="btn primary" onClick={() => restartSession(s().id)}>
          Restart <kbd>{key("session.restart")}</kbd>
        </button>
        <button type="button" class="btn" onClick={() => void closeSession(s().id)}>
          Close
        </button>
      </span>
    </div>
  );
}

/** Built-in agent not installed (design 6a). */
function MissingAgent(props: { session: Session; command: string; name: string; install: string }) {
  return (
    <div class="failed-panel missing-agent">
      <h3>
        <code>{props.command}</code> not found
      </h3>
      <p>The {props.name} profile is disabled until the command resolves.</p>
      <div class="install-hint">
        <code>{props.install}</code>
        <button type="button" class="btn small" onClick={() => void copy(props.install)}>
          Copy
        </button>
      </div>
      <div class="exit-actions">
        <button type="button" class="btn" onClick={() => registry.execute("settings.open")}>
          Set path…
        </button>
        <button type="button" class="btn primary" onClick={() => retry(props.session.id)}>
          Check again
        </button>
        <button type="button" class="btn" onClick={() => void closeSession(props.session.id)}>
          Close
        </button>
      </div>
    </div>
  );
}

/** Exact command, the error, where it ran (design 2e). */
function FailedPanel(props: { session: Session }) {
  const s = () => props.session;
  const profile = () => profileById(s().profileId);
  const display = () => profile()?.display || s().command || s().profile;
  const name = () => profile()?.name ?? s().profile;
  return (
    <Show
      when={!(s().notFound && profile()?.kind === "agent" && profile()?.install)}
      fallback={
        <MissingAgent
          session={s()}
          command={profile()?.command ?? ""}
          name={name()}
          install={profile()?.install ?? ""}
        />
      }
    >
      <div class="failed-panel">
        <h3>
          Couldn’t start {name()}.
          <Show when={s().notFound}> The command wasn’t found on your PATH.</Show>
        </h3>
        <pre class="failed-command">
          <span class="muted">$ </span>
          {display()}
          <Show when={!s().notFound && s().error}>
            {(e) => <span class="stderr">{`\n${e()}`}</span>}
          </Show>
        </pre>
        <p class="muted small">cwd {s().startCwd ?? s().cwd ?? "~"} · PATH from login shell</p>
        <div class="exit-actions">
          <Show when={profile()?.kind !== "shell"}>
            <button type="button" class="btn" onClick={() => registry.execute("settings.open")}>
              Edit profile
            </button>
          </Show>
          <button type="button" class="btn primary" onClick={() => retry(s().id)}>
            Retry
          </button>
          <button type="button" class="btn" onClick={() => void copy(display())}>
            Copy command
          </button>
          <button type="button" class="btn" onClick={() => void closeSession(s().id)}>
            Close
          </button>
        </div>
      </div>
    </Show>
  );
}

function TerminalHost(props: { session: Session }) {
  let host!: HTMLDivElement;
  // Mount after the first frame so the window paints before xterm starts.
  onMount(() => afterPaint(() => void attach(props.session.id, host)));
  const visible = () => activeId() === props.session.id;
  return (
    <div
      class="terminal-slot"
      data-session={props.session.id}
      style={{ display: visible() ? "flex" : "none" }}
    >
      <Show when={props.session.status === "running"}>
        <PlanCard session={props.session} />
      </Show>
      <div ref={host} class="terminal-host" />
      <Show when={props.session.status === "exited"}>
        <ExitBar session={props.session} />
      </Show>
      <Show when={props.session.status === "failed"}>
        <FailedPanel session={props.session} />
      </Show>
    </div>
  );
}

export function TerminalPane() {
  // Horizontal wheel scrolling for the tab strip.
  let strip!: HTMLDivElement;
  const [overflow, setOverflow] = createSignal(false);
  onMount(() => {
    const ro = new ResizeObserver(() => setOverflow(strip.scrollWidth > strip.clientWidth));
    ro.observe(strip);
    onCleanup(() => ro.disconnect());
  });

  return (
    <section class="pane terminal-pane" aria-label="Terminal">
      <div class="pane-tabs">
        <div
          ref={strip}
          class="session-tabs"
          classList={{ overflow: overflow() }}
          role="tablist"
          onWheel={(e) => {
            if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) strip.scrollLeft += e.deltaY;
          }}
        >
          <For each={sessions()}>{(s) => <Tab session={s} />}</For>
        </div>
        <button
          type="button"
          class="icon-button new-session"
          title={`New session (${key("session.new")})`}
          aria-label="New session"
          onClick={() => registry.execute("session.new")}
        >
          +
        </button>
        <button
          type="button"
          class="icon-button new-session-menu"
          title="New session with profile"
          aria-label="New session with profile"
          aria-haspopup="menu"
          onClick={(e) => void profileMenu(e.currentTarget)}
        >
          ▾
        </button>
      </div>
      <div class="pane-body terminal-body" data-scope="terminal">
        <For each={sessions()}>{(s) => <TerminalHost session={s} />}</For>
        <Show when={sessions().length === 0}>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: focus target when no session exists */}
          <div class="empty" tabIndex={0}>
            <p>No terminal sessions.</p>
            <p class="hint">
              New session <kbd>{key("session.new")}</kbd>
            </p>
          </div>
        </Show>
      </div>
    </section>
  );
}
