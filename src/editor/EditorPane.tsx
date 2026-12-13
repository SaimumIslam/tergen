import {
  createEffect,
  createMemo,
  createSignal,
  For,
  lazy,
  Match,
  onCleanup,
  onMount,
  Show,
  Switch,
} from "solid-js";
import { keymap } from "../app/commands";
import { platform, showToast } from "../app/state";
import { formatChord } from "../commands/keys";
import { FileIcon } from "../explorer/icons";
import { errorMessage, ipc } from "../ipc";
import { showMenu, showMenuAt } from "../layout/Menu";
import { showsSource, showsViewer, viewerFor } from "../viewers/kinds";
import { ViewerBar, ViewerBody, viewerModel } from "../viewers/TextViewer";
import { showEditorMenu } from "./contextMenu";
import { Breadcrumbs, EditorToolbar, tabMenuItems } from "./EditorToolbar";
import { formatBytes, revealLabel } from "./format";
import { tabWindow } from "./overflow";
import {
  activateTab,
  activeTab,
  activeTabId,
  bindView,
  canCompare,
  closeTab,
  fileName,
  loadEngine,
  resolveConflict,
  saveTab,
  type Tab,
  tabs,
  toggleCompare,
  viewMode,
} from "./tabs";

/** The diff viewer loads on first use (features.md §14.2: diffs only when viewed). */
const DiffView = lazy(() => import("../git/DiffView"));
/** Image viewer: only when an image is opened. */
const ImageView = lazy(() =>
  import("../viewers/ImageView").then((m) => ({ default: m.ImageView })),
);
/** PDF viewer: pdf.js loads only when a PDF is opened. */
const PdfView = lazy(() => import("../viewers/PdfView").then((m) => ({ default: m.PdfView })));

const key = (command: string) => formatChord(keymap().chordFor(command) ?? "", platform);

function tabMenu(e: MouseEvent, t: Tab) {
  e.preventDefault();
  showMenu(e.clientX, e.clientY, tabMenuItems(t));
}

function EditorTab(props: { tab: Tab; label: string; hint: string; stacked: boolean }) {
  const t = () => props.tab;
  const active = () => activeTabId() === t().id;
  return (
    <div
      role="tab"
      tabIndex={-1}
      data-tab-id={t().id}
      aria-hidden={props.stacked}
      aria-selected={active()}
      classList={{
        "editor-tab": true,
        active: active(),
        deleted: t().deleted,
        conflict: t().conflict,
        pinned: t().pinned,
        stacked: props.stacked,
      }}
      title={
        t().source === "config"
          ? "tergen settings"
          : t().diff
            ? `${t().diff?.staged ? "Staged" : "Unstaged"} changes in ${t().path}`
            : t().path
      }
      onMouseDown={(e) => {
        if (e.button === 1) {
          e.preventDefault();
          void closeTab(t().id);
        }
      }}
      onClick={() => void activateTab(t().id)}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") void activateTab(t().id);
      }}
      onContextMenu={(e) => tabMenu(e, t())}
    >
      <Show when={t().pinned}>
        <span class="tab-pin" title="Pinned" />
      </Show>
      <Show when={t().diff}>
        <span class="tab-diff-mark" aria-hidden="true">
          ±
        </span>
      </Show>
      <Show when={!t().diff}>
        <FileIcon name={fileName(t().path)} />
      </Show>
      <span class="editor-tab-name">{props.label}</span>
      <Show when={t().diff?.staged}>
        <span class="editor-tab-flag">staged</span>
      </Show>
      <Show when={t().deleted}>
        <span class="editor-tab-flag">deleted</span>
      </Show>
      <Show when={t().conflict && !t().deleted}>
        <span class="editor-tab-flag">changed on disk</span>
      </Show>
      <Show when={props.hint}>
        <span class="editor-tab-hint">{props.hint}</span>
      </Show>
      <button
        type="button"
        class="tab-close"
        classList={{ dirty: t().dirty }}
        aria-label={t().dirty ? "Unsaved changes. Close" : "Close"}
        onClick={(e) => {
          e.stopPropagation();
          void closeTab(t().id);
        }}
      >
        <span class="tab-dirty-dot" />
        <span class="tab-x">×</span>
      </button>
    </div>
  );
}

function Notice(props: { tab: Tab }) {
  const t = () => props.tab;
  const name = () => fileName(t().path);
  return (
    <div class="file-notice">
      <Switch>
        <Match when={t().kind === "binary"}>
          <h3>{name()} is binary</h3>
          <p>{formatBytes(t().size ?? 0)} · not shown as text.</p>
        </Match>
        <Match when={t().kind === "tooLarge"}>
          <h3>
            {name()} is {formatBytes(t().size ?? 0)}
          </h3>
          <p>Files over 100 MB are not opened in tergen.</p>
        </Match>
        <Match when={t().kind === "error"}>
          <h3>Couldn't open {name()}</h3>
          <p>{t().error}</p>
        </Match>
      </Switch>
      <div class="file-notice-actions">
        <Show when={t().source === "project" && t().kind !== "error"}>
          <button
            type="button"
            class="btn"
            onClick={() =>
              ipc.openExternal(t().path).catch((e) => showToast(errorMessage(e), "error"))
            }
          >
            Open with System App
          </button>
          <button
            type="button"
            class="btn"
            onClick={() => ipc.reveal(t().path).catch((e) => showToast(errorMessage(e), "error"))}
          >
            {revealLabel(platform)}
          </button>
        </Show>
        <button type="button" class="btn" onClick={() => void closeTab(t().id)}>
          Close
        </button>
      </div>
    </div>
  );
}

