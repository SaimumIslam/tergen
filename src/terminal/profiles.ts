/**
 * Session profiles (features.md §3.3). The backend detects agent CLIs on the
 * login PATH; the list is reloaded when settings change.
 */
import { createEffect, createRoot, createSignal, on } from "solid-js";
import { ipc, type ProfileInfo } from "../ipc";
import { settings } from "../settings/store";

const SHELL: ProfileInfo = {
  id: "shell",
  name: "Shell",
  kind: "shell",
  command: "",
  args: [],
  display: "",
  available: true,
  resolved: null,
  install: null,
  headless: false,
  isDefault: true,
};

const [list, setList] = createSignal<ProfileInfo[]>([SHELL]);
let loading: Promise<ProfileInfo[]> | undefined;

export const profiles = list;

export function loadProfiles(): Promise<ProfileInfo[]> {
  loading ??= ipc
    .profilesList()
    .then((l) => {
      const next = l.length ? l : [SHELL];
      setList(next);
      return next;
    })
    .catch(() => list())
    .finally(() => {
      loading = undefined;
    });
  return loading;
}

createRoot(() =>
  createEffect(
    on(
      () => [settings().profiles, settings()["agent.defaultProfile"], settings()["terminal.shell"]],
      () => void loadProfiles(),
      { defer: true },
    ),
  ),
);

export function profileById(id: string): ProfileInfo | undefined {
  return list().find((p) => p.id === id);
}

export function defaultProfile(): ProfileInfo {
  return list().find((p) => p.isDefault) ?? SHELL;
}

/** Shown in the New Session menu: installed agents and every custom profile. */
export function pickableProfiles(): ProfileInfo[] {
  return list().filter((p) => p.available || p.kind === "custom");
}

/** Tab label for a profile: "Claude" rather than "Claude Code". */
export function shortName(p: ProfileInfo | undefined, fallback: string): string {
  if (!p) return fallback;
  return p.kind === "agent" ? p.name.replace(/ (Code|CLI)$/, "") : p.name;
}
