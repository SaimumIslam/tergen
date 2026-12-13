/**
 * PDF viewer (its own tab kind). pdf.js parses in a worker and draws each page
 * to a canvas only while it is near the screen; a text layer on top keeps text
 * selectable. Re-reads the file when it changes on disk.
 */
import { createEffect, createSignal, For, on, onCleanup, onMount, Show } from "solid-js";
import { platform, showToast } from "../app/state";
import { formatBytes, revealLabel } from "../editor/format";
import type { Tab } from "../editor/tabs";
import { errorMessage, ipc } from "../ipc";
import { sendPath } from "../terminal/send";
import { latestLoad } from "./latest";
import {
  openPdf,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type RenderTask,
  TextLayer,
} from "./pdfjs";

/** Size of a page at 100% in CSS pixels. */
interface PageSize {
  w: number;
  h: number;
}

const GAP = 16;
const PAD = 24;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 8;

/** A parsed file, ready to show. */
interface Loaded {
  task: PDFDocumentLoadingTask;
  pdf: PDFDocumentProxy;
  sizes: PageSize[];
  bytes: number;
}

async function read(path: string): Promise<Loaded> {
  const data = await ipc.readBytes(path);
  const bytes = data.byteLength; // before the worker takes the buffer
  const task = openPdf(data);
  try {
    const pdf = await task.promise;
    const sizes: PageSize[] = [];
    for (let i = 1; i <= pdf.numPages; i++) {
      const vp = (await pdf.getPage(i)).getViewport({ scale: 1 });
      sizes.push({ w: vp.width, h: vp.height });
    }
    return { task, pdf, sizes, bytes };
  } catch (e) {
    void task.destroy();
    throw e;
  }
}

/** One drawn page: its canvas, text layer and in-flight render. */
interface Drawn {
  zoom: number;
  task: RenderTask | null;
  text: TextLayer | null;
}

