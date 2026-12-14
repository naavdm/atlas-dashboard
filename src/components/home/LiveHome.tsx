import { reflectGrid } from "./home-preview";
import * as React from "react";
import {
  ArrowUp,
  ArrowDown,
  Check,
  EyeOff,
  GripHorizontal,
  MonitorSmartphone,
  Plus,
  Undo2,
  Redo2,
  Settings2,
  Move,
  ChevronDown,
} from "lucide-react";
import {
  isGauge,
  columns,
  locationOf,
  visible,
  moveWidget,
  resizeWidget,
  setWidgetChoices,
  sizes,
  widgets,
  widgetIds,
  type Column,
  type Widget,
} from "./home-layout";
import { sameLayout } from "./home-templates";
import { type Draft, change, hideSelected, step, addOrSelect, place } from "./live-layout";
import { WidgetLibrary } from "./WidgetLibrary";
import { WidgetSettings } from "./WidgetSettings";
import "./live-home.css";

export type LiveControls = {
  draft: Draft;
  update: (next: Draft) => void;
  close: (save: boolean) => void;
  stale: boolean;
  profile: string;
  // A device editor controls the layer in the preview document.
  previewDocument?: Document;
  saved?: boolean;
  panel: "settings" | "library" | "preview" | null;
  open: (view: LiveControls["panel"]) => void;
};
function reveal(id: Widget, doc = document) {
  requestAnimationFrame(() =>
    doc
      .querySelector<HTMLElement>('[data-live-id="' + id + '"]')
      ?.scrollIntoView({ block: "nearest", inline: "nearest" }),
  );
}
export function LiveToolbar({
  draft,
  update,
  close,
  profile,
  open,
  stale,
  previewDocument,
  saved,
}: LiveControls) {
  const { layout, id } = draft;
  const col = locationOf(layout, id),
    lane = visible(layout, col),
    index = lane.indexOf(id);
  const dirty = !sameLayout(draft.initial, layout);
  function show(next: Draft) {
    update(next);
    reveal(next.id, previewDocument);
  }
  const button = (label: string, icon: React.ReactNode, onClick: () => void, disabled = false) => (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
      {icon}
    </button>
  );
  return (
    <div
      className="live-toolbar"
      role="group"
      aria-label={previewDocument ? "Edit device layout" : "Edit Home"}
    >
      <div className="live-actions">
        <div className="live-label" aria-live="polite">
          <small>
            {profile} · {dirty ? "Unsaved" : saved ? "Saved" : "Editing"}
          </small>
          <strong>{widgets[id]}</strong>
        </div>
        {!previewDocument && (
          <button
            type="button"
            className="hp-launch"
            aria-label="Preview devices"
            title="Preview devices"
            onClick={() => open("preview")}
          >
            <MonitorSmartphone />
            <span>Preview</span>
          </button>
        )}
        <div className="live-group">
          {button("Undo change", <Undo2 />, () => show(step(draft, "past")), !draft.past.length)}
          {button("Redo change", <Redo2 />, () => show(step(draft, "future")), !draft.future.length)}
        </div>
        <button
          type="button"
          className="live-add"
          aria-label="Widget library"
          title="Widget library"
          onClick={() => open("library")}
        >
          <Plus />
          <span>Add</span>
        </button>
        <button type="button" onClick={() => close(false)}>
          {previewDocument ? "Reset" : "Cancel"}
        </button>
        <button className="live-save" type="button" onClick={() => close(true)} disabled={!dirty || stale}>
          <Check />
          Save
        </button>
      </div>
      <div className="live-options">
        <div className="live-group" role="group" aria-label="Widget size">
          {sizes.map((s) => (
            <button
              type="button"
              key={s}
              onClick={() => show(change(draft, resizeWidget(layout, id, s)))}
              aria-pressed={(layout.sizes[id] || "medium") === s}
              aria-label={s + " size"}
              title={s + " size"}
            >
              {s[0].toUpperCase()}
            </button>
          ))}
        </div>
        <div className="live-group">
          <label className="live-column">
            <select
              aria-label="Widget column"
              value={col}
              onChange={(e) => show(change(draft, moveWidget(layout, id, e.target.value as Column)))}
            >
              {columns.map((c) => (
                <option key={c} value={c}>
                  {c[0].toUpperCase() + c.slice(1)}
                </option>
              ))}
            </select>
            <ChevronDown />
          </label>
          {button(
            "Move earlier",
            <ArrowUp />,
            () => show(place(draft, id, lane[index - 1], false)),
            index === 0,
          )}
          {button(
            "Move later",
            <ArrowDown />,
            () => show(place(draft, id, lane[index + 1], true)),
            index === lane.length - 1,
          )}
        </div>
        <button
          type="button"
          title="Widget settings"
          aria-label="Widget settings"
          onClick={() => open("settings")}
        >
          <Settings2 />
          <span>Settings</span>
        </button>
        {button(
          "Hide widget",
          <EyeOff />,
          () => show(hideSelected(draft)),
          layout.hidden.length === widgetIds.length - 1,
        )}
      </div>
      {stale && (
        <div role="alert" className="live-stale">
          {previewDocument
            ? "This layout changed in another tab. Reset to load the latest version."
            : "Home changed in another tab. Cancel and reopen to edit the latest layout."}
        </div>
      )}
    </div>
  );
}

