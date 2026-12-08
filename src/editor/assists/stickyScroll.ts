/**
 * Feature 14 — sticky scroll: the header lines of the functions, classes and
 * other scopes enclosing the top visible line stay pinned at the top of the
 * editor. Uses the Lezer tree the editor already has; on scroll it only walks
 * up from one node. Click a header to jump to it.
 */
import { highlightingFor, syntaxTree } from "@codemirror/language";
import type { EditorState, Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { highlightTree } from "@lezer/highlight";

const MAX_LINES = 5;
const MAX_CHARS = 400;

/** Syntax nodes that open a scope worth pinning, across the bundled grammars. */
const SCOPES = new Set([
  // JS / TS
  "FunctionDeclaration",
  "ClassDeclaration",
  "MethodDeclaration",
  "InterfaceDeclaration",
  "EnumDeclaration",
  "ModuleDeclaration",
  "ArrowFunction",
  "FunctionExpression",
  // Python, C/C++
  "FunctionDefinition",
  "ClassDefinition",
  "ClassSpecifier",
  "StructSpecifier",
  "NamespaceDefinition",
  // Rust
  "FunctionItem",
  "ImplItem",
  "StructItem",
  "EnumItem",
  "TraitItem",
  "ModItem",
  // Go
  "FunctionDecl",
  "MethodDecl",
  "TypeDecl",
  // CSS
  "RuleSet",
  "AtRule",
]);

/**
 * Line numbers of the scope headers to pin when `topLine` is the first
 * visible line, outermost first. A header is pinned while its scope still
 * covers the line just below the pinned lines.
 */
export function stickyLines(state: EditorState, topLine: number, max = MAX_LINES): number[] {
  const doc = state.doc;
  const tree = syntaxTree(state);
  let lines: number[] = [];
  // The pinned lines hide the ones under them: settle on a count that fits.
  for (let n = 0; n <= max; n++) {
    const probe = Math.min(doc.lines, topLine + n);
    const at = doc.line(probe);
    const found: number[] = [];
    for (
      let node = tree.resolveInner(at.from + (at.text.length - at.text.trimStart().length), 1);
      node;
    ) {
      if (SCOPES.has(node.type.name)) {
        const header = doc.lineAt(node.from).number;
        const end = doc.lineAt(node.to).number;
        if (header < probe && end > probe && !found.includes(header)) found.push(header);
      }
      const parent = node.parent;
      if (!parent) break;
      node = parent;
    }
    found.reverse();
    lines = found.slice(0, max);
    if (lines.length <= n) break;
  }
  return lines;
}

function renderLine(state: EditorState, line: number, into: HTMLElement) {
  const l = state.doc.line(line);
  const to = Math.min(l.to, l.from + MAX_CHARS);
  const text = state.doc.sliceString(l.from, to);
  let pos = l.from;
  const put = (end: number, cls: string) => {
    if (end <= pos) return;
    const s = state.doc.sliceString(pos, end);
    if (cls) {
      const span = document.createElement("span");
      span.className = cls;
      span.textContent = s;
      into.appendChild(span);
    } else into.appendChild(document.createTextNode(s));
    pos = end;
  };
  highlightTree(
    syntaxTree(state),
    { style: (tags) => highlightingFor(state, tags) },
    (from, end, cls) => {
      put(Math.max(from, l.from), "");
      put(Math.min(end, to), cls);
    },
    l.from,
    to,
  );
  put(to, "");
  if (!into.childNodes.length) into.textContent = text;
}

const sticky = ViewPlugin.fromClass(
  class {
    dom: HTMLDivElement;
    shown = "";
    onScroll = () => this.schedule();

    constructor(readonly view: EditorView) {
      this.dom = document.createElement("div");
      this.dom.className = "cm-sticky-scroll";
      this.dom.style.display = "none";
      this.dom.addEventListener("mousedown", (e) => {
        const row = (e.target as HTMLElement).closest<HTMLElement>("[data-line]");
        if (!row) return;
        e.preventDefault();
        const line = view.state.doc.line(Number(row.dataset.line));
        const index = Number(row.dataset.index);
        view.dispatch({
          selection: { anchor: line.from + (line.text.length - line.text.trimStart().length) },
          effects: EditorView.scrollIntoView(line.from, {
            y: "start",
            yMargin: index * view.defaultLineHeight,
          }),
        });
        view.focus();
      });
      view.dom.appendChild(this.dom);
      view.scrollDOM.addEventListener("scroll", this.onScroll, { passive: true });
      this.schedule();
    }

    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || u.geometryChanged) {
        this.shown = "";
        this.schedule();
      }
    }

    schedule() {
      this.view.requestMeasure({
        key: this,
        read: (view) => {
          const scroller = view.scrollDOM.getBoundingClientRect();
          const top = view.lineBlockAtHeight(scroller.top - view.documentTop + 1);
          const gutters = view.dom.querySelector<HTMLElement>(".cm-gutters");
          return {
            topLine: view.state.doc.lineAt(top.from).number,
            scrolled: view.scrollDOM.scrollTop > 0,
            gutter: gutters?.offsetWidth ?? 0,
            contentLeft: view.contentDOM.getBoundingClientRect().left - scroller.left,
            bar: view.scrollDOM.offsetWidth - view.scrollDOM.clientWidth,
            offsetTop: view.scrollDOM.offsetTop,
          };
        },
        write: (m, view) => {
          const lines = m.scrolled ? stickyLines(view.state, m.topLine) : [];
          const key = `${lines.join(",")}|${m.gutter}|${m.contentLeft}`;
          if (key === this.shown) return;
          this.shown = key;
          this.dom.replaceChildren();
          if (!lines.length) {
            this.dom.style.display = "none";
            return;
          }
          this.dom.style.display = "";
          this.dom.style.top = `${m.offsetTop}px`;
          this.dom.style.right = `${Math.max(0, m.bar)}px`;
          lines.forEach((n, i) => {
            const row = document.createElement("div");
            row.className = "cm-sticky-line";
            row.dataset.line = String(n);
            row.dataset.index = String(i);
            row.style.height = `${view.defaultLineHeight}px`;
            if (m.gutter) {
              const num = document.createElement("span");
              num.className = "cm-sticky-num";
              num.style.width = `${m.gutter}px`;
              num.textContent = String(n);
              row.appendChild(num);
            }
            const code = document.createElement("span");
            code.className = "cm-sticky-code";
            code.style.paddingLeft = `${Math.max(0, m.contentLeft - m.gutter) + 6}px`;
            renderLine(view.state, n, code);
            row.appendChild(code);
            this.dom.appendChild(row);
          });
        },
      });
    }

    destroy() {
      this.view.scrollDOM.removeEventListener("scroll", this.onScroll);
      this.dom.remove();
    }
  },
);

export const stickyScroll: Extension = [
  sticky,
  EditorView.baseTheme({
    ".cm-sticky-scroll": {
      position: "absolute",
      left: "0",
      zIndex: "4",
      backgroundColor: "var(--ui-bg-window, var(--ui-bg-panel))",
      borderBottom: "1px solid var(--ui-border)",
      boxShadow: "0 2px 4px -2px rgba(0, 0, 0, 0.35)",
      fontFamily: "var(--font-editor)",
      lineHeight: "var(--editor-line-height)",
      cursor: "pointer",
    },
    ".cm-sticky-line": {
      display: "flex",
      alignItems: "center",
      whiteSpace: "pre",
      overflow: "hidden",
    },
    ".cm-sticky-line:hover": {
      backgroundColor: "color-mix(in srgb, var(--ui-bg-hover) 70%, transparent)",
    },
    ".cm-sticky-num": {
      flex: "none",
      boxSizing: "border-box",
      textAlign: "right",
      paddingRight: "14px",
      color: "var(--diff-line-number)",
    },
    ".cm-sticky-code": { overflow: "hidden", textOverflow: "ellipsis" },
  }),
];
