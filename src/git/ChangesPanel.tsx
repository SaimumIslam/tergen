/**
 * Changes list (features.md §8.1): staged, unstaged and untracked files,
 * refreshed live. Also the edge states: not a repo (design 3c), git missing
 * (6a), and an undo that couldn't be applied (6c).
 */
import { createMemo, createResource, createSignal, For, Match, Show, Switch } from "solid-js";
import { keymap, registry } from "../app/commands";
import { platform, showToast } from "../app/state";
import { formatChord } from "../commands/keys";
import { formatBytes, revealLabel } from "../editor/format";
import { openFile } from "../editor/tabs";
import { errorMessage, type GitChange, ipc } from "../ipc";
import { type MenuItem, showMenu, showMenuAt } from "../layout/Menu";
import { settings } from "../settings/store";
import { formatClock } from "../terminal/format";
import { sessionName } from "../terminal/sessions";
import { baselineInfo, baselineSessions, filterLabel, HEAD_KEY, resetBaseline } from "./baselines";
import { CommitBox } from "./CommitBox";
import { baselineKey, changesFilter, setChangesFilter, sinceChanges } from "./filter";
import { openItem } from "./review";
import {
  busy,
  changedFileCount,
  copyDiscardPatch,
  discardFile,
  dropDiscard,
  type Group,
  gitState,
  type Item,
  initRepo,
  items,
  refreshGit,
  restoreDiscardCopy,
  revertFile,
  selectedItem,
  setSelectedItem,
  stageAll,
  stageFile,
  totals,
  undoDiscard,
  undoFailure,
} from "./store";

const key = (command: string) => formatChord(keymap().chordFor(command, "changes") ?? "", platform);

const GROUPS: { id: Group; label: string; all: string }[] = [
  { id: "staged", label: "Staged", all: "Unstage all" },
  { id: "unstaged", label: "Unstaged", all: "Stage all" },
  { id: "untracked", label: "Untracked", all: "Stage all" },
  { id: "session", label: "", all: "" },
];

const STATUS_TITLE: Record<string, string> = {
  M: "Modified",
  A: "Added",
  D: "Deleted",
  R: "Renamed",
  C: "Copied",
  T: "Type changed",
  U: "Conflict",
  "?": "Untracked",
};

const rowId = (it: { group: Group; path: string }) => `change-${it.group}-${it.path}`;

/** Five squares split between added (green) and removed (red), like the design. */
function Bars(props: { change: GitChange }) {
  /** How many of the five squares are green; null = no line counts. */
  const green = () => {
    const a = props.change.added ?? 0;
    const r = props.change.removed ?? 0;
    if (props.change.binary || a + r === 0) return null;
    let g = Math.round((a / (a + r)) * 5);
    if (a > 0) g = Math.max(1, g);
    if (r > 0) g = Math.min(4, g);
    return g;
  };
  return (
    <span class="change-bars" aria-hidden="true">
      <For each={[0, 1, 2, 3, 4]}>
        {(i) => {
          const cls = () => {
            const g = green();
            return g === null ? "" : i < g ? "add" : "del";
          };
          return <span class={cls()} />;
        }}
      </For>
    </span>
  );
}

