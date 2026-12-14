import {
  locationOf,
  visible,
  moveWidget,
  toggleWidget,
  widgetIds,
  type Layout,
  type Widget,
  type Column,
} from "./home-layout";
import { sameLayout } from "./home-templates";

export type Frame = { layout: Layout; id: Widget };
export type Draft = Frame & { initial: Layout; past: Frame[]; future: Frame[] };
export function startDraft(layout: Layout, id: Widget): Draft {
  return { initial: layout, layout, id, past: [], future: [] };
}
function frame({ layout, id }: Frame) {
  return { layout, id };
}
export function change(draft: Draft, layout: Layout, id = draft.id): Draft {
  if (sameLayout(draft.layout, layout)) return { ...draft, id };
  return { ...draft, layout, id, past: [...draft.past.slice(-39), frame(draft)], future: [] };
}
export function step(draft: Draft, key: "past" | "future"): Draft {
  const list = draft[key],
    target = list.at(-1);
  if (!target) return draft;
  const other = key === "past" ? "future" : "past";
  return { ...draft, ...target, [key]: list.slice(0, -1), [other]: [...draft[other], frame(draft)] };
}
export function hideSelected(draft: Draft): Draft {
  const { layout, id } = draft;
  const next = toggleWidget(layout, id);
  if (next === layout) return draft;
  const col = locationOf(layout, id);
  const list = visible(next, col);
  return change(
    draft,
    next,
    list[Math.min(list.length - 1, visible(layout, col).indexOf(id))] ??
      widgetIds.find((w) => !next.hidden.includes(w))!,
  );
}
export function addOrSelect(draft: Draft, id: Widget, col: Column): Draft {
  if (!draft.layout.hidden.includes(id)) return { ...draft, id };
  const next = toggleWidget(draft.layout, id);
  return change(draft, locationOf(next, id) === col ? next : moveWidget(next, id, col), id);
}
export function place(draft: Draft, id: Widget, target: Widget, after: boolean) {
  const { layout } = draft,
    col = locationOf(layout, target);
  const list = visible(layout, col);
  const from = list.indexOf(id);
  // Dropping in the current visible slot must not reorder hidden widgets.
  if (id === target || (from >= 0 && from === list.indexOf(target) + (after ? 1 : -1)))
    return { ...draft, id };
  return change(draft, moveWidget(layout, id, col, target, after), id);
}
