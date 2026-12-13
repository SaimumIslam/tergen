/**
 * Runs async loads where only the newest one counts. A result that arrives
 * after a newer load started (or after `cancel`) is disposed, not returned,
 * so a slow old read can't replace a newer one.
 */
export interface LatestLoad<T> {
  /** The job's result, or null if it was superseded (its errors are dropped too). */
  run(job: () => Promise<T>): Promise<T | null>;
  /** Drop whatever is in flight. */
  cancel(): void;
}

export function latestLoad<T>(dispose: (value: T) => void): LatestLoad<T> {
  let seq = 0;
  return {
    async run(job) {
      const id = ++seq;
      try {
        const value = await job();
        if (id === seq) return value;
        dispose(value);
      } catch (e) {
        if (id === seq) throw e;
      }
      return null;
    },
    cancel() {
      seq++;
    },
  };
}
