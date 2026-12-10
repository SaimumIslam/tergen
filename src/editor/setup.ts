/**
 * CodeMirror configuration. Colors come from theme CSS variables, so a theme
 * change restyles open editors without reconfiguring them.
 */
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import {
  bracketMatching,
  HighlightStyle,
  indentOnInput,
  indentUnit,
  syntaxHighlighting,
} from "@codemirror/language";
import { diff, getChunks, unifiedMergeView } from "@codemirror/merge";
import {
  highlightSelectionMatches,
  openSearchPanel,
  search,
  searchKeymap,
} from "@codemirror/search";
import { Compartment, EditorState, type Extension, type Text } from "@codemirror/state";
import {
  crosshairCursor,
  drawSelection,
  dropCursor,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import type { Indent } from "./indent";

const v = (name: string) => `var(--syntax-${name})`;

const highlightStyle = HighlightStyle.define([
  { tag: [t.keyword, t.modifier, t.controlKeyword, t.operatorKeyword], color: v("keyword") },
  { tag: [t.string, t.special(t.string), t.regexp, t.character], color: v("string") },
  { tag: [t.number, t.bool, t.null, t.atom], color: v("number") },
  {
    tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName],
    color: v("function"),
  },
  { tag: [t.typeName, t.className, t.namespace, t.tagName], color: v("type") },
  { tag: [t.propertyName, t.attributeName, t.labelName], color: v("property") },
  { tag: [t.variableName, t.self], color: v("variable") },
  { tag: [t.definition(t.variableName)], color: v("variable") },
  {
    tag: [t.comment, t.lineComment, t.blockComment, t.docComment],
    color: v("comment"),
    fontStyle: "italic",
  },
  { tag: [t.punctuation, t.bracket, t.separator], color: v("punctuation") },
  { tag: [t.operator, t.derefOperator], color: v("operator") },
  { tag: t.heading, color: v("function"), fontWeight: "600" },
  { tag: t.strong, fontWeight: "600" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.link, color: v("string"), textDecoration: "underline" },
  { tag: t.meta, color: v("comment") },
  { tag: t.invalid, color: "var(--ui-accent-danger)" },
]);

const baseTheme = EditorView.theme({
  "&": {
    height: "100%",
    color: "var(--ui-text)",
    backgroundColor: "transparent",
    fontSize: "var(--editor-font-size)",
  },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "var(--font-editor)",
    lineHeight: "var(--editor-line-height)",
  },
  ".cm-content": { caretColor: "var(--ui-text-strong)", padding: "8px 0" },
  ".cm-cursor, .cm-dropCursor": {
    borderLeftColor: "var(--ui-text-strong)",
    borderLeftWidth: "1.5px",
  },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, ::selection":
    { backgroundColor: "var(--ui-selection) !important" },
  ".cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--ui-bg-hover) 55%, transparent)" },
  ".cm-gutters": {
    backgroundColor: "transparent",
    color: "var(--diff-line-number)",
    border: "none",
    fontFamily: "var(--font-editor)",
  },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 14px 0 16px", minWidth: "48px" },
  ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--ui-text-muted)" },
  ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
    backgroundColor: "transparent",
    outline: "1px solid var(--ui-border-overlay)",
    color: "inherit",
  },
  ".cm-nonmatchingBracket": { color: "var(--ui-accent-danger)" },
  ".cm-selectionMatch": {
    backgroundColor: "color-mix(in srgb, var(--ui-accent-focus) 14%, transparent)",
  },
  ".cm-searchMatch": {
    backgroundColor: "color-mix(in srgb, var(--ui-accent-attention) 22%, transparent)",
    outline: "1px solid color-mix(in srgb, var(--ui-accent-attention) 45%, transparent)",
  },
  ".cm-searchMatch.cm-searchMatch-selected": {
    backgroundColor: "color-mix(in srgb, var(--ui-accent-attention) 45%, transparent)",
  },
  ".cm-panels": {
    backgroundColor: "var(--ui-bg-bar)",
    color: "var(--ui-text)",
    fontFamily: "var(--font-ui)",
  },
  ".cm-panels.cm-panels-top": { borderBottom: "1px solid var(--ui-border)" },
  ".cm-panel.cm-search": { padding: "6px 10px", fontSize: "12px" },
  ".cm-panel.cm-search input, .cm-panel.cm-search button, .cm-panel.cm-search label": {
    fontSize: "12px",
  },
  ".cm-textfield": {
    backgroundColor: "var(--ui-bg-window)",
    border: "1px solid var(--ui-border-strong)",
    borderRadius: "5px",
    color: "var(--ui-text-strong)",
    padding: "2px 6px",
    userSelect: "text",
  },
  ".cm-textfield:focus": { outline: "none", borderColor: "var(--ui-accent-focus)" },
  ".cm-button": {
    backgroundImage: "none",
    backgroundColor: "var(--ui-bg-panel)",
    border: "1px solid var(--ui-border-strong)",
    borderRadius: "5px",
    color: "var(--ui-text)",
  },
  ".cm-panel.cm-search [name=close]": { color: "var(--ui-text-subtle)", fontSize: "16px" },
  ".cm-specialChar": { color: "var(--ui-accent-danger)" },
  // Conflict compare (unified merge view): disk lines red, yours green.
  ".cm-changedLine": { backgroundColor: "var(--diff-added-bg)" },
  ".cm-changedText": { background: "var(--diff-added-word)" },
  ".cm-deletedChunk": { backgroundColor: "var(--diff-removed-bg)" },
  ".cm-deletedChunk .cm-deletedText": {
    background: "var(--diff-removed-word)",
  },
  ".cm-insertedLine, .cm-deletedLine": { textDecoration: "none" },
  ".cm-chunkButtons": { display: "flex", gap: "6px", padding: "2px 0 4px" },
  ".cm-merge-btn": {
    font: "11px var(--font-ui)",
    padding: "1px 8px",
    borderRadius: "4px",
    border: "1px solid var(--ui-border-strong)",
    background: "var(--ui-bg-panel)",
    color: "var(--ui-text)",
    cursor: "pointer",
  },
  ".cm-merge-btn:hover": { borderColor: "var(--ui-accent-focus)" },
  ".cm-changeGutter": { width: "3px", paddingLeft: "1px" },
  ".cm-changedLineGutter": { background: "var(--diff-added-stripe)" },
  ".cm-deletedLineGutter": { background: "var(--diff-removed-stripe)" },
});

