import { describe, expect, it, vi } from "vitest";

vi.mock("../../ipc", () => ({ ipc: {}, errorMessage: String }));
vi.mock("../../app/state", () => ({ showToast: () => {} }));
vi.mock("../problems", () => ({ setProblemCount: () => {} }));

const { splitName, wordsIn, worthChecking } = await import("./spell");

describe("spell word splitting", () => {
  it("splits code names", () => {
    expect(splitName("parseHTTPResponse").map((x) => x[0])).toEqual(["parse", "HTTP", "Response"]);
    expect(splitName("snake_case_name").map((x) => x[0])).toEqual(["snake", "case", "name"]);
    expect(splitName("kebab-case").map((x) => x[0])).toEqual(["kebab", "case"]);
    expect(splitName("SCREAMING_CASE").map((x) => x[0])).toEqual(["SCREAMING", "CASE"]);
  });

  it("skips short words, digits and short all-caps", () => {
    expect(worthChecking("abc")).toBe(false);
    expect(worthChecking("HTTP")).toBe(false);
    expect(worthChecking("v8engine")).toBe(false);
    expect(worthChecking("hello")).toBe(true);
  });

  it("finds words with offsets, ignoring URLs, paths and hashes", () => {
    const text = "see https://exmaple.com/foo and src/edtor/x.ts at deadbeef12 then wrold";
    const found = wordsIn(text, 100);
    expect(found.map((f) => f.word)).toEqual(["then", "wrold"]);
    const w = found[1];
    expect(text.slice((w?.from ?? 0) - 100, (w?.to ?? 0) - 100)).toBe("wrold");
  });
});
