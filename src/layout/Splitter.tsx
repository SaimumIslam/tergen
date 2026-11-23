/**
 * Drag handle between two panes. `ratio` is the share of the parent taken by
 * the pane on `side`: "start" (left/top) or "end" (right/bottom).
 */
export function Splitter(props: {
  ratio: number;
  onChange: (ratio: number) => void;
  /** "vertical" = a vertical bar resizing widths; "horizontal" resizes heights. */
  orientation?: "vertical" | "horizontal";
  side?: "start" | "end";
  min?: number;
  max?: number;
}) {
  const min = () => props.min ?? 0.15;
  const max = () => props.max ?? 0.85;
  const clamp = (r: number) => Math.min(max(), Math.max(min(), r));
  const vertical = () => (props.orientation ?? "vertical") === "vertical";
  const fromEnd = () => props.side === "end";

  const onPointerDown = (e: PointerEvent) => {
    const handle = e.currentTarget as HTMLElement;
    const parent = handle.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    handle.setPointerCapture(e.pointerId);
    const cls = vertical() ? "resizing" : "resizing-rows";
    document.body.classList.add(cls);
    const move = (ev: PointerEvent) => {
      const r = vertical()
        ? (ev.clientX - rect.left) / rect.width
        : (ev.clientY - rect.top) / rect.height;
      props.onChange(clamp(fromEnd() ? 1 - r : r));
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      document.body.classList.remove(cls);
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up, { once: true });
    handle.addEventListener("pointercancel", up, { once: true });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    const [less, more] = vertical() ? ["ArrowLeft", "ArrowRight"] : ["ArrowUp", "ArrowDown"];
    let delta = 0;
    if (e.key === less) delta = -step;
    else if (e.key === more) delta = step;
    else return;
    e.preventDefault();
    props.onChange(clamp(props.ratio + (fromEnd() ? -delta : delta)));
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable separator is the ARIA pattern for resizers
    <div
      class="splitter"
      classList={{ horizontal: !vertical() }}
      role="separator"
      aria-orientation={vertical() ? "vertical" : "horizontal"}
      aria-valuenow={Math.round(props.ratio * 100)}
      aria-valuemin={Math.round(min() * 100)}
      aria-valuemax={Math.round(max() * 100)}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDblClick={() => props.onChange(0.5)}
    />
  );
}
