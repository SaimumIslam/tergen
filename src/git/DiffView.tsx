/**
 * Diff viewer (features.md §8.3, design 4a/4b): unified or side-by-side,
 * syntax colors, word-level changes, one card per hunk with its actions.
 * Read-only, so single-key actions (j k s x S X u Enter) are safe here.
 * Loaded on first use, so it never weighs on startup.
 */
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  on,
  onCleanup,
  Show,
  Switch,
} from "solid-js";
import { keymap } from "../app/commands";
import { platform } from "../app/state";
import { formatChord } from "../commands/keys";
import { formatBytes } from "../editor/format";
import type { Tab } from "../editor/tabs";
import { type DiffHunk, errorMessage, type FileDiff, ipc, isIpcError } from "../ipc";
import { filterLabel } from "./baselines";
import {
  diffLineCount,
  GENERATED_DIFF_LINES,
  hunkCounts,
  hunkRange,
  hunkRows,
  isGenerated,
  LARGE_DIFF_LINES,
  PARTIAL_LINES,
  type Row,
  splitRows,
} from "./diffModel";
import { highlightLines, parserFor, segments, type Token } from "./highlight";
import {
  advanceAfterEmpty,
  currentListIndex,
  diffLayout,
  diffStates,
  forgetDiff,
  moveHunk,
  openItem,
  setCurrentHunk,
  setDiffData,
  setDiffLayout,
} from "./review";
import {
  busy,
  discardFile,
  discardHunk,
  findItem,
  gitVersion,
  revertFile,
  revertHunk,
  setSelectedItem,
  stageFile,
  stageHunk,
} from "./store";

type Parser = Awaited<ReturnType<typeof parserFor>>;

const key = (command: string) => formatChord(keymap().chordFor(command, "diff") ?? "", platform);

/** Rows of a hunk plus syntax tokens per row. */
interface Prepared {
  hunk: DiffHunk;
  rows: Row[];
  tokens: Map<Row, Token[]>;
}

/** Highlighting stops above this many diff lines (it's per keystroke-free, but not free). */
const HIGHLIGHT_MAX_LINES = 6000;

function prepare(hunks: DiffHunk[], parser: Parser): Prepared[] {
  const total = diffLineCount(hunks);
  return hunks.map((hunk) => {
    const rows = hunkRows(hunk);
    const tokens = new Map<Row, Token[]>();
    if (parser && total <= HIGHLIGHT_MAX_LINES) {
      const oldRows = rows.filter((r) => r.kind !== "add");
      const newRows = rows.filter((r) => r.kind !== "del");
      const oldTok = highlightLines(
        parser,
        oldRows.map((r) => r.text),
      );
      const newTok = highlightLines(
        parser,
        newRows.map((r) => r.text),
      );
      oldRows.forEach((r, i) => {
        if (r.kind === "del") tokens.set(r, oldTok[i] ?? []);
      });
      newRows.forEach((r, i) => {
        tokens.set(r, newTok[i] ?? []);
      });
    }
    return { hunk, rows, tokens };
  });
}

function Code(props: { row: Row; tokens?: Token[] }) {
  return (
    <span class="dl-code">
      <For each={segments(props.row.text, props.tokens, props.row.words)}>
        {(s) => (s.cls ? <span class={s.cls}>{s.text}</span> : s.text)}
      </For>
      <Show when={props.row.noEol}>
        <span class="dl-noeol" title="No newline at end of file">
          ⏎̸
        </span>
      </Show>
    </span>
  );
}

const SIGN = { ctx: " ", add: "+", del: "−" } as const;

function UnifiedRows(props: { p: Prepared }) {
  return (
    <For each={props.p.rows}>
      {(r) => (
        <div class={`dl ${r.kind}`}>
          <span class="dl-num">{r.old ?? ""}</span>
          <span class="dl-num">{r.new ?? ""}</span>
          <span class="dl-sign">{SIGN[r.kind]}</span>
          <Code row={r} tokens={props.p.tokens.get(r)} />
        </div>
      )}
    </For>
  );
}

function Half(props: { row?: Row; side: "old" | "new"; tokens?: Token[] }) {
  return (
    <div class={`dl half ${props.row ? props.row.kind : "blank"}`}>
      <span class="dl-num">
        {props.row ? (props.side === "old" ? props.row.old : props.row.new) : ""}
      </span>
      <span class="dl-sign">{props.row ? SIGN[props.row.kind] : ""}</span>
      <Show when={props.row} fallback={<span class="dl-code" />}>
        {(r) => <Code row={r()} tokens={props.tokens} />}
      </Show>
    </div>
  );
}

