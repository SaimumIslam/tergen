import { createEffect, createMemo, createSignal, For, on, onMount, Show } from "solid-js";
import { keymap, registry } from "../app/commands";
import { fuzzyScore } from "../app/fuzzy";
import { paletteMode, paletteQuery, platform, setPaletteMode, setPaletteOpen } from "../app/state";
import { formatChord } from "../commands/keys";
import { type Command, label } from "../commands/registry";
import { allLanguages, type LanguageInfo, languageIconFile } from "../editor/languages";
import {
  activeTab,
  cursorInfo,
  goToLine,
  lineCount,
  openFile,
  setTabLanguage,
  tabs,
} from "../editor/tabs";
import { FileIcon } from "../explorer/icons";
import { errorMessage, type FileMatch, ipc } from "../ipc";
import { project } from "../project/store";
import { openSearch, setQuery as setSearchQuery } from "../search/store";
import { activeThemeId, chooseTheme, setPreview, themeList } from "../theme/active";
import type { Theme } from "../theme/schema";
import { parseFileQuery, parseLineQuery } from "./paletteQuery";

const MAX_FILES = 60;

type Item =
  | { type: "command"; command: Command }
  | { type: "theme"; theme: Theme; current: boolean }
  | { type: "file"; match: FileMatch; recent: boolean }
  | { type: "language"; lang: LanguageInfo | null; current: boolean };

/** Path split into name + folder, with matched characters marked. */
function Highlighted(props: { path: string; indices: number[] }) {
  const chars = () => Array.from(props.path);
  const slash = () => chars().lastIndexOf("/");
  const marks = () => new Set(props.indices);
  const span = (from: number, to: number) =>
    chars()
      .slice(from, to)
      .map((c, i) => (marks().has(from + i) ? <mark>{c}</mark> : c));
  return (
    <span class="palette-file">
      <span class="palette-file-name">{span(slash() + 1, chars().length)}</span>
      <Show when={slash() > 0}>
        <span class="palette-file-dir">{span(0, slash())}</span>
      </Show>
    </span>
  );
}

function CommandRow(props: { command: Command }) {
  const chord = () => keymap().chordFor(props.command.id);
  return (
    <>
      <span>
        <Show when={props.command.category}>
          <span class="muted">{props.command.category}: </span>
        </Show>
        {props.command.title}
      </span>
      <Show when={chord()}>{(k) => <kbd>{formatChord(k(), platform)}</kbd>}</Show>
    </>
  );
}

/**
 * Quick Open (features.md §5.3): files by default, `>` commands, `:` go to
 * line. `name:42` opens a file at a line.
 */
