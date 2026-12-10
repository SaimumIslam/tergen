import { history, undo } from "@codemirror/commands";
import { html } from "@codemirror/lang-html";
import { javascript } from "@codemirror/lang-javascript";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState, type Extension } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { renameTag } from "./renameTag";

function make(doc: string, lang: Extension) {
  const s = EditorState.create({ doc, extensions: [lang, renameTag, history()] });
  ensureSyntaxTree(s, s.doc.length, 5000);
  return s;
}

/** Type `text` at the first `|` marker (removed), or replace [from, to). */
function type(state: EditorState, from: number, to: number, insert: string) {
  const tr = state.update({ changes: { from, to, insert }, userEvent: "input.type" });
  ensureSyntaxTree(tr.state, tr.state.doc.length, 5000);
  return tr.state;
}

describe("auto rename tag", () => {
  it("renames the closing tag when the opening one changes (HTML)", () => {
    const s = make("<div><span>x</span></div>", html());
    const t = type(s, 4, 4, "x");
    expect(t.doc.toString()).toBe("<divx><span>x</span></divx>");
  });

  it("renames the opening tag from the closing one", () => {
    const s = make("<div><span>x</span></div>", html());
    const at = s.doc.toString().indexOf("</span>") + 2;
    const t = type(s, at, at + 4, "b");
    expect(t.doc.toString()).toBe("<div><b>x</b></div>");
  });

  it("picks the right tag among nested same-name tags", () => {
    const s = make("<div><div>a</div></div>", html());
    const t = type(s, 6, 9, "p");
    expect(t.doc.toString()).toBe("<div><p>a</p></div>");
  });

  it("works in JSX and TSX, including member names", () => {
    const s = make(
      "const a = <Foo.Bar x={1}><b /></Foo.Bar>;",
      javascript({ jsx: true, typescript: true }),
    );
    const t = type(s, 18, 18, "z");
    expect(t.doc.toString()).toBe("const a = <Foo.Barz x={1}><b /></Foo.Barz>;");
  });

  it("leaves fragments, self-closing tags and generics alone", () => {
    const frag = make("const a = <></>;", javascript({ jsx: true }));
    expect(type(frag, 11, 11, "div").doc.toString()).toBe("const a = <div></>;");
    const tsx = make("const f = <T,>(x: T) => x;", javascript({ jsx: true, typescript: true }));
    expect(type(tsx, 11, 12, "U").doc.toString()).toBe("const f = <U,>(x: T) => x;");
  });

  it("stops when a space starts an attribute", () => {
    const s = make("<div></div>", html());
    expect(type(s, 4, 4, " ").doc.toString()).toBe("<div ></div>");
  });

  it("undoes both edits at once", () => {
    const s = make("<a></a>", html());
    const t = type(s, 2, 2, "b");
    expect(t.doc.toString()).toBe("<ab></ab>");
    let back = t;
    undo({
      state: t,
      dispatch: (tr) => {
        back = tr.state;
      },
    });
    expect(back.doc.toString()).toBe("<a></a>");
  });
});
