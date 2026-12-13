/**
 * Editor tabs. One CodeMirror view is shared by all tabs; each tab keeps its
 * own EditorState (document, undo history, selection) while in the
 * background, so switching tabs is instant and cheap.
 */
import type { EditorState, Extension, StateEffect, Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { createEffect, createRoot, createSignal, on } from "solid-js";
import { createStore, produce } from "solid-js/store";
import { setEditorVisible, showToast } from "../app/state";
import {
  errorMessage,
  type FileContent,
  type FileSource,
  ipc,
  isIpcError,
  type LineEnding,
} from "../ipc";
import { ask } from "../layout/Confirm";
import { settings, snapshot } from "../settings/store";
import { defaultMode, imageType, isPdf, showsSource, viewerFor } from "../viewers/kinds";
import { ASSIST_KEYS } from "./assists/keys";
import {
  applyIndent,
  type EditorConfigProps,
  newFileEnding,
  resolveEditorConfig,
  saveFixes,
} from "./editorconfig";
import { detectIndent, type Indent } from "./indent";
import { type LanguageInfo, languageFor } from "./languages";
import { dropProblemCount } from "./problems";

/**
 * CodeMirror is loaded on first use (when a project's editor mounts), so it
 * never delays the first paint (features.md §14.1).
 */
type Engine = typeof import("./setup");
let engine: Engine | null = null;
let enginePromise: Promise<Engine> | undefined;

export function loadEngine(): Promise<Engine> {
  enginePromise ??= import("./setup").then((m) => {
    engine = m;
    return m;
  });
  return enginePromise;
}

/** The engine, for code paths that only run once a view or state exists. */
function E(): Engine {
  if (!engine) throw new Error("editor engine not loaded");
  return engine;
}

export type TabKind =
  | "unloaded"
  | "loading"
  | "text"
  | "binary"
  | "tooLarge"
  | "error"
  /** A raster image, shown by the image viewer (bytes read there). */
  | "image"
  /** A PDF document, shown by the PDF viewer (bytes read there). */
  | "pdf"
  /** A git diff of `path` (features.md §8.3); never edited, never saved. */
  | "diff";

export interface Tab {
  id: string;
  source: FileSource;
  /** Project-relative path (or file name inside the config folder). */
  path: string;
  kind: TabKind;
  size?: number;
  error?: string;
  lineEnding: LineEnding;
  bom: boolean;
  encoding: string;
  /** Reason the file can't be edited, shown as a notice. */
  readOnly: string | null;
  highlight: boolean;
  indent: Indent;
  language: string | null;
  /** Language id ("typescript"), for the editor assists. */
  langId: string | null;
  dirty: boolean;
  pinned: boolean;
  /** The file is gone from disk; the tab keeps the last contents (design 5b). */
  deleted: boolean;
  /** Changed on disk while the tab had unsaved edits (features.md §6, design 4d). */
  conflict: boolean;
  /** Showing the disk version inline to merge per hunk. */
  comparing: boolean;
  /**
   * Set on diff tabs: which side of the index is shown, or (with
   * `baseline`) changes since a session baseline (features.md §8.2).
   */
  diff: { staged: boolean; baseline?: string } | null;
  /** Viewer mode picked for this tab (Preview / Source…); null = the default. */
  view: string | null;
  /** Bumped whenever the text (or, for images, the file) changes; viewers re-read on it. */
  rev: number;
  lastActive: number;
}

export const tabKey = (source: FileSource, path: string) => `${source}:${path}`;
export const fileName = (path: string) => path.split("/").pop() ?? path;

const [store, setStore] = createStore<{ tabs: Tab[] }>({ tabs: [] });
const [activeTabId, setActiveTabId] = createSignal<string | null>(null);

export interface CursorInfo {
  line: number;
  col: number;
  cursors: number;
  selected: number;
}
const [cursorInfo, setCursorInfo] = createSignal<CursorInfo | null>(null);

export { activeTabId, cursorInfo };
export const tabs = (): Tab[] => store.tabs;
export const activeTab = (): Tab | undefined => store.tabs.find((t) => t.id === activeTabId());

let nextId = 1;
let activationClock = 0;

/** Background tabs' editor state. The visible tab's lives in the view. */
const states = new Map<string, EditorState>();
const savedDocs = new Map<string, Text>();
const scrolls = new Map<string, StateEffect<unknown>>();

type TextContent = Extract<FileContent, { kind: "text" }>;
/** Disk version of a conflicted tab. */
const conflicts = new Map<string, { doc: Text; content: TextContent }>();

let view: EditorView | null = null;
/** Tab whose state is currently in the view. */
let viewTab: string | null = null;

function find(id: string): Tab | undefined {
  return store.tabs.find((t) => t.id === id);
}

function update(id: string, fn: (t: Tab) => void) {
  setStore(
    "tabs",
    (t) => t.id === id,
    produce((t) => fn(t)),
  );
}

function stateOf(id: string): EditorState | undefined {
  return id === viewTab && view ? view.state : states.get(id);
}

/** Apply effects to a tab whether it is visible or in the background. */
function applyEffects(id: string, effects: StateEffect<unknown>[]) {
  if (id === viewTab && view) view.dispatch({ effects });
  else {
    const s = states.get(id);
    if (s) states.set(id, s.update({ effects }).state);
  }
}

// ---------- the shared view ----------

let listener: Extension | null = null;
const updateListener = (): Extension => {
  listener ??= E().EditorView.updateListener.of(onViewUpdate);
  return listener;
};

function onViewUpdate(u: import("@codemirror/view").ViewUpdate) {
  const id = viewTab;
  if (!id) return;
  if (u.docChanged) {
    const saved = savedDocs.get(id);
    const dirty = !saved?.eq(u.state.doc);
    update(id, (t) => {
      t.dirty = dirty;
      t.rev++;
    });
  }
  // A click or find match far from the cursor is a place to come back to
  // (VS Code / Zed). Recorded before the cursor signal moves on.
  if (u.selectionSet && !u.docChanged && isJump(u)) recordNav();
  if (u.docChanged || u.selectionSet || u.focusChanged) publishCursor(u.state);
  // Every hunk kept or taken: the compare is done.
  if (u.transactions.length && find(id)?.comparing) {
    const chunks = E().getChunks(u.state);
    if (chunks && chunks.chunks.length === 0) queueMicrotask(() => resolveConflict(id, "mine"));
  }
}

function isJump(u: import("@codemirror/view").ViewUpdate): boolean {
  if (
    !u.transactions.some((t) => t.isUserEvent("select.pointer") || t.isUserEvent("select.search"))
  )
    return false;
  const before = u.startState.doc.lineAt(u.startState.selection.main.head).number;
  const after = u.state.doc.lineAt(u.state.selection.main.head).number;
  return Math.abs(after - before) >= NAV_NEAR_LINES;
}

function publishCursor(state: EditorState) {
  const sel = state.selection;
  const head = sel.main.head;
  const line = state.doc.lineAt(head);
  let selected = 0;
  for (const r of sel.ranges) selected += r.to - r.from;
  setCursorInfo({
    line: line.number,
    col: head - line.from + 1,
    cursors: sel.ranges.length,
    selected,
  });
}

let empty: EditorState | null = null;
const EMPTY = (): EditorState => {
  empty ??= E().EditorState.create({ doc: "" });
  return empty;
};

/** Called by the editor pane once its CodeMirror view exists. */
export function bindView(v: EditorView | null): void {
  if (!v && view && viewTab) states.set(viewTab, view.state);
  view = v;
  viewTab = null;
  if (v) showInView(activeTabId());
}

export function editorView(): EditorView | null {
  return view;
}

/** `.editorconfig` properties per tab (feature 15), read when the file loads. */
const editorConfigs = new Map<string, EditorConfigProps | null>();

/** Tab width: `.editorconfig`'s, else the setting. */
const tabSizeOf = (id: string): number =>
  editorConfigs.get(id)?.tabWidth ?? settings()["editor.tabSize"];

function settingsEffects(tab: Tab): StateEffect<unknown>[] {
  const s = settings();
  return [
    E().compartments.lineNumbers.reconfigure(E().lineNumbersExtension(s["editor.lineNumbers"])),
    E().compartments.indent.reconfigure(E().indentExtension(tab.indent, tabSizeOf(tab.id))),
  ];
}

function showInView(id: string | null) {
  if (!view || viewTab === id) return;
  if (viewTab) {
    states.set(viewTab, view.state);
    scrolls.set(viewTab, view.scrollSnapshot());
  }
  const state = id ? states.get(id) : undefined;
  const tab = id ? find(id) : undefined;
  if (!id || !state || !tab) {
    viewTab = null;
    view.setState(EMPTY());
    setCursorInfo(null);
    return;
  }
  states.delete(id);
  view.setState(state);
  viewTab = id;
  const scroll = scrolls.get(id);
  view.dispatch({ effects: [...settingsEffects(tab), ...(scroll ? [scroll] : [])] });
  publishCursor(view.state);
}

// Settings changes reach the visible tab now, background tabs on activation.
createRoot(() =>
  createEffect(
    on(
      () => [settings()["editor.lineNumbers"], settings()["editor.tabSize"]],
      () => {
        const tab = viewTab ? find(viewTab) : undefined;
        if (view && tab) view.dispatch({ effects: settingsEffects(tab) });
      },
      { defer: true },
    ),
  ),
);

// settings.json open in the editor follows outside edits like project files.
createRoot(() =>
  createEffect(
    on(snapshot, () => syncFiles("config", [{ path: "settings.json", kind: "file" }], []), {
      defer: true,
    }),
  ),
);

// ---------- open / load ----------

function newTab(source: FileSource, path: string, kind: TabKind = "loading"): Tab {
  const s = settings();
  return {
    id: `t${nextId++}`,
    source,
    path,
    kind,
    lineEnding: "lf",
    bom: false,
    encoding: "UTF-8",
    readOnly: null,
    highlight: true,
    indent: { tabs: !s["editor.insertSpaces"], size: s["editor.tabSize"] },
    language: null,
    langId: null,
    dirty: false,
    pinned: false,
    deleted: false,
    conflict: false,
    comparing: false,
    diff: null,
    view: null,
    rev: 0,
    lastActive: 0,
  };
}

/** Loads in flight, so callers that need the text can wait for it. */
const loading = new Map<string, Promise<void>>();

function load(id: string): Promise<void> {
  const running = loading.get(id);
  if (running) return running;
  const p = loadNow(id).finally(() => loading.delete(id));
  loading.set(id, p);
  return p;
}

async function loadNow(id: string): Promise<void> {
  const tab = find(id);
  if (!tab) return;
  if (tab.source === "project" && (imageType(tab.path) || isPdf(tab.path))) {
    update(id, (t) => {
      t.kind = isPdf(t.path) ? "pdf" : "image";
      t.rev++;
    });
    return;
  }
  update(id, (t) => {
    t.kind = "loading";
  });
  // Read in parallel with the file, so opening isn't slower.
  const ecPromise =
    tab.source === "project" && settings()["editor.editorConfig"]
      ? resolveEditorConfig(tab.path)
      : Promise.resolve(null);
  let content: Awaited<ReturnType<typeof ipc.readText>>;
  try {
    content = await ipc.readText(tab.source, tab.path);
  } catch (e) {
    update(id, (t) => {
      t.kind = "error";
      t.error = errorMessage(e);
    });
    return;
  }
  if (!find(id)) return; // closed while loading
  if (content.kind !== "text") {
    update(id, (t) => {
      t.kind = content.kind;
      t.size = content.size;
    });
    return;
  }

  const s = settings();
  const fallback = { tabs: !s["editor.insertSpaces"], size: s["editor.tabSize"] };
  const detected = content.highlight ? detectIndent(content.content, fallback) : fallback;
  const ec = await ecPromise;
  if (!find(id)) return;
  editorConfigs.set(id, ec);
  const { indent, tabSize } = applyIndent(ec, detected, s["editor.tabSize"]);
  const firstLine = content.content.slice(0, 200).split("\n", 1)[0] ?? "";
  const lang = content.highlight ? languageFor(tab.path, firstLine) : null;
  const readOnly = content.readOnly !== null;

  const eng = await loadEngine();
  if (!find(id)) return;
  const state = eng.EditorState.create({
    doc: content.content,
    extensions: eng.editorExtensions({
      indent,
      tabSize,
      lineNumbers: s["editor.lineNumbers"],
      readOnly,
      highlight: content.highlight,
      onUpdate: updateListener(),
    }),
  });
  states.set(id, state);
  savedDocs.set(id, state.doc);
  update(id, (t) => {
    t.kind = "text";
    t.size = content.size;
    t.lineEnding =
      content.lineEnding === "none" ? (newFileEnding(ec) ?? "none") : content.lineEnding;
    t.bom = content.bom;
    t.encoding = content.encoding;
    t.readOnly = content.readOnly;
    t.highlight = content.highlight;
    t.indent = indent;
    t.language = lang?.name ?? null;
    t.langId = lang?.id ?? null;
    t.dirty = false;
    t.rev++;
  });
  if (activeTabId() === id) showInView(id);
  if (lang) void loadLanguage(id, lang);
  void refreshAssists(id);
  // A watcher update arrived while reading: check again.
  if (resync.delete(id)) void syncTab(id);
}

async function loadLanguage(id: string, lang: LanguageInfo) {
  try {
    const ext = await lang.load();
    // Skip if closed, or the language changed while loading.
    if (find(id)?.language === lang.name)
      applyEffects(id, [E().compartments.language.reconfigure(ext)]);
  } catch (e) {
    console.warn(`could not load ${lang.name} grammar`, e);
  }
}

// ---------- editor assists (docs/editor-plan.md) ----------

/** Bumped per tab so a slow load can't overwrite a newer one. */
const assistGen = new Map<string, number>();

/** (Re)build a text tab's assists from its file and the settings. */
async function refreshAssists(id: string): Promise<void> {
  const tab = find(id);
  if (tab?.kind !== "text" || !tab.highlight) return;
  const gen = (assistGen.get(id) ?? 0) + 1;
  assistGen.set(id, gen);
  try {
    const { assistsFor } = await import("./assists");
    const ext = await assistsFor({
      tabId: id,
      source: tab.source,
      path: tab.path,
      langId: tab.langId,
      langName: tab.language,
      readOnly: !!tab.readOnly,
      settings: settings(),
    });
    if (assistGen.get(id) !== gen || find(id)?.kind !== "text") return;
    applyEffects(id, [E().compartments.assists.reconfigure(ext)]);
  } catch (e) {
    console.warn("editor assists failed to load", e);
  }
}

// Turning an assist on or off applies to every open file.
createRoot(() =>
  createEffect(
    on(
      () => ASSIST_KEYS.map((k) => JSON.stringify(settings()[k])).join("|"),
      () => {
        for (const t of store.tabs) if (t.kind === "text") void refreshAssists(t.id);
      },
      { defer: true },
    ),
  ),
);

export interface OpenOptions {
  source?: FileSource;
  line?: number;
  col?: number;
  /** Select this many UTF-16 units from `col` (a search match). */
  length?: number;
  /** Move focus into the editor (default true). */
  focus?: boolean;
}

/** Open a file in a tab (or switch to it if it's already open). */
export async function openFile(path: string, opts: OpenOptions = {}): Promise<void> {
  const source = opts.source ?? "project";
  let tab = store.tabs.find((t) => t.source === source && t.path === path && !t.diff);
  if (!tab) {
    tab = newTab(source, path, "unloaded");
    insertTab(tab);
  }
  await activateTab(tab.id, opts.focus ?? true);
  enforceTabLimit();
  if (opts.line) {
    // A line means the text: leave a preview for the source.
    showSource(tab.id);
    // The tab switch above is the history entry; the jump inside it isn't another.
    const was = navigating;
    navigating = true;
    try {
      goToLine(opts.line, opts.col, opts.length);
    } finally {
      navigating = was;
    }
  }
}

/** Open next to the active tab, like most editors. */
function insertTab(tab: Tab) {
  const idx = store.tabs.findIndex((t) => t.id === activeTabId());
  setStore("tabs", (list) =>
    idx < 0 ? [...list, tab] : [...list.slice(0, idx + 1), tab, ...list.slice(idx + 1)],
  );
}

/**
 * Show the diff of a file. One unpinned diff tab is reused, like a preview,
 * so reviewing many files doesn't pile up tabs. Returns the tab id.
 */
export function openDiff(path: string, staged: boolean, baseline?: string): string {
  let tab = store.tabs.find(
    (t) => t.diff && t.path === path && t.diff.staged === staged && t.diff.baseline === baseline,
  );
  if (!tab) {
    const preview = store.tabs.find((t) => t.diff && !t.pinned);
    if (preview) {
      update(preview.id, (t) => {
        t.path = path;
        t.diff = { staged, baseline };
      });
      tab = preview;
    } else {
      tab = { ...newTab("project", path, "diff"), diff: { staged, baseline } };
      insertTab(tab);
    }
  }
  void activateTab(tab.id, false);
  enforceTabLimit();
  return tab.id;
}

export async function activateTab(id: string, focus = true): Promise<void> {
  const tab = find(id);
  if (!tab) return;
  if (activeTabId() !== id) recordNav();
  update(id, (t) => {
    t.lastActive = ++activationClock;
  });
  setActiveTabId(id);
  // Opening something in the "Terminal" view brings the editor back.
  setEditorVisible(true);
  // Errors are retried: the file may exist again (e.g. an agent re-created it).
  if (tab.kind === "unloaded" || tab.kind === "error") await load(id);
  else if (tab.kind === "loading") await loading.get(id);
  showInView(id);
  if (focus && view && viewTab === id) view.focus();
}

export function cycleTab(delta: 1 | -1): void {
  const list = store.tabs;
  if (list.length < 2) return;
  const i = list.findIndex((t) => t.id === activeTabId());
  const next = list[(i + delta + list.length) % list.length];
  if (next) void activateTab(next.id);
}

/** Close the oldest clean, unpinned, inactive tabs beyond `editor.tabLimit` (design 5d). */
function enforceTabLimit() {
  const limit = settings()["editor.tabLimit"];
  if (!limit) return;
  while (store.tabs.length > limit) {
    const victim = store.tabs
      .filter((t) => !t.pinned && !t.dirty && t.id !== activeTabId())
      .sort((a, b) => a.lastActive - b.lastActive)[0];
    if (!victim) return;
    const { path, source } = victim;
    dropTab(victim.id);
    showToast(`Closed ${fileName(path)} to stay under ${limit} tabs.`, "info", 6000, {
      label: "Reopen",
      run: () => void openFile(path, { source }),
    });
  }
}

// ---------- close ----------

function dropTab(id: string) {
  const list = store.tabs;
  const idx = list.findIndex((t) => t.id === id);
  if (idx < 0) return;
  if (viewTab === id) {
    viewTab = null;
    view?.setState(EMPTY());
    setCursorInfo(null);
  }
  states.delete(id);
  savedDocs.delete(id);
  editorConfigs.delete(id);
  scrolls.delete(id);
  conflicts.delete(id);
  assistGen.delete(id);
  dropProblemCount(id);
  const closing = list[idx];
  if (closing) for (const fn of closedListeners) fn(closing);
  const wasActive = activeTabId() === id;
  setStore("tabs", (l) => l.filter((t) => t.id !== id));
  if (wasActive) {
    // Most recently used remaining tab.
    const next = [...store.tabs].sort((a, b) => b.lastActive - a.lastActive)[0];
    setActiveTabId(null);
    if (next) void activateTab(next.id, false);
  }
}

type CloseChoice = "save" | "discard" | "cancel";

async function askUnsaved(names: string[]): Promise<CloseChoice> {
  const title =
    names.length === 1 ? `Save changes to ${names[0]}?` : `Save changes to ${names.length} files?`;
  return ask<CloseChoice>({
    title,
    body:
      names.length === 1
        ? "Your changes will be lost if you don't save them."
        : `${names.join(", ")} have unsaved changes.`,
    buttons: [
      { label: "Cancel", value: "cancel" },
      { label: "Don't Save", value: "discard", tone: "danger" },
      { label: "Save", value: "save", tone: "primary", default: true },
    ],
    cancelValue: "cancel",
  });
}

/** Close a tab; asks first if it has unsaved edits. Resolves false if cancelled. */
export async function closeTab(id: string): Promise<boolean> {
  const tab = find(id);
  if (!tab) return true;
  if (tab.dirty) {
    const choice = await askUnsaved([fileName(tab.path)]);
    if (choice === "cancel") return false;
    if (choice === "save" && !(await saveTab(id))) return false;
  }
  dropTab(id);
  return true;
}

/** Close every tab (project close). Resolves false if the user cancelled. */
export async function closeAllTabs(): Promise<boolean> {
  const dirty = store.tabs.filter((t) => t.dirty);
  if (dirty.length) {
    const choice = await askUnsaved(dirty.map((t) => fileName(t.path)));
    if (choice === "cancel") return false;
    if (choice === "save") {
      for (const t of dirty) if (!(await saveTab(t.id))) return false;
    }
  }
  for (const t of [...store.tabs]) dropTab(t.id);
  clearNavHistory();
  return true;
}

export function togglePin(id: string): void {
  update(id, (t) => {
    t.pinned = !t.pinned;
  });
}

// ---------- save ----------

const saving = new Map<string, Promise<boolean>>();
const savedListeners = new Set<(path: string) => void>();

const closedListeners = new Set<(tab: Tab) => void>();

/** Called with each tab as it closes (language servers close the document). */
export function onTabClosed(fn: (tab: Tab) => void): () => void {
  closedListeners.add(fn);
  return () => closedListeners.delete(fn);
}

/**
 * Called after tergen saves a project file. The watcher drops our own saves,
 * so anything that tracks file contents (git status) listens here.
 */
export function onSaved(fn: (path: string) => void): () => void {
  savedListeners.add(fn);
  return () => savedListeners.delete(fn);
}

export function saveTab(id: string): Promise<boolean> {
  const running = saving.get(id);
  if (running) return running.then(() => false);
  const p = doSave(id).finally(() => saving.delete(id));
  saving.set(id, p);
  return p;
}

async function doSave(id: string): Promise<boolean> {
  const tab = find(id);
  if (!tab || !stateOf(id) || tab.kind !== "text") return false;
  if (tab.readOnly) {
    showToast(tab.readOnly, "warn");
    return false;
  }
  if (settings()["editor.formatOnSave"] && tab.source === "project" && tab.langId)
    await formatTab(id, { quiet: true });
  const ec = editorConfigs.get(id);
  if (ec) {
    const st = stateOf(id);
    const changes = st ? saveFixes(st.doc.toString(), ec) : [];
    if (changes.length) applyChanges(id, changes, "input.editorconfig");
  }
  const state = stateOf(id);
  if (!state) return false;
  const doc = state.doc;
  const content = doc.toString();
  // A file without line breaks gets LF once it has some.
  const lineEnding: LineEnding =
    tab.lineEnding === "none" && content.includes("\n") ? "lf" : tab.lineEnding;
  try {
    await ipc.writeText({ source: tab.source, path: tab.path, content, lineEnding, bom: tab.bom });
    savedDocs.set(id, doc);
    if (tab.source === "project") for (const fn of savedListeners) fn(tab.path);
    // Saving over a conflict keeps your version.
    if (tab.comparing) applyEffects(id, [E().compartments.merge.reconfigure([])]);
    conflicts.delete(id);
    const current = stateOf(id);
    update(id, (t) => {
      t.lineEnding = lineEnding;
      t.deleted = false;
      t.conflict = false;
      t.comparing = false;
      // Edits typed while the save was in flight keep the tab dirty.
      t.dirty = !current || !doc.eq(current.doc);
    });
    return true;
  } catch (e) {
    showToast(`Couldn't save ${fileName(tab.path)}: ${errorMessage(e)}`, "error", 6000);
    return false;
  }
}

// ---------- live file sync (features.md §6) ----------

/** Tabs that got a watcher update while loading. */
const resync = new Set<string>();
/** Tabs being synced; "again" when another update arrived meanwhile. */
const syncing = new Map<string, "running" | "again">();

/** The files at these paths changed or vanished on disk: bring their tabs up to date. */
export function syncFiles(
  source: FileSource,
  changed: { path: string; kind: "file" | "dir" }[],
  removed: string[],
): void {
  const under = (t: Tab, p: string) => t.path === p || t.path.startsWith(`${p}/`);
  for (const t of store.tabs) {
    if (t.source !== source || t.diff) continue;
    const hit =
      changed.some((c) =>
        c.kind === "file" ? t.path === c.path : t.deleted && under(t, c.path),
      ) || removed.some((r) => under(t, r));
    if (hit) void syncTab(t.id);
  }
}

/** Re-check every open tab (events were lost). */
export function syncAllTabs(): void {
  for (const t of store.tabs) if (!t.diff) void syncTab(t.id);
}

export async function syncTab(id: string): Promise<void> {
  if (syncing.has(id)) {
    syncing.set(id, "again");
    return;
  }
  try {
    do {
      syncing.set(id, "running");
      await syncOnce(id);
    } while (syncing.get(id) === "again");
  } finally {
    syncing.delete(id);
  }
}

async function syncOnce(id: string): Promise<void> {
  // Let our own save finish first; its echo then compares equal.
  await saving.get(id);
  const before = find(id);
  if (!before || before.kind === "unloaded") return; // read fresh when shown
  if (before.kind === "loading") {
    resync.add(id);
    return;
  }
  if (before.kind === "image" || before.kind === "pdf") {
    // Gone: keep what the viewer shows, under the "deleted" banner.
    if (!(await ipc.fileExists(before.path).catch(() => true))) {
      markDeleted(id);
      return;
    }
    // The viewer re-reads the file.
    update(id, (t) => {
      t.rev++;
      t.deleted = false;
    });
    return;
  }
  let content: FileContent;
  try {
    content = await ipc.readText(before.source, before.path);
  } catch (e) {
    if (isIpcError(e) && e.code === "not_found") markDeleted(id);
    else console.warn(`sync ${before.path}`, e);
    return;
  }
  const tab = find(id);
  if (!tab) return;
  if (tab.deleted)
    update(id, (t) => {
      t.deleted = false;
    });

  const state = stateOf(id);
  if (tab.kind !== "text" || content.kind !== "text" || !state) {
    // Binary / too large / error notices, or text that became binary.
    if (!tab.dirty) await load(id);
    else setConflict(id, null, null);
    return;
  }
  const disk = state.toText(content.content);
  const saved = savedDocs.get(id);
  if (disk.eq(state.doc)) {
    // Same as the editor (our own save, or the agent wrote what you typed).
    savedDocs.set(id, state.doc);
    clearConflict(id);
    update(id, (t) => {
      applyMeta(t, content);
      t.dirty = false;
    });
    return;
  }
  if (saved?.eq(disk)) {
    // Touched but not changed, or changed back to what the tab is based on.
    clearConflict(id);
    return;
  }
  if (!tab.dirty) {
    // A change that alters how the file opens (read-only, highlighting) reloads fully.
    if (
      (content.readOnly !== null) !== (tab.readOnly !== null) ||
      content.highlight !== tab.highlight
    )
      await load(id);
    else replaceDoc(id, disk, content);
    return;
  }
  setConflict(id, disk, content);
}

function applyMeta(t: Tab, c: TextContent) {
  t.size = c.size;
  t.lineEnding = c.lineEnding;
  t.bom = c.bom;
  t.encoding = c.encoding;
  t.readOnly = c.readOnly;
}

/**
 * Replace a tab's text with the disk version as a minimal edit, so cursors,
 * selections, folds and scroll stay where they were. Undo brings your text back.
 */
function replaceDoc(id: string, next: Text, content: TextContent) {
  const state = stateOf(id);
  if (!state) return;
  const a = state.doc.toString();
  const b = next.toString();
  const changes = E()
    .diff(a, b, { scanLimit: 5000, timeout: 300 })
    .map((c) => ({ from: c.fromA, to: c.toA, insert: b.slice(c.fromB, c.toB) }));
  savedDocs.set(id, next);
  const spec = { changes, userEvent: "reload" };
  if (id === viewTab && view) view.dispatch(spec);
  else states.set(id, state.update(spec).state);
  update(id, (t) => {
    applyMeta(t, content);
    t.dirty = false;
    if (id !== viewTab) t.rev++;
  });
}

function markDeleted(id: string) {
  clearConflict(id);
  update(id, (t) => {
    t.deleted = true;
  });
}

function setConflict(id: string, disk: Text | null, content: TextContent | null) {
  const tab = find(id);
  if (!tab) return;
  if (disk && content) conflicts.set(id, { doc: disk, content });
  else conflicts.delete(id);
  // Already comparing: compare against the newest disk version.
  if (tab.comparing && disk)
    applyEffects(id, [E().compartments.merge.reconfigure(E().compareExtension(disk))]);
  update(id, (t) => {
    t.conflict = true;
    if (!disk) t.comparing = false;
  });
}

function clearConflict(id: string) {
  const tab = find(id);
  if (!tab?.conflict && !tab?.comparing) return;
  if (tab.comparing) applyEffects(id, [E().compartments.merge.reconfigure([])]);
  conflicts.delete(id);
  update(id, (t) => {
    t.conflict = false;
    t.comparing = false;
  });
}

/** A conflicted tab's disk version can be shown inline. */
export const canCompare = (id: string): boolean => conflicts.has(id);

/**
 * Conflict bar actions. "mine" keeps the editor text (still unsaved, saving
 * overwrites disk); "disk" loads the disk version (undo brings yours back).
 */
export function resolveConflict(id: string, choice: "mine" | "disk"): void {
  const tab = find(id);
  const c = conflicts.get(id);
  if (!tab?.conflict) return;
  if (!c) {
    // No text to compare (became binary, unreadable): reload or keep as is.
    clearConflict(id);
    if (choice === "disk") void load(id);
    return;
  }
  clearConflict(id);
  if (choice === "disk") {
    replaceDoc(id, c.doc, c.content);
    return;
  }
  // Your text stays; the disk version is now what "unsaved" is measured against.
  savedDocs.set(id, c.doc);
  const state = stateOf(id);
  update(id, (t) => {
    t.dirty = !state || !c.doc.eq(state.doc);
  });
}

export function toggleCompare(id: string): void {
  const tab = find(id);
  const c = conflicts.get(id);
  if (!tab || !c) return;
  const on = !tab.comparing;
  applyEffects(id, [E().compartments.merge.reconfigure(on ? E().compareExtension(c.doc) : [])]);
  update(id, (t) => {
    t.comparing = on;
  });
  if (on && view && viewTab === id) view.focus();
}

// ---------- file operations from the explorer ----------

/** A file or folder was renamed: keep its tabs, with the new path. */
export function renamePath(from: string, to: string): void {
  const prefix = `${from}/`;
  for (const t of store.tabs) {
    if (t.source !== "project" || t.diff) continue;
    if (t.path === from || t.path.startsWith(prefix)) {
      const next = to + t.path.slice(from.length);
      update(t.id, (x) => {
        x.path = next;
      });
      const lang = languageFor(next);
      if (lang && lang.name !== t.language && t.kind === "text" && t.highlight) {
        update(t.id, (x) => {
          x.language = lang.name;
          x.langId = lang.id;
        });
        void loadLanguage(t.id, lang);
      }
      if (t.kind === "text") void refreshAssists(t.id);
    }
  }
}

/** A file or folder was deleted: close clean tabs, keep edited ones marked deleted. */
export function removePath(path: string): void {
  const prefix = `${path}/`;
  for (const t of [...store.tabs]) {
    if (t.source !== "project" || t.diff || (t.path !== path && !t.path.startsWith(prefix)))
      continue;
    if (t.dirty)
      update(t.id, (x) => {
        x.deleted = true;
      });
    else dropTab(t.id);
  }
}

/** Language mode picked by the user (status bar / Change Language Mode); null = plain text. */
export function setTabLanguage(id: string, lang: LanguageInfo | null): void {
  if (find(id)?.kind !== "text") return;
  update(id, (x) => {
    x.language = lang?.name ?? null;
    x.langId = lang?.id ?? null;
  });
  if (lang) void loadLanguage(id, lang);
  else applyEffects(id, [E().compartments.language.reconfigure([])]);
  void refreshAssists(id);
}

// ---------- navigation ----------

export function goToLine(line: number, col = 1, length = 0): void {
  if (!view || !viewTab) return;
  const at = cursorInfo();
  if (!at || Math.abs(at.line - line) >= NAV_NEAR_LINES) recordNav();
  const doc = view.state.doc;
  const l = doc.line(Math.min(Math.max(1, line), doc.lines));
  const pos = Math.min(l.from + Math.max(0, col - 1), l.to);
  view.dispatch({
    selection: { anchor: pos, head: Math.min(pos + Math.max(0, length), l.to) },
    effects: E().EditorView.scrollIntoView(pos, { y: "center" }),
  });
  view.focus();
}

// ---------- back / forward ----------

/** A place in the editor, by path so closed tabs reopen. */
interface NavEntry {
  source: FileSource;
  path: string;
  diff: { staged: boolean; baseline?: string } | null;
  line: number;
  col: number;
}

const NAV_LIMIT = 50;
/** Jumps shorter than this within one file are not history entries. */
const NAV_NEAR_LINES = 10;
const [navBack, setNavBack] = createSignal<NavEntry[]>([]);
const [navForward, setNavForward] = createSignal<NavEntry[]>([]);
/** Set while replaying history (or a jump that's part of one), so it isn't recorded. */
let navigating = false;

function here(): NavEntry | null {
  const t = activeTab();
  if (!t) return null;
  const c = t.kind === "text" && viewTab === t.id ? cursorInfo() : null;
  return {
    source: t.source,
    path: t.path,
    diff: t.diff ? { ...t.diff } : null,
    line: c?.line ?? 1,
    col: c?.col ?? 1,
  };
}

const samePlace = (a: NavEntry, b: NavEntry) =>
  a.source === b.source &&
  a.path === b.path &&
  a.diff?.staged === b.diff?.staged &&
  a.diff?.baseline === b.diff?.baseline &&
  Math.abs(a.line - b.line) < NAV_NEAR_LINES;

/** Remember where the editor is, before it moves somewhere else. */
function recordNav() {
  if (navigating) return;
  const h = here();
  if (!h) return;
  const back = navBack();
  const last = back.at(-1);
  if (!last || !samePlace(last, h)) setNavBack([...back.slice(-(NAV_LIMIT - 1)), h]);
  setNavForward([]);
}

export const canGoBack = (): boolean => navBack().length > 0;
export const canGoForward = (): boolean => navForward().length > 0;

export function clearNavHistory(): void {
  setNavBack([]);
  setNavForward([]);
}

/** Go back (-1) or forward (1) through editor locations. */
export async function navigate(delta: -1 | 1): Promise<void> {
  const [from, setFrom, setTo] =
    delta < 0 ? [navBack, setNavBack, setNavForward] : [navForward, setNavForward, setNavBack];
  const target = from().at(-1);
  if (!target) return;
  setFrom(from().slice(0, -1));
  const h = here();
  if (h) setTo((list) => [...list.slice(-(NAV_LIMIT - 1)), h]);
  navigating = true;
  try {
    const d = target.diff;
    if (d) {
      const t = store.tabs.find(
        (x) =>
          x.diff &&
          x.path === target.path &&
          x.diff.staged === d.staged &&
          x.diff.baseline === d.baseline,
      );
      if (t) await activateTab(t.id);
      else openDiff(target.path, d.staged, d.baseline);
      return;
    }
    await openFile(target.path, { source: target.source });
    const t = activeTab();
    if (t?.kind === "text" && viewTab === t.id) goToLine(target.line, target.col);
  } finally {
    navigating = false;
  }
}

export function openFind(replace: boolean): void {
  if (!view || !viewTab) return;
  showSource(viewTab);
  E().openSearchPanel(view);
  if (replace) {
    queueMicrotask(() => {
      view?.dom.querySelector<HTMLInputElement>(".cm-search input[name=replace]")?.focus();
    });
  }
}

/** Lines in the active editor (0 when no text file is shown). */
export function lineCount(): number {
  return view && viewTab ? view.state.doc.lines : 0;
}

// ---------- persistence ----------

export interface SavedTabs {
  tabs: { source: FileSource; path: string; pinned: boolean; view?: string | null }[];
  active: string | null;
}

export function serializeTabs(): SavedTabs {
  // Diffs are views of git state at a moment; they aren't restored.
  const active = activeTab();
  return {
    tabs: store.tabs
      .filter((t) => !t.diff)
      .map((t) => ({ source: t.source, path: t.path, pinned: t.pinned, view: t.view })),
    active: active && !active.diff ? tabKey(active.source, active.path) : null,
  };
}

/** Restore tabs without reading files; each loads when first shown. */
export function restoreTabs(saved: SavedTabs | null | undefined): void {
  if (!saved?.tabs?.length) return;
  const list = saved.tabs.map((t) => ({
    ...newTab(t.source, t.path, "unloaded"),
    pinned: t.pinned,
    view: typeof t.view === "string" ? t.view : null,
  }));
  setStore("tabs", list);
  const active = list.find((t) => tabKey(t.source, t.path) === saved.active) ?? list[0];
  if (active) void activateTab(active.id, false);
}

// ---------- viewers (Markdown preview, JSON tree, …) ----------

/** The viewer mode a tab is in, or null when the file has no viewer. */
export function viewMode(t: Tab): string | null {
  if (t.kind !== "text" || t.diff) return null;
  const kind = viewerFor(t.path);
  return kind ? (t.view ?? defaultMode(kind)) : null;
}

export function setViewMode(id: string, mode: string): void {
  const t = find(id);
  if (!t) return;
  const kind = viewerFor(t.path);
  update(id, (x) => {
    x.view = kind && mode === defaultMode(kind) ? null : mode;
  });
}

/** Make the editor visible for a tab whose viewer hides it (go to line, find). */
export function showSource(id: string): void {
  const t = find(id);
  if (t?.kind !== "text") return;
  const mode = viewMode(t);
  if (mode && !showsSource(mode)) setViewMode(id, "source");
}

/** Show a line of the tab's text in the editor (from a viewer row). */
export function revealLine(id: string, line: number): void {
  showSource(id);
  void activateTab(id).then(() => {
    // The editor was hidden: let it lay out before scrolling.
    requestAnimationFrame(() => {
      view?.requestMeasure();
      if (viewTab === id) goToLine(line);
    });
  });
}

/** Apply edits to a tab, visible or in the background, as one undo step. */
function applyChanges(
  id: string,
  changes: { from: number; to: number; insert: string }[],
  userEvent: string,
) {
  const state = stateOf(id);
  if (!state) return;
  const spec = { changes, userEvent };
  if (id === viewTab && view) view.dispatch(spec);
  else {
    const next = state.update(spec).state;
    states.set(id, next);
    update(id, (x) => {
      x.dirty = !savedDocs.get(id)?.eq(next.doc);
      x.rev++;
    });
  }
}

/** Replace a text tab's whole document as one undoable edit (JSON Format…). */
export function replaceText(id: string, text: string, userEvent = "input.format"): boolean {
  const t = find(id);
  const state = stateOf(id);
  if (!t || !state || t.kind !== "text" || t.readOnly) return false;
  const a = state.doc.toString();
  if (a === text) return true;
  const changes = E()
    .diff(a, text, { scanLimit: 5000, timeout: 300 })
    .map((c) => ({ from: c.fromA, to: c.toA, insert: text.slice(c.fromB, c.toB) }));
  applyChanges(id, changes, userEvent);
  return true;
}

/** The formatter may change indentation: guess it again so typing matches. */
function redetectIndent(id: string, text: string) {
  const t = find(id);
  if (!t?.highlight) return;
  const s = settings();
  const detected = detectIndent(text, {
    tabs: !s["editor.insertSpaces"],
    size: s["editor.tabSize"],
  });
  const { indent } = applyIndent(editorConfigs.get(id) ?? null, detected, s["editor.tabSize"]);
  if (indent.tabs === t.indent.tabs && indent.size === t.indent.size) return;
  update(id, (x) => {
    x.indent = indent;
  });
  applyEffects(id, [
    E().compartments.indent.reconfigure(E().indentExtension(indent, tabSizeOf(id))),
  ]);
}

/**
 * Format a tab with the project's formatter (editor-plan.md feature 7),
 * applied as a minimal diff: one undo step, cursors stay put. `quiet` (format
 * on save) says nothing when no formatter is installed or it rejects the file.
 */
export async function formatTab(id: string, opts: { quiet?: boolean } = {}): Promise<boolean> {
  const t = find(id);
  const state = stateOf(id);
  if (!t || !state || t.kind !== "text" || t.readOnly || t.source !== "project") return false;
  const before = state.doc;
  try {
    const { assistsIpc } = await import("../ipc/assists");
    const r = await assistsIpc.formatText(
      t.path,
      t.langId ?? "",
      t.language ?? "this file",
      before.toString(),
    );
    if (r.kind === "missing") {
      if (!opts.quiet) showToast(r.hint, "info", 6000);
      return false;
    }
    // Typed while formatting: the result is for older text.
    if (!stateOf(id)?.doc.eq(before)) return false;
    if (!replaceText(id, r.text, "input.format")) return false;
    redetectIndent(id, r.text);
    return true;
  } catch (e) {
    // Format on save: a file the formatter rejects (half-typed code) still saves, quietly.
    if (opts.quiet) console.warn("format on save", e);
    else showToast(errorMessage(e), "error", 8000);
    return false;
  }
}

/** A text tab's current contents. */
export function tabDoc(id: string): string | null {
  return stateOf(id)?.doc.toString() ?? null;
}

/** Test hook: type into a background tab without a view. */
export const __testing = {
  type(id: string, insert: string, at = 0): void {
    const s = states.get(id);
    if (!s) throw new Error("tab has no background state");
    const next = s.update({ changes: { from: at, insert } }).state;
    states.set(id, next);
    update(id, (t) => {
      t.dirty = !savedDocs.get(id)?.eq(next.doc);
    });
  },
};
