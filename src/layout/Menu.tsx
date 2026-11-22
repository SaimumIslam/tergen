/** Popup menu used for context menus and the project switcher. */
import { createSignal, For, onMount, Show } from "solid-js";
import { platform } from "../app/state";
import { formatChord } from "../commands/keys";

export type MenuItem =
  | {
      label: string;
      run: () => void;
      /** Key chord shown on the right (keybinding format, e.g. "cmd+n"). */
      chord?: string;
      hint?: string;
      danger?: boolean;
      disabled?: boolean;
    }
  | { separator: true };

interface MenuRequest {
  x: number;
  y: number;
  items: MenuItem[];
  restoreFocus: HTMLElement | null;
}

const [menu, setMenu] = createSignal<MenuRequest | null>(null);

export function showMenu(x: number, y: number, items: MenuItem[]): void {
  setMenu({ x, y, items, restoreFocus: document.activeElement as HTMLElement | null });
}

/** Open a menu below an element (keyboard or button trigger). */
export function showMenuAt(el: Element, items: MenuItem[]): void {
  const r = el.getBoundingClientRect();
  showMenu(r.left, r.bottom + 4, items);
}

export function closeMenu(restore = true): void {
  const m = menu();
  setMenu(null);
  if (restore) m?.restoreFocus?.focus?.();
}

export function MenuHost() {
  return (
    <Show when={menu()}>
      {(m) => {
        let el!: HTMLDivElement;
        const [pos, setPos] = createSignal({ left: m().x, top: m().y });
        const buttons = () => [...el.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
        onMount(() => {
          // Keep inside the window.
          const r = el.getBoundingClientRect();
          setPos({
            left: Math.max(4, Math.min(m().x, window.innerWidth - r.width - 4)),
            top: Math.max(4, Math.min(m().y, window.innerHeight - r.height - 4)),
          });
          buttons()[0]?.focus();
        });
        const move = (delta: number) => {
          const list = buttons();
          const i = list.indexOf(document.activeElement as HTMLButtonElement);
          list[(i + delta + list.length) % list.length]?.focus();
        };
        return (
          // biome-ignore lint/a11y/noStaticElementInteractions: click-outside backdrop; keys are handled by the menu
          <div
            class="menu-overlay"
            onPointerDown={(e) => e.target === e.currentTarget && closeMenu()}
            onContextMenu={(e) => {
              e.preventDefault();
              closeMenu();
            }}
          >
            <div
              ref={el}
              class="menu"
              role="menu"
              style={{ left: `${pos().left}px`, top: `${pos().top}px` }}
              onKeyDown={(e) => {
                if (e.key === "Escape") closeMenu();
                else if (e.key === "ArrowDown") move(1);
                else if (e.key === "ArrowUp") move(-1);
                else return;
                e.preventDefault();
                e.stopPropagation();
              }}
            >
              <For each={m().items}>
                {(item) =>
                  "separator" in item ? (
                    <hr class="menu-separator" />
                  ) : (
                    <button
                      type="button"
                      role="menuitem"
                      class="menu-item"
                      classList={{ danger: item.danger }}
                      disabled={item.disabled}
                      onPointerMove={(e) => e.currentTarget.focus()}
                      onClick={() => {
                        closeMenu(false);
                        item.run();
                      }}
                    >
                      <span class="menu-label">{item.label}</span>
                      <Show when={item.hint}>
                        <span class="menu-hint">{item.hint}</span>
                      </Show>
                      <Show when={item.chord}>
                        {(c) => <kbd>{formatChord(c(), platform)}</kbd>}
                      </Show>
                    </button>
                  )
                }
              </For>
            </div>
          </div>
        );
      }}
    </Show>
  );
}
