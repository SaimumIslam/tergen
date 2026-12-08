import { describe, expect, it } from "vitest";
import { lineDiff } from "./lineDiff";

describe("lineDiff", () => {
  it("is empty for equal texts", () => {
    expect(lineDiff("a\nb", "a\nb")).toEqual({ rows: [], added: 0, removed: 0 });
  });

  it("shows a changed line with context", () => {
    const before = ["1", "2", "3", "4", "5", "6", "7", "8"].join("\n");
    const after = ["1", "2", "3", "4x", "5", "6", "7", "8"].join("\n");
    const d = lineDiff(before, after);
    expect(d.added).toBe(1);
    expect(d.removed).toBe(1);
    expect(d.rows.map((r) => `${r.kind[0]}${r.text}`)).toEqual([
      "h@@ -1 +1 @@",
      "c1",
      "c2",
      "c3",
      "d4",
      "a4x",
      "c5",
      "c6",
      "c7",
    ]);
  });

  it("counts pure additions and removals", () => {
    expect(lineDiff("a\nb", "a\nb\nc").added).toBe(1);
    const d = lineDiff("a\nb\nc", "a\nc");
    expect(d.removed).toBe(1);
    expect(d.rows.filter((r) => r.kind === "del").map((r) => r.text)).toEqual(["b"]);
  });

  it("splits far-apart changes into hunks", () => {
    const before = Array.from({ length: 40 }, (_, i) => `l${i}`);
    const after = [...before];
    after[2] = "x";
    after[35] = "y";
    const d = lineDiff(before.join("\n"), after.join("\n"));
    expect(d.rows.filter((r) => r.kind === "hunk")).toHaveLength(2);
  });
});
