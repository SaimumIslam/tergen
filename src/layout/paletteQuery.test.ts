import { describe, expect, it } from "vitest";
import { parseFileQuery, parseLineQuery } from "./paletteQuery";

describe("palette queries", () => {
  it("parses go to line", () => {
    expect(parseLineQuery(":42")).toEqual({ line: 42 });
    expect(parseLineQuery(": 42:7")).toEqual({ line: 42, col: 7 });
    expect(parseLineQuery(":")).toBeNull();
    expect(parseLineQuery(":abc")).toBeNull();
    expect(parseLineQuery(":0")).toBeNull();
  });
  it("splits file:line", () => {
    expect(parseFileQuery("user.ts")).toEqual({ file: "user.ts" });
    expect(parseFileQuery("user.ts:20")).toEqual({ file: "user.ts", line: 20, col: undefined });
    expect(parseFileQuery("src/a.rs:3:9")).toEqual({ file: "src/a.rs", line: 3, col: 9 });
    expect(parseFileQuery(":5")).toEqual({ file: ":5" });
  });
});
