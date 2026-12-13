/**
 * The two APIs pdf.js' legacy build still takes for granted that WebKit only
 * got in Safari 17.4. Imported before pdf.js, in the page and in its worker.
 */
if (!("withResolvers" in Promise)) {
  Object.defineProperty(Promise, "withResolvers", {
    configurable: true,
    writable: true,
    value: function withResolvers<T>(this: PromiseConstructor) {
      let resolve!: (value: T | PromiseLike<T>) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new this<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    },
  });
}

if (typeof AbortSignal !== "undefined" && !("any" in AbortSignal)) {
  Object.defineProperty(AbortSignal, "any", {
    configurable: true,
    writable: true,
    value: (signals: Iterable<AbortSignal>): AbortSignal => {
      const all = new AbortController();
      for (const s of signals) {
        if (s.aborted) {
          all.abort(s.reason);
          break;
        }
        s.addEventListener("abort", () => all.abort(s.reason), { once: true, signal: all.signal });
      }
      return all.signal;
    },
  });
}

export {};
