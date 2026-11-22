import { createSignal } from "solid-js";
import { EVENTS, ipc, listen } from "../ipc";
import { DEFAULT_SETTINGS, type Settings, type Snapshot } from "./types";

const [snapshot, setSnapshot] = createSignal<Snapshot>({
  path: "",
  settings: DEFAULT_SETTINGS,
  warnings: [],
  error: null,
});

export { snapshot };

/** Settings in effect (the last valid ones if settings.json has an error). */
export const settings = (): Settings => snapshot().settings;

/** Load once and follow live changes pushed by the backend watcher. */
export async function initSettings(): Promise<void> {
  const first = await ipc.settingsGet();
  if (first) setSnapshot(first);
  await listen<Snapshot>(EVENTS.settingsChanged, setSnapshot);
}
