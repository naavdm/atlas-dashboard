import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { LiveCanvas, type LiveControls } from "./LiveHome";
import { renderPreview } from "./home-preview";

// Mirror the actual screen's inert widgets. No second application, timers,
// media players or provider requests are started inside the smaller editor.
export function MiniHome({ controls, focusWidget }: { controls: LiveControls; focusWidget?: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [doc, ready] = useState<Document>();
  const [failed, fail] = useState(false);
  const [size, set] = useState({ width: 1, height: 1, scale: 1 });
  const main = box.current?.closest<HTMLElement>("#main-content");
  const source = main?.querySelector(".home-grid");
  const target = doc?.querySelector(".atlas-home");
  useLayoutEffect(() => {
    const host = box.current!;
    const parent = host.closest<HTMLElement>("#main-content")!;
    const observer = new ResizeObserver(() => {
      if (!host.clientWidth) return;
      const width = parent.clientWidth,
        height = parent.clientHeight;
      // Preserve breakpoints. Tall phone layouts scroll inside the preview.
      const scale = Math.min(
        1,
        host.clientWidth / width,
        Math.max(width < 700 ? 0.86 : 0.5, host.clientHeight / height),
      );
      set({ width, height, scale });
    });
    observer.observe(parent);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);
  // Cards from the library can be below the fold. Wait for the iframe and
  // its editor layer before moving keyboard focus to the selected card.
  useLayoutEffect(() => {
    if (!doc || !focusWidget) return;
    const frame = requestAnimationFrame(() => {
      doc.querySelector<HTMLButtonElement>('[data-live-id="' + focusWidget + '"]')?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [doc, focusWidget]);
  async function load(frame: HTMLIFrameElement) {
    const owner = frame.closest<HTMLElement>(".atlas-home-shell");
    const page = frame.contentDocument;
    if (!owner || !page) return fail(true);
    try {
      await renderPreview(page, owner, null, false);
      if (frame.isConnected && frame.contentDocument === page) ready(page);
    } catch {
      fail(true);
    }
  }
  const { width, height, scale } = size;
  return (
    <div ref={box} className="mini-home">
      {failed ? (
        <p role="alert">Preview unavailable. Choose Edit on Home to continue.</p>
      ) : (
        <div
          style={{
            width: width * scale,
            height: Math.min(height * scale, box.current?.clientHeight || height),
            visibility: doc ? "visible" : "hidden",
          }}
        >
          <iframe
            title="Edit Home in miniature"
            sandbox="allow-same-origin"
            srcDoc="<!doctype html><html><head></head><body></body></html>"
            onLoad={(e) => void load(e.currentTarget)}
            style={{
              width,
              height: Math.min(height, (box.current?.clientHeight || height) / scale),
              transform: "scale(" + scale + ")",
            }}
          />
        </div>
      )}
      {!doc && !failed && <p role="status">Preparing Home…</p>}
      {target &&
        source &&
        doc &&
        createPortal(<LiveCanvas {...controls} previewDocument={doc} compact sourceGrid={source} />, target)}
    </div>
  );
}
