<p align="center">
  <img src="assets/readme/banner.png" alt="tergen — run coding agents side by side" width="100%">
</p>

<p align="center">
  <a href="https://github.com/tergen/tergen/releases"><img src="https://img.shields.io/github/v/release/tergen/tergen?color=e8b04a&labelColor=0b0c0e" alt="Release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-8fd18f?labelColor=0b0c0e" alt="MIT License"></a>
  <a href="https://github.com/tergen/tergen/actions"><img src="https://img.shields.io/github/actions/workflow/status/tergen/tergen/ci.yml?labelColor=0b0c0e" alt="CI"></a>
  <a href="https://github.com/sponsors/tergen"><img src="https://img.shields.io/badge/sponsor-%E2%99%A5-e8b04a?labelColor=0b0c0e" alt="Sponsor"></a>
</p>

**tergen** is a desktop workspace for terminal coding agents. Claude Code, Codex and your dev server run in tabs; every change they make lands in a diff you can stage hunk by hunk.

![tergen workspace: a Claude Code session, a plan awaiting approval, and a staged diff](assets/readme/screenshot.png)

## Features

- **Agents in tabs**: Claude Code, Codex, Aider or a plain shell, all running at once against the same repo.
- **Hunk-level review**: stage, discard, or send a hunk back to the agent with a note, all from the keyboard.
- **Knows when you're needed**: sessions waiting on input or a plan surface in the title bar.
- **Approve plans first**: checklists with risky steps flagged (package installs, secret edits, commands).
- **Context & cost, visible**: context usage, spend and session time per agent in the status bar.
- **Session-scoped Git**: see what changed since an agent started; draft commit messages from staged changes.

## Install

**Homebrew** (macOS 13+, signed & notarized)

```sh
brew install --cask tergen
```

**Script**

```sh
curl -fsSL https://tergen.dev/install.sh | sh
```

**From source** (Node 20, Rust 1.78+)

```sh
git clone https://github.com/tergen/tergen
cd tergen && pnpm install
pnpm dev
```

## Quick start

```sh
cd ~/code/my-project
tergen .
```

Open a new tab with <kbd>⌘</kbd><kbd>T</kbd> and run `claude`, `codex`, or any CLI. tergen doesn't ship its own model. It uses the agent CLIs you already have, so keys and billing stay with you.

## Keyboard shortcuts

| Workspace | | Review | | Agents | |
|---|---|---|---|---|---|
| Search files & commands | <kbd>⌘P</kbd> | Next / prev hunk | <kbd>j</kbd> <kbd>k</kbd> | Edit selection with AI | <kbd>⌘K</kbd> |
| Toggle sidebar | <kbd>⌘B</kbd> | Stage hunk | <kbd>s</kbd> | Send path to agent | <kbd>⌘⇧↵</kbd> |
| Toggle terminal | <kbd>⌃`</kbd> | Discard hunk | <kbd>x</kbd> | Open changes | <kbd>⌘⇧G</kbd> |
| Find in project | <kbd>⇧⌘F</kbd> | Ask agent about hunk | <kbd>a</kbd> | Commit staged | <kbd>⌘↵</kbd> |

## Roadmap

**Shipped (0.9)**
- [x] Multi-agent terminal tabs
- [x] Hunk staging & discard
- [x] Plan approval with risk flags
- [x] Session-scoped changes

**Next (1.0)**
- [ ] Linux builds (AppImage, .deb)
- [ ] Git worktree per agent
- [ ] Restore sessions after restart
- [ ] Plugin API for custom agents

**Later**
- [ ] Windows
- [ ] Remote workspaces over SSH
- [ ] Shared review links
- [ ] Agent-to-agent handoff

Propose or vote on features in [Discussions](https://github.com/tergen/tergen/discussions).

## Contributing

Patches welcome, including agent-written ones. Read [CONTRIBUTING.md](CONTRIBUTING.md), pick a [`good first issue`](https://github.com/tergen/tergen/issues?q=label%3A%22good+first+issue%22), and open a draft PR early. If an agent wrote it, say which one; we review it the same way.

## Sponsors

tergen is maintained by a small, independent team. Sponsorship pays for signing certificates, CI minutes and maintainer time.

<a href="https://github.com/sponsors/tergen"><img src="https://img.shields.io/badge/Sponsor_tergen-%E2%99%A5-e8b04a?style=for-the-badge&labelColor=0b0c0e" alt="Sponsor tergen"></a>

## License

[MIT](LICENSE) © tergen contributors