function SplitRowsView(props: { p: Prepared }) {
  return (
    <For each={splitRows(props.p.rows)}>
      {(s) => (
        <div class="dl-split">
          <Half row={s.left} side="old" tokens={s.left ? props.p.tokens.get(s.left) : undefined} />
          <Half
            row={s.right}
            side="new"
            tokens={s.right ? props.p.tokens.get(s.right) : undefined}
          />
        </div>
      )}
    </For>
  );
}

export default function DiffView(props: { tab: Tab }) {
  const tabId = props.tab.id;
  const path = () => props.tab.path;
  const staged = () => props.tab.diff?.staged ?? false;
  /** Session baseline key: the diff is "since session started" (§8.2). */
  const baseline = () => props.tab.diff?.baseline;
  const state = () => diffStates[tabId];
  const diff = () => state()?.diff ?? null;
  const [error, setError] = createSignal<string | null>(null);
  const [parser, setParser] = createSignal<Parser>(null);
  /** Lines shown of a collapsed large diff: 0 = collapsed, Infinity = all. */
  const [shown, setShown] = createSignal(0);
  let scroller!: HTMLDivElement;

  onCleanup(() => forgetDiff(tabId));

  // Load (and re-load after every git status read) while visible.
  let seq = 0;
  let lastIndex = 0;
  createEffect(
    on([path, staged, baseline, gitVersion], async ([p, s, b], prev) => {
      const n = ++seq;
      const fileChanged = !prev || prev[0] !== p || prev[1] !== s || prev[2] !== b;
      if (fileChanged) {
        setShown(0);
        setError(null);
      }
      try {
        const next = b ? await ipc.baselineDiff(b, p) : await ipc.gitDiff(p, s);
        if (n !== seq) return;
        const before = diff();
        setError(null);
        setDiffData(tabId, next);
        const emptied =
          !fileChanged &&
          before &&
          before.path === p &&
          (before.hunks.length > 0 || before.binary) &&
          next.hunks.length === 0 &&
          !next.binary &&
          !next.tooLarge;
        if (emptied) advanceAfterEmpty(tabId, p, s, lastIndex);
        else lastIndex = currentListIndex();
      } catch (e) {
        if (n !== seq) return;
        if (isIpcError(e) && e.code === "stale") return;
        setError(errorMessage(e));
      }
    }),
  );

  createEffect(
    on(path, (p) => {
      setParser(null);
      void parserFor(p).then((x) => {
        if (path() === p) setParser(() => x);
      });
    }),
  );

  createEffect(() => {
    const it = findItem(path(), baseline() ? "session" : staged() ? "staged" : undefined);
    if (it) setSelectedItem({ group: it.group, path: it.change.path });
  });

  const lineCount = createMemo(() => diffLineCount(diff()?.hunks ?? []));
  const collapsedLimit = () => (isGenerated(path()) ? GENERATED_DIFF_LINES : LARGE_DIFF_LINES);
  const collapsed = () => shown() === 0 && lineCount() > collapsedLimit();

  /** Hunks to render, honouring "Load first 500 lines". */
  const visibleHunks = createMemo(() => {
    const d = diff();
    if (!d) return [];
    if (collapsed()) return [];
    const limit = shown() || Number.POSITIVE_INFINITY;
    const out: DiffHunk[] = [];
    let n = 0;
    for (const h of d.hunks) {
      if (n >= limit) break;
      out.push(h);
      n += h.lines.length;
    }
    return out;
  });

  const prepared = createMemo(() => prepare(visibleHunks(), parser()));
  const current = () => state()?.hunk ?? 0;

  // Keep the current hunk in view.
  createEffect(
    on([current, prepared], ([i]) => {
      queueMicrotask(() => {
        scroller
          ?.querySelector<HTMLElement>(`[data-hunk="${i}"]`)
          ?.scrollIntoView({ block: "nearest" });
      });
    }),
  );

  const otherSide = () =>
    baseline() ? undefined : findItem(path(), staged() ? "unstaged" : "staged");
  const discardThisFile = () => {
    const b = baseline();
    if (b) void revertFile(b, path());
    else void discardFile(path(), staged());
  };
  const untrackedItem = () => findItem(path(), "untracked");
  const parts = () => {
    const p = path();
    const i = p.lastIndexOf("/");
    return { dir: i < 0 ? "" : `${p.slice(0, i + 1)}`, name: p.slice(i + 1) };
  };
  const canHunk = () => !busy() && !diff()?.conflicted;

  return (
    <div class="diff-view">
      <header class="diff-head">
        <span class="diff-path" title={path()}>
          <span class="diff-dir">{parts().dir}</span>
          <span class="diff-name">{parts().name}</span>
        </span>
        <Show when={diff()}>
          {(d) => (
            <span class="diff-counts">
              <Show when={d().added}>
                <span class="add">+{d().added}</span>
              </Show>
              <Show when={d().removed}>
                <span class="del">−{d().removed}</span>
              </Show>
            </span>
          )}
        </Show>
        <span class="diff-badges">
          <Show when={staged()}>
            <span class="badge">staged</span>
          </Show>
          <Show when={baseline()}>
            {(b) => <span class="badge since">{filterLabel(b()).toLowerCase()}</span>}
          </Show>
          <For each={diff()?.notes ?? []}>{(n) => <span class="badge">{n}</span>}</For>
          <Show when={diff()?.oldPath}>{(o) => <span class="badge">renamed from {o()}</span>}</Show>
        </span>
        <span class="grow" />
        <Show when={otherSide()}>
          {(o) => (
            <button
              type="button"
              class="btn subtle"
              title="This file also has changes on the other side of the index"
              onClick={() => openItem(o())}
            >
              {staged() ? "Unstaged changes →" : "Staged changes →"}
            </button>
          )}
        </Show>
        <fieldset class="segmented" aria-label="Diff layout">
          <button
            type="button"
            classList={{ active: diffLayout() === "unified" }}
            onClick={() => setDiffLayout("unified")}
          >
            Unified
          </button>
          <button
            type="button"
            classList={{ active: diffLayout() === "split" }}
            onClick={() => setDiffLayout("split")}
          >
            Split
          </button>
        </fieldset>
        <Show when={diff() && (diff()?.hunks.length || diff()?.binary || diff()?.tooLarge)}>
          <button
            type="button"
            class="btn"
            disabled={busy()}
            title={
              baseline()
                ? `Revert this file to how it was when the session started (${key("git.discardFile")})`
                : `Discard all ${staged() ? "staged " : ""}changes in this file (${key("git.discardFile")})`
            }
            onClick={discardThisFile}
          >
            {baseline() ? "Revert" : "Discard"}
          </button>
          <button
            type="button"
            class="btn primary"
            disabled={busy()}
            title={key("git.stageFile")}
            onClick={() => void stageFile(path(), staged())}
          >
            {staged() ? "Unstage file" : "Stage file"}
          </button>
        </Show>
      </header>

      <div
        class="diff-body"
        ref={scroller}
        data-scope="diff"
        // biome-ignore lint/a11y/noNoninteractiveTabindex: the diff takes single-key commands (§8.4)
        tabIndex={0}
        classList={{ split: diffLayout() === "split" }}
      >
        <Switch>
          <Match when={error()}>
            {(e) => (
              <div class="diff-notice">
                <h3>Couldn't show this diff</h3>
                <p>{e()}</p>
              </div>
            )}
          </Match>
          <Match when={!diff()}>
            <div class="diff-notice muted">Loading diff…</div>
          </Match>
          <Match when={diff()?.tooLarge}>
            <div class="diff-notice">
              <h3>Diff too large to show</h3>
              <p>
                +{diff()?.added} −{diff()?.removed}. Stage or discard the whole file, or open it in
                the editor.
              </p>
            </div>
          </Match>
          <Match when={diff()?.binary}>
            {(() => {
              const d = diff() as FileDiff;
              const pct =
                d.oldSize && d.newSize
                  ? Math.round(((d.newSize - d.oldSize) / d.oldSize) * 100)
                  : null;
              return (
                <div class="diff-notice">
                  <h3>Binary file changed</h3>
                  <p class="diff-sizes">
                    <span>before {d.oldSize === null ? "—" : formatBytes(d.oldSize)}</span>
                    <span>after {d.newSize === null ? "—" : formatBytes(d.newSize)}</span>
                    <Show when={pct !== null && pct !== 0}>
                      <span class={(pct ?? 0) < 0 ? "add" : "del"}>
                        {(pct ?? 0) > 0 ? "+" : ""}
                        {pct}%
                      </span>
                    </Show>
                  </p>
                  <p class="hint">
                    Binary files can't be staged by hunk — stage or discard the whole file.
                  </p>
                </div>
              );
            })()}
          </Match>
          <Match when={diff()?.hunks.length === 0}>
            <div class="diff-notice muted">
              <p>
                No {baseline() || untrackedItem() ? "" : staged() ? "staged " : "unstaged "}changes
                {baseline() ? " since the session started" : ""} in {parts().name}.
              </p>
              <Show when={otherSide()}>
                {(o) => (
                  <button type="button" class="btn" onClick={() => openItem(o())}>
                    Show {staged() ? "unstaged" : "staged"} changes
                  </button>
                )}
              </Show>
            </div>
          </Match>
          <Match when={collapsed()}>
            <div class="diff-notice">
              <h3>Large diff collapsed</h3>
              <p>
                {lineCount().toLocaleString()} lines in {diff()?.hunks.length.toLocaleString()}{" "}
                hunks.
                <Show when={isGenerated(path())}> Generated file.</Show>
              </p>
              <div class="diff-notice-actions">
                <button type="button" class="btn" onClick={() => setShown(PARTIAL_LINES)}>
                  Load first {PARTIAL_LINES} lines
                </button>
                <button
                  type="button"
                  class="btn"
                  onClick={() => setShown(Number.POSITIVE_INFINITY)}
                >
                  Load all
                </button>
              </div>
            </div>
          </Match>
          <Match when={true}>
            <Show when={diff()?.conflicted}>
              <div class="editor-banner warn">
                This file has merge conflicts. Resolve them in the editor, then stage the file.
              </div>
            </Show>
            <For each={prepared()}>
              {(p, i) => {
                const counts = hunkCounts(p.hunk);
                return (
                  // biome-ignore lint/a11y/useKeyWithClickEvents lint/a11y/noStaticElementInteractions: keys are handled by the diff scope
                  <section
                    class="hunk"
                    classList={{ current: current() === i() }}
                    data-hunk={i()}
                    onClick={() => setCurrentHunk(tabId, i())}
                  >
                    <header class="hunk-head">
                      <span class="hunk-range">{hunkRange(p.hunk)}</span>
                      <Show when={counts.added}>
                        <span class="add">+{counts.added}</span>
                      </Show>
                      <Show when={counts.removed}>
                        <span class="del">−{counts.removed}</span>
                      </Show>
                      <span class="hunk-section">{p.hunk.section}</span>
                      <span class="grow" />
                      <span class="hunk-actions">
                        <button
                          type="button"
                          class="btn subtle"
                          disabled={!canHunk()}
                          title={key("git.discardHunk")}
                          onClick={(e) => {
                            e.stopPropagation();
                            setCurrentHunk(tabId, i());
                            const b = baseline();
                            if (b) void revertHunk(b, path(), p.hunk.id);
                            else void discardHunk(path(), staged(), p.hunk.id);
                          }}
                        >
                          {baseline() ? "↺ Revert" : "↺ Discard"}
                        </button>
                        <button
                          type="button"
                          class="btn primary"
                          disabled={!canHunk()}
                          title={key("git.stageHunk")}
                          onClick={(e) => {
                            e.stopPropagation();
                            setCurrentHunk(tabId, i());
                            if (diff()?.untracked || baseline()) void stageFile(path(), false);
                            else void stageHunk(path(), staged(), p.hunk.id);
                          }}
                        >
                          {staged() ? "Unstage" : baseline() ? "✓ Stage file" : "✓ Stage"}
                        </button>
                      </span>
                    </header>
                    <div class="hunk-lines">
                      <Show when={diffLayout() === "split"} fallback={<UnifiedRows p={p} />}>
                        <SplitRowsView p={p} />
                      </Show>
                    </div>
                  </section>
                );
              }}
            </For>
            <Show
              when={
                shown() > 0 &&
                Number.isFinite(shown()) &&
                visibleHunks().length < (diff()?.hunks.length ?? 0)
              }
            >
              <div class="diff-notice">
                <button
                  type="button"
                  class="btn"
                  onClick={() => setShown(Number.POSITIVE_INFINITY)}
                >
                  Load all {lineCount().toLocaleString()} lines
                </button>
              </div>
            </Show>
          </Match>
        </Switch>
      </div>

      <footer class="diff-foot">
        <button
          type="button"
          class="mini-button"
          title={key("diff.previousHunk")}
          onClick={() => moveHunk(-1)}
        >
          ↑
        </button>
        <button
          type="button"
          class="mini-button"
          title={key("diff.nextHunk")}
          onClick={() => moveHunk(1)}
        >
          ↓
        </button>
        <Show when={(diff()?.hunks.length ?? 0) > 0}>
          <span class="diff-pos">
            Hunk {current() + 1} <span class="muted">of {diff()?.hunks.length}</span>
          </span>
          <Show when={(diff()?.hunks.length ?? 0) <= 16}>
            <span class="hunk-dots" aria-hidden="true">
              <For each={diff()?.hunks ?? []}>
                {(_, i) => <span classList={{ on: i() === current() }} />}
              </For>
            </span>
          </Show>
        </Show>
        <span class="grow" />
        <span class="key-hints">
          <span>
            <kbd>{key("diff.nextHunk")}</kbd>
            <kbd>{key("diff.previousHunk")}</kbd> move
          </span>
          <span>
            <kbd>{key("git.stageHunk")}</kbd> {staged() ? "unstage" : "stage"}
          </span>
          <span>
            <kbd>{key("git.discardHunk")}</kbd> {baseline() ? "revert" : "discard"}
          </span>
          <span>
            <kbd>{key("git.undoDiscard")}</kbd> undo
          </span>
        </span>
      </footer>
    </div>
  );
}
