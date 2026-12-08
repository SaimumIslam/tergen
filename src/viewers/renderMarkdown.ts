/**
 * Markdown model → DOM. Built with createElement / textContent only. Raw
 * HTML in the file goes through an allowlist (tags and attributes), parsed
 * by DOMParser, whose documents never run script or load anything.
 */
import { highlightLines, parserFor, segments, type Token } from "../git/highlight";
import type { Align, Block, Inline, MarkdownDoc } from "./markdown";

export interface RenderContext {
  /** Image src (as written) → displayable URL, or null to show a placeholder. */
  image: (src: string) => Promise<string | null>;
  /** ```mermaid source → SVG markup (feature 16); absent when turned off. */
  diagram?: (code: string) => Promise<string>;
}

const h = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  text?: string,
): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

// ---------- HTML allowlist ----------

const ALLOWED = new Set([
  "a",
  "abbr",
  "b",
  "blockquote",
  "br",
  "code",
  "dd",
  "del",
  "details",
  "div",
  "dl",
  "dt",
  "em",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "i",
  "img",
  "ins",
  "kbd",
  "li",
  "mark",
  "ol",
  "p",
  "picture",
  "pre",
  "q",
  "s",
  "samp",
  "small",
  "span",
  "strong",
  "sub",
  "summary",
  "sup",
  "table",
  "tbody",
  "td",
  "tfoot",
  "th",
  "thead",
  "tr",
  "u",
  "ul",
  "var",
]);

/** Dropped with everything inside. */
const DROP = new Set([
  "script",
  "style",
  "iframe",
  "object",
  "embed",
  "template",
  "noscript",
  "svg",
  "math",
  "form",
  "input",
  "button",
  "select",
  "textarea",
  "video",
  "audio",
  "canvas",
  "link",
  "meta",
  "base",
  "head",
  "title",
  "frame",
  "frameset",
  "source",
]);

const ATTRS: Record<string, string[]> = {
  "*": ["title", "align"],
  a: ["href", "name", "id"],
  img: ["src", "alt", "width", "height"],
  td: ["colspan", "rowspan"],
  th: ["colspan", "rowspan"],
  ol: ["start"],
  details: ["open"],
};

function sanitizeInto(parent: Node, from: Node, ctx: RenderContext) {
  for (const n of Array.from(from.childNodes)) {
    if (n.nodeType === Node.TEXT_NODE) {
      parent.appendChild(document.createTextNode(n.textContent ?? ""));
      continue;
    }
    if (n.nodeType !== Node.ELEMENT_NODE) continue;
    const el = n as Element;
    const tag = el.tagName.toLowerCase();
    if (DROP.has(tag)) continue;
    if (!ALLOWED.has(tag)) {
      sanitizeInto(parent, el, ctx); // unwrap
      continue;
    }
    const out = cleanElement(el, tag, ctx);
    parent.appendChild(out);
    if (tag !== "img") sanitizeInto(out, el, ctx);
  }
}

function cleanElement(el: Element, tag: string, ctx: RenderContext): HTMLElement {
  const allowed = new Set([...(ATTRS["*"] ?? []), ...(ATTRS[tag] ?? [])]);
  if (tag === "img") {
    return image(el.getAttribute("src") ?? "", el.getAttribute("alt") ?? "", el, ctx);
  }
  const out = document.createElement(tag);
  for (const a of Array.from(el.attributes)) {
    const name = a.name.toLowerCase();
    if (!allowed.has(name)) continue;
    if (name === "href") out.setAttribute("data-href", a.value);
    else if (name === "id" || name === "name") out.setAttribute("data-anchor", a.value);
    else out.setAttribute(name, a.value);
  }
  if (tag === "a") out.className = "md-link";
  return out;
}

const parser = (): DOMParser => new DOMParser();

function htmlFragment(html: string, ctx: RenderContext): DocumentFragment {
  const doc = parser().parseFromString(`<body>${html}</body>`, "text/html");
  const frag = document.createDocumentFragment();
  sanitizeInto(frag, doc.body, ctx);
  return frag;
}

