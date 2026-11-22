/**
 * History tab (plan.md Phase 7): prompts typed into agent sessions, from
 * the per-project index (last 7 days). Reuse inserts the prompt into a
 * terminal without pressing Enter.
 */
import { createMemo, createSignal, For, Show } from "solid-js";
import { setSidebarTab, showToast } from "../app/state";
import { openFile } from "../editor/tabs";
import { baselineInfo } from "../git/baselines";
import { setChangesFilter } from "../git/filter";
import { type HistoryEntry, ipc } from "../ipc";
import {
  activate,
  activeSession,
  insertText,
  sendTarget,
  sessionName,
  sessions,
} from "../terminal/sessions";
import { formatAgo } from "./format";
import { history } from "./store";

/** UI session ids restart with tergen; older entries never match a tab. */
const APP_START = Date.now() - 60_000;

const [scope, setScope] = createSignal<"current" | "all">("all");
const [openId, setOpenId] = createSignal<string | null>(null);

/** The tab an entry was typed in, if it is still open in this run. */
function liveSession(e: HistoryEntry) {
  if (e.sessionStarted < APP_START) return undefined;
  return sessions().find((s) => s.id === e.sessionKey);
}

function reuse(e: HistoryEntry) {
  const own = liveSession(e);
  const target = own?.status === "running" ? own : sendTarget();
  if (!target) {
    showToast("No running session to put the prompt in", "warn");
    return;
  }
  if (insertText(target.id, e.text)) {
    activate(target.id);
    showToast(`Prompt inserted into ${sessionName(target)} · press Enter to send`);
  }
}

async function copy(e: HistoryEntry) {
  await ipc.clipboardWrite(e.text).catch(() => {});
  showToast("Copied");
}

function review(e: HistoryEntry) {
  const s = liveSession(e);
  if (!s || !baselineInfo(s.id)) return;
  setChangesFilter(s.id);
  setSidebarTab("changes");
}

function splitPath(p: string) {
  const i = p.lastIndexOf("/");
  return i < 0 ? { name: p, dir: "" } : { name: p.slice(i + 1), dir: p.slice(0, i) };
}

function Entry(props: { entry: HistoryEntry; showSession: boolean }) {
  const e = () => props.entry;
  const open = () => openId() === e().id;
  const canReview = () => {
    const s = liveSession(e());
    return !!s && !!baselineInfo(s.id) && e().files.length > 0;
  };
  return (
    <div class="history-item" classList={{ open: open() }}>
      <button
        type="button"
        class="history-row"
        aria-expanded={open()}
        onClick={() => setOpenId(open() ? null : e().id)}
      >
        <span class="history-caret" aria-hidden="true" />
        <span class="history-main">
          <span class="history-text">{e().text}</span>
          <span class="history-meta">
            {formatAgo(e().at)}
            <Show when={props.showSession}>
              <span class="sep">·</span>
              {e().session}
            </Show>
            <Show when={e().files.length > 0}>
              <span class="sep">·</span>
              {e().files.length} file{e().files.length === 1 ? "" : "s"}
            </Show>
          </span>
        </span>
      </button>
      <Show when={open()}>
        <div class="history-detail">
          <Show when={e().text.length > 140}>
            <pre class="history-full">{e().text}</pre>
          </Show>
          <For each={e().files}>
            {(f) => (
              <button type="button" class="history-file" onClick={() => void openFile(f)} title={f}>
                <span class="history-file-name">{splitPath(f).name}</span>
                <span class="history-file-dir">{splitPath(f).dir}</span>
              </button>
            )}
          </For>
          <div class="history-actions">
            <button
              type="button"
              class="btn small"
              title="Put this prompt in the terminal input (doesn't press Enter)"
              onClick={() => reuse(e())}
            >
              ↵ Reuse prompt
            </button>
            <button type="button" class="btn small ghost" onClick={() => void copy(e())}>
              Copy
            </button>
            <Show when={canReview()}>
              <button type="button" class="btn small ghost" onClick={() => review(e())}>
                Review →
              </button>
            </Show>
          </div>
        </div>
      </Show>
    </div>
  );
}

export function HistoryPanel() {
  const current = () => activeSession();
  const list = createMemo(() => {
    const all = history();
    if (scope() === "all") return all;
    const s = current();
    return s ? all.filter((e) => e.sessionKey === s.id && e.sessionStarted >= APP_START) : [];
  });
  const fileCount = () => new Set(list().flatMap((e) => e.files)).size;
  const emptyNote = () => {
    if (scope() === "current") {
      const s = current();
      return s ? `No prompts in ${sessionName(s)} yet.` : "No session selected.";
    }
    return "Prompts you type into Claude Code or Codex sessions are listed here for 7 days.";
  };

  return (
    <section class="sidebar-body history-panel" tabIndex={-1}>
      <div class="history-head">
        <fieldset class="segmented" aria-label="History scope">
          <button
            type="button"
            aria-pressed={scope() === "current"}
            classList={{ active: scope() === "current" }}
            onClick={() => setScope("current")}
          >
            This session
          </button>
          <button
            type="button"
            aria-pressed={scope() === "all"}
            classList={{ active: scope() === "all" }}
            onClick={() => setScope("all")}
          >
            All sessions
          </button>
        </fieldset>
        <Show when={list().length > 0}>
          <span class="history-summary">
            {list().length} prompt{list().length === 1 ? "" : "s"}
            <Show when={fileCount() > 0}>
              {" "}
              · {fileCount()} file{fileCount() === 1 ? "" : "s"} touched
            </Show>
          </span>
        </Show>
      </div>
      <div class="history-list">
        <For each={list()}>{(e) => <Entry entry={e} showSession={scope() === "all"} />}</For>
        <Show when={list().length === 0}>
          <p class="hint history-empty">{emptyNote()}</p>
        </Show>
      </div>
    </section>
  );
}
