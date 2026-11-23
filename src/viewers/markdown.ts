/**
 * Markdown (CommonMark + GFM) → a plain block model for the preview.
 * Parsing uses @lezer/markdown, the same parser as the editor's grammar.
 * Nothing here produces HTML strings: the view builds DOM nodes from this
 * model, so a file can't run script in the app (it has IPC access).
 */

import type { SyntaxNode } from "@lezer/common";
import { parser as baseParser, GFM } from "@lezer/markdown";

export type Inline =
  | { t: "text"; s: string }
  | { t: "code"; s: string }
  | { t: "em" | "strong" | "del"; c: Inline[] }
  | { t: "link"; href: string; title: string; c: Inline[] }
  | { t: "img"; src: string; alt: string; title: string }
  | { t: "br" }
  /** A raw inline tag like `<kbd>` or `</kbd>`; the view allows a few. */
  | { t: "tag"; s: string };

export type Align = "left" | "center" | "right" | null;

export interface ListItem {
  /** null = not a task; else checked. */
  task: boolean | null;
  blocks: Block[];
}

export type Block =
  | { t: "heading"; level: number; c: Inline[]; id: string; line: number }
  | { t: "p"; c: Inline[]; line: number }
  | { t: "code"; lang: string; code: string; line: number }
  | { t: "quote"; blocks: Block[]; line: number }
  | { t: "list"; ordered: boolean; start: number; items: ListItem[]; line: number }
  | { t: "table"; align: Align[]; head: Inline[][]; rows: Inline[][][]; line: number }
  | { t: "hr"; line: number }
  | { t: "html"; html: string; line: number };

export interface MarkdownDoc {
  blocks: Block[];
  words: number;
}

const parser = baseParser.configure(GFM);

const MARKS = new Set([
  "EmphasisMark",
  "CodeMark",
  "LinkMark",
  "HeaderMark",
  "QuoteMark",
  "ListMark",
  "StrikethroughMark",
  "TaskMarker",
  "LinkLabel",
  "LinkTitle",
  "Comment",
  "ProcessingInstruction",
]);

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  copy: "©",
  reg: "®",
  trade: "™",
  hellip: "…",
  mdash: "—",
  ndash: "–",
  larr: "←",
  rarr: "→",
  uarr: "↑",
  darr: "↓",
  times: "×",
  middot: "·",
  bull: "•",
};