// Re-exported so the lazily loaded engine is one chunk.
export { diff, EditorState, EditorView, getChunks, openSearchPanel };

/** Per-tab settings that can change while a file is open. */
export const compartments = {
  language: new Compartment(),
  lineNumbers: new Compartment(),
  indent: new Compartment(),
  readOnly: new Compartment(),
  /** Conflict compare: the disk version shown inline (design 4d). */
  merge: new Compartment(),
  /** Editor assists (docs/editor-plan.md), loaded per file after it opens. */
  assists: new Compartment(),
};

function mergeButton(type: "accept" | "reject", action: (e: MouseEvent) => void): HTMLElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `cm-merge-btn ${type}`;
  // Accept keeps the editor's text (yours); reject reverts the hunk to the original (disk).
  b.textContent = type === "accept" ? "Keep mine" : "Take disk";
  b.onmousedown = action;
  return b;
}

/** Inline compare against the version on disk, with per-hunk keep/take buttons. */
export function compareExtension(disk: Text | null): Extension {
  if (!disk) return [];
  return unifiedMergeView({
    original: disk,
    mergeControls: mergeButton,
    gutter: true,
    syntaxHighlightDeletions: true,
    diffConfig: { scanLimit: 5000, timeout: 500 },
  });
}

export function indentExtension(indent: Indent, tabSize: number): Extension {
  return [
    EditorState.tabSize.of(indent.tabs ? tabSize : indent.size),
    indentUnit.of(indent.tabs ? "\t" : " ".repeat(indent.size)),
  ];
}

export function readOnlyExtension(readOnly: boolean): Extension {
  return [EditorState.readOnly.of(readOnly)];
}

export function lineNumbersExtension(show: boolean): Extension {
  return show ? [lineNumbers(), highlightActiveLineGutter()] : [];
}

export interface SetupOptions {
  indent: Indent;
  tabSize: number;
  lineNumbers: boolean;
  readOnly: boolean;
  /** Off for large files (> 2 MB). */
  highlight: boolean;
  onUpdate: Extension;
}

export function editorExtensions(o: SetupOptions): Extension {
  return [
    compartments.lineNumbers.of(lineNumbersExtension(o.lineNumbers)),
    compartments.indent.of(indentExtension(o.indent, o.tabSize)),
    compartments.readOnly.of(readOnlyExtension(o.readOnly)),
    compartments.language.of([]),
    compartments.merge.of([]),
    compartments.assists.of([]),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    // ⌥click adds a cursor (design 5a); ⌥drag selects a column.
    EditorView.clickAddsSelectionRange.of((e) => e.altKey),
    rectangularSelection(),
    crosshairCursor(),
    indentOnInput(),
    o.highlight ? syntaxHighlighting(highlightStyle) : [],
    bracketMatching(),
    closeBrackets(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    search({ top: true }),
    keymap.of([
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...searchKeymap,
      ...historyKeymap,
      indentWithTab,
    ]),
    baseTheme,
    o.onUpdate,
  ];
}
