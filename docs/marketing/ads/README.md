# tergen ad creative

Draft copy for a pre-release product. Nothing here has run, so there is no performance data behind it.
Copy is grounded in `docs/features.md` (section numbers in the Source column). There are no customer reviews, ad comments or past ads yet, so this is a small from-scratch set, not a scaled batch. No testimonials, user counts or measured results are claimed.

## Before spending money

1. Publish the site and replace the URL in the CSV files if it differs from the GitHub Pages address.
2. Ship a packaged release. Until then every ad sends people to a source build, which will cost conversions.
3. Push the code, including `LICENSE`, to GitHub. The repository is empty, so the source build the ads point to does not work yet.
4. Click through the app on macOS, Linux and Windows. `docs/plan.md` still lists that as pending, and the ads name all three.
5. Check trademark rules for naming Claude Code and Codex. Google can restrict trademarked terms in ad text after an owner complains.

## Suggested test order

| Order | Channel | Why | Judge by |
|---|---|---|---|
| 1 | X | Short, cheap to iterate, developer audience | Click-through, GitHub visits |
| 2 | Google Search | Catches people already looking | Search terms, install-section clicks |
| 3 | LinkedIn | Role targeting, higher click cost | Click-through by angle |
| 4 | Meta | Weakest fit for a developer pre-release | Run only after the others find an angle |

Change one thing per test and wait for at least 1,000 impressions before judging.

## Google Search (responsive search ad)

Display path: `/coding-agents/review`

Keyword themes to try: `claude code desktop app`, `review claude code changes`, `run multiple coding agents`, `git worktree ai agents`, `codex diff review`.

| # | Headline (30) | Chars | Source |
|---|---|---|---|
| 1 | Review Agent Code by Hunk | 25 | 8.4 |
| 2 | Workspace for Coding Agents | 27 | 1 |
| 3 | Run Agents Side by Side | 23 | 3.2 |
| 4 | Claude Code and Codex Tabs | 26 | 3.3 |
| 5 | Stage or Discard Each Hunk | 26 | 8.4 |
| 6 | See What Your Agent Changed | 27 | 8.2 |
| 7 | Diffs for AI Agent Edits | 24 | 8.3 |
| 8 | A Git Worktree per Agent | 24 | 8.5 |
| 9 | Undo Any Discarded Hunk | 23 | 8.4 |
| 10 | Know When an Agent Waits | 24 | 3.4 |
| 11 | Open Source, MIT Licensed | 25 | pricing |
| 12 | Your CLIs, Your API Keys | 24 | 2 |
| 13 | Real Terminals, Live Diffs | 26 | 3.1, 6 |
| 14 | Build tergen From Source | 24 | install |
| 15 | Read the Code on GitHub | 23 | repo |

| # | Description (90) | Chars | Source |
|---|---|---|---|
| 1 | Run Claude Code and Codex in tabs. Stage or discard their changes one hunk at a time. | 85 | 3.2, 8.4 |
| 2 | See only what changed since the agent started, even with your own uncommitted work. | 83 | 8.2 |
| 3 | Open source desktop workspace for terminal agents. Pre-release: build it from source. | 85 | 1 |
| 4 | Give each agent its own git worktree, then bring its work back for review. | 74 | 8.5 |

## LinkedIn

### Review control

Source: 8.4. Image: `images/statement-1080x1080.png` or `images/statement-1200x628.png`

- **Intro text** (101/150): Your agent edited nine files. tergen shows each change as a hunk you can stage, discard or send back.
- **Headline** (43/70): Review every change your coding agent makes
- **Description** (52/100): Open source desktop workspace. Build it from source.

### Session changes

Source: 8.2. Image: `images/callout-1080x1080.png` or `images/callout-1200x628.png`

- **Intro text** (84/150): Already had uncommitted work? See only what changed since the agent session started.
- **Headline** (40/70): Separate the agent's edits from your own
- **Description** (53/100): A snapshot that leaves your index and branches alone.

