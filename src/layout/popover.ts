/** Anchored popovers (title bar, status bar): close on outside click and Escape. */
import { type Accessor, createSignal, onCleanup, onMount, type Setter } from "solid-js";

export interface Popover {
  open: Accessor<boolean>;
  setOpen: Setter<boolean>;
  toggle: () => void;
  /** Ref for the element holding both the trigger and the popover. */
  ref: (el: HTMLElement) => void;
}

export function createPopover(): Popover {
  const [open, setOpen] = createSignal(false);
  let root: HTMLElement | undefined;
  onMount(() => {
    const down = (e: MouseEvent) => {
      if (open() && root && !root.contains(e.target as Node)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || !open()) return;
      setOpen(false);
      e.stopPropagation();
    };
    document.addEventListener("mousedown", down);
    // Capture so Escape closes the popover before scoped keybindings see it.
    document.addEventListener("keydown", esc, true);
    onCleanup(() => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", esc, true);
    });
  });
  return {
    open,
    setOpen,
    toggle: () => setOpen(!open()),
    ref: (el) => {
      root = el;
    },
  };
}
