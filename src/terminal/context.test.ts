import { describe, expect, it } from "vitest";
import { pathFrom, quoteIfNeeded, reference, shellQuote, withNote } from "./context";
import { cwdFromOsc7, findLinks, notificationFromOsc } from "./links";

describe("quoting", () => {
  it("double-quotes and escapes", () => {
    expect(shellQuote("src/a b.ts")).toBe('"src/a b.ts"');
    expect(shellQuote('a"$`\\')).toBe('"a\\"\\$\\`\\\\"');
  });
  it("leaves plain paths alone when quoting is optional", () => {
    expect(quoteIfNeeded("src/api/user.ts")).toBe("src/api/user.ts");
    expect(quoteIfNeeded("my file.ts")).toBe('"my file.ts"');
  });
});

describe("pathFrom", () => {
  it("is project-relative from the root", () => {
    expect(pathFrom("src/a.ts", "/code/p", "/code/p")).toBe("src/a.ts");
    expect(pathFrom("src/a.ts", "/code/p", undefined)).toBe("src/a.ts");
  });
  it("is relative to a session inside the project", () => {
    expect(pathFrom("server/src/a.ts", "/code/p", "/code/p/server")).toBe("src/a.ts");
    expect(pathFrom("web/a.ts", "/code/p", "/code/p/server/src")).toBe("../../web/a.ts");
  });
  it("is absolute from outside the project", () => {
    expect(pathFrom("a.ts", "/code/p", "/tmp")).toBe("/code/p/a.ts");
  });
  it("handles Windows paths", () => {
    expect(pathFrom("src/a.ts", "C:\\code\\p", "c:/code/p/src")).toBe("a.ts");
  });
});

describe("references", () => {
  it("formats single lines and ranges", () => {
    expect(reference("src/a.ts", 42, 42)).toBe("src/a.ts:42");
    expect(reference("src/a.ts", 42, 58)).toBe("src/a.ts:42-58");
    expect(reference("a b.ts", 1, 2)).toBe('"a b.ts":1-2');
  });
  it("puts a note on the next line", () => {
    expect(withNote("a.ts:1", "  use 120 ")).toBe("a.ts:1\nuse 120");
    expect(withNote("a.ts:1", " ")).toBe("a.ts:1");
  });
});

describe("findLinks", () => {
  const paths = (s: string) =>
    findLinks(s)
      .filter((l) => l.kind === "path")
      .map((l) => [l.path, l.line, l.col]);

  it("finds paths with line and column", () => {
    expect(paths("edit src/routes/user.ts:20 +21 -7")).toEqual([
      ["src/routes/user.ts", 20, undefined],
    ]);
    expect(paths("--> src/main.rs:10:5")).toEqual([["src/main.rs", 10, 5]]);
    expect(paths("see ./lib/x.ts.")).toEqual([["./lib/x.ts", undefined, undefined]]);
    expect(paths("ok main.rs")).toEqual([["main.rs", undefined, undefined]]);
  });

  it("skips numbers, versions and durations", () => {
    expect(paths("14 passed · 1.21s v1.2.3 100%")).toEqual([]);
  });

  it("finds URLs and doesn't also treat them as paths", () => {
    const links = findLinks("docs at https://example.com/a/b.html). done");
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ kind: "url", text: "https://example.com/a/b.html" });
  });

  it("keeps balanced parentheses in URLs", () => {
    const [l] = findLinks("https://en.wikipedia.org/wiki/Foo_(bar)");
    expect(l?.text).toBe("https://en.wikipedia.org/wiki/Foo_(bar)");
  });
});

describe("escape sequences", () => {
  it("reads OSC 7 directories", () => {
    expect(cwdFromOsc7("file://mac.local/Users/me/my%20code")).toBe("/Users/me/my code");
    expect(cwdFromOsc7("file:///C:/code")).toBe("C:/code");
    expect(cwdFromOsc7("nonsense")).toBeNull();
  });
  it("reads OSC 9 and 777 notifications, not ConEmu progress", () => {
    expect(notificationFromOsc(9, "Claude needs your input")).toEqual({
      body: "Claude needs your input",
    });
    expect(notificationFromOsc(9, "4;1;50")).toBeNull();
    expect(notificationFromOsc(777, "notify;Codex;Tests finished")).toEqual({
      title: "Codex",
      body: "Tests finished",
    });
    expect(notificationFromOsc(777, "preexec")).toBeNull();
  });
});
