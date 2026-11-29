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
  type JSX,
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
const CsvView = lazy(() => import("./CsvView").then((m) => ({ default: m.CsvView })));
const HtmlView = lazy(() => import("./HtmlView").then((m) => ({ default: m.HtmlView })));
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
    return parsers.parseFor(k, t.text, tab()?.path ?? "");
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
    case "html":
      return null;
    case "csv": {
      const t = m.table;
      const sep = t.delimiter === "\t" ? "Tab" : `"${t.delimiter}"`;
      return {
        text: `${t.rows.length} row${t.rows.length === 1 ? "" : "s"} · ${t.columns} column${t.columns === 1 ? "" : "s"} · ${sep}-separated${t.ragged ? ` · ${t.ragged} uneven row${t.ragged === 1 ? "" : "s"}` : ""}`,
        tone: t.ragged || t.unterminated ? "warn" : "muted",
      };
    }
    case "tooLarge":
      return { text: "Too large for the visual view", tone: "muted" };
  }
}

/** Where a view puts its own tools: the right end of its tab's viewer bar. */
const [slots, setSlots] = createSignal<Record<string, HTMLElement>>({});
export const viewerToolsSlot = (tabId: string): HTMLElement | undefined => slots()[tabId];

const icon = (body: JSX.Element) => (
  <svg class="action-icon" viewBox="0 0 16 16" aria-hidden="true">
    {body}
  </svg>
);

/** Icons for view modes, by label (one id like "visual" means different views). */
const MODE_ICONS: Record<string, () => JSX.Element> = {
  Tree: () =>
    icon(<path d="M3.5 2.5v9a1 1 0 0 0 1 1h3M3.5 6.5h4M9.5 5h4M9.5 8h-2M9.5 12.5h4M9.5 11v3" />),
  Source: () => icon(<path d="M5.5 4.5 2 8l3.5 3.5M10.5 4.5 14 8l-3.5 3.5M9 3 7 13" />),
  Preview: () =>
    icon(
      <>
        <path d="M1.5 8S3.9 3.5 8 3.5 14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" />
        <circle cx="8" cy="8" r="2" />
      </>,
    ),
  Split: () =>
    icon(
      <path d="M3 2.5h10a.5.5 0 0 1 .5.5v10a.5.5 0 0 1-.5.5H3a.5.5 0 0 1-.5-.5V3a.5.5 0 0 1 .5-.5zM8 2.5v11" />,
    ),
  Pipeline: () =>
    icon(
      <>
        <circle cx="3.5" cy="8" r="1.5" />
        <circle cx="12.5" cy="4" r="1.5" />
        <circle cx="12.5" cy="12" r="1.5" />
        <path d="M5 8h2.5a1.5 1.5 0 0 0 1.5-1.5V5.5A1.5 1.5 0 0 1 10.5 4H11M9 8v2.5a1.5 1.5 0 0 0 1.5 1.5h.5" />
      </>,
    ),
  Table: () => icon(<path d="M2.5 3h11v10h-11zM2.5 6.5h11M2.5 10h11M6.5 3v10" />),
  Layers: () => icon(<path d="M8 2 14 5 8 8 2 5zM2 8l6 3 6-3M2 11l6 3 6-3" />),
  Variables: () =>
    icon(
      <path d="M5 2.5c-1.5 0-2 .7-2 2V6c0 1-.5 2-1.5 2 1 0 1.5 1 1.5 2v1.5c0 1.3.5 2 2 2M11 2.5c1.5 0 2 .7 2 2V6c0 1 .5 2 1.5 2-1 0-1.5 1-1.5 2v1.5c0 1.3-.5 2-2 2M6.5 6l3 4M9.5 6l-3 4" />,
    ),
};

export function ViewerBar(props: {
  tab: Tab;
  kind: ViewerKind;
  mode: string;
  model: ViewerModel | null;
}) {
  const status = () => statusOf(props.model);
  // Registered as the element is made (not in a deferred effect), so the view
  // finds it on its first render and never draws its own row in the meantime.
  const id = props.tab.id;
  const register = (slot: HTMLDivElement) => {
    setSlots((m) => ({ ...m, [id]: slot }));
    onCleanup(() =>
      setSlots((m) => {
        if (m[id] !== slot) return m;
        const { [id]: _, ...rest } = m;
        return rest;
      }),
    );
  };
  return (
    <div class="viewer-bar">
      <fieldset class="segmented" aria-label="View">
        <For each={modesFor(props.kind)}>
          {(m) => (
            <button
              type="button"
              aria-pressed={props.mode === m.id}
              aria-label={m.label}
              title={m.label}
              classList={{ active: props.mode === m.id, "icon-only": !!MODE_ICONS[m.label] }}
              onClick={() => setViewMode(props.tab.id, m.id)}
            >
              {MODE_ICONS[m.label]?.() ?? m.label}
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
      <div ref={register} class="viewer-bar-tools" />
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
        <Match when={m().kind === "csv" && (m() as Extract<ViewerModel, { kind: "csv" }>)}>
          {(x) => <CsvView tab={props.tab} table={x().table} />}
        </Match>
        <Match when={m().kind === "html"}>
          <HtmlView tab={props.tab} text={m().text} />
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