function entity(s: string): string {
  const m = /^&(#x[0-9a-f]+|#\d+|\w+);$/i.exec(s);
  const body = m?.[1];
  if (!body) return s;
  if (body[0] === "#") {
    const code =
      body[1] === "x" || body[1] === "X"
        ? Number.parseInt(body.slice(2), 16)
        : Number.parseInt(body.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : s;
  }
  return ENTITIES[body.toLowerCase()] ?? s;
}

/** GitHub's heading anchors: lower case, punctuation dropped, spaces → "-". */
export function slug(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

export function plainText(c: Inline[]): string {
  return c
    .map((x) =>
      x.t === "text" || x.t === "code"
        ? x.s
        : x.t === "img"
          ? x.alt
          : "c" in x
            ? plainText(x.c)
            : "",
    )
    .join("");
}

function children(node: SyntaxNode): SyntaxNode[] {
  const out: SyntaxNode[] = [];
  for (let c = node.firstChild; c; c = c.nextSibling) out.push(c);
  return out;
}

export function parseMarkdown(input: string): MarkdownDoc {
  // CRLF / CR files: line breaks become \n (line numbers are unchanged).
  const src = input.includes("\r") ? input.replace(/\r\n?/g, "\n") : input;
  const tree = parser.parse(src);
  const starts: number[] = [0];
  for (let i = 0; i < src.length; i++) if (src.charCodeAt(i) === 10) starts.push(i + 1);
  const lineAt = (pos: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((starts[mid] ?? 0) <= pos) lo = mid;
      else hi = mid - 1;
    }
    return lo + 1;
  };
  const text = (n: { from: number; to: number }) => src.slice(n.from, n.to);

  const unescapeMd = (s: string) => s.replace(/\\([!-/:-@[-`{-~])/g, "$1");
  function unbracket(u: string): string {
    return unescapeMd(u.startsWith("<") && u.endsWith(">") ? u.slice(1, -1) : u);
  }

  // Reference definitions: [label]: url "title"
  const refs = new Map<string, { href: string; title: string }>();
  const norm = (label: string) =>
    label
      .replace(/^\[|\]$/g, "")
      .trim()
      .toLowerCase()
      .replace(/\s+/g, " ");
  tree.iterate({
    enter(n) {
      if (n.name !== "LinkReference") return;
      const node = n.node;
      const label = node.getChild("LinkLabel");
      const url = node.getChild("URL");
      const title = node.getChild("LinkTitle");
      if (label && url && !refs.has(norm(text(label))))
        refs.set(norm(text(label)), {
          href: unbracket(text(url)),
          title: title ? text(title).slice(1, -1) : "",
        });
      return false;
    },
  });

  /** Inline content of `node` between `from` and `to`. */
  function inline(node: SyntaxNode, from = node.from, to = node.to): Inline[] {
    const out: Inline[] = [];
    let pos = from;
    const pushText = (s: string) => {
      if (!s) return;
      const last = out.at(-1);
      if (last?.t === "text") last.s += s;
      else out.push({ t: "text", s });
    };
    for (const c of children(node)) {
      if (c.to <= from || c.from >= to) continue;
      if (c.from > pos) pushText(src.slice(pos, c.from));
      pos = Math.max(pos, c.to);
      switch (c.name) {
        case "Emphasis":
        case "StrongEmphasis":
        case "Strikethrough": {
          const marks = children(c).filter((m) => m.name.endsWith("Mark"));
          const a = marks[0]?.to ?? c.from;
          const b = marks.at(-1)?.from ?? c.to;
          const t = c.name === "Emphasis" ? "em" : c.name === "StrongEmphasis" ? "strong" : "del";
          out.push({ t, c: inline(c, a, b) });
          break;
        }
        case "InlineCode": {
          const marks = children(c).filter((m) => m.name === "CodeMark");
          let s = src.slice(marks[0]?.to ?? c.from, marks.at(-1)?.from ?? c.to).replace(/\n/g, " ");
          if (/^ .*[^ ].* $/.test(s)) s = s.slice(1, -1);
          out.push({ t: "code", s });
          break;
        }
        case "Link":
        case "Image": {
          const marks = children(c).filter((m) => m.name === "LinkMark");
          const a = marks[0]?.to ?? c.from;
          const b = marks[1]?.from ?? c.to;
          const url = c.getChild("URL");
          const titleNode = c.getChild("LinkTitle");
          const label = c.getChild("LinkLabel");
          let href = url ? unbracket(text(url)) : "";
          let title = titleNode ? text(titleNode).slice(1, -1) : "";
          if (!url) {
            const ref = refs.get(norm(label ? text(label) : src.slice(a, b)));
            if (!ref) {
              // Not a link after all: show it as typed.
              pushText(text(c));
              break;
            }
            href = ref.href;
            title = ref.title;
          }
          if (c.name === "Image")
            out.push({ t: "img", src: href, alt: plainText(inline(c, a, b)), title });
          else out.push({ t: "link", href, title, c: inline(c, a, b) });
          break;
        }
        case "Autolink": {
          const url = c.getChild("URL");
          const u = url ? text(url) : text(c).slice(1, -1);
          const href = /^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(u) ? `mailto:${u}` : u;
          out.push({ t: "link", href, title: "", c: [{ t: "text", s: u }] });
          break;
        }
        case "URL": {
          // A bare GFM autolink (www. or https://).
          const u = text(c);
          const href = /^www\./i.test(u) ? `https://${u}` : u;
          out.push({ t: "link", href, title: "", c: [{ t: "text", s: u }] });
          break;
        }
        case "HardBreak":
          out.push({ t: "br" });
          break;
        case "Escape":
          pushText(text(c).slice(1));
          break;
        case "Entity":
          pushText(entity(text(c)));
          break;
        case "HTMLTag":
          if (/^<br\s*\/?>$/i.test(text(c))) out.push({ t: "br" });
          else out.push({ t: "tag", s: text(c) });
          break;
        default:
          if (!MARKS.has(c.name)) pushText(text(c));
      }
    }
    if (pos < to) pushText(src.slice(pos, to));
    // Soft line breaks: a newline plus the next line's indentation.
    for (const x of out) if (x.t === "text") x.s = x.s.replace(/[ \t]*\n[ \t]*/g, "\n");
    // Trailing spaces of the last line aren't content.
    const last = out.at(-1);
    if (last?.t === "text") last.s = last.s.replace(/\s+$/, "");
    const first = out[0];
    if (first?.t === "text") first.s = first.s.replace(/^\s+/, "");
    return out.filter((x) => x.t !== "text" || x.s);
  }

  const used = new Map<string, number>();
  const uniqueSlug = (s: string) => {
    const n = used.get(s) ?? 0;
    used.set(s, n + 1);
    return n ? `${s}-${n}` : s;
  };

  function blocks(node: SyntaxNode): Block[] {
    const out: Block[] = [];
    for (const c of children(node)) {
      const b = block(c);
      if (b) out.push(b);
    }
    return out;
  }

  function block(c: SyntaxNode): Block | null {
    const line = lineAt(c.from);
    const name = c.name;
    const heading = /^(ATX|Setext)Heading(\d)$/.exec(name);
    if (heading) {
      const level = Number(heading[2]);
      let to = c.to;
      if (heading[1] === "Setext") {
        const mark = children(c).find((m) => m.name === "HeaderMark");
        if (mark) to = mark.from;
      } else {
        // Closing #s
        const marks = children(c).filter((m) => m.name === "HeaderMark");
        if (marks.length > 1) to = marks.at(-1)?.from ?? to;
      }
      const inl = inline(c, c.from, to);
      return { t: "heading", level, c: inl, id: uniqueSlug(slug(plainText(inl))), line };
    }
    switch (name) {
      case "Paragraph":
        return { t: "p", c: inline(c), line };
      case "FencedCode": {
        const info = c.getChild("CodeInfo");
        const lang = info ? (text(info).trim().split(/\s+/)[0] ?? "") : "";
        // Inside lists the body is several CodeText nodes (indentation sits
        // between them), so take the lines between the fences instead.
        const marks = children(c).filter((m) => m.name === "CodeMark");
        const open = marks[0];
        const close = marks.length > 1 ? marks.at(-1) : undefined;
        const nl = src.indexOf("\n", open?.to ?? c.from);
        const bodyFrom = nl < 0 || nl >= c.to ? c.to : nl + 1;
        let bodyTo = close ? (starts[lineAt(close.from) - 1] ?? close.from) : c.to;
        if (bodyTo < bodyFrom) bodyTo = bodyFrom;
        let code = src.slice(bodyFrom, bodyTo);
        if (close) code = code.replace(/\n$/, "");
        // Strip the container prefix (list indentation, "> ") up to the fence's column.
        const indent = c.from - (starts[line - 1] ?? c.from);
        if (indent)
          code = code
            .split("\n")
            .map((l) => {
              let i = 0;
              while (i < indent && (l[i] === " " || l[i] === ">")) i++;
              return l.slice(i);
            })
            .join("\n");
        return { t: "code", lang, code, line };
      }
      case "CodeBlock": {
        const lines = text(c)
          .split("\n")
          .map((l) => l.replace(/^( {4}|\t)/, ""));
        return { t: "code", lang: "", code: lines.join("\n"), line };
      }
      case "Blockquote":
        return { t: "quote", blocks: blocks(c), line };
      case "BulletList":
      case "OrderedList": {
        const items: ListItem[] = [];
        let start = 1;
        for (const li of children(c)) {
          if (li.name !== "ListItem") continue;
          if (!items.length && name === "OrderedList") {
            const mark = li.getChild("ListMark");
            start = Number.parseInt(mark ? text(mark) : "1", 10) || 1;
          }
          let task: boolean | null = null;
          const inner: Block[] = [];
          for (const x of children(li)) {
            if (x.name === "Task") {
              const marker = x.getChild("TaskMarker");
              task = marker ? /x/i.test(text(marker)) : false;
              inner.push({ t: "p", c: inline(x, marker?.to ?? x.from), line: lineAt(x.from) });
            } else {
              const b = block(x);
              if (b) inner.push(b);
            }
          }
          items.push({ task, blocks: inner });
        }
        return { t: "list", ordered: name === "OrderedList", start, items, line };
      }
      case "Table": {
        let head: Inline[][] = [];
        const rows: Inline[][][] = [];
        let align: Align[] = [];
        for (const r of children(c)) {
          if (r.name === "TableHeader") head = cells(r);
          else if (r.name === "TableRow") rows.push(cells(r));
          else if (r.name === "TableDelimiter")
            align = text(r)
              .replace(/^\s*\||\|\s*$/g, "")
              .split("|")
              .map((d) => {
                const t = d.trim();
                if (t.startsWith(":") && t.endsWith(":")) return "center";
                if (t.endsWith(":")) return "right";
                if (t.startsWith(":")) return "left";
                return null;
              });
        }
        // Rows have as many cells as the header (GFM).
        const width = head.length;
        for (const row of rows) {
          while (row.length < width) row.push([]);
          row.length = width;
        }
        return { t: "table", align, head, rows, line };
      }
      case "HorizontalRule":
        return { t: "hr", line };
      case "HTMLBlock":
        return { t: "html", html: text(c), line };
      default:
        // LinkReference, comments, processing instructions: not shown.
        return null;
    }
  }

  function cells(row: SyntaxNode): Inline[][] {
    const out: Inline[][] = [];
    // Cells sit between delimiters; an empty cell has no TableCell node.
    let afterDelimiter = false;
    for (const x of children(row)) {
      if (x.name === "TableCell") {
        out.push(inline(x));
        afterDelimiter = false;
      } else if (x.name === "TableDelimiter") {
        if (afterDelimiter) out.push([]);
        afterDelimiter = true;
      }
    }
    return out;
  }

  const result = blocks(tree.topNode);
  const words = src
    .replace(/```[\s\S]*?```/g, " ")
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return { blocks: result, words };
}
