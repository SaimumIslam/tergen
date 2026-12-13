# Minimal Agent-First Code Editor — Features

## 1. Product Overview

A lightweight, fast, local-first code workspace built around CLI coding agents (Claude Code, Codex, Gemini CLI, OpenCode).

The agent does the heavy work. The editor exists to:

1. **Run** agents and commands in real terminals.
2. **Watch** what the agent changes, live.
3. **Review** those changes precisely.
4. **Accept or reject** them at hunk level.
5. **Tweak** code by hand when needed.

**Positioning:** a minimal agent workspace — not an IDE, not a smaller VS Code.

**Guiding rule:** if a feature does not make the agent workflow faster, clearer, or safer, it does not belong in the core.

---

## 2. Principles

- **Fast first.** Performance is a feature. If something hurts startup, memory, or input latency, simplify it or cut it.
- **Terminal-centric.** The terminal is the main surface; the editor supports it.
- **CLI-native.** Agents are ordinary processes. No API keys, no model integrations, no agent-specific protocols.
- **Local-first.** Local folders, the user's own shell, git, and installed tools. No accounts, no cloud.
- **Zero-config.** Useful immediately. Every setting has a sensible default.
- **Safe by default.** Never lose user or agent work silently. Destructive actions are reversible.
- **Never steal the terminal's keys.** Agent TUIs need their keyboard shortcuts.

---

## 3. Terminal & Agent Sessions

### 3.1 Embedded Terminal
- Real PTY terminal; full-screen TUIs work (agents, `vim`, `htop`, etc.).
- Uses the user's default shell, starts in the project root.
- GPU-accelerated rendering; heavy output never blocks the UI.
- Configurable scrollback (default 10,000 lines).
- Copy/paste with platform conventions (`Ctrl+Shift+C/V` on Linux/Windows, `Cmd+C/V` on macOS).
- Safe termination: graceful signal first, force-kill after a timeout.

