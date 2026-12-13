/**
 * Typed bridge to the Rust backend. Every backend command goes through here.
 * Outside Tauri (plain `vite` in a browser, tests) calls fall back to
 * defaults so the UI can still be developed and previewed.
 */
import type { Snapshot } from "../settings/types";

export interface IpcError {
  code:
    | "io"
    | "internal"
    | "spawn"
    | "not_found"
    | "exists"
    | "invalid"
    | "git_missing"
    | "not_repo"
    | "git"
    | "stale"
    | "command_not_found";
  message: string;
}

export interface AppInfo {
  version: string;
  platform: "macos" | "linux" | "windows" | string;
}

export interface SessionInfo {
  id: number;
  pid: number | null;
  command: string;
  cwd: string;
}

/** A session profile (features.md §3.3). */
export interface ProfileInfo {
  /** "shell", a built-in agent id ("claude"), or "custom:<name>". */
  id: string;
  name: string;
  kind: "shell" | "agent" | "custom";
  command: string;
  args: string[];
  /** Command line as typed, for display and error messages. */
  display: string;
  available: boolean;
  resolved: string | null;
  /** Install command for a missing built-in agent. */
  install: string | null;
  headless: boolean;
  isDefault: boolean;
}

export interface SessionExit {
  id: number;
  code: number | null;
  signal: string | null;
}

/** A tergen worktree session's checkout (branch `tergen/<name>`). */
export interface Worktree {
  name: string;
  branch: string;
  /** Top of the checkout. */
  path: string;
  /** The project folder inside it: where sessions start. */
  cwd: string;
  head: string | null;
  base: string | null;
  baseBranch: string | null;
  missing: boolean;
}

export interface WorktreeStatus {
  uncommitted: number;
  commits: number;
  /** Project paths that differ from where it started. */
  files: string[];
}

export interface BringResult {
  files: string[];
  threeWay: boolean;
  message: string;
}

export interface ProjectInfo {
  root: string;
  name: string;
  /** Live file sync is running (false if the OS watcher couldn't start). */
  watching: boolean;
}

/** One debounced file watcher update (features.md §6). Paths are project-relative. */
export interface FsBatch {
  root: string;
  changed: { path: string; kind: "file" | "dir" }[];
  removed: string[];
  /** Events were lost: re-read everything. */
  rescan: boolean;
  /** The repository's index / HEAD / refs changed. */
  git: boolean;
}

// ---------- git (features.md §8) ----------

export type ChangeStatus = "M" | "A" | "D" | "R" | "C" | "T" | "U" | "?";

export interface GitChange {
  /** Project-relative. */
  path: string;
  origPath: string | null;
  status: ChangeStatus;
  added: number | null;
  removed: number | null;
  binary: boolean;
}

export interface GitBranch {
  head: string | null;
  oid: string | null;
  upstream: string | null;
  ahead: number;
  behind: number;
}

export interface BranchEntry {
  name: string;
  current: boolean;
  remote: boolean;
  last: string;
  /** Unix seconds. */
  at: number;
}

export interface CommitEntry {
  hash: string;
  subject: string;
  /** Unix seconds. */
  at: number;
  /** Refs at this commit: "HEAD -> main", "origin/main", "tag: v1". */
  refs: string[];
}

/** One commit that touched a file (View History). */
export interface FileCommit {
  hash: string;
  subject: string;
  author: string;
  /** Unix seconds. */
  at: number;
  /** The file's path in that commit; differs before a rename. */
  path: string;
}

export interface GitRemoteInfo {
  outgoing: CommitEntry[];
  lastFetch: number | null;
}

export interface GitStatus {
  branch: GitBranch;
  staged: GitChange[];
  unstaged: GitChange[];
  untracked: GitChange[];
}

export interface Discard {
  id: string;
  at: number;
  path: string;
  kind: "patch" | "untracked" | "trashOnly";
  index: boolean;
  what: string;
}

export type GitState =
  | { state: "missing"; configured: string | null }
  | { state: "notRepo" }
  | { state: "error"; message: string }
  | { state: "repo"; status: GitStatus; discards: Discard[] };

export interface DiffHunk {
  id: string;
  oldStart: number;
  oldLines: number;
  newStart: number;
  newLines: number;
  section: string;
  /** As git prints them: first char " ", "+", "-" or "\\". */
  lines: string[];
}

