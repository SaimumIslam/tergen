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

## Phase 2 — Project, explorer, Quick Open, editor
- Welcome screen + recents (1a); per-project state in app data.
- Explorer: lazy load, CRUD, delete → OS trash, reveal, copy path, git decorations (stub until P4), `.gitignore` dim/hide.
- Quick Open (`nucleo`): files, `>` commands, `:` line.
- CodeMirror 6 + §9 languages; multi-cursor (5a); find/replace; status bar Ln/Col/lang/indent; tab limit (5d).
- Save preserves EOL/encoding/final newline; atomic temp+rename.
- Large / binary / non-UTF-8 notices (5c).

## Phase 3 — Live file sync
- `notify` + debouncer, default excludes, self-save suppression.
- Clean file → silent reload keeping cursor/scroll. Dirty → conflict bar + compare (4d). Deleted → deleted tab (5b).
- Watcher keeps Quick Open cache current.

## Phase 4 — Git review → **MVP**
- Git wrapper off UI thread; changes list (staged / unstaged / untracked, renames).
- Diff viewer: unified/split, syntax + word-level (4a), binary/large collapse (4b).
- Hunk stage/unstage/discard via `git apply [--cached]`; keys `j k s x S X u Enter`.
- Discard undo stack (50, persisted); untracked discard → trash; undo-failed state (6c).
- Not-a-repo / Initialize (3c), git missing (6a).

**MVP exit criteria:** spec §17 items 1, 3, 4, 6, 8 work on all three OSes.

## Phase 5 — Agent loop basics
- Profiles: auto-detect Claude Code, Codex, Gemini CLI, OpenCode (+ Aider from design) on PATH; custom profiles; failure screen with command + stderr (2e); missing-agent card (6a).
- Attention: BEL / OSC 9 / OSC 777 → tab badge, title-bar pill, OS notification when unfocused (2f). OSC 7 cwd.
- Clickable `path:line:col` + URLs.
- Send selection / path / hunk (bracketed paste, never Enter, toast); hunk note composer `a` (4c); drag file → path, `⌥` → contents (5e).

## Phase 6 — Session changes
- Baseline snapshot at session start: temp `GIT_INDEX_FILE`, `git add -A`, `git write-tree` — real index untouched.
- Filter *Since session X* picker (3a); reset baseline + undo.
- Non-git fallback list (3b, list only).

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
