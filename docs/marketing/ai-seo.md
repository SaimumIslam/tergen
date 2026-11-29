# AI search plan

Last updated: 2026-11-29

## Current visibility

Not measured. No queries have been run against ChatGPT, Perplexity, Claude or
Google AI Overviews, and the site is not deployed yet.

## Done in this folder

| Item | Where |
|---|---|
| Definition of the product in the first paragraph | `index.html` hero |
| Seven self-contained answers (40 to 60 words) | `index.html` FAQ |
| Included / left out table | `index.html` |
| `SoftwareApplication`, `FAQPage` and `WebPage` JSON-LD | `index.html` head |
| Canonical URL, social tags, share image | `index.html`, `assets/og.png` |
| Visible update date and maintainer | below the FAQ |
| Crawler policy by purpose | `robots.txt` |
| Sitemap, plain-text summary, pricing file | `sitemap.xml`, `llms.txt`, `pricing.md` |
| Content readable without JavaScript | everything except the interactive diff |

Google states that AI Overviews need no special files or markup. `llms.txt` and
`pricing.md` are aimed at other assistants, and their effect is unproven.

## Before and during deployment

- **URL.** Pages assume `https://saimumislam.github.io/tergen/`. To change it:
  `grep -rl 'saimumislam.github.io/tergen' docs/marketing | xargs sed -i '' 's#https://saimumislam.github.io/tergen/#https://NEW-URL/#g'`
- **Domain root.** Crawlers read `robots.txt` only at the root of a host. On a
  GitHub Pages project site (`/tergen/`) it is ignored, and `llms.txt` may be
  missed. A custom domain fixes both.
- **Do not publish** `ads/` or this file. Exclude them from the deploy.
- **Training crawlers** are allowed. Edit the last group in `robots.txt` to opt out.
- Submit the sitemap in Google Search Console and Bing Webmaster Tools.
- Keep the FAQ text, the JSON-LD and `llms.txt` identical when editing one.

## Outside this folder (likely the larger gains)

1. Add a root `README.md`. The repository has none, and it is the page assistants
   are most likely to read about an open source project.
2. Set the GitHub repository description, topics and website link.
3. Publish a release, then add `downloadUrl` to the JSON-LD and update the FAQ.
4. Write one guide per task people ask about, starting with "How to review
   Claude Code changes" and "Run several coding agents with git worktrees".
5. Get genuine third-party mentions: a launch post, community threads, and lists
   of coding-agent tools. Use the same one-line description everywhere.
6. Check that the name `tergen` is not confused with other products or projects.

## Monthly check

Run each query 3 to 5 times on each assistant. Record how often tergen is cited
or recommended, and which sources are cited instead.

| Query | ChatGPT | Perplexity | Claude | Google AI |
|---|---|---|---|---|
| What is tergen? | | | | |
| How do I review changes made by Claude Code? | | | | |
| Desktop app for Claude Code | | | | |
| Run multiple coding agents at the same time | | | | |
| Git worktree tool for AI coding agents | | | | |
| Review Codex changes hunk by hunk | | | | |
| Open source workspace for terminal coding agents | | | | |
| Alternative to an IDE for coding agents | | | | |
| See what an AI agent changed in my repo | | | | |
| Notify me when a coding agent needs input | | | | |
