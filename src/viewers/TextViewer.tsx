/**
 * The viewer frame for text files: the mode bar (Preview / Split / Source…)
 * with a status, and the visual view next to (or instead of) the editor.
 * The model re-parses the editor's live text, debounced, so agent writes and
 * your own typing both show up.
 */
import {
  type Accessor,
  createEffect,
  createMemo,
  createSignal,
  For,
  lazy,
  Match,
  on,
  onCleanup,
  Show,
  Switch,
} from "solid-js";
import { revealLine, setViewMode, type Tab, tabDoc } from "../editor/tabs";
import { modesFor, type ViewerKind } from "./kinds";
import type { ViewerModel } from "./parse";

export type { ViewerModel };

type Parsers = typeof import("./parse");
let parsers: Parsers | null = null;
const [parsersReady, setParsersReady] = createSignal(false);
function loadParsers() {
  if (parsers) return;
  void import("./parse").then((m) => {
    parsers = m;
    setParsersReady(true);
  });
}

// Each view loads the first time a file of its kind is shown.
const MarkdownView = lazy(() =>
  import("./MarkdownView").then((m) => ({ default: m.MarkdownView })),
);
const JsonView = lazy(() => import("./JsonView").then((m) => ({ default: m.JsonView })));
const WorkflowView = lazy(() =>
  import("./WorkflowView").then((m) => ({ default: m.WorkflowView })),
);
const DockerView = lazy(() => import("./DockerView").then((m) => ({ default: m.DockerView })));
const EnvView = lazy(() => import("./EnvView").then((m) => ({ default: m.EnvView })));
const SvgView = lazy(() => import("./ImageView").then((m) => ({ default: m.SvgView })));

/** The active tab's parsed text, re-read (debounced) when it changes. */
export function viewerModel(
  tab: Accessor<Tab | undefined>,
  kind: Accessor<ViewerKind | null>,
): Accessor<ViewerModel | null> {
  const [text, setText] = createSignal<{ id: string; text: string } | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => clearTimeout(timer));
  createEffect(
    on(
      () => [tab()?.id, tab()?.rev, kind()] as const,
      ([id, , k], prev) => {
        clearTimeout(timer);
        if (!id || !k) {
          setText(null);
          return;
        }
        const read = () => setText({ id, text: tabDoc(id) ?? "" });
        // A new tab shows at once; edits wait for a pause in typing.
        if (!prev || prev[0] !== id || prev[2] !== k) read();
        else timer = setTimeout(read, (tabDoc(id)?.length ?? 0) > 200_000 ? 400 : 120);
      },
    ),
  );
  return createMemo((): ViewerModel | null => {
    const k = kind();
    const t = text();
    if (!k || !t || t.id !== tab()?.id) return null;
    if (!parsersReady() || !parsers) {
      loadParsers();
      return null;
    }
    return parsers.parseFor(k, t.text);
  });
}

interface Status {
  text: string;
  tone: "ok" | "warn" | "error" | "muted";
}

function statusOf(m: ViewerModel | null): Status | null {
  if (!m) return null;
  switch (m.kind) {
    case "markdown":
      return {
        text: `${m.doc.words} words · ${Math.max(1, Math.round(m.doc.words / 220))} min read`,
        tone: "muted",
      };
    case "json": {
      const p = m.parsed;
      if (p.error) return { text: `Invalid JSON — ${p.error}`, tone: "error" };
      const lines = m.text.split("\n").length;
      return {
        text: `${p.jsonc ? "JSON with comments" : "Valid JSON"} · ${p.count} ${p.count === 1 ? "entry" : "entries"} · ${lines <= 2 && m.text.length > 200 ? "minified" : `${lines} lines`}`,
        tone: "ok",
      };
    }
    case "workflow": {
      const p = m.parsed;
      if (!p.ok) return { text: `Invalid YAML — ${p.error}`, tone: "error" };
      const n = p.workflow.jobs.length;
      return {
        text: `Workflow · ${n} job${n === 1 ? "" : "s"}${p.workflow.problems.length ? ` · ${p.workflow.problems.length} problem${p.workflow.problems.length === 1 ? "" : "s"}` : ""}`,
        tone: p.workflow.problems.length ? "warn" : "muted",
      };
    }
    case "dockerfile": {
      const d = m.docker;
      return {
        text: `Dockerfile · ${d.stages.length} stage${d.stages.length === 1 ? "" : "s"} · ${d.instructions} instructions`,
        tone: d.hints.length ? "warn" : "muted",
      };
    }
    case "env": {
      const empty = m.vars.filter((v) => !v.value).length;
      return {
        text: `${m.vars.length} variable${m.vars.length === 1 ? "" : "s"}${empty ? ` · ${empty} empty` : ""}`,
        tone: empty ? "warn" : "muted",
      };
    }
    case "svg":
      return null;
    case "tooLarge":
      return { text: "Too large for the visual view", tone: "muted" };
  }
}

