import { createSignal, type JSX, onCleanup, onMount, Show } from "solid-js";
import { Portal } from "solid-js/web";
import { showToast } from "../app/state";
import type { Tab } from "../editor/tabs";
import { errorMessage, ipc } from "../ipc";
import { previewDoc } from "./html";
import { viewerToolsSlot } from "./TextViewer";

type Viewport = "desktop" | "tablet" | "mobile";
const WIDTHS: Record<Viewport, number> = {
  desktop: 1280,
  tablet: 768,
  mobile: 390,
};
const VIEWPORTS: { id: Viewport; label: string }[] = [
  { id: "desktop", label: "Desktop (1280px, scaled to fit)" },
  { id: "tablet", label: "Tablet (768px)" },
  { id: "mobile", label: "Mobile (390px)" },
];
const KEY = "tergen.htmlViewport";

function saved(): Viewport {
  try {
    const v = localStorage.getItem(KEY);
    if (v === "desktop" || v === "tablet" || v === "mobile") return v;
  } catch {
    // storage unavailable
  }
  return "desktop";
}

const [viewport, setViewportSignal] = createSignal<Viewport>(saved());
const setViewport = (v: Viewport) => {
  setViewportSignal(v);
  try {
    localStorage.setItem(KEY, v);
  } catch {
    // storage unavailable
  }
};

const icon = (body: JSX.Element) => (
  <svg class="action-icon" viewBox="0 0 16 16" aria-hidden="true">
    {body}
  </svg>
);
const ICONS: Record<Viewport, () => JSX.Element> = {
  desktop: () => icon(<path d="M2 3h12v8H2zM6 14h4M8 11v3" />),
  tablet: () =>
    icon(
      <path d="M4 1.5h8a.5.5 0 0 1 .5.5v12a.5.5 0 0 1-.5.5H4a.5.5 0 0 1-.5-.5V2a.5.5 0 0 1 .5-.5zM7 12.5h2" />,
    ),
  mobile: () =>
    icon(
      <path d="M5.5 1.5h5a.5.5 0 0 1 .5.5v12a.5.5 0 0 1-.5.5h-5a.5.5 0 0 1-.5-.5V2a.5.5 0 0 1 .5-.5zM7.5 12.5h1" />,
    ),
};
const OPEN_ICON = () =>
  icon(
    <path d="M9 2.5h4.5V7M13.5 2.5 8 8M12 9.5v3.5a.5.5 0 0 1-.5.5h-8a.5.5 0 0 1-.5-.5v-8a.5.5 0 0 1 .5-.5H7" />,
  );

/**
 * HTML preview from the editor's live text in a fully sandboxed frame: no
 * scripts, forms, popups or same-origin access, and its own CSP blocks every
 * network request (inline styles and data: images still show). Fixed-width
 * viewports render at that width and scale down to fit the pane.
 */
export function HtmlView(props: { tab: Tab; text: string }) {
  let stage!: HTMLDivElement;
  const [size, setSize] = createSignal({ w: 0, h: 0 });
  onMount(() => {
    const ro = new ResizeObserver(() => setSize({ w: stage.clientWidth, h: stage.clientHeight }));
    ro.observe(stage);
    onCleanup(() => ro.disconnect());
  });

  const width = () => WIDTHS[viewport()];
  const scale = () => (size().w && width() ? Math.min(1, size().w / width()) : 1);

  const tools = () => (
    <>
      <span class="html-scale muted" title="Scripts and network requests are off in the preview.">
        {width()}px{scale() < 1 ? ` · ${Math.round(scale() * 100)}%` : ""}
      </span>
      <fieldset class="segmented" aria-label="Viewport">
        {VIEWPORTS.map((v) => (
          <button
            type="button"
            class="icon-only"
            classList={{ active: viewport() === v.id }}
            aria-pressed={viewport() === v.id}
            aria-label={v.label}
            title={v.label}
            onClick={() => setViewport(v.id)}
          >
            {ICONS[v.id]()}
          </button>
        ))}
      </fieldset>
      <Show when={props.tab.source === "project"}>
        <button
          type="button"
          class="mini-button html-open"
          aria-label="Open in Browser"
          title="Open the saved file in your default browser"
          onClick={() =>
            ipc.openExternal(props.tab.path).catch((e) => showToast(errorMessage(e), "error"))
          }
        >
          {OPEN_ICON()}
        </button>
      </Show>
    </>
  );

  return (
    <div class="viewer-col">
      <Show
        when={viewerToolsSlot(props.tab.id)}
        fallback={
          <div class="viewer-tools">
            <span class="viewer-tools-gap" />
            {tools()}
          </div>
        }
      >
        {(el) => (
          <Portal mount={el()} ref={(d) => d.classList.add("viewer-bar-tools-inner")}>
            {tools()}
          </Portal>
        )}
      </Show>
      <div ref={stage} class="html-stage">
        <div class="html-box" style={{ width: `${width() * scale()}px`, height: `${size().h}px` }}>
          <iframe
            class="html-frame"
            title={`Preview of ${props.tab.path.split("/").pop()}`}
            sandbox=""
            referrerpolicy="no-referrer"
            srcdoc={previewDoc(props.text)}
            style={{
              width: `${width()}px`,
              height: `${scale() ? size().h / scale() : size().h}px`,
              transform: scale() < 1 ? `scale(${scale()})` : undefined,
            }}
          />
        </div>
      </div>
    </div>
  );
}
