/**
 * Local History (editor-plan.md feature 11): copies of one file taken on
 * save, on outside writes (agents, tools) and on open, newest first, each
 * diffed against the current text. Restore puts a copy into the editor as
 * one undoable edit; saving it is up to you.
 */
import {
  createEffect,
  createMemo,
  createResource,
  createSignal,
  For,
  on,
  onMount,
  Show,
} from "solid-js";
import { showToast } from "../app/state";
import { activateTab, openFile, replaceText, tabDoc, tabs } from "../editor/tabs";
import { call, errorMessage, ipc } from "../ipc";
import { relativeTime } from "../project/format";
import { lineDiff } from "./lineDiff";
import { closeLocalHistory } from "./localHistoryOpen";

interface Snapshot {
  id: string;
  at: number;
  source: "save" | "external" | "open";
  size: number;
}

const SOURCE_LABEL: Record<Snapshot["source"], string> = {
  save: "Saved",
  external: "Changed outside (agent or tool)",
  open: "Opened",
};

type Texts = { snap: string; now: string } | { error: string };

const openTab = (path: string) =>
  tabs().find((t) => t.source === "project" && t.path === path && !t.diff);

/** The text the diff compares against: the open tab's, else the file on disk. */
async function currentText(path: string): Promise<string> {
  const t = openTab(path);
  const doc = t && tabDoc(t.id);
  if (doc != null) return doc;
  const c = await ipc.readText("project", path);
  return c.kind === "text" ? c.content.replace(/\r\n/g, "\n") : "";
}

export default function LocalHistory(props: { path: string }) {
  const previous = document.activeElement as HTMLElement | null;
  const close = () => {
    closeLocalHistory();
    previous?.focus?.();
  };
  const [list] = createResource(
    () => props.path,
    (path) =>
      call<Snapshot[]>("local_history_list", { path }).catch(
        (e) => ({ error: errorMessage(e) }) as const,
      ),
  );
  const entries = (): Snapshot[] => {
    const l = list();
    return Array.isArray(l) ? l : [];
  };
  const [index, setIndex] = createSignal(0);
  const current = () => entries()[index()];
  // Bumped after a restore so the diff is read again.
  const [rev, setRev] = createSignal(0);
  const [texts] = createResource(
    () => {
      const c = current();
      return c ? { id: c.id, rev: rev() } : null;
    },
    async ({ id }): Promise<Texts> => {
      try {
        const [snap, now] = await Promise.all([
          call<string>("local_history_read", { path: props.path, id }),
          currentText(props.path),
        ]);
        return { snap, now };
      } catch (e) {
        return { error: errorMessage(e) };
      }
    },
  );
  const diff = createMemo(() => {
    const t = texts();
    return t && "snap" in t ? lineDiff(t.snap, t.now) : null;
  });

  const restore = async () => {
    const t = texts();
    if (!t || !("snap" in t)) return;
    let tab = openTab(props.path);
    if (!tab) {
      await openFile(props.path);
      tab = openTab(props.path);
    } else await activateTab(tab.id);
    if (!tab || !replaceText(tab.id, t.snap, "input.restore")) {
      showToast("Couldn't restore: the file isn't editable.", "warn");
      return;
    }
    showToast("Restored. Save to keep it, or undo to go back.", "info", 5000);
    close();
  };
  const copy = () => {
    const t = texts();
    if (t && "snap" in t)
      void ipc
        .clipboardWrite(t.snap)
        .then(() => showToast("Copied this version"))
        .catch(() => {});
  };

  let listEl!: HTMLUListElement;
  let box!: HTMLDivElement;
  onMount(() => box.focus());
  createEffect(
    on(index, (i) =>
      listEl?.querySelector(`[data-i="${i}"]`)?.scrollIntoView({ block: "nearest" }),
    ),
  );
  createEffect(
    on(
      () => props.path,
      () => {
        setIndex(0);
        setRev((r) => r + 1);
      },
    ),
  );
  const name = () => props.path.split("/").pop();

  return (
    <div
      class="overlay center"
      role="presentation"
      onPointerDown={(e) => e.target === e.currentTarget && close()}
    >
      <div
        ref={box}
        class="dialog history-dialog"
        role="dialog"
        aria-label={`Local history of ${props.path}`}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === "Escape") close();
          else if (e.key === "ArrowDown") setIndex((i) => Math.min(entries().length - 1, i + 1));
          else if (e.key === "ArrowUp") setIndex((i) => Math.max(0, i - 1));
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <header class="history-head">
          <h3>
            Local History · <span class="history-name">{name()}</span>
          </h3>
          <span class="history-path">{props.path}</span>
          <button type="button" class="mini-button" title="Close (Esc)" onClick={close}>
            ×
          </button>
        </header>
        <Show when={!list.loading} fallback={<div class="history-empty hint">Loading…</div>}>
          <Show
            when={entries().length}
            fallback={
              <div class="history-empty hint">
                {(list() as { error?: string })?.error ??
                  "No copies yet. One is kept on every save, outside write and open."}
              </div>
            }
          >
            <div class="history-body">
              <ul ref={listEl} class="history-list">
                <For each={entries()}>
                  {(s, i) => (
                    <li data-i={i()}>
                      <button
                        type="button"
                        class="history-commit"
                        classList={{ active: index() === i() }}
                        onClick={() => setIndex(i())}
                        onDblClick={() => void restore()}
                        title={`${new Date(s.at).toLocaleString()} · double-click restores`}
                      >
                        <span class="history-subject">{SOURCE_LABEL[s.source]}</span>
                        <span class="history-meta">
                          {relativeTime(s.at)} · {new Date(s.at).toLocaleTimeString()} ·{" "}
                          {formatSize(s.size)}
                        </span>
                      </button>
                    </li>
                  )}
                </For>
              </ul>
              <div class="history-diff">
                <Show when={!texts.loading} fallback={<div class="hint">Loading…</div>}>
                  <Show
                    when={diff()}
                    fallback={<div class="hint">{(texts() as { error?: string })?.error}</div>}
                  >
                    {(d) => (
                      <>
                        <div class="history-diff-head">
                          <span class="diff-add">+{d().added}</span>{" "}
                          <span class="diff-del">−{d().removed}</span>
                          <span class="history-note">this copy → current text</span>
                          <span class="local-history-actions">
                            <button type="button" class="btn small" onClick={copy}>
                              Copy
                            </button>
                            <button
                              type="button"
                              class="btn small primary"
                              disabled={!d().rows.length}
                              onClick={() => void restore()}
                            >
                              Restore
                            </button>
                          </span>
                        </div>
                        <Show when={!d().rows.length}>
                          <div class="hint">Same as the current text.</div>
                        </Show>
                        <pre class="history-hunks">
                          <For each={d().rows}>
                            {(r) => (
                              <div
                                class="hl"
                                classList={{
                                  hunk: r.kind === "hunk",
                                  add: r.kind === "add",
                                  del: r.kind === "del",
                                }}
                              >
                                {r.kind === "add"
                                  ? "+"
                                  : r.kind === "del"
                                    ? "-"
                                    : r.kind === "ctx"
                                      ? " "
                                      : ""}
                                {r.text || " "}
                              </div>
                            )}
                          </For>
                        </pre>
                      </>
                    )}
                  </Show>
                </Show>
              </div>
            </div>
          </Show>
        </Show>
      </div>
    </div>
  );
}

function formatSize(n: number): string {
  return n < 1024 ? `${n} B` : `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} KB`;
}
