import { createEffect, onCleanup } from "solid-js";
import { showToast } from "../app/state";
import { openFile, revealLine, type Tab } from "../editor/tabs";
import { errorMessage, ipc } from "../ipc";
import { settings } from "../settings/store";
import { activeTheme } from "../theme/active";
import { copyText, isExternal, lineFragment, resolveProjectPath } from "./common";
import { imageType } from "./kinds";
import type { MarkdownDoc } from "./markdown";
import { renderMarkdown } from "./renderMarkdown";

export function MarkdownView(props: { tab: Tab; doc: MarkdownDoc }) {
  let root!: HTMLDivElement;
  // Project images as blob URLs, kept across re-renders of the same tab.
  const images = new Map<string, Promise<string | null>>();
  onCleanup(() => {
    for (const p of images.values()) void p.then((u) => u && URL.revokeObjectURL(u));
  });

  const loadImage = (src: string): Promise<string | null> => {
    // Remote images aren't fetched: no network requests from opening a file.
    if (!src || isExternal(src) || src.startsWith("//")) return Promise.resolve(null);
    const path = resolveProjectPath(props.tab.path, src);
    const type = path
      ? (imageType(path) ?? (path.endsWith(".svg") ? "image/svg+xml" : null))
      : null;
    if (!path || !type) return Promise.resolve(null);
    let p = images.get(path);
    if (!p) {
      p = ipc
        .readBytes(path)
        .then((bytes) => URL.createObjectURL(new Blob([bytes as BlobPart], { type })))
        .catch(() => null);
      images.set(path, p);
    }
    return p;
  };

  const diagram = (code: string) =>
    import("./mermaid").then((m) => m.renderMermaid(code, activeTheme().type === "dark"));

  createEffect(() => {
    // Re-render on theme change, so diagrams match it.
    const mermaid = settings()["markdown.mermaid"] && activeTheme().type;
    const frag = renderMarkdown(props.doc, {
      image: loadImage,
      diagram: mermaid ? diagram : undefined,
    });
    const top = root.scrollTop;
    root.replaceChildren(frag);
    root.scrollTop = top;
  });

  const follow = (href: string) => {
    if (href.startsWith("#")) {
      const id = decodeURIComponent(href.slice(1));
      const target =
        root.querySelector(`#md-${CSS.escape(id)}`) ??
        root.querySelector(`[data-anchor="${CSS.escape(id)}"]`);
      target?.scrollIntoView({ block: "start" });
      return;
    }
    if (isExternal(href)) {
      if (/^https?:/i.test(href))
        ipc.openUrl(href).catch((e) => showToast(errorMessage(e), "error"));
      else showToast(`tergen doesn't open ${href.split(":")[0]}: links.`, "warn");
      return;
    }
    const path = resolveProjectPath(props.tab.path, href);
    if (path === null) {
      showToast("That link points outside the project.", "warn");
      return;
    }
    void openFile(path, { line: lineFragment(href) });
  };

  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: delegated clicks for links and copy buttons
    // biome-ignore lint/a11y/noStaticElementInteractions: same delegation
    <div
      ref={root}
      class="viewer-scroll md-body"
      title="Double-click a block to edit it"
      onClick={(e) => {
        const el = e.target as HTMLElement;
        const copy = el.closest("[data-copy]");
        if (copy) {
          const code = copy.closest(".md-pre")?.querySelector("code")?.textContent ?? "";
          void copyText(code, "Copied code");
          return;
        }
        const a = el.closest<HTMLElement>("[data-href]");
        if (a) {
          e.preventDefault();
          follow(a.dataset.href ?? "");
        }
      }}
      onDblClick={(e) => {
        if ((e.target as HTMLElement).closest("[data-href],[data-copy]")) return;
        const block = (e.target as HTMLElement).closest<HTMLElement>("[data-line]");
        const line = Number(block?.dataset.line);
        if (line) revealLine(props.tab.id, line);
      }}
    />
  );
}
