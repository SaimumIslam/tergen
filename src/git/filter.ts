/**
 * Changes-list filter (features.md §8.2): all changes, or only what changed
 * since a session's baseline ("head" = since the last commit). No imports,
 * so both the git store and the baselines module can use it.
 */
import { createSignal } from "solid-js";
import type { BaselineChanges } from "../ipc";

export type ChangesFilter = "all" | string;

const [changesFilter, setChangesFilter] = createSignal<ChangesFilter>("all");
/** Changes since the filter's baseline; null while loading or for "all". */
const [sinceChanges, setSinceChanges] = createSignal<BaselineChanges | null>(null);

export { changesFilter, setChangesFilter, setSinceChanges, sinceChanges };

/** Baseline key of the filter, or null for all changes. */
export const baselineKey = (): string | null => {
  const f = changesFilter();
  return f === "all" ? null : f;
};
