/**
 * Typed bridge to the Rust backend. Every backend command goes through here.
 * Outside Tauri (plain `vite` in a browser, tests) calls fall back to
 * defaults so the UI can still be developed and previewed.
 */
import type { Snapshot } from "../settings/types";

export interface IpcError {
  code: "io" | "internal";
  message: string;
}

export interface AppInfo {
  version: string;
  platform: "macos" | "linux" | "windows" | string;
}

export const inTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(cmd, args);
}

export function isIpcError(e: unknown): e is IpcError {
  return typeof e === "object" && e !== null && "code" in e && "message" in e;
}

export function errorMessage(e: unknown): string {
  if (isIpcError(e)) return e.message;
  if (e instanceof Error) return e.message;
  return String(e);
}

export const ipc = {
  appInfo: (): Promise<AppInfo> =>
    inTauri ? call("app_info") : Promise.resolve({ version: "dev", platform: "web" }),

  appReady: (): Promise<void> => (inTauri ? call("app_ready") : Promise.resolve()),

  log: (level: "error" | "warn" | "info" | "debug", message: string): Promise<void> =>
    inTauri ? call("log_frontend", { level, message }) : Promise.resolve(),

  settingsGet: (): Promise<Snapshot | null> =>
    inTauri ? call<Snapshot>("settings_get") : Promise.resolve(null),

  settingsOpen: (): Promise<string> =>
    inTauri ? call<string>("settings_open") : Promise.reject(new Error("Not running in tergen")),
};

/** Subscribe to a backend event. Returns an unsubscribe function. */
export async function listen<T>(event: string, fn: (payload: T) => void): Promise<() => void> {
  if (!inTauri) return () => {};
  const { listen } = await import("@tauri-apps/api/event");
  return listen<T>(event, (e) => fn(e.payload));
}

export const EVENTS = {
  settingsChanged: "settings://changed",
} as const;
