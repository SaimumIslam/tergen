import { describe, expect, it } from "vitest";
import { describeExit, formatDuration, nextDefaultName } from "./format";

describe("formatDuration", () => {
  it("formats", () => {
    expect(formatDuration(8_000)).toBe("8s");
    expect(formatDuration(192_000)).toBe("3m 12s");
    expect(formatDuration(6_480_000)).toBe("1h 48m");
  });
});

describe("nextDefaultName", () => {
  it("numbers duplicates", () => {
    expect(nextDefaultName("Shell", [])).toBe("Shell");
    expect(nextDefaultName("Shell", ["Shell"])).toBe("Shell 2");
    expect(nextDefaultName("Shell", ["Shell", "Shell 2", "Dev"])).toBe("Shell 3");
    expect(nextDefaultName("Shell", ["Shell 2"])).toBe("Shell");
  });
});

describe("describeExit", () => {
  it("describes", () => {
    expect(describeExit(1, null)).toBe("exited with code 1");
    expect(describeExit(null, "SIGKILL")).toBe("was stopped by SIGKILL");
  });
});
