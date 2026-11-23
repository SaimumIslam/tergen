import { createMemo, createSignal, For, Match, Show, Switch } from "solid-js";
import { showToast } from "../app/state";
import { replaceText, revealLine, type Tab } from "../editor/tabs";
import { copyText } from "./common";
import { detectJsonIndent, type JsonNode, type JsonParse, jsonPath, stringify } from "./json";

/** Children shown per object/array before "Show more". */
const PAGE = 200;

type Path = (string | number)[];

export function JsonView(props: { tab: Tab; parsed: JsonParse; text: string }) {
  // Open/closed: a base rule plus per-node flips.
  const [base, setBase] = createSignal<"auto" | "all" | "none">("auto");
  const [flips, setFlips] = createSignal<Record<string, boolean>>({});
  const [limits, setLimits] = createSignal<Record<string, number>>({});
  const [sel, setSel] = createSignal<Path>([]);

  const big = () => props.parsed.count > 1500;
  const isOpen = (key: string, depth: number) => {
    const f = flips()[key];
    if (f !== undefined) return f;
    if (depth === 0) return true;
    const b = base();
    if (b === "all") return true;
    if (b === "none") return false;
    return !big() || depth < 2;
  };
  const toggle = (key: string, depth: number) =>
    setFlips((m) => ({ ...m, [key]: !isOpen(key, depth) }));

  const selected = createMemo(() => {
    let n: JsonNode | null = props.parsed.root;
    for (const p of sel()) {
      if (!n) break;
      if (n.type === "object") n = n.entries.find((e) => e.key === p)?.value ?? null;
      else if (n.type === "array") n = n.items[p as number] ?? null;
      else n = null;
    }
    return n;
  });

  const editable = () => !props.tab.readOnly && !props.parsed.jsonc;
  const write = (text: string, done: string) => {
    if (!props.parsed.root) return;
    if (replaceText(props.tab.id, text)) showToast(done);
  };
  const lossy = "Comments and trailing commas would be lost, so this is off for JSONC files.";

  const indent = () => detectJsonIndent(props.text);

  return (
    <div class="viewer-col">
      <div class="viewer-tools">
        <span class="json-path" title="Path of the selected value">
          {jsonPath(sel())}
        </span>
        <span class="viewer-tools-gap" />
        <button
          type="button"
          class="btn small"
          onClick={() => void copyText(jsonPath(sel()), "Copied JSON path")}
        >
          Copy path
        </button>
        <button
          type="button"
          class="btn small"
          disabled={!selected()}
          onClick={() => {
            const n = selected();
            if (n) void copyText(stringify(n, 2), "Copied value");
          }}
        >
          Copy value
        </button>
        <span class="viewer-tools-sep" />
        <button
          type="button"
          class="btn small"
          onClick={() => {
            setFlips({});
            setBase("all");
          }}
        >
          Expand all
        </button>
        <button
          type="button"
          class="btn small"
          onClick={() => {
            setFlips({});
            setBase("none");
          }}
        >
          Collapse all
        </button>
        <span class="viewer-tools-sep" />
        <button
          type="button"
          class="btn small"
          disabled={!editable()}
          title={props.parsed.jsonc ? lossy : `Indent with ${indent()} spaces`}
          onClick={() => {
            const r = props.parsed.root;
            if (r) write(`${stringify(r, indent())}\n`, "Formatted");
          }}
        >
          Format
        </button>
        <button
          type="button"
          class="btn small"
          disabled={!editable()}
          title={props.parsed.jsonc ? lossy : "One line, no spaces"}
          onClick={() => {
            const r = props.parsed.root;
            if (r) write(`${stringify(r, 0)}\n`, "Minified");
          }}
        >
          Minify
        </button>
        <button
          type="button"
          class="btn small"
          disabled={!editable()}
          title={props.parsed.jsonc ? lossy : "Sort object keys, A → Z, at every level"}
          onClick={() => {
            const r = props.parsed.root;
            if (r) write(`${stringify(r, indent(), true)}\n`, "Sorted keys");
          }}
        >
          Sort keys
        </button>
      </div>
      <div class="viewer-scroll json-tree">
        <Show when={props.parsed.root}>
          {(root) => (
            <JsonRow
              node={root()}
              label={null}
              path={[]}
              depth={0}
              ctx={{ isOpen, toggle, sel, setSel, limits, setLimits, tabId: props.tab.id }}
            />
          )}
        </Show>
      </div>
    </div>
  );
}

