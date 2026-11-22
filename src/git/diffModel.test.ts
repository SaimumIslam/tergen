import { describe, expect, it } from "vitest";
import type { DiffHunk } from "../ipc";
import { hunkRange, hunkRows, hunkTargetLine, isGenerated, splitRows } from "./diffModel";

const hunk = (lines: string[], oldStart = 40, newStart = 40): DiffHunk => ({
  id: "h",
  oldStart,
  oldLines: lines.filter((l) => l[0] !== "+" && l[0] !== "\\").length,
  newStart,
  newLines: lines.filter((l) => l[0] !== "-" && l[0] !== "\\").length,
  section: "",
  lines,
});

describe("hunkRows", () => {
  it("numbers lines on both sides", () => {
    const rows = hunkRows(hunk([" a", "-b", "+c", "+d", " e"]));
    expect(rows.map((r) => [r.kind, r.old, r.new])).toEqual([
      ["ctx", 40, 40],
      ["del", 41, undefined],
      ["add", undefined, 41],
      ["add", undefined, 42],
      ["ctx", 42, 43],
    ]);
  });

  it("marks the no-newline line instead of adding a row", () => {
    const rows = hunkRows(hunk(["-old", "\\ No newline at end of file", "+new"]));
    expect(rows).toHaveLength(2);
    expect(rows[0]?.noEol).toBe(true);
    expect(rows[1]?.noEol).toBeUndefined();
  });

  it("highlights only the changed words", () => {
    const rows = hunkRows(
      hunk(["-  windowMs: 60_000,", "-  max: 100,", "+  windowMs: 15 * 60_000,", "+  max: 30,"]),
    );
    const add = rows[2];
    expect(rows[0]?.words).toBeUndefined(); // nothing removed from that line
    expect(rows[1]?.words?.length).toBeGreaterThan(0);
    const changed = (r: typeof add) =>
      (r?.words ?? []).map(([a, b]) => r?.text.slice(a, b)).join("|");
    expect(changed(add)).toContain("15 *");
    expect(changed(add)).not.toContain("windowMs");
    expect(changed(rows[3])).toContain("30");
  });

  it("drops word marks on lines that changed entirely", () => {
    const rows = hunkRows(hunk(["-abc", "+xyz"]));
    expect(rows[0]?.words).toBeUndefined();
    expect(rows[1]?.words).toBeUndefined();
  });
});

describe("splitRows", () => {
  it("pairs removed with added lines and keeps context on both sides", () => {
    const rows = hunkRows(hunk([" a", "-b", "-c", "+d", " e"]));
    const split = splitRows(rows);
    expect(split.map((s) => [s.left?.text, s.right?.text])).toEqual([
      ["a", "a"],
      ["b", "d"],
      ["c", undefined],
      ["e", "e"],
    ]);
  });
});

describe("hunk helpers", () => {
  it("labels the new-side range", () => {
    expect(hunkRange(hunk([" a", "+b", " c"], 20, 20))).toBe("Lines 20–22");
    expect(hunkRange(hunk(["+b"], 0, 1))).toBe("Line 1");
  });

  it("targets the first changed line", () => {
    expect(hunkTargetLine(hunk([" a", " b", "+c"], 10, 10))).toBe(12);
    expect(hunkTargetLine(hunk([" a", "-b", " c"], 10, 10))).toBe(11);
  });

  it("knows generated files", () => {
    expect(isGenerated("web/package-lock.json")).toBe(true);
    expect(isGenerated("Cargo.lock")).toBe(true);
    expect(isGenerated("src/lock.ts")).toBe(false);
  });
});
