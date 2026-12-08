/**
 * Settings screen (features.md §12, V1.1): a form over settings.json. Every
 * change is written straight into the file (comments kept) and applies live,
 * exactly like editing the JSON by hand.
 */
import { createSignal, For, type JSX, onCleanup, onMount, Show } from "solid-js";
import { keymap, registry } from "../app/commands";
import { platform } from "../app/state";
import { formatChord } from "../commands/keys";
import { profiles as profileList } from "../terminal/profiles";
import { themeList } from "../theme/active";
import { hideSettings, type SettingsSection, settingsScreen, showSettings } from "./screen";
import { setSetting, settings, snapshot } from "./store";
import { DEFAULT_SETTINGS, type Profile, type Settings } from "./types";

type Key = keyof Settings;

const SECTIONS: { id: SettingsSection; label: string }[] = [
  { id: "common", label: "Commonly Used" },
  { id: "appearance", label: "Appearance" },
  { id: "editor", label: "Editor" },
  { id: "assists", label: "Editor Assists" },
  { id: "terminal", label: "Terminal" },
  { id: "agents", label: "Agents" },
  { id: "profiles", label: "Profiles" },
  { id: "layout", label: "Layout" },
  { id: "files", label: "Files" },
  { id: "git", label: "Git" },
  { id: "updates", label: "Updates" },
];

const [filter, setFilter] = createSignal("");
const locked = () => !!snapshot().error;

/** Write a changed value; resolves false if the backend rejected it. */
const save = async <K extends Key>(key: K, value: Settings[K]): Promise<boolean> =>
  JSON.stringify(settings()[key]) === JSON.stringify(value) || setSetting(key, value);

// ---------- controls ----------

function Toggle(props: { k: Key }) {
  return (
    <input
      type="checkbox"
      class="set-toggle"
      checked={settings()[props.k] as boolean}
      disabled={locked()}
      onChange={(e) => {
        const el = e.currentTarget;
        void save(props.k, el.checked as never).then((ok) => {
          if (!ok) el.checked = settings()[props.k] as boolean;
        });
      }}
    />
  );
}

function Select(props: { k: Key; options: { value: string | null; label: string }[] }) {
  const current = () => {
    const v = settings()[props.k] as string | null;
    return v === null ? "\u0000" : v;
  };
  return (
    <select
      class="set-select"
      value={current()}
      disabled={locked()}
      onChange={(e) => {
        const el = e.currentTarget;
        const v = el.value;
        void save(props.k, (v === "\u0000" ? null : v) as never).then((ok) => {
          if (!ok) el.value = current();
        });
      }}
    >
      <For each={props.options}>
        {(o) => <option value={o.value ?? "\u0000"}>{o.label}</option>}
      </For>
      {/* A value set by hand that isn't in the list stays selectable. */}
      <Show when={!props.options.some((o) => (o.value ?? "\u0000") === current())}>
        <option value={current()}>{current()}</option>
      </Show>
    </select>
  );
}

/**
 * Commit on Enter / blur; invalid input snaps back. `int` settings are
 * whole numbers in settings.json (the backend rejects 2.5 for a tab size).
 */
function NumberField(props: { k: Key; min: number; max: number; step?: number; int?: boolean }) {
  const reset = (el: HTMLInputElement) => {
    el.value = String(settings()[props.k]);
  };
  const commit = (el: HTMLInputElement) => {
    const n = Number(el.value);
    if (el.value.trim() === "" || !Number.isFinite(n)) return reset(el);
    const clamped = Math.min(props.max, Math.max(props.min, props.int ? Math.round(n) : n));
    el.value = String(clamped);
    void save(props.k, clamped as never).then((ok) => ok || reset(el));
  };
  return (
    <input
      type="number"
      class="set-input number"
      value={settings()[props.k] as number}
      min={props.min}
      max={props.max}
      step={props.step ?? 1}
      disabled={locked()}
      onBlur={(e) => commit(e.currentTarget)}
      onKeyDown={(e) => e.key === "Enter" && commit(e.currentTarget)}
    />
  );
}

