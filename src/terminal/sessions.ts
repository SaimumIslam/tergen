/**
 * Terminal sessions: UI state (tabs, status) plus one xterm.js instance per
 * session. Terminals stay alive while their tab is hidden, so scrollback and
 * running programs survive switching tabs or hiding the panel.
 */
import type { FitAddon } from "@xterm/addon-fit";
import type { Terminal } from "@xterm/xterm";
import { batch, createEffect, createRoot, createSignal, on } from "solid-js";
import { createStore, produce } from "solid-js/store";
import { platform, showToast, terminalVisible } from "../app/state";
import { openFile } from "../editor/tabs";
import {
  EVENTS,
  errorMessage,
  ipc,
  isIpcError,
  listen,
  type SessionExit,
  type Worktree,
} from "../ipc";
import { project } from "../project/store";
import { settings } from "../settings/store";
import { activeTheme } from "../theme/active";
import { pathFrom, relativeTo, shellQuote } from "./context";
import { nextDefaultName } from "./format";
import { cwdFromOsc7, findLinks, notificationFromOsc } from "./links";
import { profileById, shortName } from "./profiles";
import { xtermTheme } from "./theme";

/** "idle": restored from the last run, not started yet (design 1d). */
export type SessionStatus = "idle" | "starting" | "running" | "exited" | "failed";

export interface Session {
  id: string;
  /** Profile label shown on the tab ("Claude", "Shell"). */
  profile: string;
  /** Profile id passed to the backend ("shell", "claude", "custom:Backend"). */
  profileId: string;
  /** Name given by default ("Shell 2"); shown when there is no custom name. */
  defaultName: string;
  customName?: string;
  status: SessionStatus;
  backendId?: number;
  command?: string;
  /** Current directory: where it started, then what the shell reports (OSC 7). */
  cwd?: string;
  /** Directory requested at creation; restarts use it again. */
  startCwd?: string;
  startedAt?: number;
  exit?: { code: number | null; signal: string | null; at: number };
  error?: string;
  /** The profile's command isn't on PATH (designs 2e / 6a). */
  notFound?: boolean;
  /** Restored from the last run: when tergen closed it (design 1d). */
  restoredFrom?: { at: number };
  /** Bell or OSC 9/777 while the session wasn't being looked at (§3.4). */
  attention?: { message: string; at: number };
  /** Runs in its own git worktree (Phase 11): branch and checkout. */
  worktree?: Worktree;
}

export const sessionName = (s: Session): string => s.customName || s.defaultName;

const [store, setStore] = createStore<{ sessions: Session[] }>({ sessions: [] });
const [activeId, setActiveId] = createSignal<string | null>(null);
/** Session waiting for "Stop and close?" confirmation. */
const [confirmClose, setConfirmClose] = createSignal<{ id: string; program: string } | null>(null);
const [renamingId, setRenamingId] = createSignal<string | null>(null);
/** Last terminal that had keyboard focus: where context is sent (§4). */
const [lastFocusedId, setLastFocusedId] = createSignal<string | null>(null);

/**
 * Split view (design 2a): the sessions shown side by side, in order, or null.
 * Two to MAX_SPLIT panes (V1.1 lifts the V1 limit of 2).
 */
const [split, setSplit] = createSignal<string[] | null>(null);
export const MAX_SPLIT = 4;

export { activeId, confirmClose, renamingId, setConfirmClose, setRenamingId, split };

/** Whether a session is on screen (the active one, or a pane of the split). */
export const isVisible = (id: string): boolean => activeId() === id || !!split()?.includes(id);

/**
 * Add a pane: the next session not on screen (a new one if there is none).
 * Returns false at MAX_SPLIT.
 */
export function splitAdd(newOne: () => string): boolean {
  const current = activeId();
  if (!current) return false;
  const panes = split() ?? [current];
  if (panes.length >= MAX_SPLIT) return false;
  const list = store.sessions;
  const i = list.findIndex((x) => x.id === current);
  const rotated = [...list.slice(i + 1), ...list.slice(0, Math.max(0, i))];
  const other = rotated.find((x) => !panes.includes(x.id));
  batch(() => {
    // A new session would otherwise replace the focused pane (showInPane).
    setSplit(null);
    const id = other ? other.id : newOne();
    setSplit([...panes, id]);
    activate(id);
  });
  queueMicrotask(refitVisible);
  return true;
}

