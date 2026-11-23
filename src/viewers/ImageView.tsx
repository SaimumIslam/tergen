import { createEffect, createSignal, on, onCleanup, Show } from "solid-js";
import { platform, showToast } from "../app/state";
import { formatBytes, revealLabel } from "../editor/format";
import type { Tab } from "../editor/tabs";
import { errorMessage, ipc } from "../ipc";
import { sendPath } from "../terminal/send";
import { imageType } from "./kinds";

type Bg = "checker" | "dark" | "light";
const BG_KEY = "tergen.imageBackground";

function savedBg(): Bg {
  try {
    const v = localStorage.getItem(BG_KEY);
    if (v === "dark" || v === "light" || v === "checker") return v;
  } catch {
    // storage unavailable
  }
  return "checker";
}

const [bg, setBgSignal] = createSignal<Bg>(savedBg());
const setBg = (v: Bg) => {
  setBgSignal(v);
  try {
    localStorage.setItem(BG_KEY, v);
  } catch {
    // storage unavailable
  }
};

/** Zoomable image with background and size info. `url` null = still loading. */
export function ImageCanvas(props: {
  url: string | null;
  error: string | null;
  format: string;
  size: number | null;
  path: string;
  showSend: boolean;
}) {
  let box!: HTMLDivElement;
  const [natural, setNatural] = createSignal<{ w: number; h: number } | null>(null);
  /** null = fit to the pane. */
  const [zoom, setZoom] = createSignal<number | null>(null);
  const [boxSize, setBoxSize] = createSignal({ w: 600, h: 400 });

  const ro = new ResizeObserver(() => setBoxSize({ w: box.clientWidth, h: box.clientHeight }));
  createEffect(() => ro.observe(box));
  onCleanup(() => ro.disconnect());

  const fitZoom = () => {
    const n = natural();
    if (!n?.w || !n.h) return 1;
    return Math.min(1, (boxSize().w - 48) / n.w, (boxSize().h - 48) / n.h);
  };
  const z = () => zoom() ?? fitZoom();
  const set = (v: number | null) => setZoom(v === null ? null : Math.max(0.05, Math.min(16, v)));

  createEffect(
    on(
      () => props.url,
      () => setNatural(null),
      { defer: true },
    ),
  );

  return (
    <div class="viewer-col">
      <div class="viewer-tools">
        <span class="img-info">
          <Show when={natural()}>{(n) => `${n().w} × ${n().h}`}</Show>
          <span class="muted">
            {" "}
            · {props.format}
            {props.size !== null ? ` · ${formatBytes(props.size)}` : ""}
          </span>
        </span>
        <span class="viewer-tools-gap" />
        <fieldset class="segmented" aria-label="Background">
          {(["checker", "dark", "light"] as const).map((k) => (
            <button
              type="button"
              classList={{ active: bg() === k }}
              aria-pressed={bg() === k}
              onClick={() => setBg(k)}
            >
              {k[0]?.toUpperCase() + k.slice(1)}
            </button>
          ))}
        </fieldset>
        <span class="viewer-tools-sep" />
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
          onClick={() => set(null)}
        >
          Fit
        </button>
        <button type="button" class="btn small" onClick={() => set(1)}>
          1:1
        </button>
        <Show when={props.showSend}>
          <span class="viewer-tools-sep" />
          <button
            type="button"
            class="btn small"
            title="Insert this image's path into the agent session"
            onClick={() => sendPath(props.path)}
          >
            Send to agent
          </button>
        </Show>
      </div>
      <div
        ref={box}
        class={`viewer-scroll img-stage bg-${bg()}`}
        onWheel={(e) => {
          if (!e.ctrlKey && !e.metaKey) return;
          e.preventDefault();
          set(z() * (e.deltaY < 0 ? 1.1 : 1 / 1.1));
        }}
      >
        <Show when={props.error}>
          {(err) => (
            <div class="file-notice">
              <h3>Couldn't show {props.path.split("/").pop()}</h3>
              <p>{err()}</p>
            </div>
          )}
        </Show>
        <Show when={!props.error && props.url}>
          {(url) => (
            <img
              src={url()}
              alt={props.path}
              draggable={false}
              class="img-el"
              style={{
                width: natural() ? `${Math.round((natural()?.w ?? 0) * z())}px` : undefined,
                height: natural() ? `${Math.round((natural()?.h ?? 0) * z())}px` : undefined,
                "image-rendering": z() >= 2 ? "pixelated" : "auto",
                visibility: natural() ? "visible" : "hidden",
              }}
              onLoad={(e) => {
                const img = e.currentTarget;
                setNatural({ w: img.naturalWidth, h: img.naturalHeight });
              }}
              onError={() => setNatural(null)}
            />
          )}
        </Show>
      </div>
    </div>
  );
}

/** A raster image file (its own tab kind). */
export function ImageView(props: { tab: Tab }) {
  const [url, setUrl] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  const [size, setSize] = createSignal<number | null>(null);
  let current: string | null = null;
  const drop = () => {
    if (current) URL.revokeObjectURL(current);
    current = null;
  };
  onCleanup(drop);

  createEffect(
    on(
      () => [props.tab.path, props.tab.rev] as const,
      ([path]) => {
        const type = imageType(path) ?? "application/octet-stream";
        void ipc.readBytes(path).then(
          (bytes) => {
            if (props.tab.path !== path) return;
            drop();
            current = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
            setSize(bytes.byteLength);
            setError(null);
            setUrl(current);
          },
          (e) => setError(errorMessage(e)),
        );
      },
    ),
  );

  return (
    <div class="viewer image-viewer">
      <ImageCanvas
        url={url()}
        error={error()}
        format={(props.tab.path.split(".").pop() ?? "").toUpperCase()}
        size={size()}
        path={props.tab.path}
        showSend={props.tab.source === "project"}
      />
      <Show when={error()}>
        <div class="viewer-tools">
          <button
            type="button"
            class="btn small"
            onClick={() =>
              ipc.openExternal(props.tab.path).catch((e) => showToast(errorMessage(e), "error"))
            }
          >
            Open with System App
          </button>
          <button
            type="button"
            class="btn small"
            onClick={() =>
              ipc.reveal(props.tab.path).catch((e) => showToast(errorMessage(e), "error"))
            }
          >
            {revealLabel(platform)}
          </button>
        </div>
      </Show>
    </div>
  );
}

/** SVG preview from the editor's live text (rendered as an image: no script runs). */
export function SvgView(props: { tab: Tab; text: string }) {
  const [url, setUrl] = createSignal<string | null>(null);
  let current: string | null = null;
  onCleanup(() => current && URL.revokeObjectURL(current));
  createEffect(() => {
    const next = URL.createObjectURL(new Blob([props.text], { type: "image/svg+xml" }));
    if (current) URL.revokeObjectURL(current);
    current = next;
    setUrl(next);
  });
  return (
    <ImageCanvas
      url={url()}
      error={null}
      format="SVG"
      size={new TextEncoder().encode(props.text).byteLength}
      path={props.tab.path}
      showSend={props.tab.source === "project"}
    />
  );
}
