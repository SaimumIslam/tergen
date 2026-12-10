import { describe, expect, it, vi } from "vitest";

vi.mock("../../ipc", () => ({ ipc: {}, EVENTS: {}, listen: async () => () => {} }));

const { folderFor, importLabel, normalize } = await import("./completion");

describe("path completion", () => {
  it("resolves relative to the file's folder", () => {
    expect(folderFor("src/editor/a.ts", "./")).toEqual({ dir: "src/editor", partial: "" });
    expect(folderFor("src/editor/a.ts", "../git/st")).toEqual({ dir: "src/git", partial: "st" });
    expect(folderFor("a.ts", "./lib/x")).toEqual({ dir: "lib", partial: "x" });
  });

  it("treats / as the project root", () => {
    expect(folderFor("src/a.html", "/img/")).toEqual({ dir: "img", partial: "" });
  });

  it("refuses bare names, home, URLs and paths out of the project", () => {
    expect(folderFor("a.ts", "react")).toBeNull();
    expect(folderFor("a.ts", "~/x")).toBeNull();
    expect(folderFor("a.ts", "//cdn.com/x")).toBeNull();
    expect(folderFor("a.ts", "../x")).toBeNull();
  });

  it("normalises dot segments", () => {
    expect(normalize("a/./b/../c")).toBe("a/c");
    expect(normalize("../a")).toBeNull();
  });

  it("drops script extensions in imports", () => {
    expect(importLabel("store.ts")).toBe("store");
    expect(importLabel("App.tsx")).toBe("App");
    expect(importLabel("styles.css")).toBe("styles.css");
  });
});
