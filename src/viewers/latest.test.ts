import { describe, expect, it, vi } from "vitest";
import { latestLoad } from "./latest";

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("latestLoad", () => {
  it("ignores and disposes an older load that finishes last", async () => {
    const dispose = vi.fn();
    const loads = latestLoad<string>(dispose);
    const slow = deferred<string>();
    const fast = deferred<string>();
    const first = loads.run(() => slow.promise);
    const second = loads.run(() => fast.promise);
    fast.resolve("new");
    expect(await second).toBe("new");
    slow.resolve("old");
    expect(await first).toBeNull();
    expect(dispose.mock.calls).toEqual([["old"]]);
  });

  it("drops errors of a superseded load, keeps those of the current one", async () => {
    const loads = latestLoad<string>(() => {});
    const old = deferred<string>();
    const first = loads.run(() => old.promise);
    const second = loads.run(() => Promise.reject(new Error("bad file")));
    await expect(second).rejects.toThrow("bad file");
    old.reject(new Error("half-written"));
    expect(await first).toBeNull();
  });

  it("disposes a load that finishes after cancel", async () => {
    const dispose = vi.fn();
    const loads = latestLoad<string>(dispose);
    const job = deferred<string>();
    const run = loads.run(() => job.promise);
    loads.cancel();
    job.resolve("late");
    expect(await run).toBeNull();
    expect(dispose).toHaveBeenCalledWith("late");
  });
});