export interface BaselineInfo {
  key: string;
  at: number;
  /** "git": diffs available; "files": list only (no git, design 3b). */
  kind: "git" | "files";
  files: number;
  bytes: number;
  truncated: boolean;
  canUndo: boolean;
}

export interface BaselineChanges {
  kind: "git" | "files";
  changes: GitChange[];
}

export interface FileDiff {
  path: string;
  oldPath: string | null;
  staged: boolean;
  untracked: boolean;
  binary: boolean;
  tooLarge: boolean;
  conflicted: boolean;
  notes: string[];
  hunks: DiffHunk[];
  added: number;
  removed: number;
  oldSize: number | null;
  newSize: number | null;
}

export type UndoOutcome =
  | { outcome: "empty" }
  | { outcome: "restored"; entry: Discard }
  | { outcome: "failed"; entry: Discard; reason: string };

export interface RecentProject {
  path: string;
  name: string;
  openedAt: number;
  exists: boolean;
  /** The folder is a git checkout. */
  git: boolean;
  /** Checked-out branch, or short commit when detached. */
  branch?: string;
  /** Agent sessions saved with the project. */
  sessions: number;
}

export interface DirEntry {
  name: string;
  /** Project-relative, `/`-separated. */
  path: string;
  kind: "file" | "dir";
  symlink: boolean;
  ignored: boolean;
}

export type LineEnding = "lf" | "crlf" | "mixed" | "none";

export type FileContent =
  | {
      kind: "text";
      content: string;
      lineEnding: LineEnding;
      bom: boolean;
      encoding: string;
      finalNewline: boolean;
      size: number;
      highlight: boolean;
      readOnly: string | null;
    }
  | { kind: "binary"; size: number }
  | { kind: "tooLarge"; size: number };

/** Where a file lives: the open project, or tergen's config folder (settings.json). */
export type FileSource = "project" | "config";

export interface FileMatch {
  path: string;
  score: number;
  indices: number[];
}

export interface SearchResult {
  matches: FileMatch[];
  total: number;
  truncated: boolean;
}

export interface AgentLimits {
  agent: string;
  limits: RateLimit[];
  /** ms */
  observedAt: number;
}

// ---------- containers (docker CLI) ----------

export interface DockerContainer {
  id: string;
  name: string;
  image: string;
  state: string;
  status: string;
  ports: string;
  project: string | null;
  created: string;
}
export interface DockerImage {
  id: string;
  repository: string;
  tag: string;
  size: string;
  created: string;
}
export interface DockerNetwork {
  id: string;
  name: string;
  driver: string;
  created: string;
}
export interface DockerVolume {
  name: string;
  driver: string;
  project: string | null;
}
export type DockerSnapshot =
  | { state: "missing" }
  | { state: "error"; message: string }
  | {
      state: "ok";
      containers: DockerContainer[];
      images: DockerImage[];
      networks: DockerNetwork[];
      volumes: DockerVolume[];
    };
export type DockerKind = "container" | "image" | "network" | "volume";

// ---------- project search (plan.md Phase 10) ----------

export interface TextQuery {
  text: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
  /** Project-relative folder; null = whole project. */
  scope: string | null;
  /** Comma-separated globs ("files to include" / "files to exclude"). */
  include: string;
  exclude: string;
}

export interface ReplaceRequest {
  query: TextQuery;
  replacement: string;
  preserveCase: boolean;
  paths: string[];
  /** Only this 1-based line of the single path. */
  line?: number | null;
}

export interface ReplaceResult {
  files: number;
  replaced: number;
  skipped: [string, string][];
}

export interface LineHit {
  line: number;
  /** 1-based UTF-16 column of the first match. */
  col: number;
  text: string;
  /** UTF-16 [start, end) ranges in `text`. */
  ranges: [number, number][];
}

export interface FileHits {
  path: string;
  lines: LineHit[];
  matches: number;
}

export interface TextSearchResult {
  files: FileHits[];
  matches: number;
  truncated: boolean;
  cancelled: boolean;
}

// ---------- agent adapters (plan.md Phase 7) ----------

export type AgentKind = "claude" | "codex";

export interface TokenUsage {
  input: number;
  output: number;
  cacheWrite: number;
  cacheRead: number;
}

