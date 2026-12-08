/** Features 12, 14, 15, 17, 18 (docs/editor-plan.md, part 2). */
import { javascript } from "@codemirror/lang-javascript";
import { python } from "@codemirror/lang-python";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState, type Extension, Text } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { applyIndent, type EditorConfigProps, saveFixes } from "../editorconfig";
import { findColors } from "./colorHighlight";
import { indentSpans } from "./indentRainbow";
import {
  acceptAll,
  conflictsOf,
  mergeConflict,
  parseConflicts,
  resolveChange,
} from "./mergeConflict";
import { stickyLines } from "./stickyScroll";

const doc = (s: string) => Text.of(s.split("\n"));

describe("merge conflicts", () => {
  const text = [
    "top",
    "<<<<<<< HEAD",
    "mine",
    "=======",
    "theirs",
    "theirs 2",
    ">>>>>>> branch",
    "bottom",
  ].join("\n");

  it("parses blocks, including diff3 and skipping broken ones", () => {
    expect(parseConflicts(doc(text))).toEqual([{ start: 2, base: null, sep: 4, end: 7 }]);
    const diff3 = "<<<<<<< a\nx\n||||||| base\no\n=======\ny\n>>>>>>> b";
    expect(parseConflicts(doc(diff3))).toEqual([{ start: 1, base: 3, sep: 5, end: 7 }]);
    expect(parseConflicts(doc("<<<<<<< a\nx\n=======\ny"))).toEqual([]);
    expect(parseConflicts(doc("======= alone\n>>>>>>> x"))).toEqual([]);
  });

  it("resolves current, incoming and both", () => {
    const d = doc(text);
    const [c] = parseConflicts(d);
    if (!c) throw new Error("no conflict");
    const apply = (choice: "current" | "incoming" | "both") => {
      const ch = resolveChange(d, c, choice);
      const s = d.toString();
      return s.slice(0, ch.from) + ch.insert + s.slice(ch.to);
    };
    expect(apply("current")).toBe("top\nmine\nbottom");
    expect(apply("incoming")).toBe("top\ntheirs\ntheirs 2\nbottom");
    expect(apply("both")).toBe("top\nmine\ntheirs\ntheirs 2\nbottom");
  });

  it("drops a block at the end of the file cleanly", () => {
    const d = doc("a\n<<<<<<< x\n=======\nb\n>>>>>>> y");
    const [c] = parseConflicts(d);
    if (!c) throw new Error("no conflict");
    const ch = resolveChange(d, c, "current");
    const s = d.toString();
    expect(s.slice(0, ch.from) + ch.insert + s.slice(ch.to)).toBe("a");
  });

  it("accepts all conflicts in one transaction", () => {
    const two = `${text}\n<<<<<<< HEAD\nm2\n=======\nt2\n>>>>>>> b`;
    const state = EditorState.create({ doc: two, extensions: [mergeConflict] });
    expect(conflictsOf(state)).toHaveLength(2);
    let next = state;
    const view = {
      get state() {
        return next;
      },
      dispatch: (spec: Parameters<EditorState["update"]>[0]) => {
        next = next.update(spec).state;
      },
    };
    expect(acceptAll(view as never, "incoming")).toBe(2);
    expect(next.doc.toString()).toBe("top\ntheirs\ntheirs 2\nbottom\nt2");
  });
});

describe("color highlight", () => {
  const valid = () => true;
  it("finds hex and function colours", () => {
    const found = findColors(
      "a { color: #fff; b: #a1b2c3d4; c: rgb(1, 2, 3); d: hsl(1 2% 3%) }",
      valid,
    );
    expect(found.map((c) => c.color)).toEqual([
      "#fff",
      "#a1b2c3d4",
      "rgb(1, 2, 3)",
      "hsl(1 2% 3%)",
    ]);
  });

  it("skips ids, entities and odd lengths", () => {
    expect(findColors("#define x; &#123; #abcde; a#fff; #ffff-x", valid)).toEqual([]);
  });

  it("keeps function forms only when valid", () => {
    expect(findColors("rgb(nope nope)", () => false)).toEqual([]);
  });
});