/** Text; with `nullable`, an empty field writes null ("use the default"). */
function TextField(props: { k: Key; placeholder?: string; nullable?: boolean }) {
  const commit = (el: HTMLInputElement) => {
    const v = el.value.trim();
    if (!v && !props.nullable) {
      el.value = String(settings()[props.k] ?? "");
      return;
    }
    void save(props.k, (v || null) as never).then((ok) => {
      if (!ok) el.value = String(settings()[props.k] ?? "");
    });
  };
  return (
    <input
      class="set-input"
      value={(settings()[props.k] as string | null) ?? ""}
      placeholder={props.placeholder}
      spellcheck={false}
      disabled={locked()}
      onBlur={(e) => commit(e.currentTarget)}
      onKeyDown={(e) => e.key === "Enter" && commit(e.currentTarget)}
    />
  );
}

/** One entry per line. */
function ListField(props: { k: Key }) {
  return (
    <textarea
      class="set-input list"
      rows={4}
      value={(settings()[props.k] as string[]).join("\n")}
      spellcheck={false}
      disabled={locked()}
      onBlur={(e) =>
        save(
          props.k,
          e.currentTarget.value
            .split("\n")
            .map((l) => l.trim())
            .filter(Boolean) as never,
        )
      }
    />
  );
}

// ---------- rows ----------

interface RowDef {
  section: SettingsSection;
  key: Key;
  label: string;
  hint?: string;
  control: () => JSX.Element;
}

const themeOptions = (type?: "dark" | "light") =>
  themeList()
    .filter((t) => !type || t.type === type)
    .map((t) => ({ value: t.id, label: t.name }));

