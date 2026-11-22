import { describe, expect, it } from "vitest";
import { fuzzyScore } from "./fuzzy";

describe("fuzzyScore", () => {
  it("matches subsequences", () => {
    expect(fuzzyScore("tt", "View: Toggle Terminal")).not.toBeNull();
    expect(fuzzyScore("xyz", "View: Toggle Terminal")).toBeNull();
  });
  it("prefers word starts and runs", () => {
    const a = fuzzyScore("term", "View: Toggle Terminal") ?? 0;
    const b = fuzzyScore("term", "Preferences: Open Settings (JSON)") ?? -1;
    expect(a).toBeGreaterThan(b);
  });
  it("empty query matches everything", () => {
    expect(fuzzyScore("", "anything")).toBe(0);
  });
});