function ChangeRow(props: { item: Item; focusList: () => void }) {
  const c = () => props.item.change;
  const sel = () => {
    const s = selectedItem();
    return s?.group === props.item.group && s.path === c().path;
  };
  const parts = () => {
    const i = c().path.lastIndexOf("/");
    return { dir: i < 0 ? "" : c().path.slice(0, i), name: c().path.slice(i + 1) };
  };
  const staged = () => props.item.group === "staged";
  const session = () => props.item.group === "session";
  const gitSession = () => session() && sinceChanges()?.kind === "git";
  const stats = () => {
    const ch = c();
    if (ch.binary) return "binary";
    const out = [];
    if (ch.added) out.push(`+${ch.added}`);
    if (ch.removed) out.push(`−${ch.removed}`);
    return out.join(" ");
  };
  const menu = (e: MouseEvent) => {
    e.preventDefault();
    setSelectedItem({ group: props.item.group, path: c().path });
    const deleted = c().status === "D";
    const actions: MenuItem[] = [];
    if (!session() || gitSession()) {
      actions.push(
        {
          label: staged() ? "Unstage" : "Stage",
          run: () => void stageFile(c().path, staged()),
          chord: keymap().chordFor("git.stageFile", "changes"),
        },
        session()
          ? {
              label: "Revert to Session Start",
              run: () => {
                const k = baselineKey();
                if (k) void revertFile(k, c().path);
              },
              chord: keymap().chordFor("git.discardFile", "changes"),
            }
          : {
              label: props.item.group === "untracked" ? "Move to Trash" : "Discard Changes",
              run: () => void discardFile(c().path, staged()),
              chord: keymap().chordFor("git.discardFile", "changes"),
            },
        { separator: true },
      );
    }
    showMenu(e.clientX, e.clientY, [
      ...(session() && !gitSession()
        ? []
        : [{ label: "Open Diff", run: () => openItem(props.item) } as MenuItem]),
      { label: "Open File", disabled: deleted, run: () => void openFile(c().path) },
      { separator: true },
      ...actions,
      {
        label: "Copy Relative Path",
        run: () => void ipc.clipboardWrite(c().path).catch(() => {}),
      },
      {
        label: revealLabel(platform),
        disabled: deleted,
        run: () => ipc.reveal(c().path).catch((err) => showToast(errorMessage(err), "error")),
      },
    ]);
  };
  return (
    // biome-ignore lint/a11y/useKeyWithClickEvents: the list container handles keys
    <div
      role="option"
      tabIndex={-1}
      id={rowId({ group: props.item.group, path: c().path })}
      aria-selected={sel()}
      classList={{ "change-row": true, selected: sel() }}
      title={c().origPath ? `${c().origPath} → ${c().path}` : c().path}
      onClick={() => {
        openItem(props.item, "first", false);
        props.focusList();
      }}
      onDblClick={() => {
        if (c().status !== "D") void openFile(c().path);
      }}
      onContextMenu={menu}
    >
      <Show when={!session()} fallback={<span class="change-check-space" />}>
        <button
          type="button"
          class="change-check"
          classList={{ on: staged() }}
          disabled={busy()}
          aria-label={staged() ? `Unstage ${parts().name}` : `Stage ${parts().name}`}
          onClick={(e) => {
            e.stopPropagation();
            void stageFile(c().path, staged());
          }}
        />
      </Show>
      <span class="change-name" classList={{ deleted: c().status === "D" }}>
        {parts().name}
      </span>
      <span class="change-dir">{parts().dir}</span>
      <span class="change-status" data-status={c().status} title={STATUS_TITLE[c().status]}>
        {c().status === "?" ? "U" : c().status === "U" ? "!" : c().status}
      </span>
      <span class="change-stats" title={stats()}>
        <Bars change={c()} />
      </span>
    </div>
  );
}

function List() {
  let list!: HTMLDivElement;
  const focusList = () => list.focus();
  const groups = createMemo(() =>
    GROUPS.map((g) => ({ ...g, items: items().filter((i) => i.group === g.id) })).filter(
      (g) => g.items.length,
    ),
  );

  const move = (delta: number) => {
    const all = items();
    if (!all.length) return;
    const s = selectedItem();
    const i = s ? all.findIndex((x) => x.group === s.group && x.change.path === s.path) : -1;
    const next = all[Math.max(0, Math.min(all.length - 1, i < 0 ? 0 : i + delta))];
    if (!next) return;
    // Arrowing through the list previews each diff; Enter moves into it.
    openItem(next, "first", false);
    document
      .getElementById(rowId({ group: next.group, path: next.change.path }))
      ?.scrollIntoView({ block: "nearest" });
  };

  return (
    <div
      class="sidebar-body changes-list"
      ref={list}
      role="listbox"
      aria-label="Changes"
      tabIndex={0}
      data-scope="changes"
      aria-activedescendant={(() => {
        const s = selectedItem();
        return s ? rowId(s) : undefined;
      })()}
      onKeyDown={(e) => {
        if (e.key === "ArrowDown" || e.key === "j") move(1);
        else if (e.key === "ArrowUp" || e.key === "k") move(-1);
        else if (e.key === "Home") move(-Infinity);
        else if (e.key === "End") move(Infinity);
        else if (e.key === " ") {
          const s = selectedItem();
          if (s) void stageFile(s.path, s.group === "staged");
        } else return;
        e.preventDefault();
      }}
    >
      <div class="changes-summary">
        <span>
          {changedFileCount()} file{changedFileCount() === 1 ? "" : "s"} changed
        </span>
        <span class="changes-totals">
          <Show when={totals().added}>
            <span class="add">+{totals().added}</span>
          </Show>
          <Show when={totals().removed}>
            <span class="del">−{totals().removed}</span>
          </Show>
        </span>
      </div>
      <For each={groups()}>
        {(g) => (
          <div class="change-group">
            <div class="change-group-head">
              <span>{g.id === "session" ? filterLabel() : g.label}</span>
              <span class="count">{g.items.length}</span>
              <span class="grow" />
              <Show
                when={g.id !== "session"}
                fallback={
                  <Show when={baselineKey() !== HEAD_KEY}>
                    <button
                      type="button"
                      class="link-button"
                      title="Start this list over from now"
                      onClick={() => {
                        const k = baselineKey();
                        if (k) void resetBaseline(k, g.items.length);
                      }}
                    >
                      Reset baseline
                    </button>
                  </Show>
                }
              >
                <button
                  type="button"
                  class="link-button"
                  disabled={busy()}
                  onClick={() => void stageAll(g.id)}
                >
                  {g.all}
                </button>
              </Show>
            </div>
            <For each={g.items}>{(it) => <ChangeRow item={it} focusList={focusList} />}</For>
          </div>
        )}
      </For>
      <Show when={!items().length}>
        <div class="empty">
          <Show
            when={baselineKey()}
            fallback={
              <>
                <p>No changes.</p>
                <p class="hint">Edits made by you or an agent show up here.</p>
              </>
            }
          >
            <p>Nothing changed {filterLabel().replace(/^Since/, "since")}.</p>
            <p class="hint">
              <button type="button" class="link-button" onClick={() => setChangesFilter("all")}>
                Show all changes
              </button>
            </p>
          </Show>
        </div>
      </Show>
    </div>
  );
}

