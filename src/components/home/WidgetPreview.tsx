import { mirrorDesign } from "../../studio/appearance";
import { memo, useContext, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { IsRestoringProvider, useQueryClient } from "@tanstack/react-query";
import { contentControls } from "@shared/atlas-home-preferences";
import { Studio, useStudio } from "../../studio/state";
import { isGauge, type Layout, type Widget } from "./home-layout";
import { PreviewMode, PreviewNodes, WidgetOptions } from "./widget-options";

// A single read-only render of the real component. Observe already-loaded
// queries without subscribing a second set of fetchers or refresh intervals.
const PreviewContent = memo(function PreviewContent({ id, content }: { id: Widget; content: string }) {
  const studio = useStudio();
  const node = useContext(PreviewNodes)?.[id];
  const client = useQueryClient();
  const [, notify] = useState(0);
  useLayoutEffect(
    () =>
      client.getQueryCache().subscribe((event) => {
        if (event.type === "updated" && (event.action.type === "success" || event.action.type === "error"))
          notify((v) => v + 1);
      }),
    [client],
  );
  return (
    <IsRestoringProvider value>
      <Studio.Provider
        value={{ ...studio, prefs: { ...studio.prefs, refresh: "manual" }, canAnimate: false }}
      >
        <PreviewMode.Provider value>
          <WidgetOptions.Provider value={{ [id]: content.split(" ") }}>{node}</WidgetOptions.Provider>
        </PreviewMode.Provider>
      </Studio.Provider>
    </IsRestoringProvider>
  );
});

// Keep the query observers and card subtree stable for appearance-only edits.
function ReadOnlyWidget({ id, layout, choices }: { id: Widget; layout: Layout; choices: string[] }) {
  const content = choices
    .filter((token, i) => !i || contentControls(id).some((key) => token.startsWith(key + ":")))
    .join(" ");
  const gauge = isGauge(id);
  const height = layout.geometry?.heights[id];
  const fixed = height
    ? { "data-height": "", style: { "--edited-height": height + "px" } as React.CSSProperties }
    : {};
  return (
    <div className="home-personal-lane" inert>
      <div className={gauge ? "home-personal-dials" : "hw-row"} {...fixed}>
        <div
          className="home-personal-cell"
          data-height={height && !gauge ? "" : undefined}
          data-widget={id}
          data-size={layout.sizes[id] ?? "medium"}
          data-personalize={choices.slice(1).join(" ")}
        >
          <PreviewContent id={id} content={content} />
        </div>
      </div>
    </div>
  );
}

// Keep dashboard rules, container queries and SVG IDs isolated from the
// editor's dialog. Only the selected widget is mounted in this document.
export function WidgetPreview(props: { id: Widget; layout: Layout; choices: string[] }) {
  const { masked } = useStudio();
  const box = useRef<HTMLDivElement>(null);
  const [target, set] = useState<HTMLElement>();
  const [failed, fail] = useState(false);
  const [size, measure] = useState({ width: 1, height: 1, scale: 1 });
  useLayoutEffect(() => {
    const host = box.current;
    if (!host || !target) return;
    const original = document.querySelector<HTMLElement>('.home-grid [data-widget="' + props.id + '"]');
    function fit() {
      if (!host || !target) return;
      const width = Math.round(original?.getBoundingClientRect().width || 380);
      const height = Math.ceil(target.getBoundingClientRect().height);
      if (!height || !width) return;
      const scale = Math.min(1, host.clientWidth / width, host.clientHeight / height);
      measure((prev) =>
        prev.width === width && prev.height === height && prev.scale === scale
          ? prev
          : { width, height, scale },
      );
    }
    const observer = new ResizeObserver(fit);
    observer.observe(host);
    observer.observe(target);
    if (original) observer.observe(original);
    fit();
    return () => observer.disconnect();
  }, [target, props.id]);
  function load(frame: HTMLIFrameElement) {
    const doc = frame.contentDocument;
    const shell = frame.closest<HTMLElement>(".atlas-home-shell");
    if (!doc || !shell) return fail(true);
    mirrorDesign(doc, document);
    doc.documentElement.lang = document.documentElement.lang;
    doc.documentElement.dataset.atlasMotion = "off";
    const mount = doc.createElement("div");
    mount.className = shell.className;
    mount.dataset.density = shell.dataset.density;
    mount.dataset.contrast = shell.dataset.contrast;
    mount.dataset.motion = "still";
    doc.body.append(mount);
    const css = doc.createElement("link");
    css.rel = "stylesheet";
    css.href = "/app.css";
    css.onload = () => {
      if (frame.isConnected && frame.contentDocument === doc) set(mount);
    };
    css.onerror = () => fail(true);
    doc.head.append(css);
    const freeze = doc.createElement("style");
    freeze.textContent =
      "html,body{background:transparent!important;overflow:hidden}body>.atlas-home-shell{display:block;height:auto;min-height:0;background:transparent!important}.hw-row[data-height]>.home-personal-cell{height:100%;min-height:0}.home-personal-lane{height:auto;min-height:0}.atlas-home-shell .home-panel{box-shadow:none}*,*::before,*::after{transition:none!important;animation:none!important}";
    doc.head.append(freeze);
  }
  const { width, height, scale } = size;
  return (
    <div className="hw-frame" ref={box}>
      {masked ? (
        <p>Preview hidden</p>
      ) : failed ? (
        <p role="alert">Preview unavailable. Your controls still work.</p>
      ) : (
        <>
          <iframe
            title="Live widget preview"
            tabIndex={-1}
            aria-hidden
            sandbox="allow-same-origin"
            srcDoc="<!doctype html><html><head></head><body></body></html>"
            onLoad={(event) => load(event.currentTarget)}
            style={{
              width: width > 1 ? width : 380,
              height: Math.max(height, 640),
              transform: "scale(" + scale + ")",
              top: "calc(50% - " + (height * scale) / 2 + "px)",
              left: "calc(50% - " + (width * scale) / 2 + "px)",
              visibility: width <= 1 ? "hidden" : "visible",
            }}
          />
          {target && createPortal(<ReadOnlyWidget {...props} />, target)}
        </>
      )}
    </div>
  );
}