export function PdfView(props: { tab: Tab }) {
  let box!: HTMLDivElement;
  const [doc, setDoc] = createSignal<PDFDocumentProxy | null>(null);
  const [sizes, setSizes] = createSignal<PageSize[]>([]);
  const [error, setError] = createSignal<string | null>(null);
  const [bytes, setBytes] = createSignal<number | null>(null);
  /** null = fit the widest page to the pane. */
  const [zoom, setZoom] = createSignal<number | null>(null);
  const [boxW, setBoxW] = createSignal(800);
  const [current, setCurrent] = createSignal(1);

  const maxW = () => sizes().reduce((m, s) => Math.max(m, s.w), 0);
  const fitZoom = () => (maxW() ? Math.max(MIN_ZOOM, (boxW() - PAD * 2) / maxW()) : 1);
  const z = () => zoom() ?? fitZoom();
  const set = (v: number | null) =>
    setZoom(v === null ? null : Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, v)));

  // ---------- loading ----------

  let loaded: PDFDocumentLoadingTask | null = null;
  const close = () => {
    void loaded?.destroy();
    loaded = null;
  };
  // A file rewritten quickly starts overlapping loads: only the last one shows.
  const loads = latestLoad<Loaded>((l) => void l.task.destroy());
  onCleanup(() => {
    loads.cancel();
    close();
  });

  createEffect(
    on(
      () => [props.tab.path, props.tab.rev] as const,
      ([path]) => {
        void (async () => {
          try {
            const next = await loads.run(() => read(path));
            if (!next) return;
            resetDrawn();
            close();
            loaded = next.task;
            setError(null);
            setBytes(next.bytes);
            setDoc(next.pdf);
            setSizes(next.sizes);
          } catch (e) {
            const name = (e as { name?: string } | null)?.name;
            setError(
              name === "PasswordException"
                ? "This PDF is password-protected."
                : name === "InvalidPDFException"
                  ? "This file isn't a valid PDF."
                  : errorMessage(e),
            );
          }
        })();
      },
    ),
  );

  // ---------- drawing pages near the screen ----------

  const slots: HTMLDivElement[] = [];
  const drawn = new Map<number, Drawn>();
  const visible = new Set<number>();

  function clear(n: number) {
    const d = drawn.get(n);
    if (!d) return;
    d.task?.cancel();
    d.text?.cancel();
    drawn.delete(n);
    slots[n - 1]?.replaceChildren();
  }
  function resetDrawn() {
    for (const n of [...drawn.keys()]) clear(n);
  }

  async function draw(n: number) {
    const pdf = doc();
    const slot = slots[n - 1];
    if (!pdf || !slot) return;
    const scale = z();
    if (drawn.get(n)?.zoom === scale) return;
    clear(n);
    const entry: Drawn = { zoom: scale, task: null, text: null };
    drawn.set(n, entry);
    let page: PDFPageProxy;
    try {
      page = await pdf.getPage(n);
    } catch {
      return;
    }
    if (drawn.get(n) !== entry) return;
    const dpr = window.devicePixelRatio || 1;
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement("canvas");
    canvas.className = "pdf-canvas";
    canvas.width = Math.floor(viewport.width * dpr);
    canvas.height = Math.floor(viewport.height * dpr);
    const textDiv = document.createElement("div");
    textDiv.className = "textLayer";
    slot.replaceChildren(canvas, textDiv);
    entry.task = page.render({
      canvas,
      viewport,
      transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0],
    });
    try {
      await entry.task.promise;
    } catch {
      return; // cancelled by a zoom or scroll
    }
    if (drawn.get(n) !== entry) return;
    entry.text = new TextLayer({
      textContentSource: page.streamTextContent(),
      container: textDiv,
      viewport,
    });
    await entry.text.render().catch(() => {});
  }

  /** Pages close to the viewport are drawn; far ones are dropped to save memory. */
  let io: IntersectionObserver | undefined;
  onMount(() => {
    const ro = new ResizeObserver(() => setBoxW(box.clientWidth));
    ro.observe(box);
    io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const n = Number((e.target as HTMLElement).dataset.page);
          if (e.isIntersecting) {
            visible.add(n);
            void draw(n);
          } else {
            visible.delete(n);
            clear(n);
          }
        }
      },
      { root: box, rootMargin: "100% 0px" },
    );
    onCleanup(() => {
      ro.disconnect();
      io?.disconnect();
      resetDrawn();
    });
  });

  // Zoom changed: redraw what's on screen at the new scale, keeping the spot.
  createEffect(
    on(
      z,
      (scale, prev) => {
        if (prev && box) {
          const ratio = scale / prev;
          const top = box.scrollTop;
          queueMicrotask(() => {
            box.scrollTop = top * ratio;
          });
        }
        for (const n of visible) void draw(n);
      },
      { defer: true },
    ),
  );

  const observe = (el: HTMLDivElement, i: number) => {
    slots[i] = el;
    io?.observe(el);
    onCleanup(() => io?.unobserve(el));
  };

  const onScroll = () => {
    const mid = box.scrollTop + box.clientHeight / 3;
    let y = PAD;
    const list = sizes();
    for (let i = 0; i < list.length; i++) {
      y += (list[i]?.h ?? 0) * z() + GAP;
      if (y > mid) {
        setCurrent(i + 1);
        return;
      }
    }
    setCurrent(list.length);
  };

  const goTo = (n: number) => {
    const el = slots[n - 1];
    if (el) box.scrollTop = el.offsetTop - PAD;
  };

  return (
    <div class="viewer pdf-viewer">
      <div class="viewer-col">
        <div class="viewer-tools">
          <span class="img-info">
            <Show when={sizes().length}>
              {(n) => (
                <>
                  <button
                    type="button"
                    class="btn small"
                    aria-label="Previous page"
                    disabled={current() <= 1}
                    onClick={() => goTo(current() - 1)}
                  >
                    ‹
                  </button>
                  <span class="pdf-page">
                    {current()} / {n()}
                  </span>
                  <button
                    type="button"
                    class="btn small"
                    aria-label="Next page"
                    disabled={current() >= n()}
                    onClick={() => goTo(current() + 1)}
                  >
                    ›
                  </button>
                </>
              )}
            </Show>
            <span class="muted">
              {" "}
              · PDF{bytes() !== null ? ` · ${formatBytes(bytes() ?? 0)}` : ""}
            </span>
          </span>
          <span class="viewer-tools-gap" />
          <button
            type="button"
            class="btn small"
            aria-label="Zoom out"
            onClick={() => set(z() / 1.25)}
          >
            −
          </button>
          <span class="img-zoom">{Math.round(z() * 100)}%</span>
          <button
            type="button"
            class="btn small"
            aria-label="Zoom in"
            onClick={() => set(z() * 1.25)}
          >
            +
          </button>
          <button
            type="button"
            class="btn small"
            classList={{ active: zoom() === null }}
            title="Fit page width"
            onClick={() => set(null)}
          >
            Fit
          </button>
          <span class="viewer-tools-sep" />
          <button
            type="button"
            class="btn small"
            title="Open in your default PDF app"
            onClick={() =>
              ipc.openExternal(props.tab.path).catch((e) => showToast(errorMessage(e), "error"))
            }
          >
            Open Externally
          </button>
          <Show when={props.tab.source === "project"}>
            <button
              type="button"
              class="btn small"
              title="Insert this file's path into the agent session"
              onClick={() => sendPath(props.tab.path)}
            >
              Send to agent
            </button>
          </Show>
        </div>
        <div
          ref={box}
          class="viewer-scroll pdf-stage"
          onScroll={onScroll}
          onWheel={(e) => {
            if (!e.ctrlKey && !e.metaKey) return;
            e.preventDefault();
            set(z() * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
          }}
        >
          <Show
            when={!error()}
            fallback={
              <div class="file-notice">
                <h3>Couldn't show {props.tab.path.split("/").pop()}</h3>
                <p>{error()}</p>
                <div class="file-notice-actions">
                  <button
                    type="button"
                    class="btn"
                    onClick={() =>
                      ipc.reveal(props.tab.path).catch((e) => showToast(errorMessage(e), "error"))
                    }
                  >
                    {revealLabel(platform)}
                  </button>
                </div>
              </div>
            }
          >
            <For each={sizes()}>
              {(s, i) => (
                <div
                  ref={(el) => observe(el, i())}
                  class="pdf-page-slot"
                  data-page={i() + 1}
                  style={{
                    width: `${Math.floor(s.w * z())}px`,
                    height: `${Math.floor(s.h * z())}px`,
                    "--total-scale-factor": String(z()),
                  }}
                />
              )}
            </For>
          </Show>
        </div>
      </div>
    </div>
  );
}