interface RowCtx {
  isOpen: (key: string, depth: number) => boolean;
  toggle: (key: string, depth: number) => void;
  sel: () => Path;
  setSel: (p: Path) => void;
  limits: () => Record<string, number>;
  setLimits: (fn: (m: Record<string, number>) => Record<string, number>) => void;
  tabId: string;
}

function preview(n: JsonNode): string {
  switch (n.type) {
    case "object":
      return n.entries.length ? `{ ${n.entries.length} }` : "{}";
    case "array":
      return n.items.length ? `[ ${n.items.length} ]` : "[]";
    case "string":
      return JSON.stringify(n.value.length > 300 ? `${n.value.slice(0, 300)}…` : n.value);
    case "number":
      return n.raw;
    case "boolean":
      return String(n.value);
    case "null":
      return "null";
  }
}

function JsonRow(props: {
  node: JsonNode;
  label: string | number | null;
  path: Path;
  depth: number;
  ctx: RowCtx;
  line?: number;
}) {
  const key = () => jsonPath(props.path);
  const container = () => props.node.type === "object" || props.node.type === "array";
  const size = () =>
    props.node.type === "object"
      ? props.node.entries.length
      : props.node.type === "array"
        ? props.node.items.length
        : 0;
  const open = () => container() && size() > 0 && props.ctx.isOpen(key(), props.depth);
  const isSel = () => jsonPath(props.ctx.sel()) === key();
  const limit = () => props.ctx.limits()[key()] ?? PAGE;
  const line = () => props.line ?? props.node.line;

  return (
    <div>
      <button
        type="button"
        class="json-row"
        aria-expanded={container() ? open() : undefined}
        classList={{ selected: isSel() }}
        style={{ "padding-left": `${8 + props.depth * 16}px` }}
        title={`Line ${line()} · double-click to edit`}
        onClick={() => {
          props.ctx.setSel(props.path);
          if (container()) props.ctx.toggle(key(), props.depth);
        }}
        onDblClick={() => revealLine(props.ctx.tabId, line())}
      >
        <span class="json-twisty" classList={{ open: open(), leaf: !container() || !size() }} />
        <Show when={props.label !== null}>
          <span class={typeof props.label === "number" ? "json-index" : "json-key"}>
            {typeof props.label === "number" ? props.label : JSON.stringify(props.label)}
          </span>
          <span class="json-colon">:</span>
        </Show>
        <Show
          when={!open()}
          fallback={<span class="json-brace">{props.node.type === "object" ? "{" : "["}</span>}
        >
          <span class={`json-val ${props.node.type}`}>{preview(props.node)}</span>
        </Show>
      </button>
      <Show when={open()}>
        <Switch>
          <Match when={props.node.type === "object" && props.node}>
            {(n) => (
              <>
                <For each={n().entries.slice(0, limit())}>
                  {(e) => (
                    <JsonRow
                      node={e.value}
                      label={e.key}
                      path={[...props.path, e.key]}
                      depth={props.depth + 1}
                      ctx={props.ctx}
                      line={e.keyLine}
                    />
                  )}
                </For>
                <More total={n().entries.length} {...props} limit={limit()} />
              </>
            )}
          </Match>
          <Match when={props.node.type === "array" && props.node}>
            {(n) => (
              <>
                <For each={n().items.slice(0, limit())}>
                  {(v, i) => (
                    <JsonRow
                      node={v}
                      label={i()}
                      path={[...props.path, i()]}
                      depth={props.depth + 1}
                      ctx={props.ctx}
                    />
                  )}
                </For>
                <More total={n().items.length} {...props} limit={limit()} />
              </>
            )}
          </Match>
        </Switch>
      </Show>
    </div>
  );
}

function More(props: { total: number; limit: number; path: Path; depth: number; ctx: RowCtx }) {
  return (
    <Show when={props.total > props.limit}>
      <button
        type="button"
        class="json-more"
        style={{ "padding-left": `${24 + (props.depth + 1) * 16}px` }}
        onClick={() =>
          props.ctx.setLimits((m) => ({ ...m, [jsonPath(props.path)]: props.limit + PAGE * 5 }))
        }
      >
        Show {Math.min(PAGE * 5, props.total - props.limit)} more of {props.total - props.limit}
      </button>
    </Show>
  );
}