const ROWS: RowDef[] = [
  {
    section: "appearance",
    key: "theme",
    label: "Color theme",
    hint: "Also: Preferences: Color Theme in Quick Open previews as you move.",
    control: () => <Select k="theme" options={themeOptions()} />,
  },
  {
    section: "appearance",
    key: "theme.followSystem",
    label: "Follow the OS light/dark mode",
    hint: "Uses the two themes below instead of the one above.",
    control: () => <Toggle k="theme.followSystem" />,
  },
  {
    section: "appearance",
    key: "theme.dark",
    label: "Dark theme",
    control: () => <Select k="theme.dark" options={themeOptions("dark")} />,
  },
  {
    section: "appearance",
    key: "theme.light",
    label: "Light theme",
    control: () => <Select k="theme.light" options={themeOptions("light")} />,
  },
  {
    section: "editor",
    key: "editor.fontFamily",
    label: "Font family",
    control: () => <TextField k="editor.fontFamily" />,
  },
  {
    section: "editor",
    key: "editor.fontSize",
    label: "Font size",
    control: () => <NumberField k="editor.fontSize" min={6} max={72} />,
  },
  {
    section: "editor",
    key: "editor.lineHeight",
    label: "Line height",
    control: () => <NumberField k="editor.lineHeight" min={1} max={3} step={0.05} />,
  },
  {
    section: "editor",
    key: "editor.tabSize",
    label: "Tab size",
    control: () => <NumberField k="editor.tabSize" min={1} max={16} int />,
  },
  {
    section: "editor",
    key: "editor.insertSpaces",
    label: "Indent with spaces",
    control: () => <Toggle k="editor.insertSpaces" />,
  },
  {
    section: "editor",
    key: "editor.lineNumbers",
    label: "Line numbers",
    control: () => <Toggle k="editor.lineNumbers" />,
  },
  {
    section: "editor",
    key: "editor.tabLimit",
    label: "Open tab limit",
    hint: "The oldest tab without unsaved edits closes first; pinned tabs never close. 0 = no limit.",
    control: () => <NumberField k="editor.tabLimit" min={0} max={100} int />,
  },
  {
    section: "assists",
    key: "editor.autocomplete",
    label: "Suggestions while typing",
    hint: "Language keywords and words from the file. Tab or Enter accepts.",
    control: () => <Toggle k="editor.autocomplete" />,
  },
  {
    section: "assists",
    key: "editor.pathCompletion",
    label: "Path completion",
    hint: "File and folder names in import paths and strings that start with ./ ../ / or ~/.",
    control: () => <Toggle k="editor.pathCompletion" />,
  },
  {
    section: "assists",
    key: "editor.autoRenameTag",
    label: "Rename matching tag",
    hint: "Editing an HTML or JSX tag name renames its closing (or opening) tag.",
    control: () => <Toggle k="editor.autoRenameTag" />,
  },
  {
    section: "assists",
    key: "todo.enabled",
    label: "Todo highlights",
    hint: "Colour TODO, FIXME and the other tags below in comments, and list them in the Todos view.",
    control: () => <Toggle k="todo.enabled" />,
  },
  {
    section: "assists",
    key: "todo.tags",
    label: "Todo tags",
    hint: "One per line: letters, digits and _.",
    control: () => <ListField k="todo.tags" />,
  },
  {
    section: "assists",
    key: "git.blame.inline",
    label: "Inline blame",
    hint: "Author, age and message of the cursor line's last commit, at the end of the line.",
    control: () => <Toggle k="git.blame.inline" />,
  },
  {
    section: "assists",
    key: "git.gutter",
    label: "Change gutter",
    hint: "Stripes beside the line numbers for lines added, changed or removed. Click one to stage or discard it.",
    control: () => <Toggle k="git.gutter" />,
  },
  {
    section: "assists",
    key: "editor.inlineDiagnostics",
    label: "Inline problems",
    hint: "Errors and warnings as faded text at the end of their line.",
    control: () => <Toggle k="editor.inlineDiagnostics" />,
  },
  {
    section: "assists",
    key: "lint.onSave",
    label: "Lint on save",
    hint: "Run the project's own linter when you save. Nothing is downloaded.",
    control: () => (
      <Select
        k="lint.onSave"
        options={[
          { value: "auto", label: "When the linter is installed" },
          { value: "off", label: "Off" },
        ]}
      />
    ),
  },
  {
    section: "assists",
    key: "lint.tools",
    label: "Linters",
    hint: "One per line: eslint, biome, ruff, clippy (slow).",
    control: () => <ListField k="lint.tools" />,
  },
  {
    section: "assists",
    key: "spell.enabled",
    label: "Spell check",
    hint: "Underline misspelled words. Code names are split (fooBar → foo, bar).",
    control: () => <Toggle k="spell.enabled" />,
  },
  {
    section: "assists",
    key: "spell.scope",
    label: "Spell check scope",
    hint: "Markdown and plain text are always checked in full.",
    control: () => (
      <Select
        k="spell.scope"
        options={[
          { value: "comments", label: "Comments" },
          { value: "commentsAndStrings", label: "Comments and strings" },
          { value: "all", label: "Everything" },
        ]}
      />
    ),
  },
  {
    section: "assists",
    key: "editor.formatOnSave",
    label: "Format on save",
    hint: "Uses the project's formatter: Biome, Prettier, rustfmt, gofmt, ruff, black, clang-format, shfmt or taplo.",
    control: () => <Toggle k="editor.formatOnSave" />,
  },
  {
    section: "assists",
    key: "format.timeoutMs",
    label: "Format timeout (ms)",
    control: () => <NumberField k="format.timeoutMs" min={500} max={60000} int />,
  },
  {
    section: "assists",
    key: "editor.importCost",
    label: "Import cost",
    hint: "Bundle size of JS/TS package imports, measured with the project's esbuild.",
    control: () => <Toggle k="editor.importCost" />,
  },
  {
    section: "assists",
    key: "lsp.enabled",
    label: "Language servers",
    hint: "Diagnostics, completion, hover and go to definition from servers you have installed. Each server uses 200–500 MB.",
    control: () => <Toggle k="lsp.enabled" />,
  },
  {
    section: "assists",
    key: "lsp.idleShutdownMinutes",
    label: "Stop idle language servers after (minutes)",
    control: () => <NumberField k="lsp.idleShutdownMinutes" min={1} max={1440} int />,
  },
  {
    section: "assists",
    key: "runtimeLogs.enabled",
    label: "Inline runtime logs",
    hint: "console.log values from Node programs in plain shell sessions, at the line that logged them. Never in agent sessions.",
    control: () => <Toggle k="runtimeLogs.enabled" />,
  },
  {
    section: "assists",
    key: "editor.editorConfig",
    label: "EditorConfig",
    hint: "Use .editorconfig for indentation, line endings, final newline and trailing spaces.",
    control: () => <Toggle k="editor.editorConfig" />,
  },
  {
    section: "assists",
    key: "editor.mergeConflicts",
    label: "Merge conflict actions",
    hint: "Accept Current, Incoming or Both above each <<<<<<< block. Edits the file only.",
    control: () => <Toggle k="editor.mergeConflicts" />,
  },
  {
    section: "assists",
    key: "editor.overviewRuler",
    label: "Scrollbar markers",
    hint: "Marks on the scrollbar for changes, problems, search hits and the cursor.",
    control: () => <Toggle k="editor.overviewRuler" />,
  },
  {
    section: "assists",
    key: "editor.stickyScroll",
    label: "Sticky scroll",
    hint: "Pin the enclosing function or class header at the top of the editor.",
    control: () => <Toggle k="editor.stickyScroll" />,
  },
  {
    section: "assists",
    key: "editor.colorHighlight",
    label: "Color swatches",
    hint: "A swatch before #hex, rgb() and hsl() colours.",
    control: () => <Toggle k="editor.colorHighlight" />,
  },
  {
    section: "assists",
    key: "editor.indentRainbow",
    label: "Indent rainbow",
    hint: "Faint alternating tints for each indent level; uneven indentation is tinted red.",
    control: () => <Toggle k="editor.indentRainbow" />,
  },
  {
    section: "assists",
    key: "markdown.mermaid",
    label: "Mermaid diagrams",
    hint: "Draw ```mermaid code blocks as diagrams in the Markdown viewer.",
    control: () => <Toggle k="markdown.mermaid" />,
  },
  {
    section: "assists",
    key: "localHistory.enabled",
    label: "Local history",
    hint: "Keep a copy of each file on save, on outside writes (agents, tools) and on open. Stored in app data.",
    control: () => <Toggle k="localHistory.enabled" />,
  },
  {
    section: "assists",
    key: "localHistory.days",
    label: "Local history days",
    hint: "How long copies are kept.",
    control: () => <NumberField k="localHistory.days" min={1} max={90} int />,
  },
  {
    section: "terminal",
    key: "terminal.shell",
    label: "Shell",
    hint: "Program for plain sessions. Empty = your login shell.",
    control: () => <TextField k="terminal.shell" nullable placeholder="Login shell" />,
  },
  {
    section: "terminal",
    key: "terminal.fontFamily",
    label: "Font family",
    control: () => <TextField k="terminal.fontFamily" />,
  },
  {
    section: "terminal",
    key: "terminal.fontSize",
    label: "Font size",
    control: () => <NumberField k="terminal.fontSize" min={6} max={72} />,
  },
  {
    section: "terminal",
    key: "terminal.lineHeight",
    label: "Line height",
    control: () => <NumberField k="terminal.lineHeight" min={1} max={3} step={0.05} />,
  },
  {
    section: "terminal",
    key: "terminal.scrollback",
    label: "Scrollback lines",
    control: () => <NumberField k="terminal.scrollback" min={0} max={1_000_000} step={1000} int />,
  },
  {
    section: "terminal",
    key: "sessions.restore",
    label: "Reopening a project",
    hint: "Restored sessions wait for Start; processes never start on their own.",
    control: () => (
      <Select
        k="sessions.restore"
        options={[
          { value: "ask", label: "Show last time's sessions" },
          { value: "off", label: "Open only the default profile" },
        ]}
      />
    ),
  },
  {
    section: "agents",
    key: "agent.defaultProfile",
    label: "Default profile",
    hint: "Opens when a project starts and for New Session.",
    control: () => (
      <Select
        k="agent.defaultProfile"
        options={profileList().map((p) => ({
          value: p.id,
          label: p.available || p.kind === "custom" ? p.name : `${p.name} (not found)`,
        }))}
      />
    ),
  },
  {
    section: "agents",
    key: "agent.sendSelectionAs",
    label: "Send selection as",
    control: () => (
      <Select
        k="agent.sendSelectionAs"
        options={[
          { value: "reference", label: "Reference (src/file.ts:42-58)" },
          { value: "contents", label: "Contents (the selected code)" },
        ]}
      />
    ),
  },
  {
    section: "agents",
    key: "agent.notifications",
    label: "OS notifications",
    hint: "When a session needs attention and the window isn't focused.",
    control: () => <Toggle k="agent.notifications" />,
  },
  {
    section: "layout",
    key: "layout.terminalPosition",
    label: "Terminal position",
    control: () => (
      <Select
        k="layout.terminalPosition"
        options={[
          { value: "left", label: "Left of the editor" },
          { value: "bottom", label: "Below the editor" },
          { value: "right", label: "Right of the editor" },
        ]}
      />
    ),
  },
  {
    section: "layout",
    key: "layout.terminalRatio",
    label: "Terminal share",
    hint: "Starting size of the terminal, 0.15 to 0.85. Dragging the divider changes it for this window.",
    control: () => <NumberField k="layout.terminalRatio" min={0.15} max={0.85} step={0.05} />,
  },
  {
    section: "layout",
    key: "layout.sidebar",
    label: "Show sidebar",
    control: () => <Toggle k="layout.sidebar" />,
  },
  {
    section: "layout",
    key: "layout.statusBar",
    label: "Show status bar",
    control: () => <Toggle k="layout.statusBar" />,
  },
  {
    section: "files",
    key: "explorer.ignoredFiles",
    label: "Files matched by .gitignore",
    control: () => (
      <Select
        k="explorer.ignoredFiles"
        options={[
          { value: "dim", label: "Show dimmed" },
          { value: "hide", label: "Hide" },
        ]}
      />
    ),
  },
  {
    section: "files",
    key: "watcher.exclude",
    label: "Excluded folders",
    hint: "Folder names the file watcher, Quick Open and search skip. One per line.",
    control: () => <ListField k="watcher.exclude" />,
  },
  {
    section: "git",
    key: "git.path",
    label: "git executable",
    hint: "Empty = git on your PATH.",
    control: () => <TextField k="git.path" nullable placeholder="git" />,
  },
  {
    section: "git",
    key: "git.commitAgent",
    label: "Agent that drafts commit messages",
    control: () => (
      <Select
        k="git.commitAgent"
        options={[
          { value: null, label: "Default profile's agent" },
          { value: "claude", label: "Claude Code" },
          { value: "codex", label: "Codex" },
          { value: "gemini", label: "Gemini CLI" },
          { value: "opencode", label: "OpenCode" },
        ]}
      />
    ),
  },
  {
    section: "git",
    key: "git.worktreeFolder",
    label: "Worktree folder",
    hint: "Where worktree sessions check out their branch. Empty = <repo>.worktrees next to the repository.",
    control: () => <TextField k="git.worktreeFolder" nullable placeholder="<repo>.worktrees" />,
  },
  {
    section: "updates",
    key: "update.check",
    label: "Check for updates",
    hint: "At startup and every 6 hours (release builds). Nothing downloads until you choose to.",
    control: () => <Toggle k="update.check" />,
  },
];

