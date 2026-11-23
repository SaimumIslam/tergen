/** Settings screen open state (plan.md Phase 10). */
import { createSignal } from "solid-js";

export type SettingsSection =
  | "appearance"
  | "editor"
  | "terminal"
  | "agents"
  | "profiles"
  | "layout"
  | "files"
  | "git"
  | "updates";

const [open, setOpen] = createSignal<SettingsSection | null>(null);

export const settingsScreen = open;

export function showSettings(section: SettingsSection = "appearance"): void {
  setOpen(section);
}

export function hideSettings(): void {
  setOpen(null);
}
