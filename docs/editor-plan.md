# tergen — Editor Features Plan

Status: **implemented** (2026-12-07), code only; needs native click-through. See `plan.md` Phase 12 for what was built and what's left.

Ten editor features, modelled on familiar VS Code extensions, built into tergen without making the editor heavy:

| # | Feature | VS Code equivalent |
|---|---|---|
| 1 | Auto rename tag | Auto Rename Tag |
| 2 | Autocomplete + path completion | built-in suggest + Path Intellisense |
| 3 | Todo tree | Todo Tree |
| 4 | Inline blame + change gutter | GitLens (blame, line history) |
| 5 | Lint layer + inline messages | Error Lens |
| 6 | Spell checker | Code Spell Checker |
| 7 | Formatter | Prettier (and friends) |
| 8 | Import cost | Import Cost |
| 9 | Language intelligence (opt-in LSP) | built-in TS/LSP diagnostics |
| 10 | Inline runtime logs | Console Ninja |

What exists today:
- CodeMirror 6 with grammars loaded on demand (`src/editor/languages.ts`). `closeBrackets` is the only part of `@codemirror/autocomplete` in use.
- `html()` and `javascript({ jsx: true })` close tags automatically.
- A rich git backend (`src-tauri/src/git.rs`, `src/git/`).
- Project search on ripgrep's libraries (`crates/tergen-core/src/search.rs`).
- A file watcher, and the `fs_list_dir` command.
- **None** of the ten features above.

---

## 0. Scope decision (needed before building)

Some of these features contradict `features.md`:

| Spec | Says | Affected features |
|---|---|---|
| §9 | "No language servers, autocomplete, or diagnostics in V1." | 2, 5, 9 |
| §14.2 | "No startup scans, indexing, or language servers." | 3, 9 |
| §15 | Out of scope: "Language servers, autocomplete, refactoring, diagnostics, linting UI"; "Debugger" | 2, 5, 9, 10 |
| §16 V2 | "Optional language intelligence (opt-in LSP)" | 9 (already planned) |

**Proposal:** treat this as V2 part 2, "Editor assists", and update the spec as follows:
- **§9:** add "Editor assists (§9.1)" with the rules from §1 below.
- **§14.2:** keep "no startup scans". The Todo tree scans when its panel first opens, not at startup. Language servers are allowed only when opted in, and they start lazily.
- **§15:** remove "autocomplete" and "linting UI". Keep "refactoring" and "debugger" out. Console Ninja shows logs; it doesn't debug.

Features 1–8 are on by default where cheap (see the table in §5). Features 9 and 10 stay **off by default**.

---

## 1. Rules (keep the editor light)

1. **Nothing at startup.** Each feature is a separate chunk loaded through `import()` on first use: when the first editor opens, or the first matching file opens. The startup chunk (~105 KB) must not grow.
2. **Heavy work in Rust.** git, dictionaries, esbuild, directory walks, gzip and language server processes run in background tasks (`blocking(...)`), never on the UI thread.
3. **Visible range only.** Decorations (spelling, todo highlights, inline hints) are computed for `view.visibleRanges`, never the whole document.
4. **Never on every keystroke.** Only tag rename and completion react to typing. Everything else runs on open, save or idle (debounced ≥ 300 ms).
5. **Cache by content.** Blame is keyed by file + HEAD + mtime. Import cost is keyed by package@version + names. Spelling is keyed by word.
6. **One setting per feature.** Users can turn any feature off. The defaults follow the cost table in §5.
7. **Fail quiet.** A missing tool (no esbuild, no Prettier, no language server, no git) hides the feature with a hint in the status bar or command palette, never an error popup.
8. **Budgets hold.** The §14.1 targets don't change: cold start < 500 ms, idle memory < 150 MB with features 9 and 10 off, typing latency < 16 ms. CI already measures startup; add a typing-latency check (§6).

---

## 2. Shared foundations (build first)

These pieces are reused by several features. Building them once keeps each feature small.

