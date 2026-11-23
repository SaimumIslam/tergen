import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { PlanCard } from "../agents/PlanCard";
import { keymap, registry } from "../app/commands";
import { afterPaint, platform, showToast } from "../app/state";
import { formatChord } from "../commands/keys";
import { ipc } from "../ipc";
import { type MenuItem, showMenuAt } from "../layout/Menu";
import { project } from "../project/store";
import { showSettings } from "../settings/screen";
import { WorktreeBar } from "../worktree/WorktreeBar";
import { describeExit, formatClock, formatDuration } from "./format";
import { loadProfiles, pickableProfiles, profileById } from "./profiles";
import {
  activate,
  activeId,
  attach,
  closeSession,
  idleSessions,
  isVisible,
  MAX_SPLIT,
  moveSession,
  newSession,
  removeFromSplit,
  rename,
  renamingId,
  restartSession,
  type Session,
  sessionName,
  sessions,
  setRenamingId,
  split,
  startSession,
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
    {
      label: "New Session in Worktree…",
      disabled: !registry.isRunnable("session.newInWorktree"),
      run: () => registry.execute("session.newInWorktree"),
    },
    { separator: true },
    { label: "Edit Profiles…", run: () => showSettings("profiles") },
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
  if (s.status === "idle") return "dot idle";
  return "dot running";
}

/**
 * Drag a tab along the strip to reorder (pointer events: HTML5 drag and drop
 * is unreliable with native file drops enabled). Starts after 4 px.
 */
function startTabDrag(e: PointerEvent, id: string) {
  if (e.button !== 0 || renamingId() === id) return;
  const tab = e.currentTarget as HTMLElement;
  const strip = tab.parentElement;
  if (!strip) return;
  const x0 = e.clientX;
  let dragging = false;
  const move = (ev: PointerEvent) => {
    if (!dragging) {
      if (Math.abs(ev.clientX - x0) < 4) return;
      dragging = true;
      tab.setPointerCapture(ev.pointerId);
      tab.classList.add("dragging");
      document.body.classList.add("resizing");
    }
    // New index = how many other tabs sit left of the pointer.
    const others = [...strip.querySelectorAll<HTMLElement>(".session-tab")].filter(
      (t) => t !== tab,
    );
    const index = others.filter((t) => {
      const r = t.getBoundingClientRect();
      return ev.clientX > r.left + r.width / 2;
    }).length;
    moveSession(id, index);
  };
  const up = () => {
    window.removeEventListener("pointermove", move);
    tab.classList.remove("dragging");
    document.body.classList.remove("resizing");
    if (dragging) {
      // Swallow the click that follows a drag.
      window.addEventListener("click", (c) => c.stopPropagation(), { capture: true, once: true });
    }
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up, { once: true });
  window.addEventListener("pointercancel", up, { once: true });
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
      onPointerDown={(e) => startTabDrag(e, s().id)}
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
            ? `${s().command}\n${s().cwd ?? ""}${s().worktree ? `\nworktree ${s().worktree?.branch}` : ""}`
            : sessionName(s())
      }
    >
      <span class={statusClass(s())} />
      <Show when={s().worktree}>
        <span class="glyph-branch session-worktree" title={s().worktree?.branch} />
      </Show>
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

function whenStopped(at: number): string {
  const d = new Date(at);
  const today = new Date();
  const yesterday = new Date(today.getTime() - 86_400_000);
  const day =
    d.toDateString() === today.toDateString()
      ? "today"
      : d.toDateString() === yesterday.toDateString()
        ? "yesterday"
        : d.toLocaleDateString([], { weekday: "short", month: "short", day: "numeric" });
  return `${day} at ${formatClock(at)}`;
}

/** Restored session waiting for Start (design 1d): processes never auto-start. */
function RestoredPanel(props: { session: Session }) {
  const s = () => props.session;
  const profile = () => profileById(s().profileId);
  const command = () =>
    s().profileId === "shell" ? "your login shell" : profile()?.display || s().profile;
  const others = () => idleSessions().length;
  return (
    <div class="failed-panel restored-panel">
      <h3>{sessionName(s())}</h3>
      <p class="muted">
        Stopped when tergen closed {whenStopped(s().restoredFrom?.at ?? Date.now())}.
        <Show when={profile()?.kind !== "shell" && s().profileId !== "shell"}>
          {" "}
          The agent's own transcript is kept; Start runs a fresh process.
        </Show>
      </p>
      <pre class="failed-command">
        <span class="muted">$ </span>
        {command()}
        <span class="muted">{`  · ${s().startCwd ?? s().cwd ?? "~"}`}</span>
      </pre>
      <div class="exit-actions">
        <button
          type="button"
          class="btn primary"
          ref={(el) => queueMicrotask(() => activeId() === s().id && el.focus())}
          onClick={() => startSession(s().id)}
        >
          Start <kbd>↵</kbd>
        </button>
        <Show when={others() > 1}>
          <button
            type="button"
            class="btn"
            onClick={() => {
              for (const x of idleSessions()) startSession(x.id);
            }}
          >
            Start all {others()}
          </button>
        </Show>
        <button type="button" class="btn" onClick={() => void closeSession(s().id)}>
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
  const visible = () => isVisible(props.session.id);
  const pane = () => split()?.indexOf(props.session.id) ?? -1;
  return (
    <div
      class="terminal-slot"
      classList={{
        "split-half": pane() >= 0,
        "split-second": pane() > 0,
        focused: pane() >= 0 && activeId() === props.session.id,
      }}
      data-session={props.session.id}
      data-pane={pane() >= 0 ? pane() : undefined}
      style={{ display: visible() ? "flex" : "none", order: Math.max(0, pane()) }}
    >
      <Show when={pane() >= 0}>
        <div class="split-title">
          <span class={statusClass(props.session)} aria-hidden="true" />
          <span class="split-name">{sessionName(props.session)}</span>
          <button
            type="button"
            class="split-remove"
            title="Remove from split (keeps the session)"
            aria-label={`Remove ${sessionName(props.session)} from split`}
            onClick={() => removeFromSplit(props.session.id)}
          >
            ×
          </button>
        </div>
      </Show>
      <Show when={props.session.worktree}>
        {(w) => <WorktreeBar worktree={w()} visible={visible()} />}
      </Show>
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
      <Show when={props.session.status === "idle"}>
        <RestoredPanel session={props.session} />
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
          class="icon-button"
          classList={{ active: !!split() }}
          title={
            (split()?.length ?? 1) >= MAX_SPLIT
              ? `Unsplit terminal (${key("session.unsplit")})`
              : `Split terminal (${key("session.split")}) · right-click to unsplit`
          }
          aria-label="Split terminal"
          aria-pressed={!!split()}
          onClick={() =>
            registry.execute(
              (split()?.length ?? 1) >= MAX_SPLIT ? "session.unsplit" : "session.split",
            )
          }
          onContextMenu={(e) => {
            e.preventDefault();
            registry.execute("session.unsplit");
          }}
        >
          ◫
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
      <div
        class="pane-body terminal-body"
        classList={{ [`split-${split()?.length ?? 0}`]: !!split() }}
        data-scope="terminal"
      >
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