/** Back to one session: the focused pane stays. */
export function unsplit(): void {
  if (!split()) return;
  setSplit(null);
  queueMicrotask(refitVisible);
}

/** Take one pane out of the split (the session keeps running in its tab). */
export function removeFromSplit(id: string): void {
  const panes = split();
  if (!panes?.includes(id)) return;
  const rest = panes.filter((x) => x !== id);
  batch(() => {
    setSplit(rest.length > 1 ? rest : null);
    if (activeId() === id) setActiveId(rest[0] ?? null);
  });
  queueMicrotask(refitVisible);
  focusActiveTerminal();
}

/** Move a tab to `index` in the strip (drag to reorder, Move Left/Right). */
export function moveSession(id: string, index: number): void {
  const list = store.sessions;
  const from = list.findIndex((x) => x.id === id);
  if (from < 0) return;
  const to = Math.max(0, Math.min(list.length - 1, index));
  if (from === to) return;
  setStore("sessions", (l) => {
    const next = [...l];
    const [item] = next.splice(from, 1);
    if (item) next.splice(to, 0, item);
    return next;
  });
}

export function moveActive(delta: 1 | -1): void {
  const id = activeId();
  const i = store.sessions.findIndex((x) => x.id === id);
  if (id && i >= 0) moveSession(id, i + delta);
}

function refitVisible() {
  for (const [id, rt] of runtimes) if (isVisible(id)) fitNow(rt);
}
export const sessions = (): Session[] => store.sessions;
export const activeSession = (): Session | undefined =>
  store.sessions.find((s) => s.id === activeId());

let nextUiId = 1;

interface Runtime {
  term: Terminal;
  fit: FitAddon;
  host: HTMLElement;
  observer: ResizeObserver;
  /** Bytes received before the backend id was known; acked once it is. */
  pendingAck: number;
}

const runtimes = new Map<string, Runtime>();

/**
 * xterm.js is loaded as a separate chunk after first paint, so it never
 * delays startup (features.md §14.1).
 */
let xtermModules: Promise<typeof import("./xterm-modules")> | undefined;
const loadXterm = () => {
  xtermModules ??= import("./xterm-modules");
  return xtermModules;
};

function update(id: string, fn: (s: Session) => void) {
  setStore(
    "sessions",
    (s) => s.id === id,
    produce((s) => fn(s)),
  );
}

function find(id: string): Session | undefined {
  return store.sessions.find((s) => s.id === id);
}

// ---------- xterm options from settings ----------

function terminalOptions() {
  const s = settings();
  return {
    fontFamily: `"${s["terminal.fontFamily"]}", "Geist Mono", ui-monospace, monospace`,
    fontSize: s["terminal.fontSize"],
    lineHeight: s["terminal.lineHeight"],
    scrollback: s["terminal.scrollback"],
    theme: xtermTheme(activeTheme()),
  };
}

// Apply settings changes (theme, fonts, scrollback) to every open terminal.
createRoot(() =>
  createEffect(
    on(
      terminalOptions,
      (opts) => {
        for (const rt of runtimes.values()) {
          Object.assign(rt.term.options, opts);
          fitNow(rt);
        }
      },
      { defer: true },
    ),
  ),
);

// ---------- lifecycle ----------

/**
 * Create a session tab. Its terminal starts when `attach` mounts it, unless
 * `restoredAt` is given: then it waits for Start (design 1d).
 */
export function newSession(
  opts: {
    cwd?: string;
    profile?: string;
    customName?: string;
    restoredAt?: number;
    worktree?: Worktree;
  } = {},
): string {
  const profileId = opts.profile ?? "shell";
  const profile = shortName(profileById(profileId), profileId === "shell" ? "Shell" : profileId);
  const id = `s${nextUiId++}`;
  const taken = store.sessions.map(sessionName);
  const restored = opts.restoredAt !== undefined;
  setStore("sessions", (list) => [
    ...list,
    {
      id,
      profile,
      profileId,
      defaultName: nextDefaultName(profile, taken),
      customName: opts.customName,
      status: restored ? "idle" : "starting",
      cwd: opts.worktree?.cwd ?? opts.cwd,
      startCwd: restored || opts.worktree ? (opts.worktree?.cwd ?? opts.cwd) : undefined,
      worktree: opts.worktree,
      restoredFrom: restored ? { at: opts.restoredAt as number } : undefined,
    },
  ]);
  showInPane(id);
  return id;
}