### F1 — Feature loader + settings
- `src/editor/assists/index.ts`: a registry of `{ id, setting, languages?, load: () => import(...) }`.
- Each feature lives in its own `Compartment`, so a settings change turns it on or off live without rebuilding the editor (the same pattern as `compartments.merge` in `setup.ts`).
- Settings go in `crates/tergen-core/src/settings.rs`, following existing keys such as `editor.tabLimit`. Keys are listed per feature below, and the Settings screen gets an "Editor assists" group.

### F2 — Inline hint layer (end of line)
Blame, error messages, import cost and runtime logs all want the end of a line. Without one owner they would fight over it.
- `src/editor/assists/inlineHints.ts`: one `StateField` of `{ line, source, text, severity, priority }` and one widget decoration per line.
- Only one hint per line is shown, the highest priority: **error > runtime log > warning > import cost > blame**.
- Blame shows on the **cursor line only**, so it never clutters the file.
- Hints sit after the line's text, faded, and never shift the text. They're hidden while that line has a selection.
- Hover shows every hint for the line, stacked, in one tooltip.

### F3 — Lint layer
- Add `@codemirror/lint` (~10 KB), lazy-loaded.
- `src/editor/assists/diagnostics.ts` merges diagnostics from several sources (spelling, language server, optional linters) by `source` id: each source replaces only its own.
- It feeds underlines, an optional gutter marker, F2 (for errors and warnings), and a status-bar count (errors and warnings for the open file).

### F4 — Completion host
- Turn on `autocompletion()` from `@codemirror/autocomplete`, which is already a dependency.
- Sources: the language pack's built-in completions, words from the current file (`completeAnyWord`), paths (feature 2) and the language server (feature 9).
- Tab/Enter accept, Esc closes. Completion keys are scoped to `editor`, so the terminal keeps its keys (spec §2).

---

## 3. Features

### 1 — Auto rename tag · ~0.5 day · default **on**
- **Where:** `src/editor/assists/renameTag.ts`, loaded with the HTML, JSX/TSX, XML, Vue and Svelte grammars.
- **How:**
  1. A `transactionFilter` watches changes that touch a tag name.
  2. `syntaxTree` finds the matching tag: `OpenTag`/`CloseTag` and their `TagName` in HTML, `JSXOpenTag`/`JSXCloseTag` in JSX.
  3. The same transaction also rewrites the matching name, so one undo reverts both edits.
- **Skips:** self-closing tags, fragments (`<>`), tags whose names didn't match before the edit, multi-cursor edits that already cover both names, and edits that broke the tree.
- **Setting:** `editor.autoRenameTag` (true).
- **Tests:** HTML, JSX and TSX cases (nested, same-name siblings, generics such as `<T,>` in TSX), and undo.

### 2 — Autocomplete + path completion · ~1 day · default **on**
- **Depends on:** F4.
- **Path source:** `src/editor/assists/pathComplete.ts`.
  - **Trigger:** the cursor is inside a string (checked against the syntax tree) that starts with `./`, `../`, `/` or `~/`, or is inside `import ... from "`, `require("`, `src=`, `href=` or `url(`.
  - **Resolve:** relative to the current file's folder. `/` means the project root in web files, and `~` the home folder.
  - **List:** use the existing `fs_list_dir`, cached per folder for the session and dropped on watcher events for that folder.
  - **Results:**
    - Folders first, then files.
    - Hidden files appear only once a `.` is typed.
    - `node_modules` and `.git` are left out unless typed.
    - Picking a folder appends `/` and reopens the list.
  - **JS/TS imports:** drop `.ts`, `.tsx`, `.js` and `.jsx`, and `/index`.
  - **Later:** `tsconfig` `paths` aliases.
- **Bare package imports** (`from "re`): suggest names from `package.json` dependencies, read once and cached.
- **Settings:** `editor.autocomplete` (true), `editor.pathCompletion` (true).
- **Perf:** one directory listing per new folder; nothing else runs while typing.