### 3.2 Multiple Sessions
- Multiple sessions per project, shown as tabs.
- Rename sessions (e.g. `Claude – Backend`, `Dev Server`).
- Profile label on each tab distinguishes agent sessions from plain shells.
- Close individual sessions; closing a running agent asks for confirmation.
- Optional split: up to four sessions side by side (2 × 2 for four). `⌘\` / `Ctrl+Shift+\` adds a pane, `⌘⇧\` / `Ctrl+Shift+Alt+\` unsplits, × on a pane takes it out; a tab outside the split replaces the focused pane; the focused pane has a blue top rule.
- Drag tabs to reorder them (also *Move Session Left/Right*).
- Reopening a project brings back last time's session tabs (profile, name, folder) waiting for **Start** (↵); processes never start on their own. `sessions.restore`: `"ask"` (default) or `"off"`.

### 3.3 Profiles
A profile = `name`, `command`, `args`, `env`, `cwd`.

- Built-in profiles auto-detected on `PATH`: **Shell**, **Claude Code**, **Codex**, **Gemini CLI**, **OpenCode**. Undetected ones are hidden.
- Custom profiles for any command.
- One default profile opens on project start (default: Shell).
- Missing or failing executable → clear error with the exact command attempted.

### 3.4 Session Status (best-effort, no terminal output parsing)
- **Running / exited** with exit code.
- **Needs attention:** triggered by terminal bell (`BEL`) or OSC 9 / OSC 777 notifications, which many CLI agents emit when they finish or wait for input. Shows a tab badge, plus an OS notification if the window is unfocused (toggleable).
- **Current directory** when the shell reports it (OSC 7).
- **Agent details from agent files (adapters):** for agents with an adapter (Claude Code, Codex), tergen reads the transcript files the agent already writes (`~/.claude/projects`, `~/.codex/sessions`), read-only, to show context use, cost, session time, a plan waiting for approval, and the prompts typed (History). Terminal output is still never parsed and nothing is written into the agent's config. An unrecognised format turns the adapter off quietly; agents without an adapter get everything else.
- No claims about an agent's reasoning.

### 3.5 Clickable Output
- `path`, `path:line`, and `path:line:col` in terminal output become links that open the file at that location.
- Links resolve relative to the session's directory and only appear when the file exists.
- URLs open in the system browser.

---

## 4. Sending Context to the Agent

Sending context **inserts** text; it never presses Enter.

| Action | What is inserted |
|---|---|
| Send selection | Reference `src/api/user.ts:42-58` (default) or the selected code (setting) |
| Send file path | Quoted relative path, e.g. `"src/api/user.ts"` |
| Send hunk (from diff) | Reference to the hunk's file and lines, plus an optional note |
| Drag file → terminal | Quoted relative path |

- Paths are shell-quoted.
- Multi-line text uses bracketed paste when the receiving program supports it, so newlines are never executed. Otherwise the trailing newline is stripped.
- A short toast shows what was sent and to which session.
- Target = last focused terminal session.

References are the default because agents can read files themselves — it keeps prompts short and the terminal clean.

---

## 5. Workspace

### 5.1 Projects
- Open a folder; reopen recent projects (welcome screen + menu).
- Project name and path shown in the title bar.
- Per-project state (open tabs, layout, session names) stored in app data — nothing written into the project folder.

### 5.2 File Explorer
- Folders load lazily on expand; no full scan at startup.
- Create, rename, delete files and folders. Delete moves to the OS trash.
- Reveal in system file manager; copy path / relative path.
- Git status decorations: modified, added, deleted, untracked, renamed.
- Respects `.gitignore`; ignored files dimmed or hidden (setting).

### 5.3 Quick Open
- Fuzzy filename search, keyboard-only.
- Files are listed on first use (respecting `.gitignore`), cached in memory, and kept current by the file watcher. No persistent index.
- Prefix `>` to run commands (theme switch, open settings, new profile session, etc.) — one entry point for every action.
- Prefix `:` for go to line.

---

## 6. Live File Sync

The most important part of the agent workflow: agents write to files while you have them open.

- Watch the project for create, modify, rename, and delete events.
- Debounce bursts (agents often write many files at once); update only affected entries.
- **Open file, no unsaved edits** → reload silently, keep cursor and scroll position.
- **Open file, unsaved edits** → conflict bar: *Keep mine* / *Load disk version* / *Compare*.
- **Open file deleted** → tab marked deleted; edits kept until closed or saved.
- The editor's own saves are not treated as external changes.
- Default excludes: `.git`, `node_modules`, `target`, `build`, `dist`, `.next`, `.venv`, `__pycache__` (configurable).

---

## 7. Editor

For inspection and quick fixes, not heavy development.

- Syntax highlighting for bundled languages (§9).
- Line numbers, current-line highlight, bracket matching, auto-indent, auto-close brackets.
- Basic multi-cursor (add cursor at next match, column select).
- Find and replace in the current file.
- Go to line.
- Line:column, language, and indentation in the status bar.
- Unsaved indicator on tabs; prompt on close.
- Tabs, with an optional limit on open tabs (oldest unpinned closes first).
- **Preserves line endings, encoding, and final newline** — so saving never creates spurious diffs.
- Large files:
  - over 2 MB: highlighting off
  - over 20 MB: read-only plain view
  - over 100 MB: not opened; offer to open with the system app
- Binary files are detected and not opened as text.
- UTF-8 only in V1; non-UTF-8 files open read-only with a notice.

### 7.1 Viewers (V2)
Some files read better as something other than text. A bar above the editor switches views; the source stays one click (or `Cmd+Shift+V`) away, and the views read the editor's live text, so agent writes and your edits show up as they happen.

| File | View | What it shows |
|---|---|---|
| Markdown (`.md`) | Preview / Split / Source | Rendered CommonMark + GFM (tables, task lists, strikethrough). Raw HTML goes through an allowlist; nothing in the file can run script. Project images load; remote images are not fetched (no network requests from opening a file) and show as a link. Relative links open in the editor, `#L12` jumps to the line. Double-click a block to edit it. |
| JSON (`.json`, `.jsonc`) | Tree / Source | Collapsible tree with JSON paths; Copy path / value; Format, Minify, Sort keys as one undoable edit (numbers written back exactly as typed). Comments and trailing commas are accepted (JSONC) but switch the rewrites off. Invalid JSON shows where it fails. |
| GitHub Actions workflow (`.github/workflows/*.yml`, also Gitea / Forgejo) | Pipeline / Source | Triggers, jobs laid out by `needs`, each job's steps; click to jump to the line, *Send to agent* inserts a reference. No run history (that needs the hosting API, §15). |
| Dockerfile (`Dockerfile`, `Containerfile`, `*.Dockerfile`) | Layers / Source | Stages and instructions, final base, ports, command, user; hints for unpinned base images and root containers. |
| `.env` files | Variables / Source | Keys with their comments; secret-looking values masked until revealed; empty values flagged; *Copy as .env.example*. |
| Images (PNG, JPEG, GIF, WebP, AVIF, BMP, ICO) and SVG | Image (SVG: Preview / Source) | Fit / 1:1 / zoom (`Cmd`/`Ctrl` + wheel), checker / dark / light background, size and dimensions; *Send to agent* inserts the path. SVG renders as an image, so its scripts never run. |
| CSV / TSV (`.csv`, `.tsv`) | Table / Source | Delimiter sniffed (`,` `;` `\|` tab; `.tsv` is tab), quoted and multi-line fields, sticky header, sort by column (numbers numerically), filter rows, uneven rows flagged; row number jumps to its line. First 2,000 rows render, *Show more* for the rest. |
| HTML (`.html`, `.htm`) | Preview / Split / Source | Live preview in a sandboxed frame: no scripts, forms or network (inline styles and `data:` images show); `<title>` in the status; *Open in Browser* for the full page. |
| PDF (`.pdf`) | Document | Pages rendered with pdf.js (loaded only when a PDF opens), drawn only near the screen; selectable text; page counter with previous / next; Fit width / zoom (`Cmd`/`Ctrl` + wheel); *Open Externally*, *Send to agent*. Read-only; re-renders when the file changes. Password-protected PDFs aren't opened. |

