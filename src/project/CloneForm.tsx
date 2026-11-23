import { createResource, createSignal, onCleanup, onMount, Show } from "solid-js";
import { errorMessage, inTauri, ipc } from "../ipc";
import { openProject, recents, setCloneOpen } from "./store";

const PARENT_KEY = "tergen.clone.parent";

function rememberedParent(): string | null {
  try {
    return localStorage.getItem(PARENT_KEY);
  } catch {
    return null;
  }
}

/** Where clones go by default: last used, else next to the latest project, else home. */
async function defaultParent(): Promise<string> {
  const saved = rememberedParent();
  if (saved) return saved;
  const recent = recents().find((r) => r.exists)?.path;
  if (recent) return recent.replace(/[\\/][^\\/]+[\\/]?$/, "");
  if (!inTauri) return "";
  const { homeDir } = await import("@tauri-apps/api/path");
  return homeDir().catch(() => "");
}

const join = (dir: string, name: string) => {
  const sep = dir.includes("\\") && !dir.includes("/") ? "\\" : "/";
  return `${dir.replace(/[\\/]+$/, "")}${sep}${name}`;
};

/** Clone repository… on the welcome screen. */
export function CloneForm() {
  const [url, setUrl] = createSignal("");
  const [name, setName] = createSignal("");
  /** The user typed a name; stop deriving it from the URL. */
  const [nameEdited, setNameEdited] = createSignal(false);
  const [parentOverride, setParent] = createSignal<string | null>(null);
  const [base] = createResource(defaultParent);
  const parent = () => parentOverride() ?? base() ?? "";
  const [running, setRunning] = createSignal(false);
  const [progress, setProgress] = createSignal("");
  const [error, setError] = createSignal<string | null>(null);
  let urlInput!: HTMLInputElement;

  onMount(() => urlInput.focus());
  onCleanup(() => {
    if (running()) void ipc.gitCloneCancel();
  });

  let nameSeq = 0;
  const onUrl = async (v: string) => {
    setUrl(v);
    setError(null);
    if (nameEdited()) return;
    const id = ++nameSeq;
    const n = await ipc.gitCloneName(v).catch(() => null);
    if (id === nameSeq && !nameEdited()) setName(n ?? "");
  };

  const choose = async () => {
    const dir = await ipc.pickFolder("Clone Into", parent() || undefined);
    if (dir) setParent(dir);
  };

  const canClone = () => !running() && !!url().trim() && !!name().trim() && !!parent();

  const clone = async (e?: Event) => {
    e?.preventDefault();
    if (!canClone()) return;
    setRunning(true);
    setError(null);
    setProgress("Starting…");
    try {
      const dest = await ipc.gitClone(url().trim(), parent(), name().trim(), (l) => setProgress(l));
      try {
        localStorage.setItem(PARENT_KEY, parent());
      } catch {
        // Not remembered; the default works next time too.
      }
      setRunning(false);
      setCloneOpen(false);
      await openProject(dest);
    } catch (err) {
      setRunning(false);
      setProgress("");
      setError(errorMessage(err));
    }
  };

  const cancel = () => {
    if (running()) void ipc.gitCloneCancel();
    else setCloneOpen(false);
  };

  return (
    <form
      class="clone-form"
      onSubmit={clone}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          cancel();
        }
      }}
    >
      <h2>Clone repository</h2>
      <label class="clone-field">
        <span>Repository URL</span>
        <input
          ref={urlInput}
          class="clone-input"
          value={url()}
          onInput={(e) => void onUrl(e.currentTarget.value)}
          placeholder="https://github.com/owner/repo.git or git@host:owner/repo.git"
          spellcheck={false}
          autocomplete="off"
          disabled={running()}
        />
      </label>
      <div class="clone-row">
        <label class="clone-field grow">
          <span>Clone into</span>
          <div class="clone-parent">
            <span class="clone-path" title={parent()}>
              {parent() || "Choose a folder"}
            </span>
            <button type="button" class="btn small" onClick={choose} disabled={running()}>
              Choose…
            </button>
          </div>
        </label>
        <label class="clone-field">
          <span>Folder name</span>
          <input
            class="clone-input"
            value={name()}
            onInput={(e) => {
              setNameEdited(true);
              setName(e.currentTarget.value);
            }}
            spellcheck={false}
            autocomplete="off"
            disabled={running()}
          />
        </label>
      </div>
      <Show when={parent() && name().trim()}>
        <p class="clone-dest muted">{join(parent(), name().trim())}</p>
      </Show>
      <Show when={running() && progress()}>
        <p class="clone-progress">{progress()}</p>
      </Show>
      <Show when={error()}>
        <pre class="clone-error">{error()}</pre>
      </Show>
      <div class="clone-actions">
        <button type="button" class="btn" onClick={cancel}>
          {running() ? "Stop" : "Cancel"}
        </button>
        <button type="submit" class="btn primary" disabled={!canClone()}>
          {running() ? "Cloning…" : "Clone and open"}
        </button>
      </div>
      <p class="clone-note muted">
        Uses your git config and credential helpers. git can't ask for a password here; if the clone
        needs one, set up SSH keys or a credential helper first.
      </p>
    </form>
  );
}