describe("indent rainbow", () => {
  it("marks one span per level", () => {
    expect(indentSpans("    x", 2)).toEqual([
      { from: 0, to: 2, level: 0 },
      { from: 2, to: 4, level: 1 },
    ]);
    expect(indentSpans("\t\tx", 4)).toEqual([
      { from: 0, to: 1, level: 0 },
      { from: 1, to: 2, level: 1 },
    ]);
  });

  it("flags uneven indentation but not comment continuations", () => {
    expect(indentSpans("   x", 2)).toEqual([
      { from: 0, to: 2, level: 0 },
      { from: 2, to: 3, error: true },
    ]);
    expect(indentSpans("   * doc", 2)).toEqual([{ from: 0, to: 2, level: 0 }]);
  });

  it("ignores blank and whitespace-only lines", () => {
    expect(indentSpans("", 2)).toEqual([]);
    expect(indentSpans("    ", 2)).toEqual([]);
  });
});

describe("sticky scroll", () => {
  const make = (text: string, lang: Extension) => {
    const s = EditorState.create({ doc: text, extensions: [lang] });
    ensureSyntaxTree(s, s.doc.length, 5000);
    return s;
  };

  it("pins enclosing class and method headers", () => {
    const src = [
      "class A {", // 1
      "  run() {", // 2
      "    one();", // 3
      "    two();", // 4
      "    three();", // 5
      "    four();", // 6
      "  }", // 7
      "}", // 8
    ].join("\n");
    const s = make(src, javascript());
    expect(stickyLines(s, 1)).toEqual([]);
    // Line 3 at the top: the header lines cover lines 3 and 4, so lines 5+ show.
    expect(stickyLines(s, 3)).toEqual([1, 2]);
    // Near the end the method no longer covers the line under the pinned ones.
    expect(stickyLines(s, 6)).toEqual([1]);
  });

  it("works for Python", () => {
    const src = [
      "class A:",
      "    def f(self):",
      "        a = 1",
      "        b = 2",
      "        c = 3",
      "        d = 4",
    ].join("\n");
    expect(stickyLines(make(src, python()), 3)).toEqual([1, 2]);
  });
});

describe("editorconfig", () => {
  const ec = (p: Partial<EditorConfigProps>): EditorConfigProps => ({
    indentStyle: null,
    indentSize: null,
    tabWidth: null,
    endOfLine: null,
    insertFinalNewline: null,
    trimTrailingWhitespace: null,
    ...p,
  });

  it("overrides detected indentation", () => {
    const detected = { tabs: false, size: 2 };
    expect(applyIndent(null, detected, 4)).toEqual({ indent: detected, tabSize: 4 });
    expect(applyIndent(ec({ indentStyle: "tab", tabWidth: 8 }), detected, 4)).toEqual({
      indent: { tabs: true, size: 2 },
      tabSize: 8,
    });
    expect(applyIndent(ec({ indentStyle: "space", indentSize: 4 }), detected, 2).indent).toEqual({
      tabs: false,
      size: 4,
    });
  });

  it("trims trailing spaces and adds a final newline", () => {
    const text = "a  \nb\t\nc";
    const changes = saveFixes(text, ec({ trimTrailingWhitespace: true, insertFinalNewline: true }));
    let out = text;
    for (const c of [...changes].reverse()) out = out.slice(0, c.from) + c.insert + out.slice(c.to);
    expect(out).toBe("a\nb\nc\n");
    expect(saveFixes("x\n", ec({ insertFinalNewline: true }))).toEqual([]);
    expect(saveFixes("", ec({ insertFinalNewline: true }))).toEqual([]);
  });
});
