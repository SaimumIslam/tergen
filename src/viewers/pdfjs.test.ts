/** PDF setup against real files: old WebViews, scans, CJK text, centring. */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { describe, expect, it, vi } from "vitest";

const pkg = `${dirname(createRequire(import.meta.url).resolve("pdfjs-dist/package.json"))}/`;
const fixture = (name: string) =>
  new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));

async function load() {
  const { GlobalWorkerOptions } = await import("pdfjs-dist/legacy/build/pdf.mjs");
  // Node has no Worker: pdf.js imports this file and runs it on the same thread.
  GlobalWorkerOptions.workerSrc = `${pkg}legacy/build/pdf.worker.min.mjs`;
  return import("./pdfjs");
}

describe("PDF viewer setup", () => {
  // First, so pdf.js and its polyfills load while the APIs are missing.
  it("works in a WebView without the newest JS APIs", async () => {
    const missing: [object, string][] = [
      [Map.prototype, "getOrInsertComputed"],
      [WeakMap.prototype, "getOrInsertComputed"],
      [Math, "sumPrecise"],
      [Promise, "withResolvers"],
      [Promise, "try"],
      [AbortSignal, "any"],
      [Uint8Array.prototype, "toHex"],
    ];
    const saved = missing.map(([o, k]) => Object.getOwnPropertyDescriptor(o, k));
    for (const [o, k] of missing) Reflect.deleteProperty(o, k);
    vi.resetModules();
    try {
      const { openPdf } = await load();
      const task = openPdf(fixture("jpeg2000.pdf"), pkg);
      const page = await (await task.promise).getPage(1);
      expect((await page.getOperatorList()).fnArray.length).toBeGreaterThan(0);
      await task.destroy();
    } finally {
      missing.forEach(([o, k], i) => {
        const d = saved[i];
        if (d) Object.defineProperty(o, k, d);
      });
    }
  });

  it("decodes JPEG 2000 scans without WebAssembly", async () => {
    const wasm = vi.spyOn(WebAssembly, "instantiate");
    const { openPdf } = await load();
    const task = openPdf(fixture("jpeg2000.pdf"), pkg);
    const page = await (await task.promise).getPage(1);
    const ops = await page.getOperatorList();
    const id = ops.argsArray.flat().find((a) => typeof a === "string" && a.startsWith("img_"));
    expect(id).toBeDefined();
    const image = await new Promise<{ width: number; data?: Uint8Array } | null>((done) =>
      page.objs.get(id, done),
    );
    expect(image?.width).toBe(200);
    // The fixture is one flat red.
    expect(image?.data?.[0]).toBeGreaterThan(180);
    expect(image?.data?.[1]).toBeLessThan(60);
    expect(wasm).not.toHaveBeenCalled();
    wasm.mockRestore();
    await task.destroy();
  });

  it("reads CJK text whose font isn't embedded", async () => {
    const { openPdf } = await load();
    const task = openPdf(fixture("cjk-not-embedded.pdf"), pkg);
    const text = await (await (await task.promise).getPage(1)).getTextContent();
    expect(text.items.map((i) => ("str" in i ? i.str : "")).join("")).toBe("日本語");
    await task.destroy();
  });

  it("doesn't centre pages with align-items (hides a zoomed page's left edge)", () => {
    const css = readFileSync(new URL("../styles/app.css", import.meta.url), "utf8");
    const rule = (sel: string) => css.split(`\n${sel} {`)[1]?.split("}")[0] ?? "";
    expect(rule(".pdf-stage")).not.toMatch(/align-items/);
    expect(rule(".pdf-page-slot")).toMatch(/margin-inline: auto/);
  });
});