export function LiveDialog({ draft, update, panel, open, previewDocument }: LiveControls) {
  const dialog = React.useRef<HTMLDialogElement>(null);
  React.useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  const back = () => open(null);
  function apply(next: Draft) {
    update(next);
    back();
    reveal(next.id, previewDocument);
  }
  return (
    <dialog
      ref={dialog}
      className="hl-editor"
      aria-labelledby={panel === "library" ? "wl-heading" : "hw-heading"}
      onCancel={(e) => {
        e.preventDefault();
        back();
      }}
      onClick={(e) => {
        if (e.target === dialog.current) back();
      }}
    >
      {panel === "library" ? (
        <WidgetLibrary
          layout={draft.layout}
          back={back}
          choose={(id, col) => apply(addOrSelect(draft, id, col))}
        />
      ) : (
        <WidgetSettings
          id={draft.id}
          initial={draft.layout.settings?.[draft.id]}
          back={back}
          apply={(choices) => apply(change(draft, setWidgetChoices(draft.layout, draft.id, choices)))}
        />
      )}
    </dialog>
  );
}

type Drag = {
  pointer: number;
  id: Widget;
  x: number;
  y: number;
  active: boolean;
  drop?: { target: Widget; after: boolean };
};
export function LiveCanvas(props: LiveControls & { sourceGrid?: Element }) {
  const { draft, update, panel, close, open, previewDocument, sourceGrid } = props;
  const doc = previewDocument ?? document;
  const win = doc.defaultView!;
  const { layout, id } = draft;
  const layer = React.useRef<HTMLDivElement>(null);
  const drag = React.useRef<Drag | null>(null);
  const ghost = React.useRef<HTMLDivElement>(null);
  const scroll = React.useRef<number>(0);
  React.useEffect(() => () => cancelAnimationFrame(scroll.current), []);
  // Showing Deadline can briefly remount the Home loading screen. Refresh the
  // snapshot once the actual widgets are ready, without watching live data.
  const [readyVersion, refresh] = React.useReducer((n) => n + 1, 0);
  React.useLayoutEffect(() => {
    if (!sourceGrid || sourceGrid.getAttribute("data-home-ready") !== "false") return;
    const observer = new MutationObserver(() => {
      if (sourceGrid.getAttribute("data-home-ready") === "true") {
        observer.disconnect();
        refresh();
      }
    });
    observer.observe(sourceGrid, { attributes: true, attributeFilter: ["data-home-ready"] });
    return () => observer.disconnect();
  }, [sourceGrid, layout]);
  const items = columns.flatMap((c) => visible(layout, c));
  React.useLayoutEffect(() => {
    if (panel === "preview") return;
    const root = layer.current!;
    if (sourceGrid) reflectGrid(doc, sourceGrid);
    const grid = root.parentElement!.querySelector<HTMLElement>(":scope > .home-grid")!;
    const cells = Array.from(root.querySelectorAll<HTMLButtonElement>("[data-live-id]")).map((button) => {
      const w = button.dataset.liveId as Widget;
      const panel =
        grid.querySelector<HTMLElement>('[data-widget="' + w + '"]');
      return { button, panel };
    });
    function measure() {
      const box = root.getBoundingClientRect();
      for (const { button, panel } of cells) {
        const rect = panel?.getBoundingClientRect();
        button.hidden = !rect || !rect.width || !rect.height;
        if (rect)
          Object.assign(button.style, {
            left: rect.left - box.left + "px",
            top: rect.top - box.top + "px",
            width: rect.width + "px",
            height: rect.height + "px",
          });
      }
    }
    const observer = new ResizeObserver(measure);
    observer.observe(grid);
    for (const { panel } of cells) if (panel) observer.observe(panel);
    win.addEventListener("resize", measure);
    measure();
    return () => {
      observer.disconnect();
      win.removeEventListener("resize", measure);
    };
  }, [layout, panel === "preview", sourceGrid, doc, win, readyVersion]);
  React.useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (panel || e.defaultPrevented || (!previewDocument && document.querySelector("dialog[open]"))) return;
      if (!previewDocument && e.key === "Escape") {
        e.preventDefault();
        if (drag.current) stop();
        else close(false);
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        const next = step(draft, e.shiftKey ? "future" : "past");
        update(next);
        reveal(next.id, previewDocument);
      }
    }
    function warn(e: BeforeUnloadEvent) {
      if (!sameLayout(layout, draft.initial)) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    window.addEventListener("keydown", keys);
    if (previewDocument) win.addEventListener("keydown", keys);
    else window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("keydown", keys);
      if (previewDocument) win.removeEventListener("keydown", keys);
      else window.removeEventListener("beforeunload", warn);
    };
  }, [props]);
  React.useEffect(() => {
    if (!previewDocument)
      layer.current?.querySelector<HTMLButtonElement>("[aria-pressed=true]")?.focus({ preventScroll: true });
  }, []);
  function stop() {
    cancelAnimationFrame(scroll.current);
    drag.current = null;
    if (ghost.current) ghost.current.hidden = true;
    layer.current?.querySelectorAll("[data-drop]").forEach((el) => el.removeAttribute("data-drop"));
    layer.current?.removeAttribute("data-drag");
  }
  function move(e: React.PointerEvent<HTMLButtonElement>) {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    if (!d.active && Math.hypot(e.clientX - d.x, e.clientY - d.y) < 6) return;
    d.active = true;
    cancelAnimationFrame(scroll.current);
    const { clientX, clientY } = e;
    const root = layer.current!;
    let scroller = root.parentElement;
    while (
      scroller &&
      (!/(auto|scroll)/.test(win.getComputedStyle(scroller).overflowY) ||
        scroller.scrollHeight <= scroller.clientHeight)
    )
      scroller = scroller.parentElement;
    const container = scroller ?? doc.scrollingElement;
    function track() {
      if (!drag.current || !root.isConnected) return;
      const rect = scroller?.getBoundingClientRect();
      const top = Math.max(
        rect?.top ?? 0,
        doc.querySelector(".live-toolbar")?.getBoundingClientRect().bottom ?? 0,
      );
      const bottom = Math.min(rect?.bottom ?? win.innerHeight, win.innerHeight);
      const amount = clientY < top + 40 ? -10 : clientY > bottom - 60 ? 10 : 0;
      if (container && amount) {
        const old = container.scrollTop;
        container.scrollTop += amount;
        if (old !== container.scrollTop) scroll.current = requestAnimationFrame(track);
      }
      markDrop(root, clientX, clientY, drag.current);
    }
    track();
  }
  function markDrop(root: HTMLDivElement, x: number, y: number, d: Drag) {
    const box = root.getBoundingClientRect(),
      floating = ghost.current!;
    root.dataset.drag = "true";
    floating.hidden = false;
    floating.style.transform =
      "translate(" +
      (Math.max(4, Math.min(win.innerWidth - floating.offsetWidth - 4, x - floating.offsetWidth / 2)) -
        box.left) +
      "px," +
      (Math.max(0, y - 48) - box.top) +
      "px)";
    const hit = doc.elementFromPoint(x, y)?.closest<HTMLElement>("[data-live-id]");
    const target = hit?.dataset.liveId as Widget | undefined;
    root.querySelector("[data-drop]")?.removeAttribute("data-drop");
    d.drop = undefined;
    if (!hit || !target || target === d.id) return;
    const rect = hit.getBoundingClientRect();
    const horizontal = isGauge(target);
    const after = horizontal ? x > rect.left + rect.width / 2 : y > rect.top + rect.height / 2;
    hit.dataset.drop = horizontal ? (after ? "right" : "left") : after ? "bottom" : "top";
    d.drop = { target, after };
  }
  return (
    <>
      {!previewDocument && panel && panel !== "preview" && <LiveDialog {...props} />}
      <div className="live-canvas" ref={layer} role="group" aria-label="Select a widget to edit">
        {items.map((w) => (
          <button
            type="button"
            key={w}
            data-live-id={w}
            aria-label={"Edit " + widgets[w]}
            aria-pressed={id === w}
            aria-description="Drag to move. Use the toolbar to resize or change columns. Double-click for settings."
            onClick={() => {
              if (id !== w) update({ ...draft, id: w });
            }}
            onDoubleClick={() => open("settings")}
            onPointerDown={(e) => {
              if (e.button !== 0 || !e.isPrimary) return;
              if (e.pointerType === "touch" && !(e.target as HTMLElement).closest(".live-grip")) return;
              drag.current = { id: w, pointer: e.pointerId, x: e.clientX, y: e.clientY, active: false };
              e.currentTarget.setPointerCapture(e.pointerId);
              if (w !== id) update({ ...draft, id: w });
            }}
            onPointerMove={move}
            onPointerUp={(e) => {
              const d = drag.current;
              if (d?.pointer !== e.pointerId) return;
              stop();
              if (d.drop) {
                const next = place(draft, d.id, d.drop.target, d.drop.after);
                update(next);
                reveal(next.id, previewDocument);
              }
            }}
            onLostPointerCapture={stop}
            onPointerCancel={stop}
          >
            <span className="live-grip" aria-hidden>
              <GripHorizontal size={17} />
            </span>
          </button>
        ))}
        <div className="live-ghost" ref={ghost} hidden>
          <Move size={15} />
          {widgets[id]}
        </div>
      </div>
    </>
  );
}
