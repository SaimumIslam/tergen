/** Running language servers, for the status bar (editor-plan.md feature 9). */
import { createEffect, createRoot, createSignal, on } from "solid-js";
import type { LspServerInfo } from "../ipc/assists";
import { settings } from "../settings/store";

const [servers, setServers] = createSignal<LspServerInfo[]>([]);

export { servers as lspServers };

export async function refreshLspStatus(): Promise<void> {
  const { assistsIpc } = await import("../ipc/assists");
  setServers(await assistsIpc.lspStatus().catch(() => []));
}

const stoppedListeners = new Set<() => void>();

/** Called after servers are stopped, so the client forgets what it opened. */
export function onLspStopped(fn: () => void): () => void {
  stoppedListeners.add(fn);
  return () => stoppedListeners.delete(fn);
}

export async function stopLspServer(group?: string): Promise<void> {
  const { assistsIpc } = await import("../ipc/assists");
  await assistsIpc.lspStop(group).catch(() => {});
  for (const fn of stoppedListeners) fn();
  await refreshLspStatus();
}

// Turning language servers off stops the running ones.
createRoot(() =>
  createEffect(
    on(
      () => settings()["lsp.enabled"],
      (on) => {
        if (!on && servers().length) void stopLspServer();
      },
      { defer: true },
    ),
  ),
);
