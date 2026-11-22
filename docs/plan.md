# tergen — Build Plan

Source: `features.md` (spec) + `design/` (Agent Workspace prototype, States board, site, README).
Where design and spec disagree, the decisions below win.

## Decisions

| Topic | Decision |
|---|---|
| Stack | Tauri 2 (Rust) + Vite + TypeScript + **SolidJS**; CodeMirror 6; xterm.js + WebGL; `portable-pty`, `notify`, `ignore`, `nucleo`, `git` CLI |
| Platforms | **macOS, Linux, Windows** in V1 (CI matrix from day one) |
| Themes | **Spec set**: Minimal Dark (default), Light, Tokyo Night, Catppuccin Mocha/Latte, Gruvbox Dark, Nord. Design tokens (Geist / Geist Mono, ink `#0e0f12`, amber = attention, blue = focus) define Minimal Dark + UI chrome. |
| Plan approval card | **In scope** (from design) |
| Context % / cost / session time | **In scope** (from design) |
| History tab (prompts, reuse) | **In scope** (from design) |
| Commit UI (`⌘↵` in Changes) | **In scope**; commit message **drafted via the user's agent CLI** headless (`claude -p`, `codex exec`), on demand |
| Agent internals source | **Agent session files** (Claude Code JSONL in `~/.claude/projects`, Codex in `~/.codex/sessions`, …) via per-agent adapters. Never scrape terminal output. No hooks written into user config. |
| `⌘K` inline AI edit, Tab autocomplete, `✦ Fix` | **Cut** — use *send selection to agent* instead |
| `⌘↵` | Editor scope = send selection; Changes scope = commit staged |
| Toggle terminal | `⌘J` / `Ctrl+Shift+J` (spec) |
| Non-git session changes | File list from watcher events, no diffs (spec) in V1 |

### Principle update for features.md
§2 "CLI-native" and §3.4 "no output parsing" still hold: tergen reads **files the agent already writes**, read-only, and degrades gracefully when an adapter doesn't recognize the format. Agents without an adapter get everything except plan card / context / cost / history. Update `features.md` §3.4, §8.4, §15 to match.

---

## Phase 0 — Foundation ✅ (2026-11-22)
- Scaffold Tauri 2 + Vite + TS + SolidJS; pnpm; Rust workspace (`app`, `core` crates).
- CI matrix: macOS, Ubuntu, Windows — build, lint, test, cold-start timer.
- Design tokens → theme JSON schema (editor, terminal ANSI, diff, UI). Ship Minimal Dark only for now.
- App shell from screenshot: title bar (project switcher, search, attention pill), sidebar (Files / Changes / History), terminal pane, editor/diff pane, status bar; resizable splits.
- **Command registry + keybinding dispatcher** with global vs scoped (`editor`, `terminal`, `explorer`, `diff`, `changes`) — terminal focus gets every non-global key.
- `settings.json` loader: defaults, live reload, keep last valid on error (state 1c).
- Backend: task runtime, typed IPC, process-group spawn + cleanup on close (Unix pgid, Windows Job Objects).