### Parallel agents

Source: 8.5. Image: `images/list-1080x1080.png` or `images/list-1200x628.png`

- **Intro text** (81/150): Run several coding agents on one repository, each on its own branch and checkout.
- **Headline** (38/70): A git worktree for every agent session
- **Description** (50/100): Bring work back as unstaged changes and review it.

### Your tools

Source: 2. Image: `images/statement-1080x1080.png` or `images/statement-1200x628.png`

- **Intro text** (91/150): Use the agent CLIs you already pay for. tergen runs them in real terminals on your machine.
- **Headline** (44/70): A local workspace for terminal coding agents
- **Description** (32/100): MIT licensed. No account needed.


## X

### Review control

Source: 8.4. Image: `images/callout-1080x1080.png` or `images/callout-1200x628.png`

- **Post text** (123/280): Agent says done. Now read the diff. In tergen: j and k to move, s to stage, x to discard, u to undo, a to send a hunk back.
- **Card headline** (29/70): Hunk review from the keyboard
- **Card description** (84/200): Open source workspace for Claude Code, Codex and other terminal agents. Pre-release.

### Waiting agent

Source: 3.4. Image: `images/statement-1080x1080.png` or `images/statement-1200x628.png`

- **Post text** (148/280): An agent can sit for ages in a background tab, waiting for your answer. tergen badges the tab when the agent rings the bell or sends a notification.
- **Card headline** (26/70): Know which agent needs you
- **Card description** (53/200): Run agents and your dev server in tabs, side by side.

### Parallel agents

Source: 8.5. Image: `images/list-1080x1080.png` or `images/list-1200x628.png`

- **Post text** (125/280): Two agents editing the same checkout is a mess. Start each one in its own git worktree, then pull in what you want to review.
- **Card headline** (22/70): One worktree per agent
- **Card description** (65/200): Bring changes back as unstaged edits and stage them hunk by hunk.

### Builder invite

Source: 16. Image: `images/statement-1080x1080.png` or `images/statement-1200x628.png`

- **Post text** (135/280): tergen is built in the open: a small Tauri and Rust workspace for terminal coding agents. It needs testers on macOS, Linux and Windows.
- **Card headline** (20/70): Test the pre-release
- **Card description** (41/200): Build from source and report what breaks.


## Meta

### Review control

Source: 8.4. Image: `images/callout-1080x1080.png` or `images/callout-1200x628.png`

- **Primary text** (87/125): Read every change your coding agent makes, then stage or discard it one hunk at a time.
- **Headline** (29/40): Review agent code by the hunk
- **Description** (23/30): Open source pre-release

### Session changes

Source: 8.2. Image: `images/statement-1080x1080.png` or `images/statement-1200x628.png`

- **Primary text** (87/125): See what the agent changed this session, apart from the work you had before it started.
- **Headline** (22/40): Only the agent's edits
- **Description** (20/30): Build it from source

### Waiting agent

Source: 3.4. Image: `images/statement-1080x1080.png` or `images/statement-1200x628.png`

- **Primary text** (64/125): Run agents in tabs and see which one is waiting for your answer.
- **Headline** (23/40): Know when you're needed
- **Description** (21/30): macOS, Linux, Windows

### Parallel agents

Source: 8.5. Image: `images/list-1080x1080.png` or `images/list-1200x628.png`

- **Primary text** (84/125): Give each coding agent its own branch and checkout. Review the results in one place.
- **Headline** (20/40): A worktree per agent
- **Description** (21/30): Free and MIT licensed

## Images

Edit `statics.html`, then screenshot `statics.html?c=statement|callout|list&s=square|wide` at 1080x1080 or 1200x628. Vertical 9:16 versions are not made yet.

## Iteration log

- Round 0, 2026-11-29: first draft. Angles: review control, session changes, parallel agents, waiting agent, your tools, builder invite.
