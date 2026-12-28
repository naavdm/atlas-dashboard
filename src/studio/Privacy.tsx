import { useEffect, useLayoutEffect, useRef } from "react";
import { EyeOff, Eye } from "lucide-react";
import type { Preferences } from "./state";

export function useAutoCover(prefs: Preferences, masked: boolean, mask: (v: boolean) => void) {
  useEffect(() => {
    if (masked || (!prefs.maskIdle && !prefs.maskHidden)) return;
    let timer: number | undefined,
      last = Date.now();
    const check = () => {
      const remaining = last + prefs.maskIdle * 60000 - Date.now();
      if (remaining <= 0) mask(true);
      else timer = window.setTimeout(check, remaining);
    };
    const start = () => {
      last = Date.now();
    };
    const visible = () => {
      if (
        (document.hidden && prefs.maskHidden) ||
        (prefs.maskIdle && Date.now() - last >= prefs.maskIdle * 60000)
      )
        mask(true);
    };
    if (prefs.maskIdle) check();
    visible();
    document.addEventListener("visibilitychange", visible);
    const actions = prefs.maskIdle ? ["keydown", "pointerdown", "wheel", "pointermove", "input"] : [];
    for (const key of actions) window.addEventListener(key, start, { passive: true });
    return () => {
      if (timer !== undefined) clearTimeout(timer);
      for (const key of actions) window.removeEventListener(key, start);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [prefs.maskIdle, prefs.maskHidden, masked, mask]);
}
// The opaque top layer protects even an already-open editor. Closing a screen cover
// should never discard a partially completed form or the draft of a layout.
export function ScreenCover({ reveal }: { reveal: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const d = ref.current!;
    const origin = document.activeElement;
    // Keep editors mounted behind the opaque cover. A late dialog (for
    // example, a save result) can enter the browser top layer while covered.
    // Reassert the cover before the next paint without closing that editor.
    document.documentElement.dataset.atlasCovered = "true";
    const above = () => {
      if (d.open) d.close();
      d.showModal();
      // WebKit can put focus on the dialog itself after a late top-layer change.
      d.querySelector("button")?.focus({ preventScroll: true });
    };
    above();
    const observer = new MutationObserver((changes) => {
      if (changes.some(({ target }) => target !== d && target instanceof HTMLDialogElement && target.open))
        above();
    });
    observer.observe(document.body, { attributes: true, attributeFilter: ["open"], subtree: true });
    return () => {
      observer.disconnect();
      delete document.documentElement.dataset.atlasCovered;
      d.close();
      if (origin instanceof HTMLElement && origin.isConnected) origin.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className="st-private"
      aria-labelledby="privacy-title"
      onCancel={(e) => e.preventDefault()}
    >
      <EyeOff size={32} />
      <h1 id="privacy-title">Privacy mode</h1>
      <button className="st-btn primary" onClick={reveal}>
        <Eye size={16} />
        Reveal workspace
      </button>
    </dialog>
  );
}
