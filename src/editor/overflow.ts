/** Tab strip overflow: a sliding window of tabs, with a stack at either end. */

export interface TabSize {
  id: string;
  width: number;
}

/** Visible tabs are `tabs[start..=end]`; the rest sit in the left/right stacks. */
export interface TabWindow {
  start: number;
  end: number;
}

/**
 * The run of tabs that stays in the strip. It always holds the active tab and
 * moves as little as it can: it keeps `prevStart` when the active tab is
 * already inside, slides right when the active tab is past the right edge
 * (front tabs go to the left stack), and slides left when it is before it.
 * Leftover room is filled on both sides, so closing tabs pulls stacked ones
 * back in and a stack only exists when its tabs really don't fit.
 *
 * `avail` is the strip's inner width, `gap` the space between items and
 * `moreWidth` the room a stack button takes when that side has tabs.
 */
export function tabWindow(
  tabs: TabSize[],
  activeId: string | null,
  prevStart: number,
  avail: number,
  gap: number,
  moreWidth: number,
): TabWindow {
  const n = tabs.length;
  if (n === 0) return { start: 0, end: -1 };

  const fits = (s: number, e: number) => {
    let items = e - s + 1;
    let used = 0;
    for (let i = s; i <= e; i++) used += tabs[i]?.width ?? 0;
    if (s > 0) {
      used += moreWidth;
      items++;
    }
    if (e < n - 1) {
      used += moreWidth;
      items++;
    }
    return used + gap * (items - 1) <= avail;
  };

  const found = tabs.findIndex((t) => t.id === activeId);
  const a = found < 0 ? Math.min(Math.max(prevStart, 0), n - 1) : found;
  let s = Math.min(Math.max(prevStart, 0), a);
  while (s < a && !fits(s, a)) s++;
  let e = a;
  while (e + 1 < n && fits(s, e + 1)) e++;
  while (s > 0 && fits(s - 1, e)) s--;
  return { start: s, end: e };
}