/**
 * Open a shell tab named `name` and run `command` in it once the shell is up
 * (Containers view: logs, attach a shell, run an image).
 */
export function runInTerminal(command: string, name: string): string {
  const id = newSession({ cwd: project()?.root, customName: name });
  let tries = 0;
  const go = () => {
    const s = find(id);
    if (s?.status === "running" && s.backendId !== undefined) {
      // A little delay so the prompt is drawn before the command echoes.
      const backend = s.backendId;
      setTimeout(() => ipc.sessionWrite(backend, { data: `${command}\r` }).catch(() => {}), 150);
    } else if (s && ++tries < 100) setTimeout(go, 100);
  };
  go();
  return id;
}

/** Start a restored (idle) session. */
export function startSession(id: string): void {
  const s = find(id);
  if (s?.status !== "idle") return;
  update(id, (x) => {
    x.restoredFrom = undefined;
  });
  if (runtimes.has(id)) {
    void start(id);
    runtimes.get(id)?.term.focus();
  } else {
    update(id, (x) => {
      x.status = "starting";
    });
  }
}

export const idleSessions = (): Session[] => store.sessions.filter((s) => s.status === "idle");

/** Mount the session's terminal into `host` and start its process. */
export async function attach(id: string, host: HTMLElement): Promise<void> {
  if (runtimes.has(id)) return;
  const { Terminal, FitAddon, Unicode11Addon, WebglAddon } = await loadXterm();
  if (runtimes.has(id) || !find(id)) return; // closed while loading
  const term = new Terminal({
    ...terminalOptions(),
    allowProposedApi: true,
    cursorBlink: false,
    drawBoldTextInBrightColors: false,
    macOptionIsMeta: false,
    macOptionClickForcesSelection: true,
    rightClickSelectsWord: platform === "mac",
    scrollOnUserInput: true,
  });
  const fit = new FitAddon();
  term.loadAddon(fit);
  const unicode = new Unicode11Addon();
  term.loadAddon(unicode);
  term.unicode.activeVersion = "11";
  term.open(host);
  // Copied files paste as paths; images go to the agent (see pasteInto).
  // Capture phase: runs before xterm's own textarea handler.
  host.addEventListener(
    "paste",
    (e) => {
      const text = e.clipboardData?.getData("text/plain") ?? "";
      e.preventDefault();
      e.stopPropagation();
      void pasteInto(id, term, text);
    },
    true,
  );
  try {
    const webgl = new WebglAddon();
    webgl.onContextLoss(() => webgl.dispose()); // falls back to the DOM renderer
    term.loadAddon(webgl);
  } catch (e) {
    console.warn("WebGL renderer unavailable; using DOM renderer", e);
  }

  const rt: Runtime = {
    term,
    fit,
    host,
    pendingAck: 0,
    observer: new ResizeObserver(() => requestAnimationFrame(() => fitNow(rt))),
  };
  runtimes.set(id, rt);
  rt.observer.observe(host);
  fitNow(rt);

  term.onData((data) => {
    const s = find(id);
    // Restored tab: Enter starts it (design 1d: "Start ↵").
    if (s?.status === "idle") {
      if (data === "\r") startSession(id);
      return;
    }
    if (s?.status === "running" && s.backendId !== undefined) {
      ipc.sessionWrite(s.backendId, { data }).catch(() => {});
    }
  });
  term.onBinary((data) => {
    const s = find(id);
    if (s?.status === "running" && s.backendId !== undefined) {
      const bytes = Array.from(data, (c) => c.charCodeAt(0) & 0xff);
      ipc.sessionWrite(s.backendId, { bytes }).catch(() => {});
    }
  });
  term.textarea?.addEventListener("focus", () => {
    setLastFocusedId(id);
    clearAttention(id);
    // Focusing another pane of the split makes it the active session.
    if (split()?.includes(id) && activeId() !== id) setActiveId(id);
  });
  installSequences(id, term);
  installLinks(id, term);
  term.onResize(({ cols, rows }) => {
    const s = find(id);
    if (s?.status === "running" && s.backendId !== undefined) {
      ipc.sessionResize(s.backendId, cols, rows).catch(() => {});
    }
  });

  if (find(id)?.status !== "idle") void start(id);
  if (activeId() === id) queueMicrotask(() => term.focus());
}

