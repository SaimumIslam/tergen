/**
 * Syntax colors for diff lines. Each side of a hunk (old: context + removed,
 * new: context + added) is parsed as one snippet, which is close enough for
 * highlighting "where practical" (features.md §8.3) without reading whole files.
 */
import type { Language } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { highlightTree, tags as t, tagHighlighter } from "@lezer/highlight";
import { languageFor } from "../editor/languages";

/** Same tag groups as the editor's highlight style (editor/setup.ts). */
const highlighter = tagHighlighter([
  { tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword], class: "sx-keyword" },
  { tag: [t.string, t.special(t.string), t.regexp, t.character], class: "sx-string" },
  { tag: [t.number, t.bool, t.null, t.atom], class: "sx-number" },
  {
    tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName],
    class: "sx-function",
  },
  { tag: [t.typeName, t.className, t.namespace, t.tagName], class: "sx-type" },
  { tag: [t.propertyName, t.attributeName, t.labelName], class: "sx-property" },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], class: "sx-comment" },
  { tag: [t.punctuation, t.bracket, t.separator], class: "sx-punctuation" },
  { tag: [t.operator, t.derefOperator], class: "sx-operator" },
  { tag: [t.heading, t.strong], class: "sx-strong" },
  { tag: t.meta, class: "sx-comment" },
]);

type Parser = Language["parser"];

/** [from, to, class] within one line. */
export type Token = [number, number, string];

const parsers = new Map<string, Promise<Parser | null>>();

/** The parser for a file's language, loading its grammar on first use. */
export function parserFor(path: string): Promise<Parser | null> {
  const lang = languageFor(path);
  if (!lang) return Promise.resolve(null);
  let p = parsers.get(lang.id);
  if (!p) {
    p = lang
      .load()
      .then((ext: Extension) => {
        const e = ext as { language?: { parser: Parser }; parser?: Parser };
        return e.language?.parser ?? e.parser ?? null;
      })
      .catch(() => null);
    parsers.set(lang.id, p);
  }
  return p;
}

/** Tokens for each line of a snippet. */
export function highlightLines(parser: Parser, lines: string[]): Token[][] {
  const out: Token[][] = lines.map(() => []);
  const starts: number[] = [];
  let pos = 0;
  for (const l of lines) {
    starts.push(pos);
    pos += l.length + 1;
  }
  const lineAt = (p: number) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((starts[mid] ?? 0) <= p) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  let tree: ReturnType<Parser["parse"]>;
  try {
    tree = parser.parse(lines.join("\n"));
  } catch {
    return out;
  }
  highlightTree(tree, highlighter, (from, to, cls) => {
    let li = lineAt(from);
    while (from < to && li < lines.length) {
      const ls = starts[li] ?? 0;
      const le = ls + (lines[li]?.length ?? 0);
      const a = Math.max(from, ls);
      const b = Math.min(to, le);
      if (a < b) out[li]?.push([a - ls, b - ls, cls]);
      if (to <= le) break;
      li++;
      from = starts[li] ?? to;
    }
  });
  return out;
}

export interface Segment {
  text: string;
  cls: string;
}

/** Cut a line into spans carrying syntax classes and the word-change mark. */
export function segments(
  text: string,
  tokens: Token[] | undefined,
  words: [number, number][] | undefined,
): Segment[] {
  if (!tokens?.length && !words?.length) return [{ text, cls: "" }];
  const cuts = new Set<number>([0, text.length]);
  for (const [a, b] of tokens ?? []) cuts.add(a).add(b);
  for (const [a, b] of words ?? []) cuts.add(a).add(b);
  const points = [...cuts].filter((p) => p >= 0 && p <= text.length).sort((x, y) => x - y);
  const out: Segment[] = [];
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i] as number;
    const b = points[i + 1] as number;
    if (a === b) continue;
    const tok = tokens?.find(([x, y]) => x <= a && b <= y);
    const word = words?.some(([x, y]) => x <= a && b <= y);
    const cls = [tok?.[2], word ? "dw" : ""].filter(Boolean).join(" ");
    const last = out.at(-1);
    if (last && last.cls === cls) last.text += text.slice(a, b);
    else out.push({ text: text.slice(a, b), cls });
  }
  return out;
}