/** Shown again under "Commonly Used" (VS Code's first page). */
const COMMON: Key[] = [
  "theme",
  "editor.fontSize",
  "editor.tabSize",
  "terminal.fontSize",
  "agent.defaultProfile",
  "layout.terminalPosition",
  "sessions.restore",
];

const SMALL = new Set([
  "a",
  "an",
  "and",
  "as",
  "at",
  "by",
  "for",
  "in",
  "of",
  "on",
  "or",
  "the",
  "to",
]);
/** "Follow the OS light/dark mode" → "Follow the OS Light/dark Mode" (VS Code title case). */
export function titleCase(label: string): string {
  return label
    .split(" ")
    .map((w, i) =>
      i > 0 && SMALL.has(w.toLowerCase()) ? w : w.charAt(0).toUpperCase() + w.slice(1),
    )
    .join(" ");
}

const sectionLabel = (s: SettingsSection) => SECTIONS.find((x) => x.id === s)?.label ?? "";

const isModified = (k: Key) =>
  JSON.stringify(settings()[k]) !== JSON.stringify(DEFAULT_SETTINGS[k]);

function SettingRow(props: { r: RowDef }) {
  const r = () => props.r;
  const toggle = () => typeof DEFAULT_SETTINGS[r().key] === "boolean";
  return (
    <div class="set-row" classList={{ modified: isModified(r().key) }} data-key={r().key}>
      <div class="set-title">
        <span class="set-cat">{sectionLabel(r().section)}: </span>
        <strong>{titleCase(r().label)}</strong>
        <Show when={isModified(r().key) && !locked()}>
          <button
            type="button"
            class="set-reset"
            title={`Reset to default (${JSON.stringify(DEFAULT_SETTINGS[r().key])})`}
            onClick={() => save(r().key, DEFAULT_SETTINGS[r().key] as never)}
          >
            Reset
          </button>
        </Show>
      </div>
      <Show
        when={toggle()}
        fallback={
          <>
            <Show when={r().hint}>
              <div class="set-desc">{r().hint}</div>
            </Show>
            <div class="set-control">{r().control()}</div>
          </>
        }
      >
        <label class="set-check">
          <input
            type="checkbox"
            class="set-toggle"
            checked={settings()[r().key] as boolean}
            disabled={locked()}
            onChange={(e) => save(r().key, e.currentTarget.checked as never)}
          />
          <span class="set-desc">{r().hint ?? `${titleCase(r().label)}.`}</span>
        </label>
      </Show>
    </div>
  );
}