export interface AgentStatus {
  kind: AgentKind;
  /** "Claude Code", "Codex". */
  agent: string;
  /** The agent's transcript was found. */
  bound: boolean;
  model: string | null;
  contextTokens: number | null;
  contextWindow: number | null;
  usage: TokenUsage;
  costUsd: number | null;
  /** Computed from token counts and list prices. */
  costEstimated: boolean;
  /** Some usage was on a model without a known price. */
  costPartial: boolean;
  /** A plan waiting for approval in the terminal. */
  plan: { id: string; markdown: string } | null;
  promptCount: number;
  promptsVersion: number;
  /** Account usage limit, when the agent logs it (Codex). */
  limit: RateLimit | null;
}

export interface SessionPorts {
  id: number;
  ports: number[];
  program: string | null;
  /** The foreground job is what listens (not one started with `&`). */
  foreground: boolean;
}

export interface RateLimit {
  plan: string | null;
  usedPercent: number;
  windowMinutes: number | null;
  /** Unix seconds. */
  resetsAt: number | null;
}

export interface HistoryEntry {
  id: string;
  agent: AgentKind;
  /** Tab name when the prompt was typed. */
  session: string;
  /** UI session id ("s3"); only valid while tergen keeps running. */
  sessionKey: string;
  sessionStarted: number;
  at: number;
  text: string;
  /** Project-relative files the agent edited for this prompt. */
  files: string[];
}

// ---------- commit (plan.md Phase 8) ----------

export interface DraftAgent {
  id: string;
  name: string;
}

export interface CommitResult {
  ok: boolean;
  oid: string;
  subject: string;
  /** Everything git and the hooks printed. */
  output: string;
  /** On failure: installed commit hooks (one of them likely refused). */
  hooks: string[];
}

export interface KeybindingsSnapshot {
  path: string;
  /** Parsed JSON (validated by the keymap), or null if missing/invalid. */
  entries: unknown;
  error: { message: string; line: number; column: number } | null;
}

export interface UpdateInfo {
  supported: boolean;
  current: string;
  available: string | null;
  notes: string | null;
  downloaded: boolean;
}

export type ClipboardPaste =
  | { kind: "files"; paths: string[] }
  | { kind: "image" }
  | { kind: "text" };

export const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

export async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export function isIpcError(e: unknown): e is IpcError {
  return typeof e === "object" && e !== null && "code" in e && "message" in e;
}

export function errorMessage(e: unknown): string {
  if (isIpcError(e)) return e.message;
  if (e instanceof Error) return e.message;
  return String(e);
}

