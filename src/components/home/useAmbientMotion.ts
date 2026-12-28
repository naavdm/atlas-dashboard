import { useLayoutEffect, useRef, useState } from "react";

// A modal above Home can obscure the whole Twin, including when a task or
// search dialog was opened elsewhere in the dashboard. Watch the open flag
// only. A second observer covers removal without close() while a modal exists.
function useCovered() {
  const [covered, setCovered] = useState(false);
  useLayoutEffect(() => {
    let active: Element | null;
    const updates = new MutationObserver(check);
    const removal = new MutationObserver(check);
    function check() {
      const dialog = document.querySelector("dialog[open]");
      if (active === dialog) return;
      active = dialog;
      removal.disconnect();
      if (dialog?.parentNode) removal.observe(dialog.parentNode, { childList: true });
      setCovered(!!dialog);
    }
    updates.observe(document.body, { attributes: true, attributeFilter: ["open"], subtree: true });
    check();
    return () => {
      updates.disconnect();
      removal.disconnect();
    };
  }, []);
  return covered;
}

// Only the ambient layers sleep. Data refresh, input and reminders stay live.
// One deadline, no polling or state updates while the pointer is moving.
function useIdleRest(enabled: boolean) {
  const [resting, setResting] = useState(false);
  useLayoutEffect(() => {
    if (!enabled) {
      setResting(false);
      return;
    }
    const delay = 60_000;
    let lastInput = performance.now();
    let timer: number | undefined;
    function sleep() {
      const remaining = delay - (performance.now() - lastInput);
      if (remaining > 0) {
        timer = window.setTimeout(sleep, remaining);
      } else {
        timer = undefined;
        setResting(true);
      }
    }
    function wake() {
      lastInput = performance.now();
      if (timer !== undefined) return;
      setResting(false);
      timer = window.setTimeout(sleep, delay);
    }
    wake();
    const events = ["pointermove", "pointerdown", "keydown", "wheel", "focus"];
    for (const event of events) window.addEventListener(event, wake, { passive: true });
    return () => {
      window.clearTimeout(timer);
      for (const event of events) window.removeEventListener(event, wake);
    };
  }, [enabled]);
  return enabled && resting;
}

// Preserve the original Ion keyframes, easing and phase. Avoid redrawing the
// whole translucent scene at monitor refresh rate when the image changes at
// 15 fps. Full motion explicitly opts into the browser's native animation rate.
export function useAmbientMotion(
  enabled: boolean,
  mode: "native" | "synced" | "balanced",
  restWhenIdle: boolean,
) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, see] = useState(false);
  useLayoutEffect(() => {
    // Header and health readings may be visible on a phone while the figure is offscreen.
    const observer = new IntersectionObserver(
      ([entry]) => see(entry.isIntersecting && entry.intersectionRatio >= 0.08),
      { threshold: 0.08 },
    );
    observer.observe(ref.current!);
    return () => observer.disconnect();
  }, []);
  const covered = useCovered();
  const resting = useIdleRest(restWhenIdle && visible && enabled);
  const running = visible && enabled && !resting && !covered;
  const wasRunning = useRef(false);
  useLayoutEffect(() => {
    const stage = ref.current;
    if (!stage?.getAnimations) return;
    // The initial data-motion=false CSS already pauses every layer. Reading
    // animations here would force a full layout before the parent applies
    // its theme, then animate that entire theme change behind the splash.
    // Once JS has played a layer, explicitly pause it on the next stop.
    if (!running && !wasRunning.current) return;
    wasRunning.current = running;
    const layers = stage
      .getAnimations({ subtree: true })
      .filter(
        (a) => "animationName" in a && (a.animationName === "tw-turn" || a.animationName === "tw-rise"),
      );
    if (!layers.length) return;
    if (running && mode === "native") {
      for (const a of layers) if (a.playState === "paused") a.play();
      return;
    }
    const phase = layers.map((a) => (typeof a.currentTime === "number" ? a.currentTime : 0));
    for (const a of layers) a.pause();
    if (!running) return;
    const origin = performance.now();
    let pending: number | undefined, timer: number | undefined;
    let active: HTMLVideoElement | undefined;
    let disposed = false;
    const step = (at: number) => {
      const elapsed = Math.max(0, at - origin);
      for (let i = 0; i < layers.length; i++) layers[i].currentTime = phase[i] + elapsed;
    };
    const stop = () => {
      if (active && pending !== undefined) active.cancelVideoFrameCallback(pending);
      if (timer !== undefined) window.clearTimeout(timer);
      pending = timer = active = undefined;
    };
    const frame = (at: number) => {
      if (disposed || !active) return;
      step(at);
      pending = active.requestVideoFrameCallback(frame);
      // A stalled, replaced or blocked video must not freeze the background.
      window.clearTimeout(timer);
      timer = window.setTimeout(update, 450);
    };
    const update = () => {
      if (disposed) return;
      stop();
      step(performance.now());
      const video = mode === "synced" ? stage.querySelector("video") : null;
      if (
        video &&
        !video.paused &&
        video.readyState >= 2 &&
        typeof video.requestVideoFrameCallback === "function"
      ) {
        active = video;
        pending = video.requestVideoFrameCallback(frame);
        timer = window.setTimeout(fallback, 450);
      } else {
        timer = window.setTimeout(update, mode === "balanced" ? 100 : 1000 / 15);
      }
    };
    const fallback = () => {
      if (disposed) return;
      stop();
      step(performance.now());
      timer = window.setTimeout(fallback, 100);
    };
    stage.addEventListener("playing", update, true);
    update();
    return () => {
      disposed = true;
      stage.removeEventListener("playing", update, true);
      stop();
    };
  }, [mode, running]);
  return { stage: ref, running };
}