---

## 8. Git Review

Requires the `git` CLI; all operations run off the UI thread.

### 8.1 Changes List
- Shows staged, unstaged, and untracked files in separate groups, with rename detection.
- Refreshes after file events (debounced) and after every git action.
- Not a git repo → panel shows *Initialize repository* and nothing else.

### 8.2 Session Changes (agent review)
**Session changes** shows *only what changed since an agent session started* — even if you already had uncommitted work.

- When a session starts, the editor records a baseline snapshot of the working tree (including untracked, non-ignored files). The snapshot is a git tree object written with a temporary index, so it never touches your real index, stash, or branches.
- The changes list can filter to: *All changes* / *Since session X started*.
- *Reset baseline* creates a new snapshot, so you can review the agent one task at a time.
- Non-git projects fall back to a list of files changed since the session started (from file-watcher events, without diffs).

### 8.3 Diff Viewer
- Unified and side-by-side layouts, toggleable.
- Syntax highlighting where practical; word-level change highlights.
- Open from explorer, changes list, or editor tab.
- Next/previous hunk across files.
- Binary files show "binary changed"; very large diffs are truncated with an option to expand.

### 8.4 Actions
The diff view is read-only, so single-key actions are safe there:

| Key | Action |
|---|---|
| `j` / `k` | Next / previous hunk |
| `s` | Stage hunk (or unstage, in the staged view) |
| `x` | Discard hunk |
| `S` / `X` | Stage / discard whole file |
| `u` | Undo last discard |
| `a` | Send hunk to agent (with optional note) |
| `Enter` | Open file at hunk |

- **Discard is reversible:** every discarded patch goes onto a per-project undo stack (last 50, kept across restarts). No confirmation dialogs, no lost work.
- Discarding an untracked file moves it to the OS trash.
- Staged and unstaged changes are clearly separated.

**Commit:** a message box under the changes list commits the staged changes (`⌘↵`) with your git config and hooks; a refused commit shows the hook's output. *✦ Draft* asks your agent CLI (headless, read-only) for a message from the staged diff, which you edit before committing.

**Not in scope:** merge conflict resolution, PRs. The status-bar git popover (design) covers branch switch/create, fetch, pull/push (fast-forward only), stash and a short log.

