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
import type { Profile, Settings } from "./types";

type Key = keyof Settings;

const SECTIONS: { id: SettingsSection; label: string }[] = [
  { id: "appearance", label: "Appearance" },
  { id: "editor", label: "Editor" },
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

const save = <K extends Key>(key: K, value: Settings[K]) => {
  if (JSON.stringify(settings()[key]) !== JSON.stringify(value)) void setSetting(key, value);
};

// ---------- controls ----------

function Toggle(props: { k: Key }) {
  return (
    <input
      type="checkbox"
      class="set-toggle"
      checked={settings()[props.k] as boolean}
      disabled={locked()}
      onChange={(e) => save(props.k, e.currentTarget.checked as never)}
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
        const v = e.currentTarget.value;
        save(props.k, (v === "\u0000" ? null : v) as never);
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

/** Commit on Enter / blur; invalid input snaps back. */
function NumberField(props: { k: Key; min: number; max: number; step?: number }) {
  const commit = (el: HTMLInputElement) => {
    const n = Number(el.value);
    if (el.value.trim() === "" || !Number.isFinite(n)) {
      el.value = String(settings()[props.k]);
      return;
    }
    const clamped = Math.min(props.max, Math.max(props.min, n));
    el.value = String(clamped);
    save(props.k, clamped as never);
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
    save(props.k, (v || null) as never);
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
    control: () => <NumberField k="editor.tabSize" min={1} max={16} />,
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
    control: () => <NumberField k="editor.tabLimit" min={0} max={100} />,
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
    control: () => <NumberField k="terminal.scrollback" min={0} max={1_000_000} step={1000} />,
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
    ROWS.filter((r) => r.section === s && matches(r, filter()));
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

  return (
    <div
      class="overlay center settings-overlay"
      onPointerDown={(e) => e.target === e.currentTarget && hideSettings()}
    >
      <div class="settings" role="dialog" aria-label="Settings">
        <nav class="settings-nav">
          <div class="settings-title">Settings</div>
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
          <div class="settings-nav-foot">
            <button
              type="button"
              class="link"
              onClick={() => {
                hideSettings();
                registry.execute("settings.open");
              }}
            >
              Edit settings.json
            </button>
            <Show when={jsonKey()}>
              <kbd>{jsonKey()}</kbd>
            </Show>
          </div>
        </nav>
        <div class="settings-main">
          <div class="settings-head">
            <input
              ref={search}
              class="set-input settings-search"
              placeholder="Search settings"
              value={filter()}
              onInput={(e) => setFilter(e.currentTarget.value)}
              spellcheck={false}
            />
            <button
              type="button"
              class="icon-button"
              title="Close (Esc)"
              aria-label="Close settings"
              onClick={hideSettings}
            >
              ×
            </button>
          </div>
          <Show when={snapshot().error}>
            {(err) => (
              <div class="settings-locked">
                settings.json has an error on line {err().line}: {err().message}. Fix it to change
                settings here.{" "}
                <button
                  type="button"
                  class="link"
                  onClick={() => {
                    hideSettings();
                    registry.execute("settings.open");
                  }}
                >
                  Open settings.json
                </button>
              </div>
            )}
          </Show>
          <div class="settings-body" ref={body}>
            <For each={SECTIONS}>
              {(s) => (
                <Show when={sectionShown(s.id)}>
                  <section class="settings-section" data-section={s.id}>
                    <h3>{s.label}</h3>
                    <Show when={s.id !== "profiles"} fallback={<ProfilesEditor />}>
                      <For each={visible(s.id)}>
                        {(r) => (
                          <div class="set-row">
                            <div class="set-label">
                              <span>{r.label}</span>
                              <Show when={r.hint}>
                                <span class="set-hint">{r.hint}</span>
                              </Show>
                              <code class="set-key">{r.key}</code>
                            </div>
                            <div class="set-control">{r.control()}</div>
                          </div>
                        )}
                      </For>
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
