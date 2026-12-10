import { javascript } from "@codemirror/lang-javascript";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../ipc", () => ({ ipc: {} }));
vi.mock("../tabs", () => ({ onSaved: () => () => {} }));

const { costHint, findImports, parseImport } = await import("./importCost");

describe("import cost parsing", () => {
  it("reads import forms", () => {
    expect(parseImport('import React from "react"')).toEqual({
      specifier: "react",
      kind: "default",
      names: [],
    });
    expect(parseImport("import { a, b as c } from 'lib'")).toEqual({
      specifier: "lib",
      kind: "named",
      names: ["a", "b"],
    });
    expect(parseImport('import D, { x } from "lib"')).toEqual({
      specifier: "lib",
      kind: "named",
      names: ["default", "x"],
    });
    expect(parseImport('import * as z from "zod"')).toEqual({
      specifier: "zod",
      kind: "namespace",
      names: [],
    });
    expect(parseImport('import "./styles.css"')).toBeNull();
    expect(parseImport('import "polyfill"')).toEqual({
      specifier: "polyfill",
      kind: "sideEffect",
      names: [],
    });
    expect(parseImport('import type { T } from "lib"')).toBeNull();
    expect(parseImport('import { type T, v } from "lib"')).toEqual({
      specifier: "lib",
      kind: "named",
      names: ["v"],
    });
    expect(parseImport('import x from "./local"')).toBeNull();
    expect(parseImport('import fs from "node:fs"')).toBeNull();
  });

  it("finds imports in a file", () => {
    const doc =
      'import a from "a";\nimport { b } from "./b";\nconst c = require("c");\nawait import("d");\n';
    const s = EditorState.create({ doc, extensions: javascript({ typescript: true }) });
    ensureSyntaxTree(s, s.doc.length, 5000);
    expect(findImports(s).map((i) => i.specifier)).toEqual(["a", "c", "d"]);
  });

  it("colours by gzip size", () => {
    const h = (gzip: number) =>
      costHint({ specifier: "x", size: { size: gzip * 3, gzip }, error: null }, 0, [10, 50]);
    expect(h(2048)?.tone).toBe("small");
    expect(h(20 * 1024)?.tone).toBe("medium");
    expect(h(80 * 1024)?.tone).toBe("large");
    expect(h(4200)?.text).toBe("12.3k (gzip 4.1k)");
  });
});
