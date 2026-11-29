import { describe, expect, it, vi } from "vitest";

vi.mock("../app/commands", () => ({ keymap: () => ({}), registry: {} }));
vi.mock("../app/state", () => ({ platform: "mac", showToast: () => {} }));
vi.mock("../explorer/fileOps", () => ({}));
vi.mock("../git/FileHistory", () => ({}));
vi.mock("../git/store", () => ({}));
vi.mock("../ipc", () => ({}));
vi.mock("../layout/Menu", () => ({}));
vi.mock("./tabs", () => ({}));

const { trimIndent } = await import("./contextMenu");

describe("Copy and Trim", () => {
  it("drops the shared indentation, keeps the relative one", () => {
    expect(trimIndent("    if (a) {\n      b();\n    }\n")).toBe("if (a) {\n  b();\n}");
  });
  it("ignores blank lines when measuring", () => {
    expect(trimIndent("\t\tx\n\n\t\t\ty")).toBe("x\n\n\ty");
  });
});