### 8.5 Worktree Sessions (V2)
Several agents can work at once without stepping on each other: *New Session in Worktree…* (session ▾ menu or command palette) starts an agent on its own branch `tergen/<name>` in its own checkout, by default `<repo>.worktrees/<name>` next to the repository (`git.worktreeFolder` moves it).

- The session's tab shows a branch mark; a bar above its terminal shows how many files differ from where it started and how many commits it made (checked every few seconds while it's on screen).
- **Bring changes into project** applies everything the worktree changed since it started — committed or not, new files included — to the project as **unstaged changes**, so the Changes panel, hunk staging, discard and undo work on them as usual. If the project moved on and the patch doesn't apply cleanly, git merges it three-way (clean parts staged, conflicts marked in the files). The worktree's own index and branch are never touched.
- Closing the session keeps the worktree (a toast offers *Remove…*); worktrees are listed in the dialog to start a new session in, and restored sessions come back in theirs. *Remove* asks first and says what would be lost; it can keep or delete the branch.
- A project that is a subfolder of the repository only brings that subfolder's changes.
- Requires a repository with at least one commit.

---

## 9. Languages

Bundled, no setup:

| Category | Languages |
|---|---|
| Web & data | HTML, CSS, JavaScript, TypeScript (incl. JSX/TSX), JSON, Markdown, YAML, TOML |
| Mobile | Kotlin, Swift |
| Systems & backend | C, C++, Rust, Go, Python |
| Scripting | Shell (bash/zsh) |

Support level: highlighting + indentation + bracket behavior. YAML, TOML, and Shell are added because agent workflows constantly touch configs and scripts.

V1 had no language servers, autocomplete or diagnostics. V2 adds them as editor assists (§9.1).

### 9.1 Editor assists (V2)

Built in, each behind one setting, each loaded as its own chunk on first use (details: `docs/editor-plan.md`):

| Feature | Default | Runs |
|---|---|---|
| Auto rename tag (HTML/JSX/Vue/Svelte/XML) | on | on typing |
| Autocomplete (words, keywords, imports) + path completion | on | on typing |
| Todos view (TODO/FIXME/… in comments) | on | when the panel opens; rescans changed files |
| Inline blame (cursor line) + change gutter | on | on open, save, git refresh |
| Lint on save with the project's linter (Biome, ESLint, Ruff; clippy opt-in) + inline messages | on | on open and save |
| Spell checker (comments; strings optional; bundled en_US) | on | idle, visible lines only |
| Format Document (⇧⌥F) with the project's formatter; format on save optional | on / save off | on command or save |
| Import cost | on | on open and save, cached |
| Language servers (opt-in, configured per language) | **off** | lazily, per language, stopped when idle |
| Inline runtime logs (Node `console.*` in plain shell sessions, never agent sessions) | **off** | while a program runs |

Rules: nothing at startup; heavy work in Rust; decorations for the visible range only; only tag rename and completion react to keystrokes; missing tools hide the feature quietly; tools are never downloaded.

---

## 10. Themes

- Built-in: **Minimal Dark** (default), **Light**, **Tokyo Night**, **Catppuccin Mocha**, **Catppuccin Latte**, **Gruvbox Dark**, **Nord**.
- Each theme covers editor, terminal ANSI palette, diff colors, and UI — consistent everywhere.
- Switch instantly via `>Theme` in Quick Open, with live preview while browsing.
- Optional: follow OS light/dark mode (picks a configured dark and light theme).
- Themes are defined internally as JSON, so custom theme files (V2) need no new format.
- Font family, font size, line height, tab size — separately for editor and terminal.

---

## 11. Keyboard Shortcuts

### 11.1 Rule: global vs. scoped
- **Global shortcuts** work everywhere, including inside the terminal:
  - macOS: `Cmd+…`
  - Linux/Windows: `Ctrl+Shift+…`
- **Scoped shortcuts** only apply when the editor, explorer, or diff view has focus.
- When a terminal has focus, **every other key goes to the terminal.** Plain `Ctrl+…` is never captured there (readline, agent TUIs, and editors rely on it).

### 11.2 Defaults