function fitNow(rt: Runtime) {
  // Hidden tabs have no size; they are fitted when shown.
  if (rt.host.clientWidth === 0 || rt.host.clientHeight === 0) return;
  try {
    rt.fit.fit();
  } catch {
    // Not rendered yet.
  }
}

async function start(id: string): Promise<void> {
  const rt = runtimes.get(id);
  const s = find(id);
  if (!rt || !s) return;
  update(id, (x) => {
    x.status = "starting";
    x.exit = undefined;
    x.error = undefined;
    x.notFound = undefined;
  });

  let backendId: number | undefined;
  const ack = (n: number) => {
    if (backendId === undefined) rt.pendingAck += n;
    else ipc.sessionAck(backendId, n).catch(() => {});
  };

  try {
    const info = await ipc.sessionSpawn(
      { cwd: s.startCwd ?? s.cwd, profile: s.profileId, cols: rt.term.cols, rows: rt.term.rows },
      (bytes) => rt.term.write(bytes, () => ack(bytes.length)),
    );
    backendId = info.id;
    if (!find(id)) {
      // Tab was closed while starting.
      void ipc.sessionClose(info.id);
      return;
    }
    update(id, (x) => {
      x.backendId = info.id;
      x.command = info.command;
      x.startCwd ??= x.cwd;
      x.cwd = info.cwd;
      x.status = "running";
      x.startedAt = Date.now();
    });
    if (rt.pendingAck) {
      ack(rt.pendingAck);
      rt.pendingAck = 0;
    }
    // The terminal may have been resized while the process was starting.
    if (rt.term.cols !== 0) void ipc.sessionResize(info.id, rt.term.cols, rt.term.rows);
  } catch (e) {
    update(id, (x) => {
      x.status = "failed";
      x.error = errorMessage(e);
      x.notFound = isIpcError(e) && e.code === "command_not_found";
    });
  }
}

/** Process ended on its own (or was killed). Scrollback stays. */
function onExit(e: SessionExit) {
  const s = store.sessions.find((x) => x.backendId === e.id);
  if (!s) return;
  update(s.id, (x) => {
    x.status = "exited";
    x.exit = { code: e.code, signal: e.signal, at: Date.now() };
  });
}

void listen<SessionExit>(EVENTS.sessionExit, onExit);

/** Restart an exited or failed session in the same tab, keeping scrollback. */
export function restartSession(id: string): void {
  const s = find(id);
  const rt = runtimes.get(id);
  if (!s || !rt || (s.status !== "exited" && s.status !== "failed")) return;
  rt.term.write("\r\n\x1b[2m── restarted ──\x1b[0m\r\n\r\n");
  void start(id);
  rt.term.focus();
}

/** Send Ctrl+C to the session's foreground program (servers popover: Stop). */
export function interruptSession(id: string): void {
  const s = find(id);
  if (s?.status === "running" && s.backendId !== undefined)
    ipc.sessionWrite(s.backendId, { data: "\x03" }).catch(() => {});
}

/** Sessions with a server restart in progress (a second click is ignored). */
const restarting = new Set<string>();

/** Poll every 100ms until `done`, for up to `ms`. */
async function until(done: () => boolean | Promise<boolean>, ms: number): Promise<boolean> {
  for (let waited = 0; waited < ms; waited += 100) {
    await new Promise((r) => setTimeout(r, 100));
    if (await done()) return true;
  }
  return false;
}

/**
 * Restart a server (servers popover). In a shell: only when the server is the
 * foreground job. Ctrl+C, wait for it to exit, then run the last command again
 * (↑ Enter). Otherwise the last history entry is some other command, so nothing
 * is sent. A profile process: Ctrl+C, then restart it once it has exited.
 */
