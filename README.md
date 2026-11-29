<p align="center">
  <img src="docs/design/assets/readme/screenshot.png" alt="tergen workspace: a Claude Code session with a plan awaiting approval, next to a hunk-by-hunk diff" width="100%">
</p>

<p align="center">
  <a href="https://github.com/SaimumIslam/tergen/actions/workflows/ci.yml"><img src="https://github.com/SaimumIslam/tergen/actions/workflows/ci.yml/badge.svg" alt="CI status"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-8fd18f?labelColor=0b0c0e" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/status-pre--release-e8b04a?labelColor=0b0c0e" alt="Pre-release">
  <img src="https://img.shields.io/badge/platforms-macOS%20%C2%B7%20Linux%20%C2%B7%20Windows-8ab4f8?labelColor=0b0c0e" alt="macOS, Linux and Windows">
</p>

<p align="center">
  <a href="#getting-started">Getting started</a> ·
  <a href="#features">Features</a> ·
  <a href="#keyboard-shortcuts">Shortcuts</a> ·
  <a href="#contributing">Contributing</a> ·
  <a href="docs/features.md">Specification</a>
</p>

---

**tergen** is a desktop workspace for terminal coding agents. Run Claude Code, Codex, Gemini CLI or OpenCode in real terminals next to your dev server, watch what they change as it happens, and keep or discard those changes one hunk at a time.

It is not an IDE and ships no model. It uses the agent CLIs you already have, so your keys and billing stay with them.

## Features

| | |
|---|---|
| **Agents in real terminals** | Tabs and up to four splits. Installed agent CLIs are detected automatically; add any other command as a profile. |
| **Hunk-level review** | Stage, discard (with undo) or send a hunk back to the agent with a note, all from the keyboard. |
| **Session changes** | See only what changed since an agent started, even if you already had uncommitted work. |
| **Worktree sessions** | Give each agent its own branch and checkout, then bring its work back as unstaged changes. |
| **Agent status** | Bell and notification badges for any CLI. Context use, cost, pending plans and prompt history for Claude Code and Codex. |
| **Live file sync** | Files update as agents write them. Unsaved edits are never overwritten silently. |
| **Editor and viewers** | Highlighting, multi-cursor, project search, and previews for Markdown, JSON, workflows, Dockerfiles, `.env`, CSV, HTML and images. |
| **Git and containers** | Commit, branches, stash, commit graph, file history, and a view over the `docker` CLI. |
| **Themes** | Seven built in, from Minimal Dark to Nord, with remappable keys and live-reloading settings. |

tergen runs locally, with no account and no telemetry by default. The full behaviour is described in [docs/features.md](docs/features.md).

## Project status

