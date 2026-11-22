import { describe, expect, it } from "vitest";
import { detectPlatform, eventToChord, formatChord, normalizeChord } from "./keys";

const ev = (
  code: string,
  mods: Partial<Record<"meta" | "ctrl" | "alt" | "shift", boolean>> = {},
  key = "",
) => ({
  code,
  key,
  metaKey: !!mods.meta,
  ctrlKey: !!mods.ctrl,
  altKey: !!mods.alt,
  shiftKey: !!mods.shift,
});

describe("normalizeChord", () => {
  it("orders modifiers and lowercases", () => {
    expect(normalizeChord("Shift+Cmd+P")).toBe("cmd+shift+p");
    expect(normalizeChord("ctrl+shift+alt+T")).toBe("ctrl+alt+shift+t");
  });
  it("accepts aliases", () => {
    expect(normalizeChord("Command+Option+Return")).toBe("cmd+alt+enter");
    expect(normalizeChord("meta+esc")).toBe("cmd+escape");
  });
  it("allows + as a key", () => {
    expect(normalizeChord("ctrl++")).toBe("ctrl++");
  });
  it("rejects garbage", () => {
    expect(normalizeChord("ctrl+foo+p")).toBeNull();
    expect(normalizeChord("")).toBeNull();
  });
});

describe("eventToChord", () => {
  it("uses code, so shift does not change the key", () => {
    expect(eventToChord(ev("BracketRight", { meta: true, shift: true }, "}"))).toBe("cmd+shift+]");
    expect(eventToChord(ev("Digit1", { meta: true }, "1"))).toBe("cmd+1");
    expect(eventToChord(ev("KeyS", { shift: true }, "S"))).toBe("shift+s");
  });
  it("ignores bare modifiers", () => {
    expect(eventToChord(ev("ShiftLeft", { shift: true }))).toBeNull();
    expect(eventToChord(ev("MetaLeft", { meta: true }))).toBeNull();
  });
  it("maps named keys", () => {
    expect(eventToChord(ev("Enter", { ctrl: true }))).toBe("ctrl+enter");
    expect(eventToChord(ev("F2"))).toBe("f2");
    expect(eventToChord(ev("Comma", { ctrl: true }))).toBe("ctrl+,");
  });
});

describe("formatChord", () => {
  it("uses symbols on mac", () => {
    expect(formatChord("cmd+shift+p", "mac")).toBe("⇧⌘P");
    expect(formatChord("cmd+enter", "mac")).toBe("⌘↵");
  });
  it("uses words elsewhere", () => {
    expect(formatChord("ctrl+shift+p", "linux")).toBe("Ctrl+Shift+P");
    expect(formatChord("f2", "windows")).toBe("F2");
  });
});

describe("detectPlatform", () => {
  it("detects", () => {
    expect(detectPlatform({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X)" })).toBe("mac");
    expect(detectPlatform({ userAgent: "Mozilla/5.0 (Windows NT 10.0)" })).toBe("windows");
    expect(detectPlatform({ userAgent: "Mozilla/5.0 (X11; Linux x86_64)" })).toBe("linux");
  });
});
