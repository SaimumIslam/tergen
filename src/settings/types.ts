/** Mirrors `tergen_core::settings` (keys as written in settings.json). */
export interface Profile {
  name: string;
  command: string;
  args: string[];
  env: Record<string, string>;
  cwd?: string;
}

export interface Settings {
  theme: string;
  "theme.followSystem": boolean;
  "theme.dark": string;
  "theme.light": string;
  "editor.fontFamily": string;
  "editor.fontSize": number;
  "editor.lineHeight": number;
  "editor.tabSize": number;
  "editor.insertSpaces": boolean;
  "editor.lineNumbers": boolean;
  "editor.tabLimit": number;
  "explorer.ignoredFiles": "dim" | "hide";
  "sessions.restore": "ask" | "off";
  "terminal.fontFamily": string;
  "terminal.fontSize": number;
  "terminal.lineHeight": number;
  "terminal.scrollback": number;
  "terminal.shell": string | null;
  "layout.sidebar": boolean;
  "layout.statusBar": boolean;
  "layout.terminalRatio": number;
  "layout.terminalPosition": "left" | "bottom" | "right";
  "agent.defaultProfile": string;
  "agent.sendSelectionAs": "reference" | "contents";
  "agent.notifications": boolean;
  profiles: Profile[];
  "watcher.exclude": string[];
  "git.path": string | null;
  "git.commitAgent": string | null;
  "git.worktreeFolder": string | null;
  "update.check": boolean;
}

export interface SettingsError {
  message: string;
  line: number;
  column: number;
}

export interface Snapshot {
  path: string;
  settings: Settings;
  warnings: string[];
  error: SettingsError | null;
}

/** Same defaults as the backend; used before the first load and in the browser. */
export const DEFAULT_SETTINGS: Settings = {
  theme: "minimal-dark",
  "theme.followSystem": false,
  "theme.dark": "minimal-dark",
  "theme.light": "light",
  "editor.fontFamily": "Geist Mono",
  "editor.fontSize": 12,
  "editor.lineHeight": 1.6,
  "editor.tabSize": 2,
  "editor.insertSpaces": true,
  "editor.lineNumbers": true,
  "editor.tabLimit": 12,
  "explorer.ignoredFiles": "dim",
  "sessions.restore": "ask",
  "terminal.fontFamily": "Geist Mono",
  "terminal.fontSize": 12,
  "terminal.lineHeight": 1.35,
  "terminal.scrollback": 10000,
  "terminal.shell": null,
  "layout.sidebar": true,
  "layout.statusBar": true,
  "layout.terminalRatio": 0.5,
  "layout.terminalPosition": "bottom",
  "agent.defaultProfile": "shell",
  "agent.sendSelectionAs": "reference",
  "agent.notifications": true,
  profiles: [],
  "watcher.exclude": [
    ".git",
    "node_modules",
    "target",
    "build",
    "dist",
    ".next",
    ".venv",
    "__pycache__",
  ],
  "git.path": null,
  "git.commitAgent": null,
  "git.worktreeFolder": null,
  "update.check": true,
};
