import { describe, expect, it, vi } from "vitest";

const disk = new Map<string, string>([
  ["a.ts", "a\n"],
  ["b.ts", "b\n"],
  ["c.ts", "c\n"],
]);

vi.mock("../ipc", () => ({
  inTauri: false,
  call: () => Promise.reject(new Error("no backend")),
  isIpcError: () => false,
  errorMessage: (e: unknown) => String(e),
  ipc: {
    readText: async (_s: string, path: string) => ({
      kind: "text",
      content: disk.get(path) ?? "",
      lineEnding: "lf",
      bom: false,
      encoding: "UTF-8",
      finalNewline: true,
      size: 2,
      highlight: true,
      readOnly: null,
    }),
  },
}));
vi.mock("../layout/Confirm", () => ({ ask: async () => "discard" }));
vi.mock("../app/state", () => ({ showToast: () => {}, setEditorVisible: () => {} }));

const { openFile, navigate, canGoBack, canGoForward, activeTab } = await import("./tabs");

describe("back / forward", () => {
  it("walks the tab history both ways", async () => {
    await openFile("a.ts", { focus: false });
    await openFile("b.ts", { focus: false });
    await openFile("c.ts", { focus: false });
    expect(canGoBack()).toBe(true);
    await navigate(-1);
    expect(activeTab()?.path).toBe("b.ts");
    await navigate(-1);
    expect(activeTab()?.path).toBe("a.ts");
    expect(canGoBack()).toBe(false);
    expect(canGoForward()).toBe(true);
    await navigate(1);
    expect(activeTab()?.path).toBe("b.ts");
    await navigate(1);
    expect(activeTab()?.path).toBe("c.ts");
    expect(canGoForward()).toBe(false);
  });
});
