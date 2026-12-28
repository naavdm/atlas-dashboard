import { upgradeLayout, validGeometry, type HomeGeometry } from "@shared/atlas-home-preferences";
import { starterHome } from "@shared/atlas-setup";
import {
  type WidgetSettings,
  defaultSetting,
  validSettings,
  appearance,
  contentControls,
  controlValue,
  homeProfiles,
  homeColumns,
  homeWidgetIds,
} from "@shared/atlas-home-preferences";
import { cards, cardMap } from "@shared/cards";
export const widgets = {
  ...cardMap((id) => cards[id].title),
  calendar: "Calendar",
  twin: "Digital Twin",
  projects: "Projects",
  todos: "To-dos",
  custom: "My widget",
  quota: "AI quota",
  year: "Year progress",
  deadline: "Deadline",
  clock: "Local clock",
  focus: "Focus timer",
  note: "Quick note",
} as const;
export type Widget = keyof typeof widgets;
export const columns = homeColumns;
export type Column = (typeof columns)[number];
export const sizes = ["small", "medium", "large"] as const;
export type Size = (typeof sizes)[number];
export type Layout = {
  geometry?: HomeGeometry;
  settings?: WidgetSettings;
  lanes: Record<Column, Widget[]>;
  hidden: Widget[];
  sizes: Partial<Record<Widget, Size>>;
};
export const standard: Layout = starterHome("overview").layout;
export const widgetIds: Widget[] = [...homeWidgetIds];
export function setWidgetChoices(layout: Layout, id: Widget, choices: string[]): Layout {
  const { settings, ...grid } = layout;
  const next = { ...settings, [id]: choices };
  if (!validSettings(next)) return layout;
  next[id] = [
    choices[0],
    ...[...contentControls(id), ...appearance].flatMap((key) => {
      const value = controlValue(choices, key);
      return value === "default" ? [] : [key + ":" + value];
    }),
  ];
  if (next[id].join() === defaultSetting(id).join()) delete next[id];
  return Object.keys(next).length ? { ...grid, settings: next } : grid;
}
export function locationOf(layout: Layout, id: Widget) {
  return columns.find((c) => layout.lanes[c].includes(id))!;
}
export function visible(layout: Layout, col: Column) {
  return layout.lanes[col].filter((id) => !layout.hidden.includes(id));
}
export function toggleWidget(layout: Layout, id: Widget): Layout {
  if (layout.hidden.includes(id)) return { ...layout, hidden: layout.hidden.filter((x) => x !== id) };
  if (layout.hidden.length === widgetIds.length - 1) return layout;
  return { ...layout, hidden: [...layout.hidden, id] };
}
export function resizeWidget(layout: Layout, id: Widget, size: Size): Layout {
  const next = { ...layout.sizes };
  if (size === "medium") delete next[id];
  else next[id] = size;
  const result = { ...layout, sizes: next };
  if (layout.geometry) {
    const { tracks, heights, dials } = layout.geometry;
    const geometry = { tracks, heights: { ...heights }, dials: { ...dials } };
    // A group of gauges shares a single height, saved for each member so
    // that moving one keeps its size. A preset resets the whole visible row.
    const group = isGauge(id)
      ? grouped(visible(layout, locationOf(layout, id))).find((ids) => ids.includes(id))
      : undefined;
    for (const widget of group ?? [id]) delete geometry.heights[widget];
    delete geometry.dials[id];
    if (Object.values(geometry).some((map) => Object.keys(map).length)) result.geometry = geometry;
    else delete result.geometry;
  }
  return result;
}
// Keep hidden widgets in their original lanes so Show restores their place.
export function moveWidget(layout: Layout, id: Widget, to: Column, target?: Widget, after = false): Layout {
  if (id === target) return layout;
  const from = locationOf(layout, id);
  const lanes = { ...layout.lanes, [from]: layout.lanes[from].filter((x) => x !== id) };
  const list = [...lanes[to]];
  const pos = target ? list.indexOf(target) : -1;
  list.splice(pos < 0 ? list.length : pos + Number(after), 0, id);
  lanes[to] = list;
  return { ...layout, lanes };
}
export function storageKey(companyId: string) {
  return "atlas.home.layout.v1:" + companyId;
}
export function decodeLayout(input: unknown): Layout {
  if (!input || typeof input !== "object") return standard;
  const raw = input as Layout;
  if (!columns.every((c) => Array.isArray(raw.lanes?.[c])) || !Array.isArray(raw.hidden)) return standard;
  // Upgrade both the active layout and saved templates without changing visible cards.
  const lanes = { left: [...raw.lanes.left], center: [...raw.lanes.center], right: [...raw.lanes.right] };
  const ids = columns.flatMap((c) => lanes[c]);
  if (ids.length !== widgetIds.length || !widgetIds.every((id) => ids.includes(id))) return standard;
  const hidden = widgetIds.filter((id) => raw.hidden.includes(id));
  if (hidden.length === ids.length) return standard;
  let result: Layout = { lanes, hidden, sizes: {} };
  if (validGeometry(raw.geometry)) result.geometry = raw.geometry;
  if (validSettings(raw.settings)) {
    for (const id of widgetIds) if (raw.settings[id]) result = setWidgetChoices(result, id, raw.settings[id]);
  }
  for (const id of ids) {
    const size = raw.sizes?.[id];
    if (size === "large" || size === "small") result.sizes[id] = size;
  }
  return result;
}
export const profileIds = homeProfiles;
export type Profile = (typeof profileIds)[number];
export type ScreenRules = {
  mode: "off" | "auto" | "pin";
  pin: Profile;
  layouts: Record<Profile, Layout>;
  displays: Record<string, "monitor" | "tv">;
};
export type Preferences = {
  layout: Layout;
  templates: { name: string; layout: Layout }[];
  screens?: ScreenRules;
};
function decodeScreens(input: unknown): ScreenRules | undefined {
  const value = input as ScreenRules;
  if (
    !value ||
    !["off", "auto", "pin"].includes(value.mode) ||
    !profileIds.includes(value.pin) ||
    !profileIds.every((id) => value.layouts?.[id])
  )
    return;
  const layouts = {} as ScreenRules["layouts"];
  for (const id of profileIds) layouts[id] = decodeLayout(value.layouts[id]);
  const displays: ScreenRules["displays"] = {};
  for (const [key, override] of Object.entries(value.displays ?? {})) {
    if (/^\d{1,5}x\d{1,5}$/.test(key) && (override === "monitor" || override === "tv"))
      displays[key] = override;
  }
  return { mode: value.mode, pin: value.pin, layouts, displays };
}
export function readPreferences(key: string): Preferences {
  const empty: Preferences = { layout: standard, templates: [] };
  try {
    const raw = JSON.parse(localStorage.getItem(key) || "null", upgradeLayout);
    if (!raw) return empty;
    const templates: Preferences["templates"] = [];
    if (Array.isArray(raw.templates))
      for (const item of raw.templates) {
        if (
          typeof item?.name === "string" &&
          item.name.trim() &&
          item.name.length <= 40 &&
          !templates.some((t) => t.name === item.name)
        )
          templates.push({ name: item.name, layout: decodeLayout(item.layout) });
      }
    const screens = decodeScreens(raw.screens);
    return { layout: decodeLayout(raw.layout), templates, ...(screens ? { screens } : {}) };
  } catch {
    return empty;
  }
}
export function isGauge(id: Widget) {
  return id === "year" || id === "deadline" || id === "automationGauge" || id === "goalGauge";
}
export function grouped(ids: Widget[]) {
  const groups: Widget[][] = [];
  for (const id of ids) {
    const last = groups[groups.length - 1];
    if (isGauge(id) && last && isGauge(last[0])) last.push(id);
    else groups.push([id]);
  }
  return groups;
}