export function EditorPane() {
  let host!: HTMLDivElement;

  onMount(() => {
    host.addEventListener("contextmenu", showEditorMenu);
    onCleanup(() => host.removeEventListener("contextmenu", showEditorMenu));
    let view: import("@codemirror/view").EditorView | undefined;
    let disposed = false;
    void loadEngine().then(({ EditorView }) => {
      if (disposed) return;
      view = new EditorView({ parent: host });
      bindView(view);
    });
    onCleanup(() => {
      disposed = true;
      if (!view) return;
      bindView(null);
      view.destroy();
    });
  });

  // Show the parent folder when two tabs share a file name.
  const labels = createMemo(() => {
    const counts = new Map<string, number>();
    for (const t of tabs()) counts.set(fileName(t.path), (counts.get(fileName(t.path)) ?? 0) + 1);
    return new Map(
      tabs().map((t) => {
        const name = fileName(t.path);
        const parts = t.path.split("/");
        const hint = (counts.get(name) ?? 0) > 1 && parts.length > 1 ? (parts.at(-2) ?? "") : "";
        return [t.id, { label: name, hint }];
      }),
    );
  });

  // Tabs that don't fit go to a stack at either end of the strip. The visible
  // run always holds the active tab and slides toward it; closing tabs pulls
  // stacked ones back in, so a stack only holds tabs that really don't fit.
  let strip: HTMLDivElement | undefined;
  const [win, setWin] = createSignal({ start: 0, end: Number.MAX_SAFE_INTEGER });
  // The first visible tab, by id so closing tabs before it doesn't shift the run.
  let startId: string | null = null;
  const MORE_WIDTH = 34;
  const layoutTabs = () => {
    if (!strip) return;
    const style = getComputedStyle(strip);
    const avail =
      strip.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const gap = parseFloat(style.columnGap) || 0;
    const sizes = [...strip.querySelectorAll<HTMLElement>(".editor-tab")].map((el) => ({
      id: el.dataset.tabId ?? "",
      width: el.getBoundingClientRect().width,
    }));
    const byId = sizes.findIndex((t) => t.id === startId);
    const prevStart = byId >= 0 ? byId : win().start;
    const next = tabWindow(sizes, activeTabId(), prevStart, avail, gap, MORE_WIDTH);
    startId = sizes[next.start]?.id ?? null;
    const cur = win();
    if (cur.start !== next.start || cur.end !== next.end) setWin(next);
  };
  createEffect(() => {
    // Anything that changes a tab's width or the set of tabs.
    for (const t of tabs()) void [t.id, t.dirty, t.deleted, t.conflict, t.pinned, t.diff?.staged];
    activeTabId();
    labels();
    layoutTabs();
  });
  onMount(() => {
    if (!strip) return;
    const ro = new ResizeObserver(() => layoutTabs());
    ro.observe(strip);
    onCleanup(() => ro.disconnect());
  });
  const leftStack = () => tabs().slice(0, win().start);
  const rightStack = () => tabs().slice(win().end + 1);
  const isStacked = (id: string) => {
    const i = tabs().findIndex((t) => t.id === id);
    return i < win().start || i > win().end;
  };
  const showStack = (el: Element, list: Tab[]) =>
    showMenuAt(
      el,
      list.map((t) => {
        const l = labels().get(t.id);
        return {
          label: `${t.dirty ? "● " : ""}${l?.label ?? fileName(t.path)}`,
          hint: l?.hint || undefined,
          run: () => void activateTab(t.id),
        };
      }),
    );
  const StackButton = (props: { list: Tab[]; side: "left" | "right" }) => (
    <Show when={props.list.length > 0}>
      <button
        type="button"
        class="tab-stack-button"
        title={`${props.list.length} more open ${props.list.length === 1 ? "file" : "files"}`}
        aria-label={`Show ${props.list.length} more open files on the ${props.side}`}
        classList={{ dirty: props.list.some((t) => t.dirty) }}
        onClick={(e) => showStack(e.currentTarget, props.list)}
      >
        {props.side === "left" ? `${props.list.length}+` : `+${props.list.length}`}
      </button>
    </Show>
  );

  const viewerKind = createMemo(() => {
    const t = activeTab();
    return t?.kind === "text" && !t.diff ? viewerFor(t.path) : null;
  });
  const mode = () => {
    const t = activeTab();
    return t ? viewMode(t) : null;
  };
  const model = viewerModel(activeTab, viewerKind);
  const showText = () => activeTab()?.kind === "text";
  const showEditor = () => {
    const m = mode();
    return showText() && (!m || showsSource(m));
  };

  return (
    <section class="pane editor-pane" aria-label="Editor">
      <div class="pane-tabs editor-tabbar">
        <div class="editor-tabs" role="tablist" ref={strip}>
          <StackButton list={leftStack()} side="left" />
          <For each={tabs()} fallback={<span class="pane-tabs-empty">No open files</span>}>
            {(t) => (
              <EditorTab
                tab={t}
                label={labels().get(t.id)?.label ?? ""}
                hint={labels().get(t.id)?.hint ?? ""}
                stacked={isStacked(t.id)}
              />
            )}
          </For>
          <StackButton list={rightStack()} side="right" />
        </div>
        <EditorToolbar />
      </div>
      <Breadcrumbs />
      <Show when={activeTab()?.diff ? activeTab() : undefined} keyed>
        {(t) => (
          <div class="pane-body diff-pane">
            <DiffView tab={t} />
          </div>
        )}
      </Show>
      <div
        class="pane-body editor-body"
        data-scope="editor"
        tabIndex={showEditor() ? -1 : 0}
        style={{ display: activeTab()?.diff ? "none" : undefined }}
      >
        <Show when={activeTab()?.deleted ? activeTab() : undefined} keyed>
          {(t) => (
            <div class="editor-banner warn" role="status">
              <span>
                <strong>{fileName(t.path)}</strong> was deleted on disk.{" "}
                {t.dirty
                  ? "Your unsaved edits are kept until you close the tab."
                  : "Showing its last contents."}
              </span>
              <span class="editor-banner-actions">
                <Show when={t.kind === "text"}>
                  <button type="button" class="btn" onClick={() => void saveTab(t.id)}>
                    Restore
                  </button>
                </Show>
                <button type="button" class="btn" onClick={() => void closeTab(t.id)}>
                  Close
                </button>
              </span>
            </div>
          )}
        </Show>
        <Show when={activeTab()?.conflict && !activeTab()?.deleted ? activeTab() : undefined} keyed>
          {(t) => (
            <div class="editor-banner warn conflict" role="alert">
              <span>
                <strong>{fileName(t.path)}</strong> changed on disk while you had unsaved edits.
                <Show when={t.comparing}>
                  <span class="editor-banner-hint">
                    {" "}
                    Red is on disk, green is yours — keep or take each hunk.
                  </span>
                </Show>
              </span>
              <span class="editor-banner-actions">
                <button type="button" class="btn" onClick={() => resolveConflict(t.id, "mine")}>
                  Keep mine
                </button>
                <button type="button" class="btn" onClick={() => resolveConflict(t.id, "disk")}>
                  Take disk
                </button>
                <Show when={canCompare(t.id)}>
                  <button
                    type="button"
                    class="btn"
                    classList={{ active: t.comparing }}
                    onClick={() => toggleCompare(t.id)}
                  >
                    {t.comparing ? "Close compare" : "Compare"}
                  </button>
                </Show>
              </span>
            </div>
          )}
        </Show>
        <Show when={showText() && activeTab()?.readOnly}>
          {(reason) => (
            <div class="editor-banner">
              <span class="badge">read-only</span>
              <span>{reason()}</span>
            </div>
          )}
        </Show>
        <Show when={viewerKind() && activeTab()} keyed>
          {(t) => (
            <ViewerBar
              tab={t}
              kind={viewerKind() ?? "markdown"}
              mode={mode() ?? ""}
              model={model()}
            />
          )}
        </Show>
        <div
          class="editor-main"
          classList={{ split: mode() === "split" }}
          style={{ display: activeTab() ? undefined : "none" }}
        >
          <div ref={host} class="editor-host" style={{ display: showEditor() ? "flex" : "none" }} />
          <Show
            when={(() => {
              const m = mode();
              const t = activeTab();
              const md = model();
              return m && showsViewer(m) && t && md ? { t, md } : undefined;
            })()}
          >
            {(v) => <ViewerBody tab={v().t} model={v().md} />}
          </Show>
          <Show when={activeTab()?.kind === "image" ? activeTab() : undefined} keyed>
            {(t) => <ImageView tab={t} />}
          </Show>
          <Show when={activeTab()?.kind === "pdf" ? activeTab() : undefined} keyed>
            {(t) => <PdfView tab={t} />}
          </Show>
        </div>
        <Switch>
          <Match when={!activeTab()}>
            <div class="empty grow">
              <p>Open a file to view or edit it.</p>
              <p class="hint">
                Search files <kbd>{key("quickOpen.show")}</kbd>
              </p>
            </div>
          </Match>
          <Match
            when={
              activeTab()?.kind === "binary" ||
              activeTab()?.kind === "tooLarge" ||
              activeTab()?.kind === "error"
            }
          >
            <Notice tab={activeTab() as Tab} />
          </Match>
        </Switch>
      </div>
    </section>
  );
}