export async function restartServer(id: string): Promise<void> {
  const s = find(id);
  if (!s || s.backendId === undefined || restarting.has(id)) return;
  const backend = s.backendId;
  restarting.add(id);
  try {
    if (s.profileId !== "shell") {
      interruptSession(id);
      if (await until(() => find(id)?.status === "exited", 3000)) restartSession(id);
      return;
    }
    // Asked now: the popover's last poll may be seconds old.
    const [server] = await ipc.sessionPorts([backend]);
    if (!server?.foreground) {
      showToast("The server isn't the terminal's foreground job. Restart it by hand.", "warn");
      return;
    }
    interruptSession(id);
    const idle = async () => (await ipc.sessionBusy(backend)) === null;
    if (!(await until(idle, 5000))) {
      showToast("The server didn't stop, so it wasn't restarted.", "warn");
      return;
    }
    // A little delay so the prompt is drawn first.
    await new Promise((r) => setTimeout(r, 200));
    if (find(id)?.status === "running") await ipc.sessionWrite(backend, { data: "\x1b[A\r" });
  } catch (e) {
    showToast(errorMessage(e), "error");
  } finally {
    restarting.delete(id);
  }
}

/**
 * Close a tab. A running session with a busy foreground program (anything
 * but the idle shell) asks first, unless `force`.
 */
const closedListeners = new Set<(s: Session, quiet: boolean) => void>();

/** Called after a session's tab is gone (worktree sessions offer cleanup). */
export function onSessionClosed(fn: (s: Session, quiet: boolean) => void): () => void {
  closedListeners.add(fn);
  return () => closedListeners.delete(fn);
}

/** `quiet`: the project is closing; nothing to ask about afterwards. */
export async function closeSession(id: string, force = false, quiet = false): Promise<void> {
  const s = find(id);
  if (!s) return;
  if (!force && s.status === "running" && s.backendId !== undefined) {
    const program = await ipc.sessionBusy(s.backendId).catch(() => null);
    if (program) {
      setConfirmClose({ id, program });
      return;
    }
  }
  setConfirmClose(null);
  const backendId = s.status === "running" || s.status === "starting" ? s.backendId : undefined;

  // Pick the neighbour to activate before removing.
  const list = store.sessions;
  const idx = list.findIndex((x) => x.id === id);
  const panes = split();
  if (panes?.includes(id)) {
    // Closing a pane leaves the others on screen (one left = no split).
    const rest = panes.filter((x) => x !== id);
    setSplit(rest.length > 1 ? rest : null);
    if (activeId() === id) setActiveId(rest[0] ?? null);
    queueMicrotask(refitVisible);
  } else if (activeId() === id) {
    const next = list[idx + 1] ?? list[idx - 1];
    setActiveId(next?.id ?? null);
  }
  const closed = { ...s };
  setStore("sessions", (l) => l.filter((x) => x.id !== id));
  disposeRuntime(id);
  for (const fn of closedListeners) fn(closed, quiet);
  if (backendId !== undefined) {
    ipc.sessionClose(backendId).catch((e) => showToast(errorMessage(e), "error"));
  }
  focusActiveTerminal();
}

function disposeRuntime(id: string) {
  const rt = runtimes.get(id);
  if (!rt) return;
  rt.observer.disconnect();
  rt.term.dispose();
  runtimes.delete(id);
}

/** Make `id` active; outside the split it replaces the focused pane. */
function showInPane(id: string) {
  const panes = split();
  const current = activeId();
  if (panes && !panes.includes(id) && current) {
    setSplit(panes.map((x) => (x === current ? id : x)));
  }
  setActiveId(id);
}

export function activate(id: string): void {
  if (!find(id)) return;
  showInPane(id);
  clearAttention(id);
  queueMicrotask(() => {
    const rt = runtimes.get(id);
    if (rt) {
      fitNow(rt);
      rt.term.focus();
    }
  });
}

export function cycle(delta: 1 | -1): void {
  const list = store.sessions;
  if (list.length < 2) return;
  const idx = list.findIndex((s) => s.id === activeId());
  const next = list[(idx + delta + list.length) % list.length];
  if (next) activate(next.id);
}