## Phase 1 — Terminal core ✅ (2026-11-22)
- PTY (ConPTY on Windows) + xterm.js WebGL; output batching/flow control (100 MB stays responsive).
- Session tabs: new, close, rename (2b), confirm close busy agent (2c), exited state + scrollback + Restart (2d).
- Shell profile; login-shell `PATH` resolution (macOS/Linux GUI apps don't inherit it).
- Graceful stop → force-kill timeout. Platform copy/paste.

_Notes: busy-session detection (2c) is Unix-only (foreground process group); on Windows closing never prompts for plain shells. Cold start with terminal ≈ 447 ms (xterm loads as a separate chunk after first paint)._

## Phase 2 — Project, explorer, Quick Open, editor ✅ (2026-11-22)
- Welcome screen + recents (1a); per-project state in app data.
- Explorer: lazy load, CRUD, delete → OS trash, reveal, copy path, git decorations (stub until P4), `.gitignore` dim/hide.
- Quick Open (`nucleo`): files, `>` commands, `:` line.
- CodeMirror 6 + §9 languages; multi-cursor (5a); find/replace; status bar Ln/Col/lang/indent; tab limit (5d).
- Save preserves EOL/encoding/final newline; atomic temp+rename.
- Large / binary / non-UTF-8 notices (5c).

_Notes: one project per window; opening a project starts a shell in its root; switching/closing asks about unsaved files and busy terminals (also on window close). `tergen <folder>` and dropping a folder on the welcome screen open it. Restored tabs load lazily; cursor/layout restore stays in Phase 9. Git decorations, the welcome "Agents found" list (Phase 5), clone/new project (V1.1) and "Convert to UTF-8" are not done. Until the Phase 3 watcher, the explorer re-lists visible folders on window focus and Quick Open's cache only follows tergen's own file operations. New settings: `editor.tabLimit` (12), `explorer.ignoredFiles` (`dim`/`hide`). CodeMirror and grammars load on demand, so the startup chunk stays ~105 KB._

## Phase 3 — Live file sync ✅ (2026-11-22)
- `notify` + debouncer, default excludes, self-save suppression.
- Clean file → silent reload keeping cursor/scroll. Dirty → conflict bar + compare (4d). Deleted → deleted tab (5b).
- Watcher keeps Quick Open cache current.

_Notes: batches settle after 100 ms of quiet, capped at 500 ms during continuous writes; each path is re-checked on disk, so renames arrive as removed + changed (a tab follows a rename only when tergen did it). Linux watches folder by folder (inotify has no recursive mode) and skips `watcher.exclude`; macOS/Windows use one recursive watch and filter. Self-saves are suppressed by content hash, so an agent write right after a save still shows. Reloads are minimal diffs (undoable), so cursors and scroll stay put. Compare is inline in the editor (`@codemirror/merge` unified view) with per-hunk Keep mine / Take disk, covering design 4d's "Merge per hunk"; agent attribution ("Claude · auth wrote it") waits for Phase 7. Deleted tabs stay open showing the last contents, with Restore (save) / Close; tergen's own Move to Trash still closes clean tabs. Lost events (OS overflow) re-read open tabs and visible folders and drop the Quick Open cache; `.gitignore` edits drop it too. If the watcher can't start, a toast says so and window focus re-reads instead. `.git` is never watched (Phase 4 will add what it needs). Changing `watcher.exclude` applies to new events right away, but on Linux already-watched folders stay watched until the project is reopened._

## Phase 4 — Git review → **MVP** ✅ (2026-11-22)
- Git wrapper off UI thread; changes list (staged / unstaged / untracked, renames).
- Diff viewer: unified/split, syntax + word-level (4a), binary/large collapse (4b).
- Hunk stage/unstage/discard via `git apply [--cached]`; keys `j k s x S X u Enter`.
- Discard undo stack (50, persisted); untracked discard → trash; undo-failed state (6c).
- Not-a-repo / Initialize (3c), git missing (6a).

**MVP exit criteria:** spec §17 items 1, 3, 4, 6, 8 work on all three OSes.

_Notes: git always runs from the work-tree top with a fixed environment (`LC_ALL=C`, literal pathspecs, no prompts/pager, no optional locks so `status` never rewrites `.git/index`, `core.quotePath=false`, `--no-ext-diff --no-textconv`, forced `a/` `b/` prefixes). A project inside a larger repo works: status is limited to the project folder and paths are converted at the boundary. Hunk actions never take a patch from the UI — the diff is recomputed and the hunk found by fingerprint (stale → "diff changed" and refresh); patches are the raw bytes git printed, so CRLF, missing final newlines and non-UTF-8 text survive (covered by tests against real git). Hunk patches on renamed files are rewritten as edits of the new path, so staging one hunk never moves the file. In the staged view `x`/`X` discard from index **and** work tree (`git apply -R --index`); refused with a clear message if the file also has unstaged edits. Discards: the patch (or the untracked file's contents, ≤ 20 MB) is stored in app data **before** anything is removed; undo re-applies it; failures keep the entry and offer Copy patch / Restore as copy / Forget (6c). Larger untracked files go to the Trash without a copy. Refresh: file events (150 ms debounce), the watcher now flags `.git/index`, `HEAD`, `packed-refs` and `refs/` changes (Linux watches `.git` and `.git/refs/heads` directly), window focus, tergen's own saves, and every action. Diff tabs are one reusable preview tab (pinning keeps one), not restored with the project; `j`/`k` cross into the next/previous file; after an action empties a diff the next file opens. Changes list: arrows preview diffs, Enter moves into the diff, `s`/`x`/`u`/Space act on the selected file, Esc in a diff returns to the list. Explorer shows git status letters and dirty-folder dots; status bar shows branch ↑↓ or "git missing". New setting `git.path`. Init offers `.gitignore` entries from root folders matching `watcher.exclude`, an optional first commit, and a branch name (uses `git init` + `symbolic-ref`, so it works before git 2.28). "Ask agent" (`a`) waits for Phase 5. Linux: if a repo is initialized from a terminal after opening, `.git` is only watched after reopening (focus refresh covers it). Verified: core tests against real git; UI driven in headless Chrome with real backend output; the native app launches and opens the repo, but macOS blocked synthetic input/screenshots, so the end-to-end click-through in the app itself is still to do on all three OSes._

## Phase 5 — Agent loop basics ✅ (needs native click-through)
- Profiles: auto-detect Claude Code, Codex, Gemini CLI, OpenCode (+ Aider from design) on PATH; custom profiles; failure screen with command + stderr (2e); missing-agent card (6a).
- Attention: BEL / OSC 9 / OSC 777 → tab badge, title-bar pill, OS notification when unfocused (2f). OSC 7 cwd.
- Clickable `path:line:col` + URLs.
- Send selection / path / hunk (bracketed paste, never Enter, toast); hunk note composer `a` (4c); drag file → path, `⌥` → contents (5e).

_Notes: profiles live in `tergen-core::profiles` (built-ins + `settings.profiles`, ids `shell` / `claude` / `custom:<name>`); agents start directly in the PTY with the login environment (npm `.cmd` shims go through `cmd /d /s /c` on Windows); a profile `cwd` is relative to the project root. `agent.defaultProfile` matches id or name; a matching agent that isn't installed still opens on project start so its missing-agent card (6a) explains why; anything else falls back to Shell. Undetected built-ins are hidden from the New Session ▾ menu; custom profiles always show ("not found" hint). Not-found errors use a new `command_not_found` IPC code. Attention: bell / OSC 9 (ConEmu `9;n;` progress ignored) / OSC 777 `notify` badge the tab and show the title-bar pill unless the session is on screen in a focused window; OS notifications (`tauri-plugin-notification` 2.8.0, permission asked on first use) are rate-limited to one per session per 5 s. The plugin reports no clicks on desktop, so focusing the window within 60 s of a notification opens that session. OSC 7 updates the session cwd, used for link resolution and for relative paths when sending. Links: URLs open via the opener (http/https only); path tokens are batched per line to `terminal_resolve_paths` (canonicalized, must be a file inside the project, cached 10 s); wrapped lines are matched per row. Sending: references use the target session's cwd (`../lib/x.ts` from a subfolder, absolute from outside); paths are always double-quoted; text goes through `term.paste` so bracketed paste applies when the program enabled it, the trailing newline is stripped, a trailing space follows paths/references. Target = last focused running session. Explorer → terminal drag uses pointer events (HTML5 DnD is unreliable with native drops on); OS file drops onto a terminal use Tauri drag-drop events, ⌥ tracked from key events. Not verified in the native app yet: notification permission flow, link hover, drag/drop, failure screens on all three OSes._

## Phase 6 — Session changes ✅ (needs native click-through)
- Baseline snapshot at session start: temp `GIT_INDEX_FILE`, `git add -A`, `git write-tree` — real index untouched.
- Filter *Since session X* picker (3a); reset baseline + undo.
- Non-git fallback list (3b, list only).

_Notes: every terminal session takes a baseline when its process starts (again on restart); closing the tab drops it. Git: `git add -A --ignore-errors` into a private index (`<app cache>/snapshots/<project key>/work.index`, seeded once from a copy of the real index so unchanged files aren't re-hashed) then `git write-tree`; the real index, refs, stash and branches are never touched (tests compare `.git/index` bytes). It does write blob/tree objects into `.git/objects`; nothing references them, so `git gc` may prune them after its expiry (2 weeks by default) — far longer than a session. "Now" is another snapshot through the same index (one mutex per app), and the list is `git diff-tree -M` between the two trees, limited to the project folder. Filter picker (3a): All changes / each session ("Since Claude · auth started", start time) / Last commit (HEAD tree, empty tree before the first commit). In a session view the diff is baseline → now; `x`/`X` revert the hunk/file in the work tree only (reverse patch, index untouched) and go on the same undo stack as discards; `s`/`S` stage the whole file (session hunks don't map onto the index). Reset baseline takes a new snapshot; the toast's Undo puts the previous one back (one level). No git (3b): a file-metadata snapshot (size + mtime, `.gitignore` honoured, `watcher.exclude` skipped, capped at 50 000 files) compared on every refresh; list only (A/M/D), rows open the file; the latest session is picked automatically, and Initialize repository stays below. Baselines live in memory only (sessions aren't restored). Not verified in the native app yet._

## Phase 7 — Agent adapters (design features)
- Adapter interface: `detect(session) → transcriptPath`, `tail() → events` (prompt, plan, tool call, usage, cost). Map PTY session → agent transcript by cwd + start time + PID.
- Claude Code adapter first, then Codex; others later. Unknown format → adapter disables itself, no errors to the user.
- **Status bar:** context % meter, cost, session time (screenshot bottom of terminal).
- **Plan card:** render plan checklist when the agent waits for approval; flag risky steps by rule (package-manifest edits / installs, `.env`/secret files, shell commands). Card is informational; approval still happens in the terminal (button focuses the session — confirm whether to send keystrokes).
- **History tab:** prompts per session/all sessions, files touched, `↵ Reuse prompt` (inserts, never Enter), Copy, Review → (opens session changes).

## Phase 8 — Commit
- Commit box in Changes for staged files; `⌘↵` commits (scoped to Changes).
- *Draft message*: run the selected agent CLI headless on `git diff --cached`, stream into the box, user edits before commit. Disabled when no agent with a headless mode is found.
- Respects user git config and hooks; shows hook failures.

## Phase 9 — V1 release
- Remaining spec themes + live preview `>Theme` (1b) + OS follow pair.
- `keybindings.json` with conflict report.
- Layout restore, sessions show Start (1d).
- Split terminal (max 2) (2a).
- Edge states: empty project (6b), no matches (6c).
- Perf benchmarks (§14.1) gated in CI on all OSes.
- Packaging: macOS signed+notarized + Homebrew cask; Linux AppImage + .deb; Windows signed MSI/installer; install script; auto-update.

## Phase 10 — V1.1
Settings screen; project search via ripgrep (⇧⌘F, UI exists in design); >2 splits, reorder sessions; terminal position left/bottom/right; update notifier popover; clone repository on welcome.

## Phase 11 — V2
Git worktree per agent session; Markdown preview + JSON tree; image / workflow / Dockerfile / `.env` viewers (in prototype); custom theme files; opt-in LSP; more agent adapters; remote/SSH later.

---

## Early risk spikes (week 1)
1. ConPTY + xterm.js throughput on Windows.
2. Keyboard routing: global vs terminal keys on all three OSes.
3. Hunk apply / undo correctness (CRLF, no-newline-at-EOF, renames).
4. Claude Code transcript format: map session → file, parse usage/plan reliably.

## Open questions
- Plan card "Approve": focus terminal only, or send keystroke to the PTY?
- Cost source: use agent-reported cost where present; otherwise compute from token counts with a price table (needs updating) or hide?
- Transcript retention: History reads agent files live, or keeps its own copy (design says "transcript kept 7 days")?
