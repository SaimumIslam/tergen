/**
 * Feature 17 — color highlight: a swatch before each CSS colour (#hex, rgb(),
 * hsl()) in the visible range.
 */
import { type Extension, RangeSetBuilder } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";

const COLOR_RE =
  /(?<![\w&#-])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])|\b(?:rgba?|hsla?)\(\s*[-+.\d%a-z\s,/]{4,60}\)/gi;

/** Colours in `text`, with offsets. Function forms are checked by the browser. */
export function findColors(
  text: string,
  valid: (css: string) => boolean = isValidColor,
): { from: number; to: number; color: string }[] {
  const out: { from: number; to: number; color: string }[] = [];
  COLOR_RE.lastIndex = 0;
  for (let m = COLOR_RE.exec(text); m; m = COLOR_RE.exec(text)) {
    const color = m[0];
    if (color.startsWith("#") || valid(color))
      out.push({ from: m.index, to: m.index + color.length, color });
  }
  return out;
}

function isValidColor(css: string): boolean {
  return typeof CSS !== "undefined" && CSS.supports?.("color", css) === true;
}

class Swatch extends WidgetType {
  constructor(readonly color: string) {
    super();
  }
  eq(o: Swatch) {
    return o.color === this.color;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "cm-color-swatch";
    el.style.setProperty("--swatch", this.color);
    el.setAttribute("aria-hidden", "true");
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

function build(view: EditorView): DecorationSet {
  const b = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges) {
    const text = view.state.doc.sliceString(from, to);
    for (const c of findColors(text)) {
      b.add(
        from + c.from,
        from + c.from,
        Decoration.widget({ widget: new Swatch(c.color), side: -1 }),
      );
    }
  }
  return b.finish();
}

const plugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = build(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged) this.decorations = build(u.view);
    }
  },
  { decorations: (p) => p.decorations },
);

export const colorHighlight: Extension = [
  plugin,
  EditorView.baseTheme({
    ".cm-color-swatch": {
      display: "inline-block",
      width: "0.8em",
      height: "0.8em",
      margin: "0 3px 0 1px",
      verticalAlign: "-0.05em",
      borderRadius: "2px",
      border: "1px solid var(--ui-border-strong)",
      // Checkerboard under translucent colours.
      background:
        "linear-gradient(var(--swatch), var(--swatch)), repeating-conic-gradient(#999 0 25%, #fff 0 50%) 0 0 / 6px 6px",
    },
  }),
];
