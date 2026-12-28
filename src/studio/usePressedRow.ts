import { useLayoutEffect, useRef, type PointerEvent as ReactPointer } from "react";

// A second reader can prepend records between pointerdown and pointerup.
// Preserve the physical row under a still finger without capturing the
// pointer, queuing stale data, swallowing drags or delaying other readers.
export function usePressedRow() {
  const press = useRef<{ row: HTMLElement; top: number; stop: () => void } | null>(null);
  useLayoutEffect(() => () => press.current?.stop(), []);
  useLayoutEffect(() => {
    const active = press.current;
    if (!active || !active.row.isConnected) return;
    const viewport = active.row.closest<HTMLElement>("#main-content");
    const delta = active.row.getBoundingClientRect().top - active.top;
    if (viewport && Math.abs(delta) >= 1) viewport.scrollBy({ top: delta, behavior: "instant" });
  });
  return ({
    isPrimary,
    button,
    clientX,
    clientY,
    pointerId,
    currentTarget: row,
  }: ReactPointer<HTMLButtonElement>) => {
    if (!isPrimary || button !== 0) return;
    press.current?.stop();
    const listeners = new AbortController();
    const stop = () => {
      listeners.abort();
      press.current = null;
    };
    press.current = { row, top: row.getBoundingClientRect().top, stop };
    const options = { capture: true, passive: true, signal: listeners.signal };
    window.addEventListener(
      "pointermove",
      (e) => {
        if (e.pointerId === pointerId && Math.hypot(e.clientX - clientX, e.clientY - clientY) > 5) stop();
      },
      options,
    );
    window.addEventListener("pointerup", stop, options);
    window.addEventListener("pointercancel", stop, options);
    window.addEventListener("blur", stop, { signal: listeners.signal });
  };
}
