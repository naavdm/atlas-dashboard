import { createPortal } from "react-dom";
import { LiveToolbar, LiveCanvas, LiveDialog, type LiveControls } from "./LiveHome";
import { type Layout, type Profile, type Preferences } from "./home-layout";
import { deviceDraft, deviceLayout, previewProfile } from "./device-drafts";
import { profileNames } from "./home-screens";
import { sameLayout } from "./home-templates";
import { type Draft, startDraft } from "./live-layout";
import * as React from "react";
import {
  ArrowLeft,
  Smartphone,
  Tablet,
  Monitor,
  Tv,
  RotateCw,
  Maximize2,
  Scan,
  ChevronDown,
  LayoutDashboard,
} from "lucide-react";
import { deviceSizes, fitViewport, renderPreview, viewport, type Device } from "./home-preview";
import "./home-preview.css";

const devices = [
  ["phone", "Phone", Smartphone],
  ["tablet", "Tablet", Tablet],
  ["monitor", "Monitor", Monitor],
  ["tv", "TV", Tv],
] as const;
type PreviewProps = {
  back: () => void;
  profile: string;
  prefs: Preferences;
  active: Profile | null;
  outer: Draft;
  display: (layout: Layout) => void;
  status: string;
  save: (id: Profile, draft: Draft) => boolean;
};
type Entry = { draft: Draft; saved?: boolean };
export function HomePreview({
  back,
  profile,
  prefs,
  active,
  outer,
  display,
  save,
  status: syncStatus,
}: PreviewProps) {
  const [editing, setEditing] = React.useState(false);
  const [entries, setEntries] = React.useState<Partial<Record<Profile, Entry>>>({});
  const [panel, open] = React.useState<LiveControls["panel"]>(null);
  const confirm = React.useRef<HTMLDialogElement>(null);
  const pending = Object.entries(entries)
    .filter(([id, { draft }]) => !sameLayout(draft.layout, id === active ? outer.layout : draft.initial))
    .map(([id]) => id as Profile);
  const leave = React.useCallback(() => {
    if (pending.length) confirm.current?.showModal();
    else back();
  }, [pending.length, back]);
  React.useEffect(() => {
    if (!pending.length) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [pending.length]);
  const dialog = React.useRef<HTMLDialogElement>(null);
  const stage = React.useRef<HTMLDivElement>(null);
  const icons = React.useRef<HTMLDivElement>(null);
  const frame = React.useRef<HTMLIFrameElement>(null);
  const [device, setDevice] = React.useState<Device>("phone");
  const [choices, setChoices] = React.useState<Record<Device, number>>({
    phone: 0,
    tablet: 0,
    monitor: 0,
    tv: 0,
  });
  const [rotation, setRotation] = React.useState<Partial<Record<Device, boolean>>>({});
  const [actual, setActual] = React.useState(false);
  const [area, setArea] = React.useState({ width: 0, height: 0 });
  const [status, setStatus] = React.useState<"loading" | "ready" | "failed">("loading");
  const [attempt, retry] = React.useState(0);
  const index = choices[device],
    rotated = !!rotation[device];
  const target = previewProfile(device, rotated);
  const entry = entries[target];
  const previewDocument = status === "ready" ? frame.current?.contentDocument : null;
  const canvas = previewDocument?.querySelector<HTMLElement>(".atlas-home");
  const sourceGrid = dialog.current?.closest(".atlas-home")?.querySelector(".home-grid");
  const stale = entry && !sameLayout(entry.draft.initial, deviceLayout(prefs, target));
  function select(id: Profile, next: Entry) {
    setEntries({ ...entries, [id]: next });
    display(next.draft.layout);
  }
  function start(id: Profile) {
    const draft = id === active ? outer : deviceDraft(prefs, id);
    select(id, entries[id] ?? { draft });
    setEditing(true);
  }
  const controls: LiveControls | null =
    editing && entry && previewDocument
      ? {
          draft: entry.draft,
          profile: profileNames[target].split(" · ")[0],
          previewDocument,
          update: (draft) => select(target, { draft, saved: entry.saved }),
          panel,
          open,
          stale: !!stale,
          saved: entry.saved,
          close: (commit) => {
            if (!commit) {
              select(target, { draft: target === active && !stale ? outer : deviceDraft(prefs, target) });
              return;
            }
            if (save(target, entry.draft)) {
              select(target, { draft: startDraft(entry.draft.layout, entry.draft.id), saved: true });
            }
          },
        }
      : null;
  React.useEffect(() => {
    if (!previewDocument) return;
    const escape = (event: KeyboardEvent) => {
      if (!event.defaultPrevented && event.key === "Escape") {
        event.preventDefault();
        leave();
      }
    };
    previewDocument.addEventListener("keydown", escape);
    return () => previewDocument.removeEventListener("keydown", escape);
  }, [previewDocument, leave]);
  const size = viewport(device, index, rotated);
  const { width, height } = size;
  const mobile = width < 768;
  const fit = fitViewport(area, size);
  const scale = actual ? 1 : fit;
  React.useLayoutEffect(() => {
    const d = dialog.current!,
      el = stage.current!;
    d.showModal();
    const observer = new ResizeObserver(([entry]) =>
      setArea({ width: entry.contentRect.width, height: entry.contentRect.height }),
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      d.close();
    };
  }, []);
  React.useLayoutEffect(() => {
    const el = stage.current!;
    el.scrollTo(0, 0);
    const doc = frame.current?.contentDocument;
    doc?.defaultView?.scrollTo(0, 0);
    doc?.getElementById("main-content")?.scrollTo(0, 0);
  }, [width, height, actual]);
  React.useEffect(() => {
    const doc = frame.current?.contentDocument,
      canvas = stage.current;
    if (!doc || !canvas || !actual || status !== "ready") return;
    let pointer: { x: number; y: number; left: number; top: number; id: number } | null = null;
    doc.documentElement.dataset.pan = "ready";
    function down(e: PointerEvent) {
      if ((e.target as Element)?.closest?.("[data-live-id]")) return;
      if (e.pointerType !== "mouse" || e.button !== 0 || !doc || !canvas) return;
      e.preventDefault();
      pointer = {
        x: e.screenX,
        y: e.screenY,
        left: canvas.scrollLeft,
        top: canvas.scrollTop,
        id: e.pointerId,
      };
      doc.documentElement.setPointerCapture(e.pointerId);
      doc.documentElement.dataset.pan = "active";
    }
    function move(e: PointerEvent) {
      if (!pointer || pointer.id !== e.pointerId || !canvas) return;
      canvas.scrollTo(pointer.left + pointer.x - e.screenX, pointer.top + pointer.y - e.screenY);
    }
    function stop() {
      pointer = null;
      if (doc) doc.documentElement.dataset.pan = "ready";
    }
    doc.addEventListener("pointerdown", down);
    doc.addEventListener("pointermove", move);
    doc.addEventListener("lostpointercapture", stop);
    return () => {
      delete doc.documentElement.dataset.pan;
      doc.removeEventListener("pointerdown", down);
      doc.removeEventListener("pointermove", move);
      doc.removeEventListener("lostpointercapture", stop);
    };
  }, [actual, status]);
  React.useEffect(() => {
    if (status !== "loading") return;
    const timer = setTimeout(() => setStatus("failed"), 10000);
    return () => clearTimeout(timer);
  }, [status, attempt, mobile]);
  function switchTo(next: Device, choice = choices[next], rotate = !!rotation[next]) {
    if (viewport(next, choice, rotate).width < 768 !== mobile) setStatus("loading");
    if (editing) start(previewProfile(next, rotate));
    setDevice(next);
    setChoices({ ...choices, [next]: choice });
    setRotation({ ...rotation, [next]: rotate });
    setActual(false);
  }
  async function load(el: HTMLIFrameElement) {
    const doc = el.contentDocument;
    if (!doc || !dialog.current || !icons.current || el !== frame.current) return;
    const shell = dialog.current.closest<HTMLElement>(".atlas-home-shell");
    if (!shell) {
      setStatus("failed");
      return;
    }
    try {
      await renderPreview(doc, shell, icons.current, mobile);
      if (el === frame.current) setStatus("ready");
    } catch {
      if (el === frame.current) setStatus("failed");
    }
  }
  return (
    <dialog
      ref={dialog}
      className="hp-preview"
      aria-labelledby="hp-heading"
      onCancel={(e) => {
        if (e.target !== dialog.current) return;
        e.preventDefault();
        leave();
      }}
    >
      <div className="hp-shell" data-edit={editing}>
        <header>
          <button
            type="button"
            className="hp-back"
            aria-label="Back to editing"
            title="Back to editing"
            onClick={leave}
          >
            <ArrowLeft />
          </button>
          <div className="hp-heading">
            <h2 id="hp-heading">{editing ? "Device layouts" : "Device preview"}</h2>
            <small>{editing ? "Select or drag a widget" : profile + " draft"}</small>
          </div>
          <div className="hp-devices" role="group" aria-label="Preview device">
            {devices.map(([key, label, Icon]) => (
              <button
                type="button"
                key={key}
                aria-pressed={device === key}
                data-pending={pending.some((id) => id.startsWith(key))}
                aria-label={label}
                title={label}
                onClick={() => switchTo(key)}
              >
                <Icon />
                <span>{label}</span>
              </button>
            ))}
          </div>
          <div className="hp-tools">
            <label>
              <select
                aria-label="Viewport size"
                value={index}
                onChange={(e) => switchTo(device, Number(e.target.value))}
              >
                {deviceSizes[device].map(([w, h], i) => (
                  <option key={i} value={i}>
                    {rotated ? h : w} × {rotated ? w : h}
                  </option>
                ))}
              </select>
              <ChevronDown />
            </label>
            {(device === "phone" || device === "tablet") && (
              <button
                type="button"
                aria-label="Rotate screen"
                title="Rotate screen"
                aria-pressed={rotated}
                onClick={() => switchTo(device, index, !rotated)}
              >
                <RotateCw />
              </button>
            )}
            <button
              type="button"
              className="hp-zoom"
              title={actual ? "Fit to window" : "Actual size"}
              aria-label={actual ? "Fit to window" : "Actual size"}
              disabled={fit === 1}
              onClick={() => setActual(!actual)}
            >
              {actual ? <Maximize2 /> : <Scan />}
              {actual ? "Fit" : "100%"}
            </button>
          </div>
        </header>
        {editing && <div className="hp-editor">{controls && <LiveToolbar {...controls} />}</div>}
        <div className="hp-stage" ref={stage} aria-busy={status === "loading"}>
          <div
            className="hp-view"
            style={{
              width: width * scale,
              height: height * scale,
              visibility: status === "ready" ? "visible" : "hidden",
            }}
          >
            <iframe
              key={String(mobile) + attempt}
              ref={frame}
              title="Home draft preview"
              sandbox="allow-same-origin"
              srcDoc="<!doctype html><html><head></head><body></body></html>"
              style={{ width, height, transform: "scale(" + scale + ")" }}
              onLoad={(e) => void load(e.currentTarget)}
            />
          </div>
          {status === "loading" && <p role="status">Preparing preview…</p>}
          {status === "failed" && (
            <p role="alert">
              Preview couldn’t load. Your draft is still open.{" "}
              <button
                onClick={() => {
                  setStatus("loading");
                  retry((v) => v + 1);
                }}
              >
                Retry
              </button>
            </p>
          )}
        </div>
        <footer>
          {editing ? (
            <>
              <span role="status">
                {entry?.saved && syncStatus !== "Synced"
                  ? syncStatus
                  : prefs.screens?.mode === "auto"
                    ? "Auto switching on"
                    : prefs.screens?.mode === "pin"
                      ? "Pinned to " + profileNames[prefs.screens.pin]
                      : "Auto off · Enable in Screen layouts"}
              </span>
              <strong aria-live="polite">
                {profileNames[target]}
                {pending.includes(target) ? " · Unsaved" : entry?.saved ? " · Saved" : ""}
              </strong>
              <button type="button" onClick={leave}>
                Done{pending.length ? " (" + pending.length + ")" : ""}
              </button>
            </>
          ) : (
            <>
              <span>{actual ? "Read-only · Drag to pan" : "Read-only · Scroll to explore"}</span>
              <strong aria-live="polite">
                {width} × {height} · {Math.round(scale * 100)}%
              </strong>
              <div className="hp-exit">
                <button type="button" onClick={leave}>
                  Continue editing
                </button>
                <button type="button" disabled={status !== "ready"} onClick={() => start(target)}>
                  Edit layout
                </button>
              </div>
            </>
          )}
        </footer>
      </div>
      {controls &&
        canvas &&
        sourceGrid &&
        createPortal(<LiveCanvas {...controls} sourceGrid={sourceGrid} />, canvas)}
      {controls && panel && <LiveDialog {...controls} />}
      <dialog className="hp-confirm" ref={confirm} aria-labelledby="hp-question" aria-describedby="hp-loss">
        <h3 id="hp-question">Discard unsaved device changes?</h3>
        <p id="hp-loss">You’ll lose edits to these layouts.</p>
        <ul aria-label="Unsaved layouts">
          {pending.map((id) => (
            <li key={id}>{profileNames[id]}</li>
          ))}
        </ul>
        <div className="hp-exit">
          <button type="button" onClick={() => confirm.current?.close()}>
            Keep editing
          </button>
          <button type="button" onClick={back}>
            Discard changes
          </button>
        </div>
      </dialog>
      <div hidden ref={icons}>
        <button className="home-icon-button home-layout-trigger">
          <LayoutDashboard size={16} />
        </button>
      </div>
    </dialog>
  );
}
