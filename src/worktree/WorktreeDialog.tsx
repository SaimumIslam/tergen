/** "New Session in Worktree…": pick an agent, name the branch, start. */
import { createResource, createSignal, For, onMount, Show } from "solid-js";
import { showToast } from "../app/state";
import { errorMessage, ipc, type Worktree } from "../ipc";
import { project } from "../project/store";
import { defaultProfile, loadProfiles, pickableProfiles, profileById } from "../terminal/profiles";
import { activate, newSession, sessions } from "../terminal/sessions";
import { dialogOpen, removeWorktree, setDialogOpen } from "./store";

function slug(s: string): string {
  return s
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._]+/g, "-")
    .replace(/^[-.]+|[-.]+$/g, "")
    .slice(0, 60);
}

export function WorktreeDialog() {
  return (
    <Show when={dialogOpen() && project()}>
      <Dialog />
    </Show>
  );
}

function Dialog() {
  const previous = document.activeElement as HTMLElement | null;
  const close = () => {
    setDialogOpen(false);
    previous?.focus?.();
  };
  const [info, { refetch }] = createResource(() =>
    ipc.worktreeList().catch((e) => ({ error: errorMessage(e) }) as const),
  );
  const [profileId, setProfileId] = createSignal(defaultProfile().id);
  const [name, setName] = createSignal("");
  const [edited, setEdited] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  let input!: HTMLInputElement;

  const suggest = async (id: string) => {
    if (edited()) return;
    const p = profileById(id);
    const wanted = (p?.name ?? id).split(/\s+/)[0] ?? "agent";
    const free = await ipc.worktreeSuggest(wanted).catch(() => slug(wanted));
    if (!edited()) setName(free);
  };

  onMount(() => {
    void loadProfiles().then(() => {
      const p = pickableProfiles().find((x) => x.id === profileId() && x.available);
      if (!p) setProfileId(pickableProfiles().find((x) => x.available)?.id ?? "shell");
      void suggest(profileId());
    });
    queueMicrotask(() => input?.focus());
  });

  const list = () => {
    const i = info();
    return i && !("error" in i) ? i : null;
  };

  const start = (w: Worktree) => {
    const id = newSession({ profile: profileId(), worktree: w });
    activate(id);
  };

  const create = async (e?: Event) => {
    e?.preventDefault();
    if (busy() || !slug(name())) return;
    setBusy(true);
    setError(null);
    try {
      const w = await ipc.worktreeCreate(name());
      start(w);
      close();
      showToast(`Started in ${w.branch} · ${w.path}`, "info", 6000);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      class="overlay center"
      role="presentation"
      onPointerDown={(e) => e.target === e.currentTarget && !busy() && close()}
    >
      <form
        class="dialog worktree-dialog"
        aria-labelledby="wt-title"
        onSubmit={create}
        onKeyDown={(e) => {
          if (e.key === "Escape" && !busy()) {
            e.preventDefault();
            close();
          }
        }}
      >
        <h3 id="wt-title">New session in a worktree</h3>
        <p>
          The agent works on its own branch in its own checkout, so it can run alongside others
          without touching your files. When it's done, bring its changes into the project and review
          them in Changes.
        </p>
        <Show when={info() && "error" in (info() as object)}>
          <div class="search-error">{(info() as { error: string }).error}</div>
        </Show>
        <Show when={list()}>
          {(l) => (
            <>
              <div class="clone-row">
                <label class="clone-field">
                  <span>Run</span>
                  <select
                    class="clone-input"
                    value={profileId()}
                    onChange={(e) => {
                      setProfileId(e.currentTarget.value);
                      void suggest(e.currentTarget.value);
                    }}
                  >
                    <For each={pickableProfiles()}>
                      {(p) => (
                        <option value={p.id} disabled={!p.available}>
                          {p.name}
                          {p.available ? "" : " (not found)"}
                        </option>
                      )}
                    </For>
                  </select>
                </label>
                <label class="clone-field grow">
                  <span>Name</span>
                  <input
                    ref={input}
                    class="clone-input"
                    value={name()}
                    onInput={(e) => {
                      setEdited(true);
                      setName(e.currentTarget.value);
                    }}
                    placeholder="fix-login"
                    spellcheck={false}
                    autocomplete="off"
                    disabled={busy()}
                  />
                </label>
              </div>
              <p class="clone-dest" title={`${l().parent}/${slug(name())}`}>
                Branch <strong>tergen/{slug(name()) || "…"}</strong>
                {l().branch ? ` from ${l().branch}` : " from the current commit"}
                <br />
                <span class="muted">
                  {l().parent}/{slug(name()) || "…"}
                </span>
              </p>
              <Show when={error()}>
                <div class="search-error">{error()}</div>
              </Show>
              <Show when={l().worktrees.length}>
                <div class="wt-existing">
                  <div class="wt-existing-title">Existing worktrees</div>
                  <For each={l().worktrees}>
                    {(w) => {
                      const running = () => sessions().find((s) => s.worktree?.path === w.path);
                      return (
                        <div class="wt-row">
                          <span class="wt-row-name" title={w.path}>
                            <span class="glyph-branch" aria-hidden="true" />
                            {w.branch}
                            <Show when={w.missing}>
                              <span class="badge">folder missing</span>
                            </Show>
                          </span>
                          <Show
                            when={running()}
                            fallback={
                              <button
                                type="button"
                                class="btn small"
                                disabled={w.missing}
                                onClick={() => {
                                  start(w);
                                  close();
                                }}
                              >
                                Start session
                              </button>
                            }
                          >
                            {(s) => (
                              <button
                                type="button"
                                class="btn small"
                                onClick={() => {
                                  activate(s().id);
                                  close();
                                }}
                              >
                                Show session
                              </button>
                            )}
                          </Show>
                          <button
                            type="button"
                            class="btn small"
                            onClick={async () => {
                              if (await removeWorktree(w)) void refetch();
                            }}
                          >
                            Remove…
                          </button>
                        </div>
                      );
                    }}
                  </For>
                </div>
              </Show>
            </>
          )}
        </Show>
        <div class="dialog-actions">
          <button type="button" class="btn" onClick={close} disabled={busy()}>
            Cancel
          </button>
          <button type="submit" class="btn primary" disabled={busy() || !list() || !slug(name())}>
            {busy() ? "Creating…" : "Create and start"}
          </button>
        </div>
      </form>
    </div>
  );
}
