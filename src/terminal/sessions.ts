/**
 * Terminal sessions: UI state (tabs, status) plus one xterm.js instance per
 * session. Terminals stay alive while their tab is hidden, so scrollback and
 * running programs survive switching tabs or hiding the panel.
 */
import type { FitAddon } from "@xterm/addon-fit";
import type { Terminal } from "@xterm/xterm";
import { createEffect, createRoot, createSignal, on } from "solid-js";
import { createStore, produce } from "solid-js/store";
import { platform, showToast } from "../app/state";
import { EVENTS, errorMessage, ipc, listen, type SessionExit } from "../ipc";
import { settings } from "../settings/store";
import { resolveTheme } from "../theme";
import { nextDefaultName } from "./format";
import { xtermTheme } from "./theme";

export type SessionStatus = "starting" | "running" | "exited" | "failed";

export interface Session {
  id: string;
  profile: string;
  /** Name given by default ("Shell 2"); shown when there is no custom name. */
  defaultName: string;
  customName?: string;
  status: SessionStatus;
  backendId?: number;
  command?: string;
  cwd?: string;
  startedAt?: number;
  exit?: { code: number | null; signal: string | null; at: number };
  error?: string;
}

export const sessionName = (s: Session): string => s.customName || s.defaultName;

const [store, setStore] = createStore<{ sessions: Session[] }>({ sessions: [] });
const [activeId, setActiveId] = createSignal<string | null>(null);
/** Session waiting for "Stop and close?" confirmation. */
const [confirmClose, setConfirmClose] = createSignal<{ id: string; program: string } | null>(null);
const [renamingId, setRenamingId] = createSignal<string | null>(null);

export { activeId, confirmClose, renamingId, setConfirmClose, setRenamingId };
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
    theme: xtermTheme(resolveTheme(s.theme)),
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

/** Create a session tab. Its terminal starts when `attach` mounts it. */
export function newSession(opts: { cwd?: string; profile?: string } = {}): string {
  const profile = opts.profile ?? "Shell";
  const id = `s${nextUiId++}`;
  const taken = store.sessions.map(sessionName);
  setStore("sessions", (list) => [
    ...list,
    {
      id,
      profile,
      defaultName: nextDefaultName(profile, taken),
      status: "starting",
      cwd: opts.cwd,
    },
  ]);
  setActiveId(id);
  return id;
}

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
  term.onResize(({ cols, rows }) => {
    const s = find(id);
    if (s?.status === "running" && s.backendId !== undefined) {
      ipc.sessionResize(s.backendId, cols, rows).catch(() => {});
    }
  });

  void start(id);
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
  });

  let backendId: number | undefined;
  const ack = (n: number) => {
    if (backendId === undefined) rt.pendingAck += n;
    else ipc.sessionAck(backendId, n).catch(() => {});
  };

  try {
    const info = await ipc.sessionSpawn(
      { cwd: s.cwd, cols: rt.term.cols, rows: rt.term.rows },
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

/**
 * Close a tab. A running session with a busy foreground program (anything
 * but the idle shell) asks first, unless `force`.
 */
export async function closeSession(id: string, force = false): Promise<void> {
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
  if (activeId() === id) {
    const next = list[idx + 1] ?? list[idx - 1];
    setActiveId(next?.id ?? null);
  }
  setStore("sessions", (l) => l.filter((x) => x.id !== id));
  disposeRuntime(id);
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

export function activate(id: string): void {
  if (!find(id)) return;
  setActiveId(id);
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
  if (!rt) return;
  const text = await ipc.clipboardRead().catch(() => "");
  // term.paste applies bracketed paste when the program asked for it.
  if (text) rt.term.paste(text);
}