| Action | macOS | Linux / Windows | Scope |
|---|---|---|---|
| Quick Open / commands | `Cmd+P` | `Ctrl+Shift+P` | Global |
| Toggle terminal panel | `Cmd+J` | `Ctrl+Shift+J` | Global |
| New session (default profile) | `Cmd+T` | `Ctrl+Shift+T` | Global |
| New session (choose profile) | `Cmd+Shift+T` | `Ctrl+Shift+Alt+T` | Global |
| Next / previous session | `Cmd+Shift+]` / `[` | `Ctrl+Shift+]` / `[` | Global |
| Focus editor | `Cmd+1` | `Ctrl+Shift+1` | Global |
| Focus terminal | `Cmd+2` | `Ctrl+Shift+2` | Global |
| Toggle explorer | `Cmd+B` | `Ctrl+Shift+B` | Global |
| Open Git changes | `Cmd+Shift+G` | `Ctrl+Shift+G` | Global |
| Settings | `Cmd+,` | `Ctrl+,` | Global |
| Find in files | `Cmd+Shift+F` | `Ctrl+Shift+F` | Global |
| Toggle preview / source (viewers, §7.1) | `Cmd+Shift+V` | `Ctrl+Shift+V` | Editor |
| Save | `Cmd+S` | `Ctrl+S` | Editor |
| Find / replace | `Cmd+F` / `Cmd+Alt+F` | `Ctrl+F` / `Ctrl+H` | Editor |
| Go to line | `Cmd+L` | `Ctrl+G` | Editor |
| Send selection to agent | `Cmd+Enter` | `Ctrl+Enter` | Editor |
| Send file path to agent | `Cmd+Shift+Enter` | `Ctrl+Shift+Enter` | Editor / Explorer |
| Rename | `Enter` | `F2` | Explorer |
| Delete (to trash) | `Cmd+Backspace` | `Delete` | Explorer |
| Diff actions | see §8.4 | see §8.4 | Diff view |

### 11.3 Remapping
- `keybindings.json` (next to `settings.json`, JSONC) with `key`, `command`, optional `when` (`editor`, `terminal`, `explorer`, `diff`, `changes`). `"command": "-id"` removes a default. Reloaded live.
- Conflicting bindings, invalid entries and unknown command ids are reported on load (status bar "N keybinding issues", hover lists them, click opens the file); the user binding wins. A file with a syntax error keeps the defaults.
- Every command is also reachable from Quick Open (`>`), so remembering shortcuts is optional.

```json
[
  { "key": "ctrl+shift+d", "command": "git.openChanges" },
  { "key": "r", "command": "git.discardHunk", "when": "diff" }
]
```

---

## 12. Settings

- `settings.json` (global) with full defaults documented in-file; changes apply live.
- Invalid JSON shows the error and keeps the last valid config; the settings screen is read-only until it's fixed.
- `Cmd/Ctrl+,` opens the settings screen: a form over `settings.json` (search, one section per area, custom profiles). Each change is written into the file, keeping its comments, and applies live. *Open Settings (JSON)* edits the file directly.

Covers: default shell, profiles, default profile, editor and terminal fonts, line height, tab size / spaces, scrollback, terminal/editor split ratio, theme (and OS-follow pair), watcher excludes, editor tab limit, ignored files in the explorer (dim/hide), show/hide sidebar, status bar, and line numbers, send-selection mode (reference vs. contents), notifications on/off, git executable path, terminal position (left / bottom / right), commit-message agent, session restore, update checks.

```json
{
  "theme": "minimal-dark",
  "editor.fontSize": 14,
  "terminal.scrollback": 10000,
  "agent.defaultProfile": "claude",
  "agent.sendSelectionAs": "reference",
  "profiles": [
    { "name": "Claude – Backend", "command": "claude", "cwd": "./server", "env": {} }
  ],
  "watcher.exclude": ["node_modules", "target", "dist"]
}
```

---

## 13. Session & Layout Restore

On reopening a project:
- Restore open tabs, cursor positions, layout, panel sizes, and terminal session names and profiles.
- **Processes are not restarted automatically.** Restored sessions show a *Start* button. This avoids re-running agents or dev servers unexpectedly.

---

## 14. Performance & Reliability

### 14.1 Targets (measured on a defined reference machine, tracked in CI)