export function ViewerBar(props: {
  tab: Tab;
  kind: ViewerKind;
  mode: string;
  model: ViewerModel | null;
}) {
  const status = () => statusOf(props.model);
  return (
    <div class="viewer-bar">
      <fieldset class="segmented" aria-label="View">
        <For each={modesFor(props.kind)}>
          {(m) => (
            <button
              type="button"
              aria-pressed={props.mode === m.id}
              classList={{ active: props.mode === m.id }}
              onClick={() => setViewMode(props.tab.id, m.id)}
            >
              {m.label}
            </button>
          )}
        </For>
      </fieldset>
      <Show when={status()}>
        {(s) => (
          <span class={`viewer-status ${s().tone}`} title={s().text}>
            {s().text}
          </span>
        )}
      </Show>
    </div>
  );
}

/** The visual view for the active text tab. */
export function ViewerBody(props: { tab: Tab; model: ViewerModel }) {
  const m = () => props.model;
  return (
    <div class="viewer">
      <Switch>
        <Match when={m().kind === "tooLarge"}>
          <div class="file-notice">
            <h3>Too large for the visual view</h3>
            <p>Use Source to read and edit this file.</p>
            <div class="file-notice-actions">
              <button type="button" class="btn" onClick={() => setViewMode(props.tab.id, "source")}>
                Show source
              </button>
            </div>
          </div>
        </Match>
        <Match
          when={m().kind === "markdown" && (m() as Extract<ViewerModel, { kind: "markdown" }>)}
        >
          {(x) => <MarkdownView tab={props.tab} doc={x().doc} />}
        </Match>
        <Match when={m().kind === "json" && (m() as Extract<ViewerModel, { kind: "json" }>)}>
          {(x) => (
            <Show
              when={!x().parsed.error}
              fallback={
                <ParseError
                  tab={props.tab}
                  message={x().parsed.error ?? ""}
                  line={x().parsed.errorLine}
                  what="JSON"
                />
              }
            >
              <JsonView tab={props.tab} parsed={x().parsed} text={x().text} />
            </Show>
          )}
        </Match>
        <Match
          when={m().kind === "workflow" && (m() as Extract<ViewerModel, { kind: "workflow" }>)}
        >
          {(x) => {
            const p = () => x().parsed;
            return (
              <Show
                when={(() => {
                  const r = p();
                  return r.ok ? r.workflow : null;
                })()}
                fallback={
                  <ParseError
                    tab={props.tab}
                    what="YAML"
                    message={(() => {
                      const r = p();
                      return r.ok ? "" : r.error;
                    })()}
                    line={(() => {
                      const r = p();
                      return r.ok ? null : r.line;
                    })()}
                  />
                }
              >
                {(w) => <WorkflowView tab={props.tab} workflow={w()} />}
              </Show>
            );
          }}
        </Match>
        <Match
          when={m().kind === "dockerfile" && (m() as Extract<ViewerModel, { kind: "dockerfile" }>)}
        >
          {(x) => <DockerView tab={props.tab} docker={x().docker} />}
        </Match>
        <Match when={m().kind === "env" && (m() as Extract<ViewerModel, { kind: "env" }>)}>
          {(x) => <EnvView tab={props.tab} vars={x().vars} />}
        </Match>
        <Match when={m().kind === "svg"}>
          <SvgView tab={props.tab} text={m().text} />
        </Match>
      </Switch>
    </div>
  );
}

function ParseError(props: { tab: Tab; what: string; message: string; line: number | null }) {
  return (
    <div class="file-notice">
      <h3>Invalid {props.what}</h3>
      <p>{props.message}</p>
      <div class="file-notice-actions">
        <button
          type="button"
          class="btn"
          onClick={() => {
            if (props.line) revealLine(props.tab.id, props.line);
            else setViewMode(props.tab.id, "source");
          }}
        >
          {props.line ? `Go to line ${props.line}` : "Show source"}
        </button>
      </div>
    </div>
  );
}
