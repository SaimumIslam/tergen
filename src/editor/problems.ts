/**
 * Problem counts per tab (errors and warnings from the lint layer), for the
 * status bar. Tiny on purpose: the status bar loads at startup, the lint
 * layer only with the editor.
 */
import { createSignal } from "solid-js";

export interface ProblemCount {
  errors: number;
  warnings: number;
}

const [counts, setCounts] = createSignal<ReadonlyMap<string, ProblemCount>>(new Map());

export function setProblemCount(tabId: string, c: ProblemCount): void {
  const prev = counts().get(tabId);
  if (prev && prev.errors === c.errors && prev.warnings === c.warnings) return;
  const next = new Map(counts());
  if (c.errors === 0 && c.warnings === 0) next.delete(tabId);
  else next.set(tabId, c);
  setCounts(next);
}

export function problemCount(tabId: string | null | undefined): ProblemCount | null {
  return tabId ? (counts().get(tabId) ?? null) : null;
}

export function dropProblemCount(tabId: string): void {
  if (!counts().has(tabId)) return;
  const next = new Map(counts());
  next.delete(tabId);
  setCounts(next);
}