### 3 — Todo tree · ~1 day · default **on**
- **Highlight:** `src/editor/assists/todoHighlight.ts`. A `MatchDecorator` over the visible range colours `TODO`, `FIXME`, `HACK`, `NOTE`, `BUG` and `XXX`, only inside comment nodes.
- **Panel:** a new "Todos" sidebar section, alongside Files / Changes / History.
  - **Backend:** `todo_scan` in `src-tauri/src/project.rs` reuses `tergen_core::search::run`. The regex is `\b(TODO|FIXME|HACK|NOTE|BUG|XXX)\b[:(]?`, with the same ignore rules, size caps and cancel flag.
  - **Results:** grouped by tag, then file, then line. Clicking opens the file at that line, and a filter box narrows the list.
  - **Freshness:** the first scan runs when the panel first opens, never at startup. After that, watcher events rescan only the changed files (a new `todo_scan_files(paths)`).
  - **Agents:** add a "Changed this session" filter (from session baselines), so you can see the TODOs an agent just added.
- **Settings:** `todo.tags` (list), `todo.enabled` (true).
- **Perf:** same cost as one project search, and only when the panel is open.

### 4 — Inline blame + change gutter · ~1.5 days · default **on**
- **Backend:** `git_blame(path)` in `src-tauri/src/git.rs` and `crates/tergen-core/src/git*`.
  - Runs `git blame --porcelain --incremental -w -- <path>` off the UI thread.
  - Returns line → `{ commit, author, time, summary }`.
  - Cached by path + HEAD oid + file mtime, and refreshed on save and on HEAD change (the git store already tracks HEAD).
- **Frontend:** `src/editor/assists/blame.ts`.
  - Puts a hint on the cursor line through F2, e.g. `You · 3 days ago · fix watcher overflow`.
  - Lines changed since the last save show `Not committed yet`. A line map shifts the blame through edits without asking git again.
  - The hover card shows the full message, author, date and abbreviated hash, with three actions: **Open commit** (existing graph/history), **Copy hash**, **Open on remote** (existing `git_permalink`).
- **Change gutter** (the part of GitLens people use most):
  - Coloured stripes for lines added, changed or removed against HEAD.
  - Reuses `git_diff` and `hunks.ts`.
  - Clicking a stripe opens a hunk popup with **Stage / Discard**, which reuses `git_stage_hunk` / `git_discard_hunk`, so discard undo works as it does today.
- **Settings:** `git.blame.inline` (true), `git.gutter` (true).
- **Perf:** one `git blame` per file open/save. Large files (> 5,000 lines) blame on cursor idle instead.

### 5 — Lint layer + inline messages (Error Lens) · ~1 day · default **on** (shows only when a source exists)
- **Depends on:** F2, F3.
- **What it is:** the display layer, not the source of errors. Errors come from:
  - spelling (feature 6), as hints and info only, never in the F2 end-of-line text by default;
  - a language server (feature 9);
  - **project linters, run on save** (optional, cheap): when the project already has them installed, `lint_file(path)` in the backend runs the local `eslint --format json` / `biome lint --reporter json` / `ruff check --output-format json` / `cargo clippy --message-format json` (crate-level, debounced) and maps the results to diagnostics. Detection uses `node_modules/.bin` and the `PATH`; nothing is downloaded.
- **Display:**
  - Underlines plus a gutter dot.
  - Errors and warnings appear as faded, coloured text at the end of the line through F2.
  - Jump between them with F8 / ⇧F8.
  - A status-bar count opens a "Problems" list for the open file. A project-wide list comes later.
- **Agent tie-in:** a "Send problem to agent" action reuses the existing send-selection pipeline and sends `file:line` plus the message.
- **Settings:**
  - `editor.inlineDiagnostics` (true);
  - `lint.onSave`: `off` / `auto` (default `auto` = only when the linter is found locally);
  - `lint.tools`: allow list, default `["eslint","biome","ruff"]`, with `clippy` left out because it's slow.