| Metric | Target |
|---|---|
| Cold start to usable window | < 500 ms |
| Idle memory (1 project, 2 terminals, 5 tabs) | < 150 MB |
| Quick Open result latency | < 50 ms per keystroke |
| File open | < 100 ms |
| Idle CPU | ~0% |
| Terminal: 100 MB of output | UI stays responsive, no dropped input |
| Typing latency (editor & terminal) | < 16 ms |

### 14.2 Rules
- Nothing slow on the UI thread: file IO, git, PTY, and watching all run in background tasks.
- No startup scans or indexing. The Todos view scans when its panel first opens. Language servers run only when the user opts in, start when a matching file opens, and stop when idle.
- Diffs are computed only when viewed.
- Closed tabs and sessions free their memory and processes immediately.

### 14.3 Reliability
- Unexpected agent exit → session shows exit code; scrollback kept; *Restart* available.
- Unsaved edits are never overwritten without an explicit choice.
- Missing `git` or agent executable → clear, actionable message.
- On project or app close: all child processes (whole process groups) and watchers are cleaned up.
- Crash-safe saves (write to temp file, then rename).

---

## 15. Explicitly Out of Scope

- Built-in AI chat, model APIs, API-key management
- Agent orchestration, multi-agent automation, storing conversations (History keeps only a small 7-day index of prompts; the agent's own files stay the source)
- Plugins / extension marketplace
- Refactoring (autocomplete, diagnostics and lint messages are in, as editor assists, §9.1)
- Debugger, test runner UI, task runner (inline runtime logs show values; they don't debug)
- Merges, PRs, hosting integrations (commit, branch switch/create, fetch, pull/push and stash are in, via the status-bar git popover)
- Project-wide indexing
- Cloud sync, accounts, telemetry by default
- Remote/SSH workspaces

---

## 16. Roadmap

### MVP — prove the loop
- Open project, explorer, Quick Open
- Editor with highlighting and save
- PTY terminal (multiple sessions)
- Live file sync + conflict handling
- Git changes list, diff viewer, stage/discard hunk with undo

### V1 — first release
- Profiles with auto-detection
- Send selection / path / hunk to agent, drag-to-terminal
- Session changes (baseline snapshots)
- Clickable terminal paths
- Attention badges and notifications
- Built-in themes, `settings.json`, `keybindings.json`
- Layout restore
- Performance benchmarks in CI

### V1.1 — polish
- Settings screen
- Project-wide text search (on demand, using ripgrep, no index)
- Split terminals beyond 2, session reordering
- More keyboard navigation polish

### V2 — only after the core is validated
- Custom theme files
- Optional language intelligence (opt-in LSP)
- ✅ Git worktree per agent session (parallel agents on separate checkouts, §8.5)
- ✅ Markdown preview, JSON tree, workflow / Dockerfile / `.env` / CSV / HTML / image viewers (§7.1)
- Deeper agent integration only where agents expose stable interfaces

---

## 17. Success Criteria

A developer can, mostly from the keyboard:

1. Open a project in under a second.
2. Launch their agent with no setup.
3. Run other commands alongside it.
4. See every file the agent touches without refreshing.
5. Review exactly what the agent changed in this session.
6. Keep or reject changes hunk by hunk — and undo a rejection.
7. Point the agent at code (selection, file, hunk) in one keystroke.
8. Make a quick manual fix without leaving the workspace.

---

## Appendix — Suggested Stack (non-binding)

| Part | Choice | Why |
|---|---|---|
| Shell | Tauri 2 (Rust) | Small binary, low memory, no bundled Chromium |
| Editor | CodeMirror 6 | Lightweight; multi-cursor, search, brackets built in; Kotlin/Swift via legacy modes |
| Terminal | xterm.js + WebGL addon | Proven, fast, link providers for clickable paths |
| PTY | `portable-pty` | Cross-platform PTY, including Windows ConPTY |
| Watching | `notify` + debouncer | Cross-platform, scoped watches |
| File listing | `ignore` crate | Fast `.gitignore`-aware walking (from ripgrep) |
| Fuzzy match | `nucleo` | Fast fuzzy matcher (from Helix) |
| Git | `git` CLI | Respects user config and hooks; `git apply --cached` for hunks |
