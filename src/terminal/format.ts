/** "3m 12s", "1h 48m", "8s". */
export function formatDuration(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

/** "14:06" in the user's locale. */
export function formatClock(at: number): string {
  return new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** Next default name for a profile: "Shell", "Shell 2", "Shell 3"... */
export function nextDefaultName(profile: string, taken: readonly string[]): string {
  if (!taken.includes(profile)) return profile;
  for (let n = 2; ; n++) {
    const name = `${profile} ${n}`;
    if (!taken.includes(name)) return name;
  }
}

/** Exit description: "exited with code 1", "killed by SIGKILL". */
export function describeExit(code: number | null, signal: string | null): string {
  if (signal) return `was stopped by ${signal}`;
  if (code === null) return "exited";
  return `exited with code ${code}`;
}
