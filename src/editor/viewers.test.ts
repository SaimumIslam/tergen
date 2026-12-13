/** Tabs + viewers (Phase 11): image tabs, view modes, whole-document edits. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const disk = new Map<string, string>();
const readOnly = new Set<string>();
const reads: string[] = [];

vi.mock("../ipc", () => ({
  inTauri: false,
  call: () => Promise.reject(new Error("no backend")),
  isIpcError: (e: unknown) => typeof e === "object" && e !== null && "code" in e,
  errorMessage: (e: unknown) => String(e),
  ipc: {
    readText: async (_source: string, path: string) => {
      reads.push(path);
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
        readOnly: readOnly.has(path) ? "Read-only for the test." : null,
      };
    },
    fileExists: async (path: string) => disk.has(path),
    writeText: async (r: { path: string; content: string }) => {
      disk.set(r.path, r.content);
    },
  },
}));

vi.mock("../layout/Confirm", () => ({ ask: async () => "discard" }));
vi.mock("../app/state", () => ({ showToast: () => {}, setEditorVisible: () => {} }));

const {
  closeAllTabs,
  openDiff,
  openFile,
  renamePath,
  replaceText,
  restoreTabs,
  serializeTabs,
  setViewMode,
  showSource,
  syncFiles,
  syncTab,
  tabDoc,
  tabs,
  viewMode,
  activateTab,
} = await import("./tabs");

const tab = (path: string) => {
  const t = tabs().find((x) => x.path === path && !x.diff);
  if (!t) throw new Error(`no tab for ${path}`);
  return t;
};

async function open(path: string, content?: string) {
  if (content !== undefined) disk.set(path, content);
  await openFile(path, { focus: false });
  return tab(path).id;
}

describe("viewer tabs", () => {
  beforeEach(async () => {
    await closeAllTabs();
    disk.clear();
    readOnly.clear();
    reads.length = 0;
  });

  it("opens PDFs in the PDF viewer without reading them as text", async () => {
    await open("docs/spec.pdf", "%PDF");
    expect(tab("docs/spec.pdf").kind).toBe("pdf");
    expect(reads).not.toContain("docs/spec.pdf");
    expect(viewMode(tab("docs/spec.pdf"))).toBeNull();
    const rev = tab("docs/spec.pdf").rev;
    syncFiles("project", [{ path: "docs/spec.pdf", kind: "file" }], []);
    await vi.waitFor(() => expect(tab("docs/spec.pdf").rev).toBeGreaterThan(rev));
  });

  it.each(["docs/spec.pdf", "assets/logo.png"])("marks %s deleted, and back", async (path) => {
    await open(path, "bytes");
    const rev = tab(path).rev;
    disk.delete(path);
    syncFiles("project", [], [path]);
    await vi.waitFor(() => expect(tab(path).deleted).toBe(true));
    // Not re-read: the viewer keeps showing the last contents.
    expect(tab(path).rev).toBe(rev);

    disk.set(path, "new bytes");
    syncFiles("project", [{ path, kind: "file" }], []);
    await vi.waitFor(() => expect(tab(path).deleted).toBe(false));
    expect(tab(path).rev).toBeGreaterThan(rev);
  });

  it("opens images without reading them as text", async () => {
    await open("assets/logo.PNG", "bytes");
    expect(tab("assets/logo.PNG").kind).toBe("image");
    expect(reads).not.toContain("assets/logo.PNG");
    expect(viewMode(tab("assets/logo.PNG"))).toBeNull();
    const rev = tab("assets/logo.PNG").rev;
    // The watcher reports a change: the viewer is told to re-read.
    syncFiles("project", [{ path: "assets/logo.PNG", kind: "file" }], []);
    await vi.waitFor(() => expect(tab("assets/logo.PNG").rev).toBeGreaterThan(rev));
    // Even when it's gone, it isn't read as text.
    disk.delete("assets/logo.PNG");
    syncFiles("project", [], ["assets/logo.PNG"]);
    await vi.waitFor(() => expect(tab("assets/logo.PNG").deleted).toBe(true));
    expect(reads).not.toContain("assets/logo.PNG");
  });

  it("opens SVG as text with a preview", async () => {
    await open("icon.svg", "<svg/>");
    expect(tab("icon.svg").kind).toBe("text");
    expect(viewMode(tab("icon.svg"))).toBe("preview");
  });

  it("has no view mode for plain files, diffs or settings", async () => {
    await open("main.ts", "x");
    expect(viewMode(tab("main.ts"))).toBeNull();
    showSource(tab("main.ts").id); // no-op
    expect(tab("main.ts").view).toBeNull();
    const diffId = openDiff("README.md", false);
    const d = tabs().find((t) => t.id === diffId);
    expect(d && viewMode(d)).toBeNull();
  });

  it("stores only non-default modes", async () => {
    const id = await open("README.md", "# hi\n");
    expect(viewMode(tab("README.md"))).toBe("preview");
    setViewMode(id, "split");
    expect(tab("README.md").view).toBe("split");
    setViewMode(id, "preview");
    expect(tab("README.md").view).toBeNull();
  });

  it("switches to source when opened at a line, keeps split", async () => {
    const id = await open("README.md", "a\nb\nc\n");
    await openFile("README.md", { line: 2, focus: false });
    expect(viewMode(tab("README.md"))).toBe("source");
    setViewMode(id, "split");
    await openFile("README.md", { line: 3, focus: false });
    expect(viewMode(tab("README.md"))).toBe("split");
  });

  it("switches to source for a tab that wasn't loaded yet", async () => {
    disk.set("docs/a.md", "x\ny\n");
    restoreTabs({ tabs: [{ source: "project", path: "docs/a.md", pinned: false }], active: null });
    await openFile("docs/a.md", { line: 2, focus: false });
    expect(tab("docs/a.md").kind).toBe("text");
    expect(viewMode(tab("docs/a.md"))).toBe("source");
  });

  it("saves and restores view modes, ignoring junk", async () => {
    const id = await open("data.json", "{}");
    setViewMode(id, "source");
    const saved = serializeTabs();
    expect(saved.tabs[0]).toMatchObject({ path: "data.json", view: "source" });
    await closeAllTabs();
    restoreTabs({
      tabs: [
        { source: "project", path: "data.json", pinned: false, view: "source" },
        { source: "project", path: "b.md", pinned: false, view: 42 as unknown as string },
        { source: "project", path: "c.md", pinned: false },
      ],
      active: null,
    });
    expect(tab("data.json").view).toBe("source");
    expect(tab("b.md").view).toBeNull();
    expect(tab("c.md").view).toBeNull();
  });

  it("forgets the mode when a rename makes the file plain", async () => {
    const id = await open("notes.md", "x");
    setViewMode(id, "source");
    renamePath("notes.md", "notes.txt");
    expect(viewMode(tab("notes.txt"))).toBeNull();
    renamePath("notes.txt", "notes.markdown");
    expect(viewMode(tab("notes.markdown"))).toBe("source");
  });

  it("replaceText is one dirtying edit that bumps rev", async () => {
    const id = await open("a.json", '{"b":1,"a":2}\n');
    const rev = tab("a.json").rev;
    expect(replaceText(id, '{\n  "a": 2,\n  "b": 1\n}\n')).toBe(true);
    expect(tabDoc(id)).toBe('{\n  "a": 2,\n  "b": 1\n}\n');
    expect(tab("a.json").dirty).toBe(true);
    expect(tab("a.json").rev).toBeGreaterThan(rev);
    // Back to the saved text: clean again.
    replaceText(id, '{"b":1,"a":2}\n');
    expect(tab("a.json").dirty).toBe(false);
  });

  it("replaceText with the same text changes nothing", async () => {
    const id = await open("a.json", "{}\n");
    const rev = tab("a.json").rev;
    expect(replaceText(id, "{}\n")).toBe(true);
    expect(tab("a.json").rev).toBe(rev);
    expect(tab("a.json").dirty).toBe(false);
  });

  it("replaceText refuses read-only, missing and non-text tabs", async () => {
    readOnly.add("ro.json");
    const ro = await open("ro.json", "{}");
    expect(replaceText(ro, "[]")).toBe(false);
    expect(tabDoc(ro)).toBe("{}");
    const img = await open("x.png");
    expect(replaceText(img, "x")).toBe(false);
    expect(replaceText("nope", "x")).toBe(false);
  });

  it("bumps rev when the agent rewrites a background tab", async () => {
    const a = await open("a.md", "one\n");
    await open("b.ts", "x"); // a.md goes to the background
    const rev = tab("a.md").rev;
    disk.set("a.md", "two\n");
    await syncTab(a);
    expect(tabDoc(a)).toBe("two\n");
    expect(tab("a.md").rev).toBeGreaterThan(rev);
    await activateTab(a, false);
  });
});
