/** Vertical drag handle that sets a ratio of its parent's width. */
export function Splitter(props: {
  ratio: number;
  onChange: (ratio: number) => void;
  min?: number;
  max?: number;
}) {
  const min = () => props.min ?? 0.15;
  const max = () => props.max ?? 0.85;
  const clamp = (r: number) => Math.min(max(), Math.max(min(), r));

  const onPointerDown = (e: PointerEvent) => {
    const handle = e.currentTarget as HTMLElement;
    const parent = handle.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    handle.setPointerCapture(e.pointerId);
    document.body.classList.add("resizing");
    const move = (ev: PointerEvent) => props.onChange(clamp((ev.clientX - rect.left) / rect.width));
    const up = () => {
      handle.removeEventListener("pointermove", move);
      document.body.classList.remove("resizing");
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up, { once: true });
    handle.addEventListener("pointercancel", up, { once: true });
  };

  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    if (e.key === "ArrowLeft") props.onChange(clamp(props.ratio - step));
    else if (e.key === "ArrowRight") props.onChange(clamp(props.ratio + step));
    else return;
    e.preventDefault();
  };

  return (
    // biome-ignore lint/a11y/useSemanticElements: a focusable separator is the ARIA pattern for resizers
    <div
      class="splitter"
      role="separator"
      aria-orientation="vertical"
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
