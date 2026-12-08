/**
 * Feature 3 — colours TODO-style tags, only inside comments and only in the
 * visible range.
 */
import { syntaxTree } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  MatchDecorator,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";

const mark = (tag: string) => Decoration.mark({ class: `cm-todo cm-todo-${tag.toLowerCase()}` });

export function todoHighlight(tags: string[]): Extension {
  const clean = tags.filter((t) => /^\w+$/.test(t));
  if (!clean.length) return [];
  const marks = new Map(clean.map((t) => [t, mark(t)]));
  const decorator = new MatchDecorator({
    regexp: new RegExp(`\\b(?:${clean.join("|")})\\b`, "g"),
    decorate(add, from, to, match, view) {
      const node = syntaxTree(view.state).resolveInner(from, 1);
      if (!/comment/i.test(node.name) && !/comment/i.test(node.parent?.name ?? "")) return;
      const d = marks.get(match[0]);
      if (d) add(from, to, d);
    },
  });
  const plugin = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      constructor(view: EditorView) {
        this.decorations = decorator.createDeco(view);
      }
      update(u: ViewUpdate) {
        // A grammar arriving late changes which ranges are comments.
        if (syntaxTree(u.startState) !== syntaxTree(u.state) && !u.docChanged)
          this.decorations = decorator.createDeco(u.view);
        else this.decorations = decorator.updateDeco(u, this.decorations);
      }
    },
    { decorations: (p) => p.decorations },
  );
  return [
    plugin,
    EditorView.baseTheme({
      ".cm-todo": {
        fontWeight: "600",
        fontStyle: "normal",
        color: "var(--ui-accent-attention)",
        backgroundColor: "color-mix(in srgb, var(--ui-accent-attention) 12%, transparent)",
        borderRadius: "2px",
      },
      ".cm-todo-fixme, .cm-todo-bug": {
        color: "var(--ui-accent-danger)",
        backgroundColor: "color-mix(in srgb, var(--ui-accent-danger) 12%, transparent)",
      },
      ".cm-todo-note": {
        color: "var(--ui-accent-focus)",
        backgroundColor: "color-mix(in srgb, var(--ui-accent-focus) 12%, transparent)",
      },
    }),
  ];
}