/** One sanitized element for an inline open tag like `<kbd>` (null if not allowed). */
function openTag(tag: string, ctx: RenderContext): HTMLElement | null {
  const m = /^<([a-zA-Z][\w-]*)/.exec(tag);
  const name = m?.[1]?.toLowerCase();
  if (!name || !ALLOWED.has(name)) return null;
  const doc = parser().parseFromString(`<body>${tag}</body>`, "text/html");
  const el = doc.body.firstElementChild;
  return el ? cleanElement(el, name, ctx) : null;
}

// ---------- images ----------

function image(
  src: string,
  alt: string,
  attrsFrom: Element | null,
  ctx: RenderContext,
): HTMLElement {
  const wrap = h("span", "md-img");
  const placeholder = h("span", "md-img-missing", alt || src || "image");
  placeholder.title = src;
  wrap.appendChild(placeholder);
  const width = attrsFrom?.getAttribute("width");
  const height = attrsFrom?.getAttribute("height");
  void ctx.image(src).then((url) => {
    if (!url) {
      placeholder.classList.add("remote");
      return;
    }
    const img = h("img");
    img.alt = alt;
    img.src = url;
    if (width && /^\d+%?$/.test(width)) img.style.width = /%$/.test(width) ? width : `${width}px`;
    if (height && /^\d+$/.test(height)) img.style.height = `${height}px`;
    img.onerror = () => img.replaceWith(placeholder);
    placeholder.replaceWith(img);
  });
  return wrap;
}

// ---------- inline ----------

function inlines(parent: HTMLElement, list: Inline[], ctx: RenderContext) {
  // Inline HTML tags open and close across siblings: keep a stack.
  const stack: { name: string; el: HTMLElement }[] = [];
  const top = () => stack.at(-1)?.el ?? parent;
  for (const x of list) {
    switch (x.t) {
      case "text":
        top().appendChild(document.createTextNode(x.s));
        break;
      case "code":
        top().appendChild(h("code", "md-code", x.s));
        break;
      case "em":
      case "strong":
      case "del": {
        const e = h(x.t === "em" ? "em" : x.t === "strong" ? "strong" : "del");
        inlines(e, x.c, ctx);
        top().appendChild(e);
        break;
      }
      case "link": {
        const a = h("a", "md-link");
        a.setAttribute("data-href", x.href);
        a.title = x.title || x.href;
        inlines(a, x.c, ctx);
        top().appendChild(a);
        break;
      }
      case "img":
        top().appendChild(image(x.src, x.alt, null, ctx));
        break;
      case "br":
        top().appendChild(h("br"));
        break;
      case "tag": {
        const close = /^<\/([a-zA-Z][\w-]*)\s*>$/.exec(x.s);
        if (close) {
          const name = close[1]?.toLowerCase();
          const i = stack.map((s) => s.name).lastIndexOf(name ?? "");
          if (i >= 0) stack.length = i;
          break;
        }
        if (/^<!--/.test(x.s)) break;
        const el = openTag(x.s, ctx);
        if (!el) break;
        top().appendChild(el);
        const name = el.tagName.toLowerCase();
        if (name !== "img" && name !== "br" && !/\/>$/.test(x.s)) stack.push({ name, el });
        break;
      }
    }
  }
}

// ---------- code ----------

const LANG_EXT: Record<string, string> = {
  ts: "ts",
  typescript: "ts",
  js: "js",
  javascript: "js",
  jsx: "jsx",
  tsx: "tsx",
  json: "json",
  jsonc: "json",
  sh: "sh",
  bash: "sh",
  shell: "sh",
  zsh: "sh",
  console: "sh",
  py: "py",
  python: "py",
  rs: "rs",
  rust: "rs",
  go: "go",
  golang: "go",
  yaml: "yml",
  yml: "yml",
  toml: "toml",
  html: "html",
  xml: "html",
  css: "css",
  c: "c",
  cpp: "cpp",
  "c++": "cpp",
  kotlin: "kt",
  kt: "kt",
  swift: "swift",
  md: "md",
  markdown: "md",
};

