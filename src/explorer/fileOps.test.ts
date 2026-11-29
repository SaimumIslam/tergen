import { describe, expect, it, vi } from "vitest";

const open = vi.hoisted(() => ({ root: "/a" }));
vi.mock("../app/state", () => ({}));
vi.mock("../editor/tabs", () => ({}));
vi.mock("../ipc", () => ({}));
vi.mock("../project/store", () => ({ project: () => ({ root: open.root }) }));
vi.mock("../terminal/sessions", () => ({}));
vi.mock("./tree", () => ({}));

const { clipboard, cutEntry, ignorePattern } = await import("./fileOps");

describe("ignorePattern", () => {
  it("escapes glob characters", () => {
    expect(ignorePattern("app/[id]", true)).toBe("/app/\\[id\\]/");
    expect(ignorePattern("a*b?.txt", false)).toBe("/a\\*b\\?.txt");
    expect(ignorePattern("end ", false)).toBe("/end\\ ");
  });
});

describe("file clipboard", () => {
  it("is not offered to another project", () => {
    cutEntry("config.json");
    expect(clipboard()?.path).toBe("config.json");
    open.root = "/b";
    expect(clipboard()).toBeNull();
  });
});
