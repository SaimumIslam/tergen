/**
 * Marks for the scrollbar overview ruler (feature 13). Features add a source
 * with `rulerMarks.of(fn)`, so the ruler never imports them. Kept tiny: it
 * loads with whichever feature needs it first.
 */
import { type EditorState, Facet } from "@codemirror/state";

export type RulerKind =
  | "added"
  | "changed"
  | "removed"
  | "error"
  | "warning"
  | "search"
  | "conflict"
  | "cursor";

export interface RulerMark {
  /** Document offset of the line the mark sits on. */
  from: number;
  /** End offset (same as `from` for a one-line mark). */
  to: number;
  kind: RulerKind;
}

export type RulerSource = (state: EditorState) => readonly RulerMark[];

export const rulerMarks = Facet.define<RulerSource>();