export function rename(id: string, name: string): void {
  const trimmed = name.trim();
  update(id, (s) => {
    s.customName = trimmed && trimmed !== s.defaultName ? trimmed : undefined;
  });
}

export function focusActiveTerminal(): boolean {
  const id = activeId();
  const rt = id ? runtimes.get(id) : undefined;
  if (!rt) return false;
  rt.term.focus();
  return true;
}

export async function copySelection(): Promise<void> {
  const id = activeId();
  const text = id ? runtimes.get(id)?.term.getSelection() : "";
  if (text) await ipc.clipboardWrite(text);
}

export async function pasteClipboard(): Promise<void> {
  const id = activeId();
  const rt = id ? runtimes.get(id) : undefined;
  if (!id || !rt) return;
  const text = await ipc.clipboardRead().catch(() => "");
  await pasteInto(id, rt.term, text);
}

/**
 * Paste the clipboard. Copied files insert their quoted paths (relative to the
 * session's directory when inside the project). An image (no text) sends an
 * empty bracketed paste, the signal agents like Claude Code use to read the
 * image from the clipboard themselves, as in VS Code's terminal. Otherwise
 * `text` pastes; term.paste applies bracketed paste when the program asked
 * for it.
 */
async function pasteInto(id: string, term: Terminal, text: string): Promise<void> {
  const clip = await ipc.clipboardPasteKind().catch(() => ({ kind: "text" }) as const);
  if (clip.kind === "files") {
    const root = project()?.root;
    const cwd = find(id)?.cwd;
    const quoted = clip.paths.map((p) => {
      const rel = root ? relativeTo(root, p) : null;
      return shellQuote(root && rel ? pathFrom(rel, root, cwd) : p);
    });
    term.paste(`${quoted.join(" ")} `);
    return;
  }
  if (clip.kind === "image") {
    if (term.modes.bracketedPasteMode) term.input("\x1b[200~\x1b[201~", true);
    return;
  }
  if (text) term.paste(text);
}

// ---------- attention, cwd (features.md §3.4) ----------

/** The session is on screen and the window has focus. */
function isWatched(id: string): boolean {
  return activeId() === id && terminalVisible() && document.hasFocus();
}

export function clearAttention(id: string): void {
  if (find(id)?.attention) update(id, (x) => (x.attention = undefined));
}

export const attentionSessions = (): Session[] => store.sessions.filter((s) => s.attention);

const lastNotified = new Map<string, number>();
/** Session whose OS notification was shown last; focusing the window opens it. */
let notifiedSession: { id: string; at: number } | null = null;

function raiseAttention(id: string, message: string) {
  const s = find(id);
  if (!s) return;
  const windowFocused = document.hasFocus();
  if (!isWatched(id)) update(id, (x) => (x.attention = { message, at: Date.now() }));
  if (windowFocused || !settings()["agent.notifications"]) return;
  // Agents ring more than once per prompt; one notification per few seconds.
  const now = Date.now();
  if (now - (lastNotified.get(id) ?? 0) < 5000) return;
  lastNotified.set(id, now);
  notifiedSession = { id, at: now };
  void ipc.notify(sessionName(s), message).catch(() => {});
}

// Clicking a notification brings the window forward; show that session.
window.addEventListener("focus", () => {
  const n = notifiedSession;
  notifiedSession = null;
  if (n && Date.now() - n.at < 60_000 && find(n.id)?.attention) activate(n.id);
  else {
    const id = activeId();
    if (id && terminalVisible()) clearAttention(id);
  }
});

function installSequences(id: string, term: Terminal) {
  term.onBell(() => raiseAttention(id, "needs input"));
  term.parser.registerOscHandler(9, (data) => {
    const n = notificationFromOsc(9, data);
    if (n) raiseAttention(id, n.body || "needs input");
    return !!n;
  });
  term.parser.registerOscHandler(777, (data) => {
    const n = notificationFromOsc(777, data);
    if (n) raiseAttention(id, [n.title, n.body].filter(Boolean).join(": ") || "needs input");
    return !!n;
  });
  term.parser.registerOscHandler(7, (data) => {
    const cwd = cwdFromOsc7(data);
    if (cwd) update(id, (x) => (x.cwd = cwd));
    return true;
  });
}

