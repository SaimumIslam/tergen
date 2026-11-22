import { describe, expect, it } from "vitest";
import { detectIndent } from "./indent";

const fallback = { tabs: false, size: 2 };

describe("detectIndent", () => {
  it("falls back for flat files", () => {
    expect(detectIndent("a\nb\n", fallback)).toEqual(fallback);
  });
  it("detects tabs", () => {
    expect(detectIndent("fn a() {\n\tx;\n\tif y {\n\t\tz;\n\t}\n}\n", fallback)).toEqual({
      tabs: true,
      size: 2,
    });
  });
  it("detects four spaces", () => {
    const src = "def a():\n    x = 1\n    if x:\n        y()\n    return x\n";
    expect(detectIndent(src, fallback)).toEqual({ tabs: false, size: 4 });
  });
  it("ignores block comment stars", () => {
    const src = "/**\n * doc\n */\nfunction a() {\n  b();\n  if (c) {\n    d();\n  }\n}\n";
    expect(detectIndent(src, { tabs: false, size: 4 })).toEqual({ tabs: false, size: 2 });
  });
});