const sessionItemCount = () => items().filter((i) => i.group === "session").length;

/** "All changes ▾" / "Since Claude · auth started ▾" (design 3a). */
function FilterPicker(props: { git: boolean }) {
  const open = (el: HTMLElement) => {
    const items: MenuItem[] = [];
    if (props.git) {
      items.push({
        label: "All changes",
        hint: changesFilter() === "all" ? "✓" : undefined,
        run: () => setChangesFilter("all"),
      });
    }
    for (const s of baselineSessions()) {
      const info = baselineInfo(s.id);
      items.push({
        label: sessionName(s),
        hint: `${changesFilter() === s.id ? "✓ " : ""}${info ? formatClock(info.at) : ""}`,
        run: () => setChangesFilter(s.id),
      });
    }
    if (props.git) {
      const oid = (() => {
        const st = gitState();
        return st?.state === "repo" ? st.status.branch.oid : null;
      })();
      items.push({
        label: "Last commit",
        hint: `${changesFilter() === HEAD_KEY ? "✓ " : ""}${oid ?? "none yet"}`,
        run: () => setChangesFilter(HEAD_KEY),
      });
    }
    const k = baselineKey();
    if (k && k !== HEAD_KEY) {
      items.push(
        { separator: true },
        {
          label: "Reset baseline to now",
          hint: "clears this list",
          run: () => void resetBaseline(k, sessionItemCount()),
        },
      );
    }
    showMenuAt(el, items);
  };
  return (
    <Show when={baselineSessions().length || props.git}>
      <div class="changes-filter">
        <button
          type="button"
          class="changes-filter-button"
          aria-haspopup="menu"
          onClick={(e) => open(e.currentTarget)}
        >
          <span>{filterLabel()}</span>
          <span class="caret" aria-hidden="true">
            ▾
          </span>
        </button>
      </div>
    </Show>
  );
}

/** Not a repo: files changed since a session started, no diffs (design 3b). */
function FilesSince() {
  const info = () => {
    const k = baselineKey();
    return k ? baselineInfo(k) : undefined;
  };
  const name = () => filterLabel().replace(/^Since (.*) started$/, "$1");
  return (
    <Show when={baselineKey() && sinceChanges()?.kind === "files"}>
      <FilterPicker git={false} />
      <p class="hint files-since-note">
        No git here. Changes are compared to a snapshot taken when {name()} started
        <Show when={info()}>
          {(i) => (
            <>
              {" "}
              ({i().files.toLocaleString()} files, {formatBytes(i().bytes)}
              {i().truncated ? ", partial" : ""})
            </>
          )}
        </Show>
        .
      </p>
      <List />
      <p class="hint files-since-note">No history between sessions, no revert.</p>
    </Show>
  );
}

function UndoFailed() {
  return (
    <Show when={undoFailure()}>
      {(f) => {
        const name = () => f().entry.path.split("/").pop();
        return (
          <div class="undo-failed" role="alert">
            <p>
              <strong>Couldn't restore {name()}.</strong> {f().reason}
            </p>
            <div class="undo-failed-actions">
              <Show when={f().entry.kind === "patch"}>
                <button
                  type="button"
                  class="btn"
                  onClick={() => void copyDiscardPatch(f().entry.id)}
                >
                  Copy patch
                </button>
              </Show>
              <Show when={f().entry.kind === "untracked"}>
                <button
                  type="button"
                  class="btn"
                  onClick={async () => {
                    const p = await restoreDiscardCopy(f().entry.id);
                    if (p) void openFile(p);
                  }}
                >
                  Restore as copy
                </button>
              </Show>
              <button type="button" class="btn" onClick={() => void dropDiscard(f().entry.id)}>
                Forget it
              </button>
            </div>
          </div>
        );
      }}
    </Show>
  );
}

