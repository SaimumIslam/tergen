/**
 * View History (explorer menu): the commits that touched one file, following
 * renames, and what each one changed in it. Read-only.
 */
import { createEffect, createResource, createSignal, For, on, onMount, Show } from "solid-js";
import { showToast } from "../app/state";
import { errorMessage, type FileCommit, ipc } from "../ipc";
import { relativeTime } from "../project/format";

const [historyPath, setHistoryPath] = createSignal<string | null>(null);
/** Commit to select once the log loads (inline blame's "Open Commit"). */
let selectHash: string | null = null;

export function openFileHistory(path: string, hash?: string): void {
  selectHash = hash ?? null;
  setHistoryPath(null);
  setHistoryPath(path);
}

export function FileHistory() {
  return <Show when={historyPath()}>{(p) => <HistoryDialog path={p()} />}</Show>;
}

function HistoryDialog(props: { path: string }) {
  const previous = document.activeElement as HTMLElement | null;
  const close = () => {
    setHistoryPath(null);
    previous?.focus?.();
  };
  const [log] = createResource(
    () => props.path,
    (p) => ipc.gitFileLog(p).catch((e) => ({ error: errorMessage(e) }) as const),
  );
  const commits = (): FileCommit[] => {
    const l = log();
    return Array.isArray(l) ? l : [];
  };
  const [index, setIndex] = createSignal(0);
  createEffect(
    on(commits, (list) => {
      if (!selectHash || !list.length) return;
      const i = list.findIndex((c) => c.hash.startsWith(selectHash ?? ""));
      selectHash = null;
      if (i >= 0) setIndex(i);
    }),
  );
  const current = () => commits()[index()];
  const [diff] = createResource(
    () => current(),
    (c) =>
      ipc.gitCommitFileDiff(c.hash, c.path).catch((e) => ({ error: errorMessage(e) }) as const),
  );

  let list!: HTMLUListElement;
  let box!: HTMLDivElement;
  onMount(() => box.focus());
  createEffect(
    on(index, (i) => list?.querySelector(`[data-i="${i}"]`)?.scrollIntoView({ block: "nearest" })),
  );

  const name = () => props.path.split("/").pop();
  const copyHash = (c: FileCommit) =>
    void ipc
      .clipboardWrite(c.hash)
      .then(() => showToast(`Copied ${c.hash}`))
      .catch(() => {});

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
        aria-label={`History of ${props.path}`}
        tabIndex={-1}
        onKeyDown={(e) => {
          if (e.key === "Escape") close();
          else if (e.key === "ArrowDown") setIndex((i) => Math.min(commits().length - 1, i + 1));
          else if (e.key === "ArrowUp") setIndex((i) => Math.max(0, i - 1));
          else return;
          e.preventDefault();
          e.stopPropagation();
        }}
      >
        <header class="history-head">
          <h3>
            History · <span class="history-name">{name()}</span>
          </h3>
          <span class="history-path">{props.path}</span>
          <button type="button" class="mini-button" title="Close (Esc)" onClick={close}>
            ×
          </button>
        </header>
        <Show when={!log.loading} fallback={<div class="history-empty hint">Loading history…</div>}>
          <Show
            when={commits().length}
            fallback={
              <div class="history-empty hint">
                {(log() as { error?: string })?.error ?? "No commits touch this file yet."}
              </div>
            }
          >
            <div class="history-body">
              <ul ref={list} class="history-list">
                <For each={commits()}>
                  {(c, i) => (
                    <li data-i={i()}>
                      <button
                        type="button"
                        class="history-commit"
                        classList={{ active: index() === i() }}
                        onClick={() => setIndex(i())}
                        onDblClick={() => copyHash(c)}
                        title={`${c.hash} · double-click copies the hash`}
                      >
                        <span class="history-subject">{c.subject}</span>
                        <span class="history-meta">
                          {c.author} · {relativeTime(c.at * 1000)} · <code>{c.hash}</code>
                          <Show when={c.path !== props.path}> · was {c.path.split("/").pop()}</Show>
                        </span>
                      </button>
                    </li>
                  )}
                </For>
              </ul>
              <div class="history-diff">
                <Show when={!diff.loading} fallback={<div class="hint">Loading diff…</div>}>
                  <DiffBody result={diff()} />
                </Show>
              </div>
            </div>
          </Show>
        </Show>
      </div>
    </div>
  );
}

type DiffResult = Awaited<ReturnType<typeof ipc.gitCommitFileDiff>> | { error: string } | undefined;

function DiffBody(props: { result: DiffResult }) {
  const d = () => props.result;
  return (
    <Show
      when={d() && !("error" in (d() as object))}
      fallback={<div class="hint">{(d() as { error?: string })?.error}</div>}
    >
      {(() => {
        const diff = d() as Exclude<DiffResult, { error: string } | undefined>;
        return (
          <>
            <div class="history-diff-head">
              <span class="diff-add">+{diff.added}</span>{" "}
              <span class="diff-del">−{diff.removed}</span>
              <For each={diff.notes}>{(n) => <span class="history-note">{n}</span>}</For>
            </div>
            <Show when={diff.binary}>
              <div class="hint">Binary file.</div>
            </Show>
            <Show when={diff.tooLarge}>
              <div class="hint">Too large to show.</div>
            </Show>
            <pre class="history-hunks">
              <For each={diff.hunks}>
                {(h) => (
                  <>
                    <div class="hl hunk">
                      @@ -{h.oldStart},{h.oldLines} +{h.newStart},{h.newLines} @@ {h.section}
                    </div>
                    <For each={h.lines}>
                      {(l) => (
                        <div
                          class="hl"
                          classList={{ add: l[0] === "+", del: l[0] === "-", note: l[0] === "\\" }}
                        >
                          {l || " "}
                        </div>
                      )}
                    </For>
                  </>
                )}
              </For>
            </pre>
          </>
        );
      })()}
    </Show>
  );
}