### 6 — Spell checker · ~2 days · default **on** for comments, strings and Markdown
- **Backend:** `crates/tergen-core/src/spell.rs` uses the [`spellbook`](https://crates.io/crates/spellbook) crate (a Rust Hunspell port, no C dependencies) with a bundled `en_US` dictionary (~1 MB, loaded on first use).
  - IPC `spell_check(words: Vec<String>) -> Vec<{word, suggestions}>`, in batches.
  - Bundle a word list of common coding terms (cspell's software-terms list or similar; check the licence) and allow project words from `.tergen/words.txt` plus user words in app data.
- **Frontend:** `src/editor/assists/spell.ts`.
  - Collects words from **comment and string nodes** in the visible range only (all text in Markdown and plain text).
  - Splits `camelCase`, `PascalCase`, `snake_case`, `kebab-case` and `SCREAMING_CASE`.
  - Skips URLs, hex values, hashes, paths, words under 4 letters and anything all-caps under 5.
  - Caches each word's result for the session, and sends uncached words in one batch after 400 ms idle.
- **UI:** info-level wavy underline via F3, plus a quick fix on hover or ⌘. offering suggestions, **Add to project words** or **Add to user words**.
- **Settings:** `spell.enabled` (true), `spell.language` (`en_US`), `spell.scope` (`comments` / `commentsAndStrings` default / `all`).
- **Perf:** frontend weight ~3 KB; the dictionary lives in Rust and loads once (~10–20 MB memory). **Measure this against the 150 MB idle budget.** If it's too much, load only when an editor tab is open and free after 5 min idle.

### 7 — Formatter · ~1 day · default **on** (manual only; format on save off)
- **Rule:** use the formatter **the project already has**, so output matches the project's CI and config. Ship no formatter in the bundle.
- **Backend:** `format_file(path, text) -> text` in `src-tauri/src/format.rs`.
  - Picks a formatter by language and project:

    | Language | Formatter, in order of preference |
    |---|---|
    | JS / TS / CSS / HTML / JSON / MD / YAML | `biome format --stdin-file-path` if `biome.json` exists, else `prettier --stdin-filepath` from `node_modules/.bin`, else global `prettier` |
    | Rust | `rustfmt --emit stdout` (respects `rustfmt.toml`) |
    | Go | `gofmt` |
    | Python | `ruff format -` if available, else `black -` |
    | C / C++ | `clang-format --assume-filename` |
    | Shell | `shfmt` |
    | TOML | `taplo fmt -` |

  - Text goes through stdin/stdout, so it formats unsaved buffers.
  - Timeout: 5 s.
- **Frontend:**
  - *Format Document* (⇧⌥F) and *Format Selection* where the tool supports ranges.
  - The result is applied as a **minimal diff** (same approach as watcher reloads), so it's one undo step and cursors stay put.
  - The JSON viewer's existing Format stays as it is.
- **Fallback:** if no formatter is found, the status bar says "No formatter for TypeScript. Install Prettier or Biome" with a link. Optionally, later: a lazy-loaded `prettier/standalone` (~2–3 MB, loaded only on first use).
- **Settings:**
  - `editor.formatOnSave` (false);
  - `format.prefer`: per language, e.g. `{ "typescript": "biome" }`;
  - `format.timeoutMs` (5000).

### 8 — Import cost · ~1.5 days · default **on** for JS/TS
- **Frontend:** `src/editor/assists/importCost.ts`.
  - On open or save, reads the syntax tree for `ImportDeclaration` / `require(...)` / dynamic `import()` with **bare** specifiers.
  - Collects `{ pkg, names[] | default | * }`.
  - Shows results through F2 (e.g. `12.4k (gzip 4.1k)`), coloured by thresholds: < 10 KB green, < 50 KB yellow, else red.
- **Backend:** `import_cost(root, requests)` in `src-tauri/src/import_cost.rs`.
  1. Find esbuild in the project's `node_modules/.bin/esbuild` (Vite and many other tools include it). If there isn't one, hide the feature with a status hint (option: ship an esbuild sidecar later, ~9 MB per platform).
  2. For each request, build a stdin entry (`export { a, b } from "pkg"`), run `esbuild --bundle --minify --format=esm --platform=browser --external:<peer deps>`, and gzip the output with `flate2`.
  3. Cache in app data, keyed by `pkg@version` (from the package's `package.json`) + sorted names + esbuild version.
  4. Run at most two at once, at low priority, and cancel when the file closes.
- **Settings:** `editor.importCost` (true), `importCost.thresholds`.
- **Perf:** sizes are computed once per package version. Results show up a little after the file opens; the editor never waits for them.

### 9 — Language intelligence (opt-in LSP) · ~4 days for the core + TS/Rust/Python · default **off**
- **Backend:** `crates/tergen-core/src/lsp/`.
  - **Transport:** a JSON-RPC client over stdio (`lsp-types` + a small transport).
  - **Processes:** one server per (language, project root). Each starts **lazily** on the first file of that language once the setting is on, and is shut down after 10 min with no open files of that language, and on project close (inside the existing process group cleanup).
  - **Server registry, using servers already installed, never downloaded:**

    | Language | Server |
    |---|---|
    | TS / JS | `typescript-language-server` or `vtsls` |
    | Rust | `rust-analyzer` |
    | Python | `pyright-langserver`, `basedpyright` or `pylsp` |
    | Go | `gopls` |
    | C / C++ | `clangd` |

  - Users can add or override servers in `settings.json`.
- **Bridge:** Tauri events for `publishDiagnostics`, and request/response IPC for completion, hover, definition and signature help. Documents are synced with incremental `didChange`, debounced to 150 ms.
- **Frontend:** diagnostics to F3, completion to F4, hover tooltip, go to definition (F12 / ⌘-click), find references (simple list, opens in the search panel). **No refactoring** (spec §15).
- **Settings:**
  - `lsp.enabled` (false);
  - `lsp.servers`: per-language command and args;
  - `lsp.idleShutdownMinutes` (10).
- **Perf:** the TS server alone uses 200–500 MB. The opt-in default keeps the §14.1 idle-memory target true, and the status bar shows when a server is running (click to stop it).

### 10 — Inline runtime logs (Console Ninja) · ~4 days for Node, +3 for the browser · default **off**
- **Capture:**
  - `resources/console-hook.cjs` ships with the app and is loaded via `NODE_OPTIONS=--require <hook>` into terminal sessions **only when enabled**: per session (a session menu toggle) or per profile.
  - The hook wraps `console.log/info/warn/error/debug`, takes the caller location from `new Error().stack`, serializes values safely (depth 3, 2 KB, handles circular refs), and sends `{ file, line, col, level, text, ts }` over a local socket.
  - **Original output is unchanged**, so the terminal still sees everything.
- **Transport:** the backend opens a Unix socket or Windows named pipe per session (path passed in an env var), with no TCP and nothing reachable from the network. Messages are tagged with the session id, and the stream is capped at 200 per second.
- **Mapping:** source maps resolve compiled locations to source for tsx/ts-node/Vite SSR. The hook resolves `//# sourceMappingURL` via Node's `--enable-source-maps` stack traces where available.
- **Display:**
  - The latest value per line appears through F2, so it outranks blame and import cost.
  - Hovering shows the last 20 values with timestamps.
  - The values are cleared when the session restarts.
- **Browser (phase 2):** a tiny Vite plugin, or a client script the user adds, sends the same messages to the socket over a localhost WebSocket bridge. It's opt-in and documented, never injected without asking.
- **Settings:** `runtimeLogs.enabled` (false), `runtimeLogs.maxPerLine` (20).
- **Risk:** `NODE_OPTIONS` affects every Node process in that session, including agent CLIs written in Node (Claude Code, Codex). **Never enable it on agent sessions.** Only plain shell sessions are allowed.

---

## 4. Phases

Each phase ships on its own and keeps the performance budget.

### Phase 12a — Cheap wins (~4 days)
F1, F4 → 1 Auto rename tag → 2 Autocomplete + paths → 3 Todo tree → 4 Blame + change gutter.

### Phase 12b — Problems and words (~4 days)
F2, F3 → 5 Lint layer + on-save linters → 6 Spell checker.

### Phase 12c — Project tooling (~2.5 days)
7 Formatter → 8 Import cost.

### Phase 12d — Opt-in heavy (~8–11 days)
9 LSP → 10 Runtime logs (Node first, browser after).

Before starting 12a: update `features.md` §9, §14.2 and §15 as in §0, and add a Phase 12 entry to `plan.md` pointing here.

---

## 5. Cost summary

| Feature | Startup chunk | Lazy chunk | Runtime cost | Default |
|---|---|---|---|---|
| F1–F4 foundations | 0 | ~15 KB | none until used | — |
| 1 Rename tag | 0 | ~2 KB | per keystroke in tag only | on |
| 2 Completion + paths | 0 | ~25 KB (already a dependency) | dir list per new folder | on |
| 3 Todo tree | 0 | ~5 KB | one scan when the panel opens | on |
| 4 Blame + gutter | 0 | ~6 KB | `git blame` per open/save, cached | on |
| 5 Lint layer | 0 | ~10 KB | on-save linter, if installed | on |
| 6 Spell | 0 | ~3 KB (+~1 MB dictionary in Rust) | batch per idle, visible range only | on |
| 7 Formatter | 0 | ~2 KB | only when formatting | on (manual) |
| 8 Import cost | 0 | ~4 KB | esbuild per new package version | on |
| 9 LSP | 0 | ~20 KB | **200–500 MB per server** | **off** |
| 10 Runtime logs | 0 | ~8 KB | only in enabled sessions | **off** |

---

## 6. Verification

- **Unit tests** (vitest, next to each module, like `diffModel.test.ts`): tag pairing, path resolution, word splitting, hint priority, todo regex, import parsing.
- **Rust tests:** blame porcelain parsing, formatter detection, import cost cache keys, spell batching, LSP framing.
- **Perf checks in CI:**
  - The existing cold-start timer must stay < 500 ms, and the startup chunk must stay ~105 KB (fail if it grows > 5 KB).
  - Add a typing-latency check: type 200 characters into a 5,000-line TSX file with features 1–8 on, p95 < 16 ms.
  - Measure idle memory with features 1–8 on and an editor open: < 150 MB.
- **Manual click-through:** each feature on macOS, Linux and Windows, plus a big repo (~50k files) for the Todo tree and blame.

---

## 7. Open questions

1. Approve the spec changes in §0 (autocomplete and linting UI move into scope).
2. Spell-check dictionaries: English only at first? Which licence-compatible coding word list?
3. Import cost when there's no local esbuild: hide the feature, or ship an esbuild sidecar (~9 MB per platform)?
4. Formatter fallback: is "use the project's tool, or show a hint" enough, or should a Prettier copy ship lazy-loaded?
5. Runtime logs on the browser side: Vite plugin only, or a generic script tag?
6. Format on save default: off (proposed) or on when a project config exists?

---

# Part 2 — Features 11–18 (2026-12-07)

Status: **implemented** (2026-12-07), code only; needs native click-through. See `plan.md` Phase 12e.

Eight more, same rules as §1 (lazy chunk each, visible range only, never per keystroke unless typing needs it, one setting each, fail quiet).

| # | Feature | Copies | Setting (default) | Cost |
|---|---|---|---|---|
| 11 | Local history | Local History / VS Code Timeline | `localHistory.enabled` (on), `localHistory.days` (7) | ~2 days, Rust side |
| 12 | Merge conflict actions | built-in Merge Conflict | `editor.mergeConflicts` (on) | ~1 day |
| 13 | Scrollbar markers | overview ruler | `editor.overviewRuler` (on) | ~0.5 day |
| 14 | Sticky scroll | Sticky Scroll | `editor.stickyScroll` (on) | ~1 day |
| 15 | EditorConfig | EditorConfig | `editor.editorConfig` (on) | ~0.5 day |
| 16 | Mermaid in Markdown preview | Markdown Mermaid | `markdown.mermaid` (on) | ~1 day |
| 17 | Color highlight | Color Highlight | `editor.colorHighlight` (on) | ~0.5 day |
| 18 | Indent rainbow | Indent Rainbow | `editor.indentRainbow` (on) | ~0.5 day |

### 11 — Local history
- **Why:** agents overwrite files. Undo for changes git hasn't seen yet ("never lose work").
- **Backend:** `tergen_core::local_history` — store in app data, never the project: `<data>/local-history/<project key>/<path key>/index.json` + one `<id>.txt` per snapshot.
  - **Recorded** on every save (`fs_write_text`), on every external write the watcher reports (agents, formatters, `git checkout`), and once when a file is opened (so the first agent write has a "before").
  - Skips: files > 1 MB, non-UTF-8 / binary (NUL byte), content equal to the newest snapshot (hash check), and watcher batches of > 200 files (a checkout, not an agent edit).
  - Kept `localHistory.days` (7), at most 100 per file; pruned on write.
  - Work runs on the blocking pool / a background thread, never the watcher thread.
- **Commands:** `local_history_list(path)` → `[{ id, at, source: "save" | "external" | "open", size }]`, `local_history_read(path, id)` → text.
- **UI:** *Local History* (editor context menu, explorer menu, command palette) opens a timeline dialog like *View History*: entries newest first, a diff against the current editor text, **Restore** (replaces the editor text as one undoable edit; you save it) and **Copy**.

### 12 — Merge conflict actions
- **Where:** `src/editor/assists/mergeConflict.ts`, loaded for every text file; does nothing unless the text has a `<<<<<<<` line.
- **Parse:** `<<<<<<<` … (`|||||||` base …) `=======` … `>>>>>>>` blocks (diff3 too); re-parsed 300 ms after edits, positions mapped meanwhile.
- **Show:** tinted current / incoming regions and a CodeLens-style bar above each block: *Accept Current · Accept Incoming · Accept Both*.
- **Edits the file only** (one undoable transaction), never runs git, so §15's "no merges" rule holds.
- Commands: *Accept All Current / All Incoming*, *Next Conflict*.

### 13 — Scrollbar markers (overview ruler)
- **Where:** `src/editor/assists/overviewRuler.ts`: a thin overlay on the scrollbar track.
- **Marks:** git change hunks (from the gutter), problems (errors/warnings from the lint layer), search matches (only while the search panel is open, capped at 2,000), merge conflicts and the cursor.
- Sources register through a tiny `rulerMarks` facet, so the ruler doesn't import the features. Redrawn in a `requestMeasure`, at most once per frame. The ruler ignores the pointer, so clicking the track scrolls there as usual.

### 14 — Sticky scroll
- **Where:** `src/editor/assists/stickyScroll.ts`.
- **How:** on scroll, find the top visible line, walk up the Lezer tree for scope nodes (functions, methods, classes, interfaces, impls, structs, enums, modules, CSS rules) that start above it, and pin their header lines (max 5) at the top, syntax-highlighted. Click a header to jump there. Uses the tree CodeMirror already has; no parsing of its own.

### 15 — EditorConfig
- **Backend:** `tergen_core::editorconfig::resolve(root, path)`: reads `.editorconfig` files from the file's folder up to `root = true` or the project root; glob matching per spec (`*`, `**`, `?`, `[...]`, `{a,b}`, `{1..3}`). Command `editorconfig_resolve(path)`.
- **Applies:** `indent_style`, `indent_size`/`tab_width` (over indent detection), `end_of_line` (only for files that have no line endings yet: existing endings are preserved), `insert_final_newline`, `trim_trailing_whitespace` (on save, as one edit in the editor so the tab matches the disk).
- Read in parallel with the file, so opening isn't slower.

### 16 — Mermaid in the Markdown preview
- ```` ```mermaid ```` blocks render as diagrams in the Markdown viewer. `mermaid` is imported on first use only (it's big), with `securityLevel: "strict"`, theme from the app theme (dark/light).
- A bad diagram shows the code plus the error; the copy button still copies the source.

### 17 — Color highlight
- **Where:** `src/editor/assists/colorHighlight.ts`. A swatch before each `#rgb`, `#rgba`, `#rrggbb`, `#rrggbbaa`, `rgb()/rgba()`, `hsl()/hsla()` in the visible range.

### 18 — Indent rainbow
- **Where:** `src/editor/assists/indentRainbow.ts`. Alternating faint tints for each indent level in the visible range (4 colours, cycled); indentation that isn't a multiple of the indent unit is tinted as an error.

### Phase 12e — order
15 EditorConfig → 17, 18 → 13 ruler → 12 conflicts → 14 sticky → 16 Mermaid → 11 local history.

### Verification
- Unit tests: conflict parsing + accept actions, color parsing, indent levels, sticky scope lookup, editorconfig glob + section merge (Rust), local history dedupe/prune (Rust).
- Startup chunk must not grow beyond settings keys and menu entries; Mermaid must be its own chunk.