tergen is an **early version (0.1.0)** and no release has been published yet, so for now you build it from source. Much of the app still needs hands-on testing in the native window on all three platforms. [Trying it and reporting what breaks](#contributing) is one of the most useful things you can do.

## Getting started

### Prerequisites

| Tool | Version |
|---|---|
| [Git](https://git-scm.com/) | any recent version |
| [Node.js](https://nodejs.org/) | 24 (the version CI uses) |
| [pnpm](https://pnpm.io/) | pinned in `package.json` |
| [Rust](https://rustup.rs/) | 1.90 or newer |
| [Tauri system dependencies](https://tauri.app/start/prerequisites/) | per operating system |

<details>
<summary><b>Linux packages (Ubuntu 24.04)</b></summary>

```sh
sudo apt-get update
sudo apt-get install -y libwebkit2gtk-4.1-dev libappindicator3-dev librsvg2-dev patchelf
```

If the build still reports a missing library, check the Tauri prerequisites page above.

</details>

### Build and run

```sh
git clone https://github.com/SaimumIslam/tergen.git
cd tergen
pnpm install
pnpm dev        # run the app with hot reload
pnpm build      # build installers into target/release/bundle/
```

On Windows, clone with `git clone -c core.autocrlf=false …` to keep LF line endings, which the formatter expects.

### Installers

Once a release is published, installers for macOS (`.dmg`), Linux (`.AppImage`, `.deb`) and Windows (`.exe`, `.msi`) will appear on the [Releases page](https://github.com/SaimumIslam/tergen/releases). The install script and Homebrew cask described in [docs/release.md](docs/release.md) depend on that first release.

### First session

1. Open a project folder.
2. Press <kbd>⌘T</kbd> and start your agent, or press <kbd>⌘⇧T</kbd> to pick a profile.
3. Ask it to change something.
4. Press <kbd>⌘⇧G</kbd> to review, then <kbd>s</kbd> to stage or <kbd>x</kbd> to discard each hunk.

On Linux and Windows, use <kbd>Ctrl+Shift</kbd> in place of <kbd>⌘</kbd> (see the table below).

## Keyboard shortcuts

| Action | macOS | Linux / Windows |
|---|---|---|
| Search files and commands | <kbd>⌘P</kbd> | <kbd>Ctrl+Shift+P</kbd> |
| New session | <kbd>⌘T</kbd> | <kbd>Ctrl+Shift+T</kbd> |
| Toggle terminal | <kbd>⌘J</kbd> | <kbd>Ctrl+Shift+J</kbd> |
| Open changes | <kbd>⌘⇧G</kbd> | <kbd>Ctrl+Shift+G</kbd> |
| Find in files | <kbd>⌘⇧F</kbd> | <kbd>Ctrl+Shift+F</kbd> |
| Send selection to agent | <kbd>⌘↵</kbd> | <kbd>Ctrl+Enter</kbd> |

In the diff view:

| <kbd>j</kbd> / <kbd>k</kbd> | <kbd>s</kbd> | <kbd>x</kbd> | <kbd>u</kbd> | <kbd>a</kbd> |
|:---:|:---:|:---:|:---:|:---:|
| next / previous hunk | stage | discard | undo discard | send to agent |

Every shortcut can be [remapped](docs/features.md#113-remapping).

## How it is built

| Part | Technology |
|---|---|
| App shell and backend | [Tauri 2](https://tauri.app/), Rust |
| Interface | TypeScript, [SolidJS](https://www.solidjs.com/), Vite |
| Editor | [CodeMirror 6](https://codemirror.net/) |
| Terminal | [xterm.js](https://xtermjs.org/), `portable-pty` |
| Git | your installed `git` CLI |

```text
src/                 interface (SolidJS), one folder per area
src-tauri/           Tauri shell: commands that connect the interface to Rust
crates/tergen-core/  core logic: PTY, git, worktrees, search, settings, agent adapters
docs/                specification, build plan, release guide, design
scripts/             install, release and measurement scripts
```

## Contributing

Contributions of every size are welcome: bug reports, testing, documentation, themes and code.

| If you want to… | Start here |
|---|---|
| Report a bug | [Open an issue](https://github.com/SaimumIslam/tergen/issues/new) with your OS and steps to reproduce |
| Test on your platform | Run `pnpm dev`, use it on a real project, report what feels wrong |
| Suggest a feature | Check [what is out of scope](docs/features.md#15-explicitly-out-of-scope), then open an issue |
| Write code | Read **[CONTRIBUTING.md](CONTRIBUTING.md)** |

The short version:

```sh
# 1. Fork on GitHub, then clone your fork
git checkout -b fix/short-description
# 2. Make your change and add a test
pnpm check && cargo test --workspace
# 3. Push and open a pull request against main
```

## Roadmap

Open items from the [specification](docs/features.md#16-roadmap):

- [ ] First published release
- [ ] Hands-on testing of the native app on macOS, Linux and Windows
- [ ] Custom theme files
- [ ] Optional language intelligence (opt-in LSP)
- [ ] Deeper agent integration where agents expose stable interfaces

## License

[MIT](LICENSE)
