/**
 * Docker CLI dates ("2023-04-01 10:00:00.123456 +0000 UTC") as
 * "3 years ago", like the Docker extension.
 */
export function dockerAgo(created: string, now = Date.now()): string {
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})(?:\.\d+)? ([+-]\d{2})(\d{2})/.exec(created);
  if (!m) return created;
  const t = Date.parse(`${m[1]}T${m[2]}${m[3]}:${m[4]}`);
  if (Number.isNaN(t)) return created;
  const s = Math.max(0, Math.round((now - t) / 1000));
  const units: [number, string][] = [
    [31_536_000, "year"],
    [2_592_000, "month"],
    [604_800, "week"],
    [86_400, "day"],
    [3600, "hour"],
    [60, "minute"],
  ];
  for (const [secs, name] of units) {
    const n = Math.floor(s / secs);
    if (n >= 1) return `${n} ${name}${n === 1 ? "" : "s"} ago`;
  }
  return "just now";
}
