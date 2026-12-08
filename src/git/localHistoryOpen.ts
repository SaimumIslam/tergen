/**
 * Which file the Local History dialog (feature 11) shows. Kept apart from
 * the dialog so opening it doesn't pull the dialog into the startup chunk.
 */
import { createSignal } from "solid-js";

const [localHistoryPath, setLocalHistoryPath] = createSignal<string | null>(null);

export { localHistoryPath };

export function openLocalHistory(path: string): void {
  setLocalHistoryPath(null);
  setLocalHistoryPath(path);
}

export function closeLocalHistory(): void {
  setLocalHistoryPath(null);
}
