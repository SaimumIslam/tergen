/**
 * User keybindings (features.md §11.3): `keybindings.json` next to
 * settings.json, merged over the defaults and reloaded live.
 */
import { createSignal } from "solid-js";
import { EVENTS, ipc, type KeybindingsSnapshot, listen } from "../ipc";

const [userKeys, setUserKeys] = createSignal<KeybindingsSnapshot | null>(null);

export { userKeys };

export async function initKeybindings(): Promise<void> {
  setUserKeys(await ipc.keybindingsGet().catch(() => null));
  await listen<KeybindingsSnapshot>(EVENTS.keybindingsChanged, setUserKeys);
}