// ---------- profiles ----------

const parseEnv = (text: string): Record<string, string> => {
  const env: Record<string, string> = {};
  for (const line of text.split("\n")) {
    const i = line.indexOf("=");
    const k = (i < 0 ? line : line.slice(0, i)).trim();
    if (k) env[k] = i < 0 ? "" : line.slice(i + 1).trim();
  }
  return env;
};

const envText = (env: Record<string, string>) =>
  Object.entries(env)
    .map(([k, v]) => `${k}=${v}`)
    .join("\n");

function ProfilesEditor() {
  const list = () => settings().profiles;
  const update = (i: number, patch: Partial<Profile>) => {
    const next = list().map((p, j) => (j === i ? { ...p, ...patch } : p));
    // Incomplete rows aren't written; the backend would reject them.
    if (next.every((p) => p.name.trim() && p.command.trim())) save("profiles", next);
  };
  const [draft, setDraft] = createSignal<Profile | null>(null);
  return (
    <div class="set-profiles">
      <p class="set-hint">
        Custom commands for New Session ▾. Built-in agents (Claude Code, Codex, Gemini CLI,
        OpenCode) are found on your PATH and need no profile.
      </p>
      <For each={list()}>
        {(p, i) => (
          <fieldset class="set-profile" disabled={locked()}>
            <div class="set-profile-grid">
              <label>
                <span>Name</span>
                <input
                  class="set-input"
                  value={p.name}
                  onBlur={(e) => update(i(), { name: e.currentTarget.value.trim() })}
                />
              </label>
              <label>
                <span>Command</span>
                <input
                  class="set-input mono"
                  value={p.command}
                  spellcheck={false}
                  onBlur={(e) => update(i(), { command: e.currentTarget.value.trim() })}
                />
              </label>
              <label>
                <span>Arguments (one per line)</span>
                <textarea
                  class="set-input mono"
                  rows={2}
                  value={p.args.join("\n")}
                  spellcheck={false}
                  onBlur={(e) =>
                    update(i(), {
                      args: e.currentTarget.value.split("\n").filter((a) => a.trim() !== ""),
                    })
                  }
                />
              </label>
              <label>
                <span>Environment (KEY=value per line)</span>
                <textarea
                  class="set-input mono"
                  rows={2}
                  value={envText(p.env)}
                  spellcheck={false}
                  onBlur={(e) => update(i(), { env: parseEnv(e.currentTarget.value) })}
                />
              </label>
              <label>
                <span>Folder (relative to the project)</span>
                <input
                  class="set-input mono"
                  value={p.cwd ?? ""}
                  placeholder="./"
                  spellcheck={false}
                  onBlur={(e) => {
                    const v = e.currentTarget.value.trim();
                    update(i(), { cwd: v || undefined });
                  }}
                />
              </label>
            </div>
            <div class="set-profile-actions">
              <button
                type="button"
                class="btn small danger"
                onClick={() =>
                  save(
                    "profiles",
                    list().filter((_, j) => j !== i()),
                  )
                }
              >
                Remove
              </button>
            </div>
          </fieldset>
        )}
      </For>
      <Show
        when={draft()}
        fallback={
          <button
            type="button"
            class="btn"
            disabled={locked()}
            onClick={() => setDraft({ name: "", command: "", args: [], env: {} })}
          >
            Add profile
          </button>
        }
      >
        {(d) => (
          <form
            class="set-profile new"
            onSubmit={(e) => {
              e.preventDefault();
              const p = d();
              if (!p.name.trim() || !p.command.trim()) return;
              save("profiles", [
                ...list(),
                { ...p, name: p.name.trim(), command: p.command.trim() },
              ]);
              setDraft(null);
            }}
          >
            <div class="set-profile-grid">
              <label>
                <span>Name</span>
                <input
                  class="set-input"
                  ref={(el) => queueMicrotask(() => el.focus())}
                  placeholder="Claude – Backend"
                  onInput={(e) => setDraft({ ...d(), name: e.currentTarget.value })}
                />
              </label>
              <label>
                <span>Command</span>
                <input
                  class="set-input mono"
                  placeholder="claude"
                  spellcheck={false}
                  onInput={(e) => setDraft({ ...d(), command: e.currentTarget.value })}
                />
              </label>
            </div>
            <div class="set-profile-actions">
              <button type="button" class="btn small" onClick={() => setDraft(null)}>
                Cancel
              </button>
              <button
                type="submit"
                class="btn small primary"
                disabled={!d().name.trim() || !d().command.trim()}
              >
                Add
              </button>
            </div>
          </form>
        )}
      </Show>
    </div>
  );
}

