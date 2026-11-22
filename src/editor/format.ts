import type { Platform } from "../commands/keys";

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 10 ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

export function revealLabel(platform: Platform): string {
  if (platform === "mac") return "Reveal in Finder";
  if (platform === "windows") return "Reveal in File Explorer";
  return "Open Containing Folder";
}
