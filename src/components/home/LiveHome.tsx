import { beginResize, paintGeometry } from "./home-resize";
import { beginGesture, type Axis, type Gesture } from "./home-gesture";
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
  ChevronDown,
  RotateCcw,
} from "lucide-react";
import {
  columns,
  locationOf,
  visible,
  moveWidget,
  resizeWidget,
  sizes,
  widgets,
  widgetIds,
  type Column,
  type Widget,
} from "./home-layout";
import { sameLayout } from "./home-templates";
import { type Draft, change, hideSelected, step, addOrSelect, nudge, place } from "./live-layout";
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
  compact?: boolean;
  undoCompact?: (redo: boolean) => Widget | undefined;
  panel: "settings" | "library" | "preview" | null;
  open: (view: LiveControls["panel"]) => void;
};
function reveal(id: Widget, doc = document, focus = false) {
  requestAnimationFrame(() => {
    const target = doc.querySelector<HTMLElement>('[data-live-id="' + id + '"]');
    target?.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (focus) target?.focus({ preventScroll: true });
  });
}
const button = (label: string, icon: React.ReactNode, onClick: () => void, disabled = false) => (
  <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick}>
    {icon}
  </button>
);

export function LiveOptions({
  draft,
  show,
  open,
}: Pick<LiveControls, "draft" | "open"> & { show: (next: Draft) => void }) {
  const { layout, id } = draft;
  const col = locationOf(layout, id),
    lane = visible(layout, col),
    index = lane.indexOf(id);
  return (
    <div className="live-options">
      {layout.geometry &&
        button("Reset custom sizes", <RotateCcw />, () => {
          const { geometry, ...base } = layout;
          show(change(draft, base));
        })}
      <div className="live-group" role="group" aria-label="Widget size">
        {sizes.map((s) => (
          <button
            type="button"
            key={s}
            onClick={() => show(change(draft, resizeWidget(layout, id, s)))}
            aria-pressed={
              !layout.geometry?.heights[id] &&
              !layout.geometry?.dials[id] &&
              (layout.sizes[id] || "medium") === s
            }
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
        className="hw-open"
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
  const dirty = !sameLayout(draft.initial, layout);
  function show(next: Draft) {
    update(next);
    reveal(next.id, previewDocument);
  }
  return (
    <div
      className="live-toolbar"
      role="group"
      aria-label={previewDocument ? "Edit device layout" : "Edit Home"}
    >
      <div className="live-actions">
        <div className="live-label" aria-live="polite">
          <small>
            <span className={profile === "Home" ? "live-default-name" : undefined}>{profile} · </span>
            {dirty ? "Unsaved" : saved ? "Saved" : "Editing"}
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
      <LiveOptions draft={draft} show={show} open={open} />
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
    reveal(next.id, previewDocument, true);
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
          choose={(id, col, index) => apply(addOrSelect(draft, id, col, index))}
        />
      ) : (
        <WidgetSettings
          id={draft.id}
          layout={draft.layout}
          back={back}
          apply={(next) => apply(change(draft, next))}
        />
      )}
    </dialog>
  );
}

export function LiveCanvas(props: LiveControls & { sourceGrid?: Element }) {
  const { draft, update, panel, close, open, previewDocument, sourceGrid } = props;
  const doc = previewDocument ?? document;
  const win = doc.defaultView!;
  const { layout, id } = draft;
  const layer = React.useRef<HTMLDivElement>(null);
  const drag = React.useRef<Gesture | null>(null);
  const feedback = React.useRef<HTMLOutputElement>(null);
  const guideX = React.useRef<HTMLSpanElement>(null);
  const guideY = React.useRef<HTMLSpanElement>(null);
  const announcement = React.useRef<HTMLSpanElement>(null);
  const previous = React.useRef(new Map<string, { x: number; y: number }>());
  const order = React.useRef("");
  function stop() {
    const current = drag.current;
    drag.current = null;
    current?.end();
  }
  React.useLayoutEffect(() => {
    function modifier(e: KeyboardEvent) {
      if (e.key === "Alt" && drag.current?.resize) {
        e.preventDefault();
        drag.current.precision(e.altKey);
      }
    }
    win.addEventListener("keydown", modifier);
    win.addEventListener("keyup", modifier);
    win.addEventListener("blur", stop);
    win.addEventListener("resize", stop);
    return () => {
      win.removeEventListener("keydown", modifier);
      win.removeEventListener("keyup", modifier);
      win.removeEventListener("blur", stop);
      win.removeEventListener("resize", stop);
      stop();
    };
  }, [win, layout, panel]);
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
    // A portal's layout effect can run before Home attaches the new grid ref.
    // Always use this draft's measurements, even when the clone predates that ref.
    if (sourceGrid) paintGeometry(grid, layout.geometry);
    const cells = Array.from(root.querySelectorAll<HTMLButtonElement>("[data-live-id]")).map((button) => {
      const w = button.dataset.liveId as Widget;
      const panel = grid.querySelector<HTMLElement>('[data-widget="' + w + '"]');
      return { button, panel };
    });
    const signature = columns.map((c) => visible(layout, c).join(",")).join("|");
    let animate =
      !!order.current &&
      order.current !== signature &&
      doc.documentElement.classList.contains("aurora") &&
      !grid.closest('[data-motion="low"],[data-motion="still"]') &&
      win.matchMedia("(prefers-reduced-motion: no-preference)").matches;
    order.current = signature;
    function measure() {
      const box = root.getBoundingClientRect();
      const wide = grid.parentElement!.parentElement!.clientWidth >= 990;
      // Finish every layout read before changing any handle position.
      const bounds = cells.map(({ button, panel }) => {
        if (!panel) return;
        const rect = panel.getBoundingClientRect();
        const lane = panel.closest<HTMLElement>(".home-personal-lane")!;
        const unit = panel.parentElement === lane ? lane : panel;
        const sameRow = (candidate: Element | null) =>
          candidate && (candidate as HTMLElement).offsetTop === unit.offsetTop;
        const side =
          unit !== lane || wide
            ? sameRow(unit.nextElementSibling)
              ? "right"
              : sameRow(unit.previousElementSibling)
                ? "left"
                : "none"
            : "none";
        return { button, panel, rect, side, x: rect.left - box.left, y: rect.top - box.top };
      });
      for (const [index, entry] of bounds.entries()) {
        const { button } = cells[index];
        const hidden = !entry || !entry.rect.width || !entry.rect.height;
        if (button.hidden !== hidden) button.hidden = hidden;
        if (!entry || hidden) continue;
        const { panel, rect, side, x, y } = entry;
        const key = button.dataset.liveId!;
        if (button.dataset.side !== side) button.dataset.side = side;
        if (drag.current?.resize && drag.current.id === key && feedback.current) {
          feedback.current.hidden = false;
          feedback.current.textContent = Math.round(rect.width) + " × " + Math.round(rect.height);
          feedback.current.style.left = x + rect.width / 2 + "px";
          feedback.current.style.top = y + rect.height / 2 + "px";
          guideX.current!.style.left = (side === "left" ? x : x + rect.width) + "px";
          guideY.current!.style.top = y + rect.height + "px";
        }
        const from = previous.current.get(key);
        if (animate && from && (Math.abs(x - from.x) > 1 || Math.abs(y - from.y) > 1)) {
          // Move only the inner surface. Hit targets and measured positions stay stable.
          const scale = Math.min(1, 28 / Math.hypot(x - from.x, y - from.y));
          panel.firstElementChild?.animate(
            [
              { translate: (from.x - x) * scale + "px " + (from.y - y) * scale + "px", opacity: 0.78 },
              { translate: "0px 0px", opacity: 1 },
            ],
            { duration: 165, easing: "cubic-bezier(.2,0,0,1)" },
          );
        }
        previous.current.set(key, { x, y });
        Object.assign(button.style, {
          left: x + "px",
          top: y + "px",
          width: rect.width + "px",
          height: rect.height + "px",
        });
      }
      animate = false;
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
  // The compact toolbar operates outside the iframe. A column change, undo
  // or rotation can otherwise leave its active card completely off screen.
  React.useLayoutEffect(() => {
    if (panel || (previewDocument && !props.compact)) return;
    let frame = 0;
    function checkSelection() {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (drag.current) return;
        const target = layer.current?.querySelector<HTMLElement>("[aria-pressed=true]");
        const viewport = target?.closest("#main-content")?.getBoundingClientRect();
        if (!target || target.hidden || !viewport) return;
        const box = target.getBoundingClientRect();
        if (box.bottom < viewport.top + 32 || box.top > viewport.bottom - 32) {
          // Leave room to pull the bottom handle. For a taller widget,
          // reveal its title and top grip instead.
          const block = box.height + 48 <= viewport.height ? "center" : "start";
          target.scrollIntoView({ block, inline: "nearest" });
        }
      });
    }
    checkSelection();
    win.addEventListener("resize", checkSelection);
    return () => {
      win.removeEventListener("resize", checkSelection);
      cancelAnimationFrame(frame);
    };
  }, [layout, id, panel, previewDocument, props.compact, win, readyVersion]);
  React.useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (panel || e.defaultPrevented || (!previewDocument && document.querySelector("dialog[open]"))) return;
      if (drag.current && (e.key === "Escape" || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z"))) {
        e.preventDefault();
        stop();
        return;
      }
      if (e.key === "Escape" && (!previewDocument || props.compact)) {
        e.preventDefault();
        close(false);
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") {
        e.preventDefault();
        const focusedCard = layer.current?.contains(doc.activeElement);
        if (props.compact) {
          const restored = props.undoCompact?.(e.shiftKey);
          if (restored) reveal(restored, doc, focusedCard);
          return;
        }
        const next = step(draft, e.shiftKey ? "future" : "past");
        if (next === draft) return;
        update(next);
        reveal(next.id, doc, focusedCard);
      }
    }
    function warn(e: BeforeUnloadEvent) {
      if (!sameLayout(layout, draft.initial)) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    if (!props.compact) window.addEventListener("keydown", keys);
    if (previewDocument) win.addEventListener("keydown", keys, true);
    else window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("keydown", keys);
      if (previewDocument) win.removeEventListener("keydown", keys, true);
      else window.removeEventListener("beforeunload", warn);
    };
  }, [props]);
  React.useEffect(() => {
    if (!previewDocument)
      layer.current?.querySelector<HTMLButtonElement>("[aria-pressed=true]")?.focus({ preventScroll: true });
  }, []);
  function apply(next: Draft, resized: boolean, keyboard = false) {
    update(next);
    if (!resized || keyboard) reveal(next.id, previewDocument);
    if (next.layout === layout) return;
    requestAnimationFrame(() => {
      if (!announcement.current) return;
      const button = layer.current?.querySelector<HTMLElement>('[data-live-id="' + next.id + '"]');
      const column = locationOf(next.layout, next.id);
      const lane = visible(next.layout, column);
      const result =
        resized && button
          ? button.offsetWidth + " by " + button.offsetHeight + " pixels"
          : column + " column, position " + (lane.indexOf(next.id) + 1) + " of " + lane.length;
      announcement.current.textContent = widgets[next.id] + ", " + result;
      if (keyboard) button?.focus({ preventScroll: true });
    });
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
            aria-description="Drag or use arrows to move. Pull an edge or use Shift and arrows to resize. Hold Alt for precision. Escape cancels a drag."
            onKeyDown={(e) => {
              if (drag.current || e.metaKey || e.ctrlKey || !e.key.startsWith("Arrow")) return;
              e.preventDefault();
              if (!e.shiftKey) {
                apply(nudge(draft, w, e.key), false, true);
                return;
              }
              const grid = layer.current!.parentElement!.querySelector<HTMLElement>(":scope > .home-grid")!;
              const r = beginResize(grid, w, layout);
              const x = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
              const y = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
              const amount = e.altKey ? 1 : 16;
              apply(change(draft, r.calculate(amount * x * r.side, amount * y), w), true, true);
            }}
            onClick={() => {
              if (id !== w) update({ ...draft, id: w });
            }}
            onDoubleClick={(e) => {
              if (!(e.target as Element).closest("[data-axis]")) open("settings");
            }}
            onPointerDown={(e) => {
              if (e.button !== 0 || !e.isPrimary || drag.current) return;
              const target = e.target as HTMLElement;
              const axis = target.closest<HTMLElement>("[data-axis]")?.dataset.axis as Axis | undefined;
              if (e.pointerType === "touch" && !axis && !target.closest(".live-grip")) return;
              const root = layer.current!;
              const grid = root.parentElement!.querySelector<HTMLElement>(":scope > .home-grid")!;
              drag.current = beginGesture(root, grid, draft, w, e.nativeEvent, axis);
              e.currentTarget.setPointerCapture(e.pointerId);
              if (w !== id) update({ ...draft, id: w });
            }}
            onPointerMove={(e) => {
              if (drag.current?.pointer === e.pointerId) drag.current.move(e.nativeEvent);
            }}
            onPointerUp={(e) => {
              const d = drag.current;
              if (d?.pointer !== e.pointerId) return;
              drag.current = null;
              const next = d.end(e.nativeEvent);
              if (next) apply(next, d.resize);
            }}
            onLostPointerCapture={(e) => {
              if (drag.current?.pointer === e.pointerId) stop();
            }}
            onPointerCancel={(e) => {
              if (drag.current?.pointer === e.pointerId) stop();
            }}
          >
            <span className="live-grip" aria-hidden>
              <GripHorizontal size={17} />
            </span>
            <span className="live-edge" data-axis="width" title="Adjust shared width" aria-hidden />
            <span className="live-edge" data-axis="height" title="Adjust height" aria-hidden />
            <span
              className="live-resize"
              data-axis="both"
              title="Drag to resize · Hold Alt for precision"
              aria-hidden
            />
          </button>
        ))}
        <span ref={guideX} aria-hidden className="live-guide-x" />
        <span ref={guideY} aria-hidden className="live-guide-y" />
        <output ref={feedback} className="live-dimensions" aria-hidden hidden />
        <div className="live-ghost" aria-hidden hidden>
          <span className="live-map" />
          <span>
            <strong>{widgets[id]}</strong>
            <small />
          </span>
        </div>
        <span ref={announcement} role="status" className="sr-only" />
      </div>
    </>
  );
}
