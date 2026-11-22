import { createSignal, For, onCleanup, onMount, Show } from "solid-js";
import { keymap, registry } from "../app/commands";
import { afterPaint, platform } from "../app/state";
import { formatChord } from "../commands/keys";
import { describeExit, formatClock, formatDuration } from "./format";
import {
  activate,
  activeId,
  attach,
  closeSession,
  rename,
  renamingId,
  restartSession,
  type Session,
  sessionName,
  sessions,
  setRenamingId,
} from "./sessions";

const key = (command: string) => formatChord(keymap().chordFor(command) ?? "", platform);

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
      classList={{ "session-tab": true, active: active() }}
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
      title={s().command ? `${s().command}\n${s().cwd ?? ""}` : sessionName(s())}
    >
      <span class={statusClass(s())} />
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

function FailedPanel(props: { session: Session }) {
  const s = () => props.session;
  return (
    <div class="failed-panel">
      <h3>Couldn’t start {s().profile}</h3>
      <pre>{s().error}</pre>
      <div class="exit-actions">
        <button type="button" class="btn primary" onClick={() => restartSession(s().id)}>
          Retry
        </button>
        <button type="button" class="btn" onClick={() => void closeSession(s().id)}>
          Close
        </button>
      </div>
    </div>
  );
}

function TerminalHost(props: { session: Session }) {
  let host!: HTMLDivElement;
  // Mount after the first frame so the window paints before xterm starts.
  onMount(() => afterPaint(() => void attach(props.session.id, host)));
  const visible = () => activeId() === props.session.id;
  return (
    <div class="terminal-slot" style={{ display: visible() ? "flex" : "none" }}>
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