/** Root entries worth ignoring, offered when initializing (design 3c). */
async function ignoreCandidates(): Promise<string[]> {
  const root = await ipc.listDir("").catch(() => []);
  if (root.some((e) => e.name === ".gitignore")) return [];
  const names = new Set(
    settings()
      ["watcher.exclude"].filter((n) => n !== ".git")
      .concat([".DS_Store", ".env"]),
  );
  return root
    .filter((e) => names.has(e.name))
    .map((e) => (e.kind === "dir" ? `${e.name}/` : e.name));
}

function InitRepo() {
  const [ignore] = createResource(ignoreCandidates);
  const [addIgnore, setAddIgnore] = createSignal(true);
  const [commit, setCommit] = createSignal(true);
  const [branch, setBranch] = createSignal("main");
  const command = () =>
    `git init -b ${branch() || "main"}${commit() ? " && git add -A && git commit" : ""}`;
  return (
    <div class="sidebar-body git-state">
      <h3>No repository</h3>
      <p class="hint">Initialize to get branch status and to review and revert agent edits.</p>
      <Show when={ignore()?.length}>
        <label class="check">
          <input
            type="checkbox"
            checked={addIgnore()}
            onChange={(e) => setAddIgnore(e.currentTarget.checked)}
          />
          <span>
            Add .gitignore <span class="muted">({ignore()?.join(", ")})</span>
          </span>
        </label>
      </Show>
      <label class="check">
        <input
          type="checkbox"
          checked={commit()}
          onChange={(e) => setCommit(e.currentTarget.checked)}
        />
        <span>Initial commit of current files</span>
      </label>
      <label class="field">
        <span>Branch name</span>
        <input
          type="text"
          value={branch()}
          spellcheck={false}
          onInput={(e) => setBranch(e.currentTarget.value.trim())}
        />
      </label>
      <button
        type="button"
        class="btn primary"
        disabled={busy()}
        onClick={() =>
          void initRepo(branch() || "main", addIgnore() ? (ignore() ?? []) : [], commit())
        }
      >
        Initialize repository
      </button>
      <code class="git-command">{command()}</code>
    </div>
  );
}

function GitMissing(props: { configured: string | null }) {
  return (
    <div class="sidebar-body git-state">
      <h3>git not found</h3>
      <Show
        when={props.configured}
        fallback={
          <p class="hint">Changes, Git and revert are off. Files and sessions still work.</p>
        }
      >
        {(p) => (
          <p class="hint">
            The <code>git.path</code> setting points to <code>{p()}</code>, which can't be run.
          </p>
        )}
      </Show>
      <div class="git-state-actions">
        <button
          type="button"
          class="btn primary"
          onClick={() => ipc.gitInstallHelp().catch((e) => showToast(errorMessage(e), "error"))}
        >
          {platform === "mac" ? "Install Command Line Tools" : "Download git"}
        </button>
        <button type="button" class="btn" onClick={() => registry.execute("settings.open")}>
          Set git path…
        </button>
        <button type="button" class="btn" onClick={() => void refreshGit()}>
          Check again
        </button>
      </div>
    </div>
  );
}

export function ChangesPanel() {
  return (
    <Switch>
      <Match when={gitState()?.state === "repo"}>
        <UndoFailed />
        <FilterPicker git />
        <List />
        <CommitBox />
      </Match>
      <Match when={gitState()?.state === "notRepo"}>
        <FilesSince />
        <InitRepo />
      </Match>
      <Match
        when={(() => {
          const s = gitState();
          return s?.state === "missing" ? s : undefined;
        })()}
      >
        {(s) => <GitMissing configured={s().configured} />}
      </Match>
      <Match
        when={(() => {
          const s = gitState();
          return s?.state === "error" ? s : undefined;
        })()}
      >
        {(s) => (
          <div class="sidebar-body git-state">
            <h3>git reported a problem</h3>
            <p class="git-error">{s().message}</p>
            <button type="button" class="btn" onClick={() => void refreshGit()}>
              Try again
            </button>
          </div>
        )}
      </Match>
      <Match when={!gitState()}>
        <div class="sidebar-body empty" data-scope="changes" tabIndex={-1}>
          <p class="hint">Reading git status…</p>
        </div>
      </Match>
    </Switch>
  );
}

/** Sidebar footer: discards are reversible, and the way back. */
export function DiscardFooter() {
  const st = () => gitState();
  const count = () => {
    const s = st();
    return s?.state === "repo" ? s.discards.length : 0;
  };
  return (
    <Show when={count() > 0} fallback={<>Discards are reversible</>}>
      <span>Discards are reversible</span>
      <button
        type="button"
        class="link-button"
        disabled={busy()}
        title={key("git.undoDiscard")}
        onClick={() => void undoDiscard()}
      >
        Undo last <kbd>{key("git.undoDiscard")}</kbd>
      </button>
    </Show>
  );
}
