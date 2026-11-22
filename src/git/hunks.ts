/**
 * Hunk helpers needed outside the diff viewer. Kept apart from diffModel so
 * the startup bundle doesn't pull in the diff algorithm.
 */
import type { DiffHunk } from "../ipc";

/** First line to put the cursor on when opening the file at a hunk. */
export function hunkTargetLine(h: DiffHunk): number {
  let n = h.newStart;
  for (const l of h.lines) {
    if (l[0] === "+" || l[0] === "-") return Math.max(1, n);
    if (l[0] === " ") n++;
  }
  return Math.max(1, h.newStart);
}