export const ipc = {
  appInfo: (): Promise<AppInfo> =>
    inTauri ? call("app_info") : Promise.resolve({ version: "dev", platform: "web" }),

  appReady: (): Promise<void> => (inTauri ? call("app_ready") : Promise.resolve()),

  log: (level: "error" | "warn" | "info" | "debug", message: string): Promise<void> =>
    inTauri ? call("log_frontend", { level, message }) : Promise.resolve(),

  settingsGet: (): Promise<Snapshot | null> =>
    inTauri ? call<Snapshot>("settings_get") : Promise.resolve(null),

  /** Start a shell. `onOutput` receives raw PTY bytes; ack them after use. */
  sessionSpawn: async (
    request: { cwd?: string; profile?: string; cols: number; rows: number },
    onOutput: (bytes: Uint8Array) => void,
  ): Promise<SessionInfo> => {
    if (!inTauri) throw { code: "spawn", message: "Terminals need the tergen app." };
    const { Channel } = await import("@tauri-apps/api/core");
    const output = new Channel<ArrayBuffer>();
    output.onmessage = (buf) => onOutput(new Uint8Array(buf));
    return call<SessionInfo>("session_spawn", { request, output });
  },

  sessionWrite: (id: number, input: { data?: string; bytes?: number[] }): Promise<void> =>
    call("session_write", { id, data: input.data ?? null, bytes: input.bytes ?? null }),

  sessionResize: (id: number, cols: number, rows: number): Promise<void> =>
    call("session_resize", { id, cols, rows }),

  sessionAck: (id: number, bytes: number): Promise<void> => call("session_ack", { id, bytes }),

  /** Foreground program name if something other than the shell is running. */
  sessionBusy: (id: number): Promise<string | null> => call("session_busy", { id }),
  sessionPorts: (ids: number[]): Promise<SessionPorts[]> => call("session_ports", { ids }),

  sessionClose: (id: number): Promise<void> => call("session_close", { id }),

  profilesList: (): Promise<ProfileInfo[]> =>
    inTauri ? call("profiles_list") : Promise.resolve([]),

  /** Which printed paths are files in the project (null = not a link). */
  terminalResolvePaths: (cwd: string, paths: string[]): Promise<({ path: string } | null)[]> =>
    inTauri
      ? call("terminal_resolve_paths", { cwd, paths })
      : Promise.resolve(paths.map(() => null)),

  openUrl: (url: string): Promise<void> => call("open_url", { url }),

  /** OS notification; asks for permission the first time. */
  notify: async (title: string, body: string): Promise<void> => {
    if (!inTauri) return;
    const n = await import("@tauri-apps/plugin-notification");
    let granted = await n.isPermissionGranted();
    if (!granted) granted = (await n.requestPermission()) === "granted";
    if (granted) n.sendNotification({ title, body });
  },

  clipboardRead: async (): Promise<string> => {
    const { readText } = await import("@tauri-apps/plugin-clipboard-manager");
    return readText();
  },

  /** How a terminal paste should treat the clipboard (files, image, or text). */
  clipboardPasteKind: (): Promise<ClipboardPaste> =>
    inTauri ? call("clipboard_paste_kind") : Promise.resolve({ kind: "text" }),

  clipboardWrite: async (text: string): Promise<void> => {
    const { writeText } = await import("@tauri-apps/plugin-clipboard-manager");
    return writeText(text);
  },

  // ---------- projects ----------

  projectOpen: (path: string): Promise<ProjectInfo> => call("project_open", { path }),
  projectClose: (): Promise<void> => (inTauri ? call("project_close") : Promise.resolve()),
  projectLaunchPath: (): Promise<string | null> =>
    inTauri ? call("project_launch_path") : Promise.resolve(null),
  recentList: (): Promise<RecentProject[]> => (inTauri ? call("recent_list") : Promise.resolve([])),
  recentRemove: (path: string): Promise<void> => call("recent_remove", { path }),
  projectStateGet: <T>(): Promise<T | null> => call("project_state_get"),
  projectStateSet: (value: unknown): Promise<void> => call("project_state_set", { value }),

  /** Native folder picker. Null when cancelled. */
  pickFolder: async (title = "Open Folder", defaultPath?: string): Promise<string | null> => {
    if (!inTauri) return null;
    const { open } = await import("@tauri-apps/plugin-dialog");
    const r = await open({ directory: true, multiple: false, title, defaultPath });
    return typeof r === "string" ? r : null;
  },

  /** Native save dialog used to name a new project folder. Null when cancelled. */
  pickNewFolder: async (defaultPath?: string): Promise<string | null> => {
    if (!inTauri) return null;
    const { save } = await import("@tauri-apps/plugin-dialog");
    return (await save({ title: "New Project", defaultPath })) ?? null;
  },
  projectCreate: (path: string): Promise<void> => call("project_create", { path }),

  gitCloneName: (url: string): Promise<string | null> =>
    inTauri ? call("git_clone_name", { url }) : Promise.resolve(null),
  gitClone: async (
    url: string,
    parent: string,
    name: string,
    onProgress: (line: string) => void,
  ): Promise<string> => {
    if (!inTauri) throw { code: "invalid", message: "Cloning needs the tergen app." };
    const { Channel } = await import("@tauri-apps/api/core");
    const progress = new Channel<string>();
    progress.onmessage = onProgress;
    return call<string>("git_clone", { url, parent, name, progress });
  },
  gitCloneCancel: (): Promise<void> => (inTauri ? call("git_clone_cancel") : Promise.resolve()),

  // ---------- worktree sessions ----------

  worktreeList: (): Promise<{ worktrees: Worktree[]; parent: string; branch: string | null }> =>
    call("worktree_list"),
  worktreeSuggest: (name: string): Promise<string> => call("worktree_suggest", { name }),
  worktreeCreate: (name: string): Promise<Worktree> => call("worktree_create", { name }),
  worktreeStatus: (path: string): Promise<WorktreeStatus> => call("worktree_status", { path }),
  worktreeBring: (path: string): Promise<BringResult> => call("worktree_bring", { path }),
  worktreeRemove: (path: string, force: boolean, deleteBranch: boolean): Promise<void> =>
    call("worktree_remove", { path, force, deleteBranch }),
  worktreeReveal: (path: string): Promise<void> => call("worktree_reveal", { path }),

  // ---------- files ----------

  listDir: (path: string): Promise<DirEntry[]> => call("fs_list_dir", { path }),
  createFile: (path: string): Promise<void> => call("fs_create_file", { path }),
  createDir: (path: string): Promise<void> => call("fs_create_dir", { path }),
  rename: (from: string, to: string): Promise<void> => call("fs_rename", { from, to }),
  trash: (path: string): Promise<void> => call("fs_trash", { path }),
  /** Copy inside the project; `autoName` turns a taken target into "… copy". Returns the new path. */
  copyPath: (from: string, to: string, autoName: boolean): Promise<string> =>
    call("fs_copy", { from, to, autoName }),
  absolutePath: (path: string): Promise<string> => call("fs_absolute", { path }),
  reveal: (path: string): Promise<void> => call("fs_reveal", { path }),
  openExternal: (path: string): Promise<void> => call("fs_open_external", { path }),
  readText: (source: FileSource, path: string): Promise<FileContent> =>
    call("fs_read_text", { source, path }),
  /** Whether a project path is (still) a file. */
  fileExists: (path: string): Promise<boolean> => call("fs_file_exists", { path }),
  /** Raw bytes of a project file (image viewer); refuses files over 64 MB. */
  readBytes: async (path: string): Promise<Uint8Array> =>
    new Uint8Array(await call<ArrayBuffer>("fs_read_bytes", { path })),
  writeText: (request: {
    source: FileSource;
    path: string;
    content: string;
    lineEnding: LineEnding;
    bom: boolean;
  }): Promise<void> => call("fs_write_text", { request }),

  quickOpenSearch: (query: string, limit: number): Promise<SearchResult> =>
    call("quick_open_search", { query, limit }),
  searchText: (query: TextQuery): Promise<TextSearchResult> => call("search_text", { query }),
  agentLimits: (): Promise<AgentLimits[]> => call("agent_limits"),
  dockerSnapshot: (): Promise<DockerSnapshot> => call("docker_snapshot"),
  dockerAction: (kind: DockerKind, verb: string, id: string): Promise<void> =>
    call("docker_action", { kind, verb, id }),
  dockerPrune: (kind: DockerKind): Promise<string> => call("docker_prune", { kind }),
  searchReplace: (request: ReplaceRequest): Promise<ReplaceResult> =>
    call("search_replace", { request }),
  searchCancel: (): Promise<void> => (inTauri ? call("search_cancel") : Promise.resolve()),

  // ---------- git ----------

  gitStatus: (): Promise<GitState> =>
    inTauri ? call("git_status") : Promise.resolve({ state: "notRepo" }),
  gitDiff: (path: string, staged: boolean): Promise<FileDiff> => call("git_diff", { path, staged }),
  gitRemoteInfo: (): Promise<GitRemoteInfo> => call("git_remote_info"),
  gitBranches: (): Promise<BranchEntry[]> => call("git_branches"),
  gitCheckout: (name: string): Promise<void> => call("git_checkout", { name }),
  gitCreateBranch: (name: string): Promise<void> => call("git_create_branch", { name }),
  gitFetch: (): Promise<void> => call("git_fetch"),
  gitSync: (ahead: boolean, behind: boolean, upstream: boolean): Promise<void> =>
    call("git_sync", { ahead, behind, upstream }),
  gitStash: (): Promise<void> => call("git_stash"),
  gitLog: (limit?: number): Promise<CommitEntry[]> => call("git_log", { limit }),
  gitFileLog: (path: string, limit?: number): Promise<FileCommit[]> =>
    call("git_file_log", { path, limit }),
  /** Web link to lines of a file at HEAD; null without a usable remote. */
  gitPermalink: (path: string, start: number, end: number): Promise<string | null> =>
    call("git_permalink", { path, start, end }),
  gitCommitFileDiff: (hash: string, path: string): Promise<FileDiff> =>
    call("git_commit_file_diff", { hash, path }),

  // Session baselines (features.md §8.2). `key` is a session id or "head".
  baselineTake: (key: string, reset = false): Promise<BaselineInfo> =>
    call("baseline_take", { key, reset }),
  baselineUndoReset: (key: string): Promise<BaselineInfo> => call("baseline_undo_reset", { key }),
  baselineDrop: (key: string): Promise<void> =>
    inTauri ? call("baseline_drop", { key }) : Promise.resolve(),
  baselineChanges: (key: string): Promise<BaselineChanges> => call("baseline_changes", { key }),
  baselineDiff: (key: string, path: string): Promise<FileDiff> =>
    call("baseline_diff", { key, path }),
  baselineDiscardHunk: (key: string, path: string, id: string): Promise<Discard> =>
    call("baseline_discard_hunk", { key, path, id }),
  baselineDiscardFile: (key: string, path: string): Promise<Discard> =>
    call("baseline_discard_file", { key, path }),
  gitStageHunk: (path: string, id: string): Promise<void> => call("git_stage_hunk", { path, id }),
  gitUnstageHunk: (path: string, id: string): Promise<void> =>
    call("git_unstage_hunk", { path, id }),
  gitStageFile: (path: string): Promise<void> => call("git_stage_file", { path }),
  gitUnstageFile: (path: string): Promise<void> => call("git_unstage_file", { path }),
  gitDiscardHunk: (path: string, staged: boolean, id: string): Promise<Discard> =>
    call("git_discard_hunk", { path, staged, id }),
  gitDiscardFile: (path: string, staged: boolean): Promise<Discard> =>
    call("git_discard_file", { path, staged }),
  gitUndoDiscard: (): Promise<UndoOutcome> => call("git_undo_discard"),
  gitDiscardDrop: (id: string): Promise<void> => call("git_discard_drop", { id }),
  gitDiscardText: (id: string): Promise<string> => call("git_discard_text", { id }),
  gitDiscardRestoreCopy: (id: string): Promise<string> => call("git_discard_restore_copy", { id }),
  gitInit: (branch: string, gitignore: string[], commit: boolean): Promise<void> =>
    call("git_init", { branch, gitignore, commit }),

  /** macOS: Command Line Tools installer; elsewhere the git download page. */
  gitInstallHelp: (): Promise<void> => call("git_install_help"),

  // ---------- commit ----------

  commitAgents: (): Promise<DraftAgent[]> =>
    inTauri ? call("commit_agents") : Promise.resolve([]),
  commitDraft: (agent: string): Promise<string> => call("commit_draft", { agent }),
  commitDraftCancel: (): Promise<void> =>
    inTauri ? call("commit_draft_cancel") : Promise.resolve(),
  gitCommit: (message: string): Promise<CommitResult> => call("git_commit", { message }),

  // ---------- agents ----------

  agentPoll: (
    id: number,
    key: string,
    label: string,
    cwd: string | undefined,
  ): Promise<AgentStatus | null> =>
    inTauri ? call("agent_poll", { id, key, label, cwd }) : Promise.resolve(null),
  agentHistory: (): Promise<HistoryEntry[]> =>
    inTauri ? call("agent_history") : Promise.resolve([]),

  updateCheck: (): Promise<UpdateInfo> => call("update_check"),
  updateDownload: (): Promise<void> => call("update_download"),
  updateInstall: (): Promise<void> => call("update_install"),

  keybindingsGet: (): Promise<KeybindingsSnapshot | null> =>
    inTauri ? call("keybindings_get") : Promise.resolve(null),
  keybindingsEnsure: (): Promise<void> =>
    inTauri ? call("keybindings_ensure") : Promise.resolve(),

  /** Change one key in settings.json (comments kept). */
  settingsSet: (key: string, value: unknown): Promise<Snapshot> =>
    inTauri
      ? call("settings_set", { key, value })
      : Promise.reject(new Error("Not running in tergen")),

  settingsOpen: (): Promise<string> =>
    inTauri ? call<string>("settings_open") : Promise.reject(new Error("Not running in tergen")),
};

/** Subscribe to a backend event. Returns an unsubscribe function. */
export async function listen<T>(event: string, fn: (payload: T) => void): Promise<() => void> {
  if (!inTauri) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<T>(event, (e) => fn(e.payload));
}

export const EVENTS = {
  settingsChanged: "settings://changed",
  keybindingsChanged: "keybindings://changed",
  sessionExit: "session://exit",
  fsChanged: "fs://changed",
  lspDiagnostics: "lsp://diagnostics",
  runtimeLog: "runtime://log",
} as const;
