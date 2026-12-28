import { columns, grouped, isGauge, visible, widgets, type Layout, type Widget } from "./home-layout";
import { beginResize, paintGeometry, snapAxis } from "./home-resize";
import { change, place, type Draft } from "./live-layout";

type Point = Pick<PointerEvent, "clientX" | "clientY" | "altKey">;
export type Axis = "width" | "height" | "both";
export type Gesture = ReturnType<typeof beginGesture>;

// A diagram of the proposed order, built only when the insertion slot changes.
// Never mount a second copy of a widget or move a hit target under the pointer.
function diagram(map: HTMLElement, layout: Layout, active: Widget) {
  const block = () => map.ownerDocument.createElement("span");
  map.replaceChildren();
  for (const column of columns) {
    const groups = grouped(visible(layout, column));
    if (!groups.length) continue;
    const lane = block();
    for (const ids of groups) {
      const row = block();
      for (const id of ids) {
        const cell = block();
        if (id === active) cell.dataset.current = "true";
        row.append(cell);
      }
      lane.append(row);
    }
    map.append(lane);
  }
}

export function beginGesture(
  root: HTMLElement,
  grid: HTMLElement,
  draft: Draft,
  id: Widget,
  start: PointerEvent,
  axis?: Axis,
) {
  const doc = root.ownerDocument;
  const win = doc.defaultView!;
  const floating = root.querySelector<HTMLElement>(".live-ghost")!;
  const label = floating.querySelector("small")!;
  const map = floating.querySelector<HTMLElement>(".live-map")!;
  const feedback = root.querySelector<HTMLElement>(".live-dimensions")!;
  const resize = axis && beginResize(grid, id, draft.layout);
  const radius = start.pointerType === "touch" ? 9 : 5;
  const snapX = snapAxis(resize?.split ?? [], radius);
  const snapY = snapAxis(resize?.levels ?? [], radius);
  const cards = Array.from(root.querySelectorAll<HTMLElement>("[data-live-id]"));
  let parent = root.parentElement;
  while (parent && !/(auto|scroll)/.test(win.getComputedStyle(parent).overflowY))
    parent = parent.parentElement;
  const scroller = parent ?? doc.scrollingElement!;
  const toolbar = doc.querySelector(".live-toolbar");
  let next: Draft | undefined;
  let lastSlot: string | undefined;
  let active = false;
  let frame: number | undefined;
  let lastTime = 0;
  let point: Point = start;
  let ghostWidth = 0,
    ghostHeight = 0;
  let previousX: number | undefined, previousY: number | undefined;
  const moveX = start.clientX,
    moveY = start.clientY;

  function resizeTo(x: number, y: number) {
    if (!resize) return;
    const dx = snapX(axis === "height" ? 0 : Math.round(x - moveX), point.altKey);
    const dy = snapY(axis === "width" ? 0 : Math.round(y - moveY), point.altKey);
    if (root.dataset.snapX !== String(dx.snapped)) root.dataset.snapX = String(dx.snapped);
    if (root.dataset.snapY !== String(dy.snapped)) root.dataset.snapY = String(dy.snapped);
    if (previousX === dx.value && previousY === dy.value) return;
    previousX = dx.value;
    previousY = dy.value;
    const layout = resize.calculate(dx.value, dy.value);
    next = { ...draft, id, layout };
    paintGeometry(grid, layout.geometry);
    // Keep the readout visible even if the pointer is against a hard limit
    // and no ResizeObserver notification will arrive.
    if (feedback.hidden) {
      const card = root.querySelector<HTMLElement>('[data-live-id="' + id + '"]')!;
      feedback.style.left = parseFloat(card.style.left) + parseFloat(card.style.width) / 2 + "px";
      feedback.style.top = parseFloat(card.style.top) + parseFloat(card.style.height) / 2 + "px";
      feedback.textContent = resize.width + " × " + resize.height;
      feedback.hidden = false;
    }
  }

  function locate(x: number, y: number, box: DOMRect) {
    let hit = doc.elementFromPoint(x, y)?.closest<HTMLElement>("[data-live-id]");
    if (hit && !root.contains(hit)) hit = null;
    if (!hit && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) {
      let nearest = 32;
      for (const card of cards) {
        if (card.hidden) continue;
        const r = card.getBoundingClientRect();
        const distance = Math.hypot(
          Math.max(0, r.left - x, x - r.right),
          Math.max(0, r.top - y, y - r.bottom),
        );
        if (distance < nearest) {
          hit = card;
          nearest = distance;
        }
      }
    }
    const target = hit?.dataset.liveId as Widget | undefined;
    if (!hit || !target || target === id) return;
    const r = hit.getBoundingClientRect();
    const across = isGauge(target);
    const delta = across ? x - r.left - r.width / 2 : y - r.top - r.height / 2;
    const after =
      Math.abs(delta) < 4 && hit.dataset.drop ? ["right", "bottom"].includes(hit.dataset.drop) : delta > 0;
    return { hit, target, after, edge: across ? (after ? "right" : "left") : after ? "bottom" : "top" };
  }

  function dragTo(x: number, y: number) {
    const box = root.getBoundingClientRect();
    const slot = locate(x, y, box);
    const key = slot ? slot.target + slot.edge : "";
    if (lastSlot !== key) {
      lastSlot = key;
      root.querySelector("[data-drop]")?.removeAttribute("data-drop");
      next = slot && place(draft, id, slot.target, slot.after);
      const valid = slot && next?.layout !== draft.layout;
      if (slot && valid) slot.hit.dataset.drop = slot.edge;
      label.textContent =
        valid && slot ? (slot.after ? "After " : "Before ") + widgets[slot.target] : "Move to a new position";
      diagram(map, next?.layout ?? draft.layout, id);
      floating.hidden = false;
      if (!ghostWidth) {
        ghostWidth = floating.offsetWidth;
        ghostHeight = floating.offsetHeight;
      }
    }
    const left = Math.max(4, Math.min(win.innerWidth - ghostWidth - 4, x - ghostWidth / 2));
    const top = y > ghostHeight + 24 ? y - ghostHeight - 20 : Math.max(4, y + 20);
    floating.style.transform = "translate3d(" + (left - box.left) + "px," + (top - box.top) + "px,0)";
  }

  function draw(now: number, final = false) {
    frame = undefined;
    if (!root.isConnected) return;
    const { clientX: x, clientY: y } = point;
    if (resize) return resizeTo(x, y);
    if (!final && scroller.scrollHeight > scroller.clientHeight) {
      const bounds = parent?.getBoundingClientRect();
      const top = Math.max(bounds?.top ?? 0, toolbar?.getBoundingClientRect().bottom ?? 0);
      const bottom = Math.min(bounds?.bottom ?? win.innerHeight, win.innerHeight);
      const dir = Math.max(
        -1,
        Math.min(1, y < top + 48 ? (y - top - 48) / 48 : Math.max(0, y - bottom + 48) / 48),
      );
      if (dir && x >= 0 && x <= win.innerWidth) {
        const old = scroller.scrollTop;
        const elapsed = Math.min(32, now - lastTime || 16);
        scroller.scrollTop += Math.sign(dir) * Math.max(1, Math.abs(dir) * elapsed * 0.75);
        if (old !== scroller.scrollTop) frame = requestAnimationFrame(draw);
      }
    }
    lastTime = now;
    dragTo(x, y);
  }

  function move(p: Point) {
    point = p;
    if (!active) {
      if (Math.hypot(p.clientX - moveX, p.clientY - moveY) < 5) return;
      active = true;
      root.dataset.drag = axis ?? "move";
      root.querySelector('[data-live-id="' + id + '"]')?.setAttribute("data-moving", "");
    }
    if (frame === undefined) frame = requestAnimationFrame(draw);
  }

  function precision(altKey: boolean) {
    if (resize && active && point.altKey !== altKey)
      move({ clientX: point.clientX, clientY: point.clientY, altKey });
  }

  function end(release?: Point) {
    if (release) move(release);
    if (frame !== undefined) cancelAnimationFrame(frame);
    if (active && release) draw(0, true);
    if (resize && !release) paintGeometry(grid, draft.layout.geometry);
    feedback.hidden = true;
    floating.hidden = true;
    root.querySelector("[data-drop]")?.removeAttribute("data-drop");
    root.querySelector("[data-moving]")?.removeAttribute("data-moving");
    delete root.dataset.drag;
    delete root.dataset.snapX;
    delete root.dataset.snapY;
    if (!release || !next || next.layout === draft.layout) return;
    return resize ? change(draft, next.layout, id) : next;
  }
  return { pointer: start.pointerId, id, resize: !!resize, move, end, precision };
}
