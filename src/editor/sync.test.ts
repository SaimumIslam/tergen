import { beforeEach, describe, expect, it, vi } from "vitest";

/** A fake project on disk behind the IPC bridge. */
const disk = new Map<string, string>();

vi.mock("../ipc", () => ({
  inTauri: false,
  call: () => Promise.reject(new Error("no backend")),
  isIpcError: (e: unknown) => typeof e === "object" && e !== null && "code" in e,
  errorMessage: (e: unknown) => String(e),
  ipc: {
    readText: async (_source: string, path: string) => {
      const content = disk.get(path);
      if (content === undefined) throw { code: "not_found", message: `${path} does not exist` };
      return {
        kind: "text",
        content,
        lineEnding: "lf",
        bom: false,
        encoding: "UTF-8",
        finalNewline: content.endsWith("\n"),
        size: content.length,
        highlight: true,
        readOnly: null,
      };
    },
    writeText: async (r: { path: string; content: string }) => {
      disk.set(r.path, r.content);
    },
  },
}));

vi.mock("../layout/Confirm", () => ({ ask: async () => "discard" }));
vi.mock("../app/state", () => ({ showToast: () => {}, setEditorVisible: () => {} }));

const tabsModule = await import("./tabs");
const {
  __testing,
  closeAllTabs,
  openFile,
  resolveConflict,
  saveTab,
  syncTab,
  tabDoc,
  tabs,
  canCompare,
} = tabsModule;

const tab = (path: string) => {
  const t = tabs().find((x) => x.path === path);
  if (!t) throw new Error(`no tab for ${path}`);
  return t;
};

async function open(path: string, content: string) {
  disk.set(path, content);
  await openFile(path, { focus: false });
  return tab(path).id;
}

describe("live file sync", () => {
  beforeEach(async () => {
    await closeAllTabs();
    disk.clear();
  });

  it("reloads a clean tab silently", async () => {
    const id = await open("a.ts", "one\ntwo\n");
    disk.set("a.ts", "one\nTWO\nthree\n");
    await syncTab(id);
    expect(tabDoc(id)).toBe("one\nTWO\nthree\n");
    expect(tab("a.ts").dirty).toBe(false);
    expect(tab("a.ts").conflict).toBe(false);
  });

  it("ignores the echo of its own save", async () => {
    const id = await open("a.ts", "x\n");
    __testing.type(id, "y");
    await saveTab(id);
    await syncTab(id);
    expect(tabDoc(id)).toBe("yx\n");
    expect(tab("a.ts").dirty).toBe(false);
    expect(tab("a.ts").conflict).toBe(false);
  });

  it("raises a conflict for a dirty tab and resolves both ways", async () => {
    const id = await open("a.ts", "base\n");
    __testing.type(id, "mine ");
    disk.set("a.ts", "agent\n");
    await syncTab(id);
    expect(tab("a.ts").conflict).toBe(true);
    expect(canCompare(id)).toBe(true);
    expect(tabDoc(id)).toBe("mine base\n");

    resolveConflict(id, "mine");
    expect(tab("a.ts").conflict).toBe(false);
    expect(tab("a.ts").dirty).toBe(true);
    expect(tabDoc(id)).toBe("mine base\n");

    disk.set("a.ts", "agent again\n");
    await syncTab(id);
    resolveConflict(id, "disk");
    expect(tabDoc(id)).toBe("agent again\n");
    expect(tab("a.ts").dirty).toBe(false);
  });

  it("clears the conflict when the agent writes what you typed", async () => {
    const id = await open("a.ts", "a\n");
    __testing.type(id, "b");
    disk.set("a.ts", "x\n");
    await syncTab(id);
    expect(tab("a.ts").conflict).toBe(true);
    disk.set("a.ts", "ba\n");
    await syncTab(id);
    expect(tab("a.ts").conflict).toBe(false);
    expect(tab("a.ts").dirty).toBe(false);
  });

  it("marks deleted files and restores them on save or reappearance", async () => {
    const id = await open("gone.ts", "keep me\n");
    disk.delete("gone.ts");
    await syncTab(id);
    expect(tab("gone.ts").deleted).toBe(true);
    expect(tabDoc(id)).toBe("keep me\n");

    disk.set("gone.ts", "recreated\n");
    await syncTab(id);
    expect(tab("gone.ts").deleted).toBe(false);
    expect(tabDoc(id)).toBe("recreated\n");

    disk.delete("gone.ts");
    await syncTab(id);
    await saveTab(id);
    expect(disk.get("gone.ts")).toBe("recreated\n");
    expect(tab("gone.ts").deleted).toBe(false);
  });
});
