/**
 * Feature 1 — auto rename tag. Editing an HTML or JSX tag name rewrites the
 * matching tag in the same transaction, so one undo reverts both.
 */
import { syntaxTree } from "@codemirror/language";
import { EditorState, type Extension, type Transaction } from "@codemirror/state";
import type { SyntaxNode } from "@lezer/common";

const OPEN = new Set(["OpenTag", "JSXOpenTag"]);
const CLOSE = new Set(["CloseTag", "JSXCloseTag"]);
const NAME_CHAR = /[A-Za-z0-9_$.:-]/;
const NAME = /^[A-Za-z0-9_$.:-]*$/;

/** The tag (open or close) node around `pos`, if `pos` is in its name. */
function tagAt(state: EditorState, pos: number): SyntaxNode | null {
  for (const side of [-1, 1] as const) {
    let n: SyntaxNode | null = syntaxTree(state).resolveInner(pos, side);
    while (n && !OPEN.has(n.name) && !CLOSE.has(n.name)) n = n.parent;
    if (n) return n;
  }
  return null;
}

/** [from, to) of the name in an open or close tag node. */
function nameRange(state: EditorState, tag: SyntaxNode): { from: number; to: number } {
  const text = state.sliceDoc(tag.from, Math.min(tag.to, tag.from + 200));
  const start = text.startsWith("</") ? 2 : 1;
  let end = start;
  while (end < text.length && NAME_CHAR.test(text[end] ?? "")) end++;
  return { from: tag.from + start, to: tag.from + end };
}

/** The other tag of the element `tag` belongs to. */
function partner(tag: SyntaxNode): SyntaxNode | null {
  const el = tag.parent;
  if (!el) return null;
  if (OPEN.has(tag.name)) {
    const last = el.lastChild;
    return last && CLOSE.has(last.name) ? last : null;
  }
  const first = el.firstChild;
  return first && OPEN.has(first.name) ? first : null;
}

export function renameFilter(tr: Transaction): Transaction | readonly [Transaction, object] {
  if (!tr.docChanged || !(tr.isUserEvent("input") || tr.isUserEvent("delete"))) return tr;
  const start = tr.startState;
  let change: { fromA: number; toA: number; text: string } | null = null;
  let count = 0;
  tr.changes.iterChanges((fromA, toA, _fb, _tb, inserted) => {
    count++;
    change = { fromA, toA, text: inserted.toString() };
  });
  if (count !== 1 || !change) return tr;
  const { fromA, toA, text } = change as { fromA: number; toA: number; text: string };
  const tag = tagAt(start, fromA);
  if (!tag) return tr;
  const name = nameRange(start, tag);
  if (fromA < name.from || toA > name.to) return tr;
  const other = partner(tag);
  if (!other) return tr;
  const otherName = nameRange(start, other);
  const oldName = start.sliceDoc(name.from, name.to);
  // Fragments (<>) and tags that didn't match before the edit are left alone.
  if (!oldName || start.sliceDoc(otherName.from, otherName.to) !== oldName) return tr;
  const newName = oldName.slice(0, fromA - name.from) + text + oldName.slice(toA - name.from);
  if (!NAME.test(newName) || newName === oldName) return tr;
  // Multi-cursor edits that already rename the partner.
  if (tr.startState.selection.ranges.length > 1) return tr;
  return [
    tr,
    {
      changes: {
        from: tr.changes.mapPos(otherName.from, -1),
        to: tr.changes.mapPos(otherName.to, 1),
        insert: newName,
      },
      sequential: true,
    },
  ];
}

export const renameTag: Extension = EditorState.transactionFilter.of(renameFilter);