// ---------- screen ----------

function matches(r: RowDef, q: string): boolean {
  if (!q) return true;
  const hay = `${r.label} ${r.key} ${r.hint ?? ""}`.toLowerCase();
  return q
    .toLowerCase()
    .split(/\s+/)
    .every((w) => hay.includes(w));
}

export function SettingsScreen() {
  let search!: HTMLInputElement;
  let body!: HTMLDivElement;
  onMount(() => {
    search.focus();
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Esc in a field leaves the field first.
      const el = document.activeElement as HTMLElement | null;
      if (
        el &&
        el !== search &&
        el.closest(".settings") &&
        /INPUT|TEXTAREA|SELECT/.test(el.tagName)
      ) {
        el.blur();
        return;
      }
      if (filter() && el === search) setFilter("");
      else hideSettings();
    };
    window.addEventListener("keydown", esc, true);
    onCleanup(() => window.removeEventListener("keydown", esc, true));
    scrollTo(settingsScreen());
  });

  const visible = (s: SettingsSection) =>
    s === "common"
      ? filter()
        ? []
        : COMMON.map((k) => ROWS.find((r) => r.key === k)).filter((r): r is RowDef => !!r)
      : ROWS.filter((r) => r.section === s && matches(r, filter()));
  const showProfiles = () =>
    matches(
      {
        section: "profiles",
        key: "profiles",
        label: "Profiles custom commands",
        control: () => null,
      },
      filter(),
    );
  const sectionShown = (s: SettingsSection) =>
    s === "profiles" ? showProfiles() : visible(s).length > 0;
  const nothing = () => SECTIONS.every((s) => !sectionShown(s.id));

  function scrollTo(s: SettingsSection | null) {
    if (!s) return;
    queueMicrotask(() =>
      body?.querySelector(`[data-section="${s}"]`)?.scrollIntoView({ block: "start" }),
    );
  }

  const jsonKey = () => formatChord(keymap().chordFor("settings.open") ?? "", platform);

  const openJson = () => {
    hideSettings();
    registry.execute("settings.open");
  };

  return (
    <div
      class="overlay center settings-overlay"
      onPointerDown={(e) => e.target === e.currentTarget && hideSettings()}
    >
      <div class="settings" role="dialog" aria-label="Settings">
        <header class="settings-titlebar">
          <svg class="action-icon" viewBox="0 0 16 16" aria-hidden="true">
            <path d="M2 4.5h7M12 4.5h2M2 11.5h2M7 11.5h7" />
            <circle cx="10.5" cy="4.5" r="1.5" />
            <circle cx="5.5" cy="11.5" r="1.5" />
          </svg>
          <span class="settings-title">Settings</span>
          <span class="grow" />
          <button
            type="button"
            class="mini-button"
            title={`Open Settings (JSON)${jsonKey() ? ` (${jsonKey()})` : ""}`}
            onClick={openJson}
          >
            <svg class="action-icon" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M9.5 1.5h-6a1 1 0 0 0-1 1v11a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-8zM9.5 1.5v4h4M6.5 8 5 9.5 6.5 11M9.5 8 11 9.5 9.5 11" />
            </svg>
          </button>
          <button
            type="button"
            class="mini-button"
            title="Close (Esc)"
            aria-label="Close settings"
            onClick={hideSettings}
          >
            <svg class="action-icon" viewBox="0 0 16 16" aria-hidden="true">
              <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
            </svg>
          </button>
        </header>
        <div class="settings-top">
          <div class="settings-searchbox">
            <input
              ref={search}
              class="settings-search"
              placeholder="Search settings"
              value={filter()}
              onInput={(e) => setFilter(e.currentTarget.value)}
              spellcheck={false}
              aria-label="Search settings"
            />
            <Show when={filter()}>
              <button
                type="button"
                class="mini-button"
                title="Clear Settings Search Input"
                onClick={() => {
                  setFilter("");
                  search.focus();
                }}
              >
                <svg class="action-icon" viewBox="0 0 16 16" aria-hidden="true">
                  <path d="M2 4h7M2 8h12M2 12h12M10.5 1.5l3 3M13.5 1.5l-3 3" />
                </svg>
              </button>
            </Show>
          </div>
          <div class="settings-scope">
            <span class="settings-scope-tab active">User</span>
          </div>
        </div>
        <Show when={snapshot().error}>
          {(err) => (
            <div class="settings-locked">
              settings.json has an error on line {err().line}: {err().message}. Fix it to change
              settings here.{" "}
              <button type="button" class="link" onClick={openJson}>
                Open settings.json
              </button>
            </div>
          )}
        </Show>
        <div class="settings-split">
          <nav class="settings-nav">
            <For each={SECTIONS}>
              {(s) => (
                <button
                  type="button"
                  class="settings-nav-item"
                  classList={{ active: settingsScreen() === s.id, muted: !sectionShown(s.id) }}
                  onClick={() => {
                    showSettings(s.id);
                    scrollTo(s.id);
                  }}
                >
                  {s.label}
                </button>
              )}
            </For>
          </nav>
          <div class="settings-body" ref={body}>
            <For each={SECTIONS}>
              {(s) => (
                <Show when={sectionShown(s.id)}>
                  <section class="settings-section" data-section={s.id}>
                    <h2>{s.label}</h2>
                    <Show when={s.id !== "profiles"} fallback={<ProfilesEditor />}>
                      <For each={visible(s.id)}>{(r) => <SettingRow r={r} />}</For>
                    </Show>
                  </section>
                </Show>
              )}
            </For>
            <Show when={nothing()}>
              <p class="settings-empty">No settings match “{filter()}”.</p>
            </Show>
          </div>
        </div>
      </div>
    </div>
  );
}
