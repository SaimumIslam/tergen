/**
 * Status-bar branch button and its source-control popover (design): branch
 * switch / create, fetch, ahead-behind with Sync, outgoing commits, commit
 * box, Stage all, Review changes, Stash, History.
 */
import { createSignal, For, Match, Show, Switch } from "solid-js";
import { formatAgo } from "../agents/format";
import { registry } from "../app/commands";
import { showToast } from "../app/state";
import { type BranchEntry, type CommitEntry, errorMessage, type GitRemoteInfo, ipc } from "../ipc";
import { createPopover } from "../layout/popover";
import {
  canCommit,
  commitStaged,
  drafting,
  draftMessage,
  message,
  setMessage,
  stagedCount,
} from "./commit";
import { gitState, refreshGit, stageAll } from "./store";

type View = "main" | "branches" | "log";

const ago = (secs: number) => formatAgo(secs * 1000);

export function GitStatusItem() {
  const pop = createPopover();
  const [view, setView] = createSignal<View>("main");
  const [busy, setBusy] = createSignal<string | null>(null);
  const [remote, setRemote] = createSignal<GitRemoteInfo | null>(null);
  const [branches, setBranches] = createSignal<BranchEntry[]>([]);
  const [log, setLog] = createSignal<CommitEntry[]>([]);
  const [query, setQuery] = createSignal("");
  let findInput: HTMLInputElement | undefined;

  const status = () => {
    const s = gitState();
    return s?.state === "repo" ? s.status : null;
  };
  const branch = () => {
    const b = status()?.branch;
    if (!b) return "";
    return b.head ?? (b.oid ? `detached at ${b.oid}` : "detached");
  };
  const ahead = () => status()?.branch.ahead ?? 0;
  const behind = () => status()?.branch.behind ?? 0;
  const upstream = () => status()?.branch.upstream ?? null;
  const unstagedFiles = () => {
    const s = status();
    return s ? s.unstaged.length + s.untracked.length : 0;
  };

  const loadRemote = () =>
    void ipc
      .gitRemoteInfo()
      .then(setRemote)
      .catch(() => setRemote(null));

  const open = () => {
    setView("main");
    pop.setOpen(true);
    loadRemote();
  };

  /** Run a git action with a busy label; refresh and toast after. */
  const run = async (label: string, fn: () => Promise<unknown>, done: string, detail = "") => {
    if (busy()) return false;
    setBusy(label);
    try {
      await fn();
      showToast(detail ? `${done} · ${detail}` : done, "info");
      return true;
    } catch (e) {
      showToast(errorMessage(e), "error", 8000);
      return false;
    } finally {
      setBusy(null);
      await refreshGit();
      loadRemote();
    }
  };

  const syncLabel = () => {
    if (busy()) return `${busy()}…`;
    if (status() && !upstream() && status()?.branch.head) return "Publish";
    if (ahead() && behind()) return "Sync";
    if (behind()) return "Pull";
    if (ahead()) return "Push";
    return "Up to date";
  };
  const canSync = () => !busy() && syncLabel() !== "Up to date";
  const sync = () => {
    if (!canSync()) return;
    const label = syncLabel();
    const where = upstream() ?? `origin/${branch()}`;
    void run(
      label === "Publish"
        ? "Publishing"
        : label === "Pull"
          ? "Pulling"
          : label === "Push"
            ? "Pushing"
            : "Syncing",
      () => ipc.gitSync(ahead() > 0, behind() > 0, !!upstream()),
      label === "Publish"
        ? "Published"
        : label === "Pull"
          ? "Pulled"
          : label === "Push"
            ? "Pushed"
            : "Synced",
      where,
    );
  };
  const fetchNow = () => void run("Fetching", () => ipc.gitFetch(), "Fetched", upstream() ?? "");
  const lastFetch = () => {
    if (busy()) return `${busy()}…`;
    const t = remote()?.lastFetch;
    return t ? ago(t) : "Fetch";
  };

  const toBranches = () => {
    setQuery("");
    setView("branches");
    void ipc
      .gitBranches()
      .then(setBranches)
      .catch((e) => showToast(errorMessage(e), "error"));
    queueMicrotask(() => findInput?.focus());
  };
  const filtered = () => {
    const q = query().trim().toLowerCase();
    return branches().filter((b) => !q || b.name.toLowerCase().includes(q));
  };
  const canCreate = () => {
    const q = query().trim();
    return !!q && !branches().some((b) => b.name === q);
  };
  const checkout = async (b: BranchEntry) => {
    if (b.current) {
      setView("main");
      return;
    }
    const name = b.remote ? b.name.replace(/^[^/]+\//, "") : b.name;
    if (await run("Switching", () => ipc.gitCheckout(b.name), `Switched to ${name}`))
      setView("main");
  };
  const create = async () => {
    const name = query().trim();
    if (await run("Creating", () => ipc.gitCreateBranch(name), `Created ${name}`)) setView("main");
  };

  const toLog = () => {
    setView("log");
    void ipc
      .gitLog()
      .then(setLog)
      .catch((e) => showToast(errorMessage(e), "error"));
  };

  const stash = () =>
    void run("Stashing", () => ipc.gitStash(), "Stashed changes", `on ${branch()}`);

  return (
    <Show when={gitState()?.state === "repo" || gitState()?.state === "missing"}>
      <Show
        when={gitState()?.state === "repo"}
        fallback={
          <button
            type="button"
            class="status-item warn"
            onClick={() => registry.execute("git.openChanges")}
          >
            git missing
          </button>
        }
      >
        <div class="git-menu" ref={pop.ref}>
          <button
            type="button"
            class="status-item git-btn"
            classList={{ open: pop.open() }}
            title="Source control"
            aria-haspopup="dialog"
            aria-expanded={pop.open()}
            onClick={() => (pop.open() ? pop.setOpen(false) : open())}
          >
            <span aria-hidden="true">⎇</span>
            <span>{branch()}</span>
            <Show when={ahead() || behind()}>
              <span class="git-sync-short">
                {ahead() ? `↑${ahead()}` : ""}
                {ahead() && behind() ? " " : ""}
                {behind() ? `↓${behind()}` : ""}
              </span>
            </Show>
            <Show when={busy()}>
              <span class="git-busy">⟳</span>
            </Show>
          </button>
          <Show when={pop.open()}>
            <div class="git-popover" role="dialog" aria-label="Source control">
              <Switch>
                <Match when={view() === "main"}>
                  <div class="git-top">
                    <button
                      type="button"
                      class="git-branch-btn"
                      title="Switch branch"
                      onClick={toBranches}
                    >
                      <span class="git-accent">⎇</span>
                      <span class="mono">{branch()}</span>
                      <span class="caret">▾</span>
                    </button>
                    <span class="grow" />
                    <button
                      type="button"
                      class="git-fetch"
                      title={`Fetch · ${lastFetch()}`}
                      disabled={!!busy()}
                      onClick={fetchNow}
                    >
                      <span class="git-fetch-icon">⟳</span>
                      <span>{lastFetch()}</span>
                    </button>
                  </div>
                  <div class="git-card">
                    <div class="git-sync-row">
                      <div class="git-counts mono">
                        <span classList={{ on: behind() > 0 }} class="behind">
                          ↓ {behind()}
                        </span>
                        <span classList={{ on: ahead() > 0 }} class="ahead">
                          ↑ {ahead()}
                        </span>
                      </div>
                      <span class="git-track">{upstream() ?? "Not published"}</span>
                      <button
                        type="button"
                        class="git-sync"
                        classList={{ ready: canSync() }}
                        disabled={!canSync()}
                        onClick={sync}
                      >
                        {syncLabel()}
                      </button>
                    </div>
                    <Show when={ahead() > 0 && (remote()?.outgoing.length ?? 0) > 0}>
                      <div class="git-out">
                        <For each={remote()?.outgoing}>
                          {(c) => (
                            <div class="git-out-row">
                              <span class="git-out-dot" />
                              <span class="git-out-msg">{c.subject}</span>
                              <span class="mono git-hash">{c.hash}</span>
                            </div>
                          )}
                        </For>
                      </div>
                    </Show>
                  </div>
                  <div class="git-commit-area">
                    <Show
                      when={stagedCount() > 0}
                      fallback={
                        <div class="git-unstaged">
                          <span class="grow">
                            {unstagedFiles()
                              ? `${unstagedFiles()} changed file${unstagedFiles() === 1 ? "" : "s"} · nothing staged`
                              : "Working tree clean"}
                          </span>
                          <Show when={unstagedFiles() > 0}>
                            <button
                              type="button"
                              class="git-soft-btn"
                              onClick={async () => {
                                await stageAll("unstaged");
                                await stageAll("untracked");
                              }}
                            >
                              Stage all
                            </button>
                          </Show>
                        </div>
                      }
                    >
                      <div class="git-commit">
                        <textarea
                          placeholder="Commit message"
                          rows={2}
                          value={message()}
                          disabled={!!drafting()}
                          onInput={(e) => setMessage(e.currentTarget.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                              e.preventDefault();
                              e.stopPropagation();
                              void commitStaged();
                            }
                          }}
                        />
                        <div class="git-commit-bar">
                          <button
                            type="button"
                            class="git-draft"
                            title="Draft from staged changes"
                            disabled={!!drafting()}
                            onClick={() => void draftMessage()}
                          >
                            {drafting() ? "✦ Drafting…" : "✦ Draft"}
                          </button>
                          <span class="git-staged-note">
                            {stagedCount()} file{stagedCount() === 1 ? "" : "s"} staged
                          </span>
                          <button
                            type="button"
                            class="git-commit-btn"
                            classList={{ ready: canCommit() }}
                            title="⌘↵"
                            disabled={!canCommit()}
                            onClick={() => void commitStaged()}
                          >
                            Commit
                          </button>
                        </div>
                      </div>
                    </Show>
                  </div>
                  <div class="git-foot">
                    <button
                      type="button"
                      class="git-foot-btn"
                      onClick={() => {
                        pop.setOpen(false);
                        registry.execute("git.openChanges");
                      }}
                    >
                      Review changes
                    </button>
                    <button type="button" class="git-foot-btn" disabled={!!busy()} onClick={stash}>
                      Stash
                    </button>
                    <span class="grow" />
                    <button type="button" class="git-foot-btn" onClick={toLog}>
                      History
                    </button>
                  </div>
                </Match>
                <Match when={view() === "branches"}>
                  <div class="git-find">
                    <button
                      type="button"
                      class="git-back"
                      title="Back"
                      onClick={() => setView("main")}
                    >
                      ←
                    </button>
                    <input
                      ref={findInput}
                      class="git-find-input"
                      value={query()}
                      placeholder="Find or create a branch…"
                      spellcheck={false}
                      onInput={(e) => setQuery(e.currentTarget.value)}
                      onKeyDown={(e) => {
                        if (e.key !== "Enter") return;
                        e.preventDefault();
                        // Create only when nothing matches (or via its row).
                        const q = query().trim();
                        const match = filtered().find((b) => b.name === q) ?? filtered()[0];
                        if (match) void checkout(match);
                        else if (canCreate()) void create();
                      }}
                    />
                  </div>
                  <div class="git-list">
                    <Show when={canCreate()}>
                      <button type="button" class="git-create" onClick={() => void create()}>
                        <span class="git-mark">+</span>
                        <span class="grow ellipsis">
                          Create <span class="mono">{query().trim()}</span>
                        </span>
                        <span class="git-from">from {branch()}</span>
                      </button>
                    </Show>
                    <For each={filtered()}>
                      {(b) => (
                        <button
                          type="button"
                          class="git-branch-row"
                          classList={{ current: b.current }}
                          onClick={() => void checkout(b)}
                        >
                          <span class="git-mark ok">{b.current ? "✓" : ""}</span>
                          <span class="git-branch-text">
                            <span class="mono git-branch-name">{b.name}</span>
                            <span class="git-branch-last">
                              {b.last} · {ago(b.at)}
                            </span>
                          </span>
                          <Show when={b.remote}>
                            <span class="git-remote-tag">remote</span>
                          </Show>
                        </button>
                      )}
                    </For>
                  </div>
                </Match>
                <Match when={view() === "log"}>
                  <div class="git-find">
                    <button
                      type="button"
                      class="git-back"
                      title="Back"
                      onClick={() => setView("main")}
                    >
                      ←
                    </button>
                    <span class="git-log-title">History · {branch()}</span>
                  </div>
                  <div class="git-list">
                    <Show when={log().length === 0}>
                      <div class="git-empty">No commits yet.</div>
                    </Show>
                    <For each={log()}>
                      {(c) => (
                        <div class="git-log-row">
                          <span class="git-branch-text">
                            <span class="git-out-msg">{c.subject}</span>
                            <span class="git-branch-last">{ago(c.at)}</span>
                          </span>
                          <span class="mono git-hash">{c.hash}</span>
                        </div>
                      )}
                    </For>
                  </div>
                </Match>
              </Switch>
            </div>
          </Show>
        </div>
      </Show>
    </Show>
  );
}
