import { describe, expect, it } from "vitest";
import { contextPercent, formatAgo, formatCost, formatTokens, shortModel } from "./format";

describe("agent formatting", () => {
  it("formats tokens", () => {
    expect(formatTokens(950)).toBe("950");
    expect(formatTokens(1840)).toBe("1.8k");
    expect(formatTokens(182_400)).toBe("182k");
    expect(formatTokens(1_250_000)).toBe("1.25M");
    expect(formatTokens(1_000_000)).toBe("1M");
  });
  it("formats cost", () => {
    expect(formatCost(0)).toBe("$0.00");
    expect(formatCost(0.004)).toBe("<$0.01");
    expect(formatCost(12.3)).toBe("$12.30");
  });
  it("computes context percent", () => {
    expect(contextPercent(50_000, 200_000)).toBe(25);
    expect(contextPercent(300_000, 200_000)).toBe(100);
    expect(contextPercent(null, 200_000)).toBe(null);
    expect(contextPercent(10, null)).toBe(null);
  });
  it("shortens model ids", () => {
    expect(shortModel("claude-opus-5-5")).toBe("opus 5.5");
    expect(shortModel("claude-sonnet-4-5-20250929")).toBe("sonnet 4.5");
    expect(shortModel("claude-opus-5")).toBe("opus 5");
    expect(shortModel("gpt-5-codex")).toBe("gpt-5-codex");
  });
  it("formats ages", () => {
    expect(formatAgo(1000, 30_000)).toBe("just now");
    expect(formatAgo(0, 5 * 60_000)).toBe("5m ago");
    expect(formatAgo(0, 3 * 3600_000)).toBe("3h ago");
  });
});