// ---------- clickable output (features.md §3.5) ----------

type Resolved = { path: string } | null;
const resolveCache = new Map<string, { at: number; value: Promise<Resolved> }>();
const RESOLVE_TTL = 10_000;

/** Batch path lookups for one line into one backend call. */
function resolvePaths(cwd: string, paths: string[]): Promise<Resolved[]> {
  const now = Date.now();
  const missing: string[] = [];
  for (const p of paths) {
    const hit = resolveCache.get(`${cwd}\0${p}`);
    if (!hit || now - hit.at > RESOLVE_TTL) missing.push(p);
  }
  if (missing.length) {
    const batch = ipc.terminalResolvePaths(cwd, missing).catch(() => missing.map(() => null));
    missing.forEach((p, i) => {
      resolveCache.set(`${cwd}\0${p}`, { at: now, value: batch.then((r) => r[i] ?? null) });
    });
    if (resolveCache.size > 2000) resolveCache.clear();
  }
  return Promise.all(
    paths.map((p) => resolveCache.get(`${cwd}\0${p}`)?.value ?? Promise.resolve(null)),
  );
}

function installLinks(id: string, term: Terminal) {
  term.registerLinkProvider({
    provideLinks(y, callback) {
      const line = term.buffer.active.getLine(y - 1);
      if (!line) return callback(undefined);
      // String index → cell column, so wide characters don't shift links.
      let text = "";
      const cellAt: number[] = [];
      for (let x = 0; x < term.cols; x++) {
        const cell = line.getCell(x);
        if (!cell || cell.getWidth() === 0) continue;
        const chars = cell.getChars() || " ";
        for (let i = 0; i < chars.length; i++) cellAt.push(x);
        text += chars;
      }
      const matches = findLinks(text.trimEnd());
      if (!matches.length) return callback(undefined);
      const range = (start: number, end: number) => ({
        start: { x: (cellAt[start] ?? 0) + 1, y },
        end: { x: (cellAt[end - 1] ?? 0) + 1, y },
      });
      const links = matches
        .filter((m) => m.kind === "url")
        .map((m) => ({
          range: range(m.start, m.end),
          text: m.text,
          decorations: { underline: true, pointerCursor: true },
          activate: () =>
            void ipc.openUrl(m.text).catch((e) => showToast(errorMessage(e), "error")),
        }));
      const paths = matches.filter((m) => m.kind === "path");
      const cwd = find(id)?.cwd ?? project()?.root;
      if (!paths.length || !cwd || !project()) return callback(links.length ? links : undefined);
      void resolvePaths(
        cwd,
        paths.map((m) => m.path as string),
      ).then((resolved) => {
        paths.forEach((m, i) => {
          const r = resolved[i];
          if (!r) return;
          links.push({
            range: range(m.start, m.end),
            text: m.text,
            decorations: { underline: true, pointerCursor: true },
            activate: () => void openFile(r.path, { line: m.line, col: m.col }),
          });
        });
        callback(links.length ? links : undefined);
      });
    },
  });
}

// ---------- sending context (features.md §4) ----------

/** Where context goes: the last focused live session, else the active one. */
export function sendTarget(): Session | undefined {
  const live = (s: Session | undefined) => (s?.status === "running" ? s : undefined);
  const last = lastFocusedId();
  return (
    live(last ? find(last) : undefined) ??
    live(activeSession()) ??
    store.sessions.find((s) => s.status === "running")
  );
}

/**
 * Insert text into a session without pressing Enter. xterm's paste wraps it
 * in bracketed paste when the program asked for that, so newlines inside
 * are never executed; the trailing newline is always stripped.
 */
export function insertText(id: string, text: string): boolean {
  const rt = runtimes.get(id);
  const s = find(id);
  if (!rt || s?.status !== "running") return false;
  rt.term.paste(text.replace(/\r?\n$/, ""));
  return true;
}

/** Shown in tooltips while dragging; null without a running session. */
export function sessionAt(x: number, y: number): Session | undefined {
  const el = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-session]");
  const id = el?.dataset.session;
  const s = id ? find(id) : undefined;
  return s?.status === "running" ? s : undefined;
}