function codeBlock(b: Extract<Block, { t: "code" }>, ctx: RenderContext): HTMLElement {
  const wrap = h("div", "md-pre");
  const head = h("div", "md-pre-head");
  head.appendChild(h("span", "md-pre-lang", b.lang || "text"));
  const copy = h("button", "md-pre-copy", "Copy");
  copy.type = "button";
  copy.setAttribute("data-copy", "");
  head.appendChild(copy);
  const pre = h("pre");
  const code = h("code", undefined, b.code);
  pre.appendChild(code);
  wrap.append(head, pre);
  if (ctx.diagram && b.lang.toLowerCase() === "mermaid" && b.code.trim()) {
    // Source stays (hidden) for Copy and as the fallback on errors.
    wrap.classList.add("md-mermaid");
    const fig = h("div", "md-mermaid-svg", "Drawing diagram…");
    wrap.insertBefore(fig, pre);
    pre.hidden = true;
    ctx.diagram(b.code).then(
      (svg) => {
        // Re-rendered meanwhile: this block is gone.
        if (!wrap.isConnected) return;
        fig.innerHTML = svg;
      },
      (e: unknown) => {
        fig.className = "md-mermaid-error";
        fig.textContent = `Mermaid: ${e instanceof Error ? e.message : String(e)}`;
        pre.hidden = false;
      },
    );
    return wrap;
  }
  const ext = LANG_EXT[b.lang.toLowerCase()];
  if (ext && b.code.length < 200_000) {
    void parserFor(`x.${ext}`).then((p) => {
      if (!p || !code.isConnected) return;
      const lines = b.code.split("\n");
      const toks: Token[][] = highlightLines(p, lines);
      code.textContent = "";
      lines.forEach((line, i) => {
        for (const seg of segments(line, toks[i], undefined)) {
          if (seg.cls) code.appendChild(h("span", seg.cls, seg.text));
          else code.appendChild(document.createTextNode(seg.text));
        }
        if (i < lines.length - 1) code.appendChild(document.createTextNode("\n"));
      });
    });
  }
  return wrap;
}

// ---------- blocks ----------

const alignStyle = (a: Align | undefined) => a ?? "";

function block(b: Block, ctx: RenderContext): HTMLElement {
  let el: HTMLElement;
  switch (b.t) {
    case "heading": {
      el = h(`h${Math.min(6, b.level)}` as "h1");
      el.id = `md-${b.id}`;
      inlines(el, b.c, ctx);
      break;
    }
    case "p":
      el = h("p");
      inlines(el, b.c, ctx);
      break;
    case "code":
      el = codeBlock(b, ctx);
      break;
    case "quote":
      el = h("blockquote");
      for (const x of b.blocks) el.appendChild(block(x, ctx));
      break;
    case "list": {
      const list = h(b.ordered ? "ol" : "ul");
      if (b.ordered && b.start !== 1) list.setAttribute("start", String(b.start));
      if (b.items.some((i) => i.task !== null)) list.classList.add("md-tasks");
      for (const item of b.items) {
        const li = h("li");
        if (item.task !== null) {
          li.classList.add("md-task");
          const box = h("span", item.task ? "md-check on" : "md-check");
          box.setAttribute("aria-label", item.task ? "done" : "not done");
          li.appendChild(box);
        }
        for (const x of item.blocks) li.appendChild(block(x, ctx));
        list.appendChild(li);
      }
      el = list;
      break;
    }
    case "table": {
      el = h("div", "md-table");
      const table = h("table");
      const thead = h("thead");
      const tr = h("tr");
      b.head.forEach((c, i) => {
        const th = h("th");
        th.style.textAlign = alignStyle(b.align[i]);
        inlines(th, c, ctx);
        tr.appendChild(th);
      });
      thead.appendChild(tr);
      const tbody = h("tbody");
      for (const row of b.rows) {
        const r = h("tr");
        row.forEach((c, i) => {
          const td = h("td");
          td.style.textAlign = alignStyle(b.align[i]);
          inlines(td, c, ctx);
          r.appendChild(td);
        });
        tbody.appendChild(r);
      }
      table.append(thead, tbody);
      el.appendChild(table);
      break;
    }
    case "hr":
      el = h("hr");
      break;
    case "html":
      el = h("div", "md-html");
      el.appendChild(htmlFragment(b.html, ctx));
      break;
  }
  el.dataset.line = String(b.line);
  return el;
}

export function renderMarkdown(doc: MarkdownDoc, ctx: RenderContext): DocumentFragment {
  const frag = document.createDocumentFragment();
  for (const b of doc.blocks) frag.appendChild(block(b, ctx));
  return frag;
}