export function Palette() {
  const [query, setQuery] = createSignal(paletteQuery());
  const [selected, setSelected] = createSignal(0);
  const [files, setFiles] = createSignal<FileMatch[]>([]);
  const [fileInfo, setFileInfo] = createSignal<{ total: number; truncated: boolean } | null>(null);
  const [error, setError] = createSignal<string | null>(null);
  let input!: HTMLInputElement;
  let list: HTMLDivElement | undefined;
  // Restore focus to wherever it was when the palette closes.
  const previous = document.activeElement as HTMLElement | null;

  const mode = () => {
    if (paletteMode() === "theme") return "theme" as const;
    if (paletteMode() === "language") return "language" as const;
    const q = query();
    if (q.startsWith(">")) return "commands" as const;
    if (q.startsWith(":")) return "line" as const;
    return "files" as const;
  };

  // File search runs in Rust; drop responses that arrive out of order.
  let seq = 0;
  createEffect(
    on(query, (q) => {
      if (mode() !== "files" || !project()) return;
      const id = ++seq;
      ipc
        .quickOpenSearch(parseFileQuery(q).file, MAX_FILES)
        .then((r) => {
          if (id !== seq) return;
          setFiles(r.matches);
          setFileInfo({ total: r.total, truncated: r.truncated });
          setError(null);
        })
        .catch((e) => id === seq && setError(errorMessage(e)));
    }),
  );

  // Theme picker: the theme in effect when it opened, and live preview.
  const startTheme = activeThemeId();
  const startLang = activeTab()?.language ?? null;
  const items = createMemo<Item[]>(() => {
    if (mode() === "language") {
      const q = query().trim();
      const all: (LanguageInfo | null)[] = [null, ...allLanguages()];
      return all
        .map((l) => ({ l, score: fuzzyScore(q, l?.name ?? "Plain Text") }))
        .filter((r) => r.score !== null)
        .sort((a, b) => (q ? (b.score ?? 0) - (a.score ?? 0) : 0))
        .map((r) => ({
          type: "language",
          lang: r.l,
          current: (r.l?.name ?? null) === startLang,
        }));
    }
    if (mode() === "theme") {
      const q = query().trim();
      return themeList()
        .map((t) => ({ t, score: fuzzyScore(q, `${t.name} ${t.type}`) }))
        .filter((r): r is { t: Theme; score: number } => r.score !== null)
        .sort((a, b) => (q ? b.score - a.score : 0))
        .map((r) => ({ type: "theme", theme: r.t, current: r.t.id === startTheme }));
    }
    if (mode() === "commands") {
      const q = query().slice(1).trim();
      return registry
        .list()
        .map((c) => ({ c, score: fuzzyScore(q, label(c)) }))
        .filter((r): r is { c: Command; score: number } => r.score !== null)
        .sort((a, b) => b.score - a.score)
        .map((r) => ({ type: "command", command: r.c }));
    }
    if (mode() !== "files" || !project()) return [];
    const matches = files();
    if (parseFileQuery(query()).file.trim()) {
      return matches.map((m) => ({ type: "file", match: m, recent: false }));
    }
    // Empty query: recently used tabs first, then the rest.
    const current = activeTab();
    const recent = [...tabs()]
      .filter((t) => t.source === "project" && t.id !== current?.id)
      .sort((a, b) => b.lastActive - a.lastActive)
      .map((t) => t.path);
    const seen = new Set(recent);
    return [
      ...recent.map((path) => ({
        type: "file" as const,
        match: { path, score: 0, indices: [] },
        recent: true,
      })),
      ...matches
        .filter((m) => !seen.has(m.path))
        .map((m) => ({ type: "file" as const, match: m, recent: false })),
    ];
  });

  if (mode() === "theme") {
    const i = themeList().findIndex((t) => t.id === startTheme);
    setSelected(Math.max(0, i));
  }
  if (mode() === "language") {
    const i = items().findIndex((it) => it.type === "language" && it.current);
    setSelected(Math.max(0, i));
    queueMicrotask(() =>
      list?.querySelector(`#palette-opt-${selected()}`)?.scrollIntoView({ block: "center" }),
    );
  }
  createEffect(() => {
    if (mode() !== "theme") return;
    const item = items()[selected()];
    setPreview(item?.type === "theme" ? item.theme.id : null);
  });

  const close = () => {
    if (mode() === "theme") setPreview(null);
    setPaletteMode("default");
    setPaletteOpen(false);
    previous?.focus?.();
  };

  const choose = (item: Item | undefined) => {
    if (mode() === "line") {
      const target = parseLineQuery(query());
      if (!target) return;
      setPaletteOpen(false);
      goToLine(target.line, target.col);
      return;
    }
    if (!item) return;
    if (item.type === "language") {
      const t = activeTab();
      setPaletteMode("default");
      setPaletteOpen(false);
      previous?.focus?.();
      if (t) setTabLanguage(t.id, item.lang);
      return;
    }
    if (item.type === "theme") {
      setPaletteMode("default");
      setPaletteOpen(false);
      previous?.focus?.();
      void chooseTheme(item.theme.id);
      return;
    }
    setPaletteOpen(false);
    if (item.type === "command") {
      previous?.focus?.();
      registry.execute(item.command.id);
    } else {
      const { line, col } = parseFileQuery(query());
      void openFile(item.match.path, { line, col });
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const n = items().length;
    const move = (d: number) => {
      setSelected((s) => (n ? (s + d + n) % n : 0));
      list?.querySelector(`#palette-opt-${selected()}`)?.scrollIntoView({ block: "nearest" });
    };
    if (e.key === "Escape") close();
    else if (e.key === "ArrowDown" || (e.ctrlKey && e.key === "n")) move(1);
    else if (e.key === "ArrowUp" || (e.ctrlKey && e.key === "p")) move(-1);
    else if (e.key === "Enter") choose(items()[selected()]);
    else return;
    e.preventDefault();
  };

  onMount(() => {
    input.focus();
    const end = input.value.length;
    input.setSelectionRange(end, end);
  });

  const lineHint = () => {
    const lines = lineCount();
    if (activeTab()?.kind !== "text" || !lines) return "Open a file to go to a line.";
    const target = parseLineQuery(query());
    if (!target) {
      const c = cursorInfo();
      return c
        ? `Current Line: ${c.line} of ${lines} (column ${c.col}). Type a line number, or line:column.`
        : `Type a line number between 1 and ${lines}. Use line:column for a column.`;
    }
    const col = target.col ? `, column ${target.col}` : "";
    return `Go to line ${Math.min(target.line, lines)}${col}. Press Enter.`;
  };

  const placeholder = () =>
    mode() === "theme"
      ? "Select a color theme (↑↓ to preview)"
      : mode() === "language"
        ? "Select a language…"
        : project()
          ? "Search files · > commands · : go to line"
          : "Type a command · open a folder to search files";

  // No-match state (design 6c): say what was searched and what to try next.
  const emptyText = () => {
    const q = query().replace(/^>/, "").trim();
    if (mode() === "commands") return `No commands match “${q}”`;
    if (mode() === "theme") return `No themes match “${q}”`;
    if (mode() === "language") return `No languages match “${q}”`;
    return fileInfo() ? `No files match “${q}”` : "Listing files…";
  };
  const emptyHint = () => {
    if (mode() === "commands") return project() ? "Remove > to search files instead." : null;
    if (mode() === "files" && fileInfo())
      return "Files matched by .gitignore aren't listed. Type > to search commands.";
    return null;
  };

  return (
    <div class="overlay" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div class="palette" role="dialog" aria-label="Search files and commands">
        <input
          ref={input}
          class="palette-input"
          value={query()}
          placeholder={placeholder()}
          onInput={(e) => {
            setQuery(e.currentTarget.value);
            setSelected(0);
          }}
          onKeyDown={onKeyDown}
          onBlur={() => queueMicrotask(() => document.activeElement === document.body && close())}
          spellcheck={false}
          autocomplete="off"
          aria-label="Search"
          role="combobox"
          aria-expanded={items().length > 0}
          aria-controls="palette-list"
          aria-activedescendant={items().length ? `palette-opt-${selected()}` : undefined}
        />
        <Show when={mode() === "line"}>
          <div class="palette-empty">{lineHint()}</div>
        </Show>
        <Show when={mode() === "files" && !project()}>
          <div class="palette-empty">
            Open a folder to search files. Type <kbd>&gt;</kbd> for commands.
          </div>
        </Show>
        <Show when={mode() === "files" && project() && error()}>
          <div class="palette-empty">Couldn't list files: {error()}</div>
        </Show>
        <Show
          when={
            mode() === "commands" ||
            mode() === "theme" ||
            mode() === "language" ||
            (mode() === "files" && project() && !error())
          }
        >
          <div ref={list} id="palette-list" class="palette-list" role="listbox">
            <For
              each={items()}
              fallback={
                <div class="palette-empty">
                  {emptyText()}
                  <Show when={emptyHint()}>
                    <div class="hint">{emptyHint()}</div>
                  </Show>
                  <Show when={mode() === "files" && fileInfo() && query().trim()}>
                    <button
                      type="button"
                      class="btn small palette-empty-action"
                      onClick={() => {
                        const q = query().trim();
                        close();
                        setSearchQuery(q);
                        openSearch();
                      }}
                    >
                      Search file contents for “{query().trim()}”
                    </button>
                  </Show>
                </div>
              }
            >
              {(item, i) => (
                <div
                  id={`palette-opt-${i()}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={i() === selected()}
                  classList={{ "palette-item": true, selected: i() === selected() }}
                  onPointerMove={() => setSelected(i())}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    choose(item);
                  }}
                >
                  {item.type === "command" ? (
                    <CommandRow command={item.command} />
                  ) : item.type === "language" ? (
                    <span class="palette-lang">
                      <FileIcon name={languageIconFile(item.lang?.id ?? null)} />
                      {item.lang?.name ?? "Plain Text"}
                      <Show when={item.current}>
                        <span class="muted"> (current)</span>
                      </Show>
                    </span>
                  ) : item.type === "theme" ? (
                    <>
                      <span>
                        {item.theme.name}
                        <span class="muted"> · {item.theme.type}</span>
                      </span>
                      <span class="theme-swatches" aria-hidden="true">
                        <For
                          each={[
                            item.theme.ui["bg.window"],
                            item.theme.syntax.keyword,
                            item.theme.syntax.string,
                            item.theme.ui["accent.focus"],
                            item.theme.ui["accent.attention"],
                          ]}
                        >
                          {(c) => <span style={{ background: c }} />}
                        </For>
                        <Show when={item.current}>
                          <span class="palette-tag">current</span>
                        </Show>
                      </span>
                    </>
                  ) : (
                    <>
                      <Highlighted path={item.match.path} indices={item.match.indices} />
                      <Show when={item.recent}>
                        <span class="palette-tag">recent</span>
                      </Show>
                    </>
                  )}
                </div>
              )}
            </For>
          </div>
          <Show when={mode() === "files" && fileInfo()?.truncated}>
            <div class="palette-foot">
              Only the first {fileInfo()?.total.toLocaleString()} files are searchable in this
              folder.
            </div>
          </Show>
        </Show>
      </div>
    </div>
  );
}
