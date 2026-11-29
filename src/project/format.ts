/** Shared bits for showing recent projects (welcome screen, project switcher). */
import { createResource } from "solid-js";
import { inTauri } from "../ipc";

async function homeDir(): Promise<string> {
  if (!inTauri) return "";
  const { homeDir } = await import("@tauri-apps/api/path");
  return homeDir().catch(() => "");
}

/** `/Users/me/code/x` → `~/code/x`. Call inside a component. */
export function createTilde(): (path: string) => string {
  const [home] = createResource(homeDir);
  return (p) => {
    const h = home()?.replace(/[\\/]$/, "");
    return h && p.startsWith(h) ? `~${p.slice(h.length)}` : p;
  };
}

export function relativeTime(ms: number): string {
  const day = 86_400_000;
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  if (ms >= start.getTime()) return "today";
  if (ms >= start.getTime() - day) return "yesterday";
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** "5m ago", "2h ago", then like `relativeTime` (design: project switcher). */
export function shortAgo(ms: number, now = Date.now()): string {
  const min = Math.floor((now - ms) / 60_000);
  if (min < 1) return "now";
  if (min < 60) return `${min}m ago`;
  const start = new Date(now);
  start.setHours(0, 0, 0, 0);
  if (ms >= start.getTime()) return `${Math.floor(min / 60)}h ago`;
  return relativeTime(ms);
}

/** Tile colour for a project: stable per name. */
const TONES = ["amber", "blue", "green", "violet", "rose", "teal"] as const;
export function tone(name: string): string {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) | 0;
  return TONES[Math.abs(h) % TONES.length] ?? "amber";
}
