import { createMemo, createSignal, For, onMount, Show } from "solid-js";
import { keymap, registry } from "../app/commands";
import { fuzzyScore } from "../app/fuzzy";
import { platform, setPaletteOpen } from "../app/state";
import { formatChord } from "../commands/keys";
import { label } from "../commands/registry";

/**
 * Quick Open. Phase 0 supports the `>` command mode only; file search (no
 * prefix) and `:` go-to-line arrive with projects and the editor (Phase 2).
 */
export function Palette() {
  const [query, setQuery] = createSignal(">");
  const [selected, setSelected] = createSignal(0);
  let input!: HTMLInputElement;
  // Restore focus to wherever it was when the palette closes.
  const previous = document.activeElement as HTMLElement | null;

  const isCommandMode = () => query().startsWith(">");
  const results = createMemo(() => {
    if (!isCommandMode()) return [];
    const q = query().slice(1).trim();
    return registry
      .list()
      .map((c) => ({ c, score: fuzzyScore(q, label(c)) }))
      .filter((r): r is { c: (typeof r)["c"]; score: number } => r.score !== null)
      .sort((a, b) => b.score - a.score)
      .map((r) => r.c);
  });

  const close = () => {
    setPaletteOpen(false);
    previous?.focus?.();
  };

  const run = (id: string) => {
    close();
    registry.execute(id);
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const n = results().length;
    if (e.key === "Escape") close();
    else if (e.key === "ArrowDown") setSelected((s) => (n ? (s + 1) % n : 0));
    else if (e.key === "ArrowUp") setSelected((s) => (n ? (s - 1 + n) % n : 0));
    else if (e.key === "Enter") {
      const c = results()[selected()];
      if (c) run(c.id);
    } else return;
    e.preventDefault();
  };

  onMount(() => {
    input.focus();
    input.setSelectionRange(1, 1);
  });

  return (
    <div class="overlay" onPointerDown={(e) => e.target === e.currentTarget && close()}>
      <div class="palette" role="dialog" aria-label="Search files and commands">
        <input
          ref={input}
          class="palette-input"
          value={query()}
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
          aria-expanded={isCommandMode()}
          aria-controls="palette-list"
          aria-activedescendant={results().length ? `palette-opt-${selected()}` : undefined}
        />
        <Show
          when={isCommandMode()}
          fallback={
            <div class="palette-empty">
              Open a folder to search files. Type <kbd>&gt;</kbd> for commands.
            </div>
          }
        >
          <div id="palette-list" class="palette-list" role="listbox">
            <For each={results()} fallback={<div class="palette-empty">No matching commands</div>}>
              {(c, i) => {
                const chord = keymap().chordFor(c.id);
                return (
                  <div
                    id={`palette-opt-${i()}`}
                    role="option"
                    tabIndex={-1}
                    aria-selected={i() === selected()}
                    classList={{ "palette-item": true, selected: i() === selected() }}
                    onPointerMove={() => setSelected(i())}
                    onPointerDown={(e) => {
                      e.preventDefault();
                      run(c.id);
                    }}
                  >
                    <span>
                      <Show when={c.category}>
                        <span class="muted">{c.category}: </span>
                      </Show>
                      {c.title}
                    </span>
                    <Show when={chord}>{(k) => <kbd>{formatChord(k(), platform)}</kbd>}</Show>
                  </div>
                );
              }}
            </For>
          </div>
        </Show>
      </div>
    </div>
  );
}
