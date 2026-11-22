/**
 * Promise-based modal: `await ask({...})` resolves to the chosen button's
 * value, or `cancelValue` on Escape / click outside.
 */
import { createSignal, For, onMount, Show } from "solid-js";

export interface AskButton<T> {
  label: string;
  value: T;
  tone?: "primary" | "danger";
  /** Focused when the dialog opens. */
  default?: boolean;
}

interface Request {
  title: string;
  body?: string;
  buttons: AskButton<unknown>[];
  cancelValue: unknown;
  resolve: (v: unknown) => void;
}

const [current, setCurrent] = createSignal<Request | null>(null);

export function ask<T>(opts: {
  title: string;
  body?: string;
  buttons: AskButton<T>[];
  cancelValue: T;
}): Promise<T> {
  // Only one at a time: a new question cancels the previous one.
  current()?.resolve(current()?.cancelValue);
  return new Promise<T>((resolve) => {
    setCurrent({
      ...opts,
      buttons: opts.buttons as AskButton<unknown>[],
      resolve: (v) => resolve(v as T),
    });
  });
}

export function AskDialog() {
  return (
    <Show when={current()}>
      {(req) => {
        const previous = document.activeElement as HTMLElement | null;
        const finish = (value: unknown) => {
          setCurrent(null);
          req().resolve(value);
          previous?.focus?.();
        };
        let dialog!: HTMLDivElement;
        onMount(() =>
          (
            dialog.querySelector<HTMLElement>("[data-default]") ?? dialog.querySelector("button")
          )?.focus(),
        );
        return (
          <div
            class="overlay center"
            role="presentation"
            onPointerDown={(e) => e.target === e.currentTarget && finish(req().cancelValue)}
          >
            <div
              ref={dialog}
              class="dialog"
              role="alertdialog"
              aria-labelledby="ask-title"
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  e.preventDefault();
                  finish(req().cancelValue);
                }
              }}
            >
              <h3 id="ask-title">{req().title}</h3>
              <Show when={req().body}>
                <p>{req().body}</p>
              </Show>
              <div class="dialog-actions">
                <For each={req().buttons}>
                  {(b) => (
                    <button
                      type="button"
                      class={`btn ${b.tone ?? ""}`}
                      data-default={b.default ? "" : undefined}
                      onClick={() => finish(b.value)}
                    >
                      {b.label}
                    </button>
                  )}
                </For>
              </div>
            </div>
          </div>
        );
      }}
    </Show>
  );
}
