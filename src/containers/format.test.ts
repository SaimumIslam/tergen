import { describe, expect, it } from "vitest";
import { dockerAgo } from "./format";

describe("dockerAgo", () => {
  const now = Date.parse("2026-11-24T12:00:00Z");
  it("reads the CLI's date format", () => {
    expect(dockerAgo("2023-11-20 10:00:00.123456 +0000 UTC", now)).toBe("3 years ago");
    expect(dockerAgo("2026-11-24 10:00:00 +0200 EET", now)).toBe("4 hours ago");
    expect(dockerAgo("2026-11-24 11:59:50 +0000 UTC", now)).toBe("just now");
  });
  it("passes through anything else", () => {
    expect(dockerAgo("", now)).toBe("");
  });
});
