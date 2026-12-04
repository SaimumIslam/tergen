# Contributing to tergen

Thanks for helping. This guide takes you from a fresh clone to a merged pull request.

## Ways to help

- **Test the app** on your operating system and report what breaks.
- **Fix bugs** from the [issue list](https://github.com/SaimumIslam/tergen/issues).
- **Improve documentation.**
- **Add a theme, a language or support for another agent** (see [Common changes](#common-changes)).

## Before you start

tergen is deliberately small. The rule from the [specification](docs/features.md):

> If a feature does not make the agent workflow faster, clearer, or safer, it does not belong in the core.

Please read [Explicitly Out of Scope](docs/features.md#15-explicitly-out-of-scope). For anything larger than a bug fix, open an issue first so we can agree on the approach before you spend time on it.

Other principles that shape review:

- Never lose user or agent work silently. Destructive actions must be reversible or confirmed.
- Never capture keys that belong to the terminal.
- Never parse terminal output to guess what an agent is doing.
- Keep slow work (file IO, git, PTY, watching) off the UI thread.

## Set up

Install the [prerequisites](README.md#prerequisites), then:

```sh
git clone https://github.com/<your-username>/tergen.git
cd tergen
pnpm install
pnpm dev
```

On Windows, add `-c core.autocrlf=false` to `git clone`.

For interface-only work, `pnpm web:dev` runs the front end in a browser. Backend calls fall back to default values there, so check real behaviour with `pnpm dev`.

## Where things live

| Path | Contents |
|---|---|
| `src/` | Interface: `terminal/`, `editor/`, `git/`, `explorer/`, `viewers/`, `settings/`, `theme/` and more |
| `src/ipc/` | Typed bridge to the backend. Every backend command goes through it. |
| `src-tauri/src/` | Tauri commands, kept thin |
| `crates/tergen-core/src/` | Core logic with its tests. Put new backend behaviour here. |
| `docs/features.md` | What the app should do |
| `docs/plan.md` | Decisions and implementation notes |

## Check your change

CI does not run automatically. Run these locally; to check all three platforms, start the *CI* workflow by hand (GitHub → Actions → *CI* → *Run workflow*).

```sh
pnpm check                                             # lint, type check, front-end tests
pnpm web:build                                         # needed before the Rust steps
cargo fmt --all --check
cargo clippy --workspace --all-targets -- -D warnings
cargo test --workspace
```

`pnpm format` fixes most lint and formatting problems in the front end; `cargo fmt --all` does the same for Rust.

If your change affects performance, also run:

```sh
cargo test --release -p tergen-core --test perf -- --ignored --nocapture
```

## Write cross-platform code

The Rust tests run on macOS, Linux and Windows. These are the usual reasons something passes on one and fails on another:

| Difference | What to do |
|---|---|
| Git for Windows converts line endings (`core.autocrlf`) | In test repositories, set `core.autocrlf` to `false` before comparing file contents. |
| Paths use `\` on Windows, while git prints `/` | Compare with `Path`, not with string suffixes. |
| `fs::canonicalize` returns `\\?\C:\…` on Windows | Strip the prefix before passing the path to `git` or a shell. |
| Unix tools and permissions are missing on Windows | Gate that code and its tests with `#[cfg(unix)]`. |

You can reproduce the line-ending behaviour on macOS or Linux by pointing `GIT_CONFIG_GLOBAL` at a file that sets `core.autocrlf = true` while running `cargo test`.

## Common changes

### Add a theme

1. Copy a file in `src/theme/themes/` and change its `id` and colours.
2. Register it in `BUILTIN_THEMES` in `src/theme/index.ts`.
3. Update the expected list in `src/theme/theme.test.ts`.
4. Add the id to the theme comment in `crates/tergen-core/src/settings.rs`.

### Add a language

Add an entry in `src/editor/languages.ts`. Load the grammar with a dynamic `import()` so it doesn't slow startup.

### Add a keyboard shortcut

Default bindings are in `src/commands/defaults.ts`. Global shortcuts use `Cmd` on macOS and `Ctrl+Shift` on Linux and Windows, so plain `Ctrl` keys still reach the terminal. Settings (`Ctrl+,`) is the existing exception.

### Support another agent

Any CLI already runs in a terminal. An adapter adds context use, cost, plans and history by reading the transcript files the agent writes.

1. Study `crates/tergen-core/src/agents/claude.rs` and `codex.rs`.
2. Implement the `Parser` trait in a new module and add an `AgentKind` variant in `agents/mod.rs`.
3. Add tests with a small, made-up transcript. Never commit a real one.
4. Adapters are read-only, and an unrecognised format must turn the adapter off quietly.

Model prices used for cost estimates are in `agents/pricing.rs`.

## Send a pull request

1. Fork the repository and create a branch from `main`, for example `fix/worktree-paths`.
2. Keep the pull request to one topic.
3. Add or update tests, and update `docs/features.md` if behaviour changes.
4. Use [Conventional Commits](https://www.conventionalcommits.org/) messages: `feat: …`, `fix: …`, `docs: …`.
5. In the description, say what changed, why, and which operating systems you tried. Add a screenshot for interface changes.

Code written with an agent is welcome. You are responsible for it, so read and test it before sending.

## Report a bug

Include:

- Operating system and version
- tergen commit (`git rev-parse --short HEAD`)
- Steps to reproduce, what you expected and what happened
- Logs or screenshots, with secrets and private paths removed

For a security problem, don't post details in a public issue. Open an issue asking the maintainer for a private contact.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
