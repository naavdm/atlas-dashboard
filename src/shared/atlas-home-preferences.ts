// Portable settings for a single verified workspace owner. Only structure belongs here.
export const homeWidgetIds = [
  "year", "deadline", "clock", "focus", "note", "quota", "custom", "todos", "projects",
] as const;
export const homeProfiles = [
  "phonePortrait",
  "phoneLandscape",
  "tabletPortrait",
  "tabletLandscape",
  "monitor",
  "tv",
] as const;
export const homeColumns = ["left", "center", "right"] as const;
type Widget = (typeof homeWidgetIds)[number];
// Only allow portable display choices. Never store widget contents or provider data.
const dial = ["detail", "value"];
export const settingChoices = {
  projects: ["cards", "list"],
  todos: ["open", "projects"],
  custom: ["time", "percent"],
  quota: ["remaining", "used"],
  year: dial,
  deadline: dial,
  clock: ["local", "12", "24"],
  focus: ["current", "15", "25", "45"],
  note: ["normal", "large", "mono"],
} satisfies Record<Widget, string[]>;
export type WidgetSettings = Partial<Record<Widget, string[]>>;
export function settingLimit(id: Widget) {
  return 1;
}
export function defaultSetting(id: Widget) {
  return settingChoices[id].slice(0, settingLimit(id));
}
export function validSettings(v: unknown): v is WidgetSettings {
  if (!record(v)) return false;
  const keys = Object.keys(v);
  return (
    knownWidgets(keys) &&
    keys.every((id) => {
      const choices = v[id];
      return (
        Array.isArray(choices) &&
        choices.length > 0 &&
        choices.length <= settingLimit(id) &&
        new Set(choices).size === choices.length &&
        choices.every((key) => settingChoices[id].includes(key))
      );
    })
  );
}
export type SharedLayout = {
  settings?: WidgetSettings;
  lanes: Record<(typeof homeColumns)[number], Widget[]>;
  hidden: Widget[];
  sizes: Partial<Record<Widget, "small" | "medium" | "large">>;
};
export type SharedHome = {
  layout: SharedLayout;
  templates: { name: string; layout: SharedLayout }[];
  screens?: { mode: "auto" | "off"; layouts: Record<(typeof homeProfiles)[number], SharedLayout> };
};
export type HomeRevision = { revision: number; preferences: SharedHome | null };
export const templateLimit = 100;
function record(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
export function exactFields(v: unknown, names: readonly string[]): v is Record<string, unknown> {
  return record(v) && Object.keys(v).length === names.length && names.every((k) => Object.hasOwn(v, k));
}
function knownWidgets(ids: unknown): ids is Widget[] {
  return (
    Array.isArray(ids) && ids.every((id) => homeWidgetIds.includes(id)) && new Set(ids).size === ids.length
  );
}
export function isSharedLayout(v: unknown): v is SharedLayout {
  if (
    !exactFields(v, ["lanes", "hidden", "sizes"]) &&
    !(exactFields(v, ["lanes", "hidden", "sizes", "settings"]) && validSettings(v.settings))
  )
    return false;
  const { lanes, hidden, sizes } = v;
  if (!exactFields(lanes, homeColumns) || !homeColumns.every((c) => knownWidgets(lanes[c]))) return false;
  const ids = homeColumns.flatMap((col) => lanes[col]);
  return (
    knownWidgets(ids) &&
    ids.length === homeWidgetIds.length &&
    knownWidgets(hidden) &&
    hidden.length < ids.length &&
    record(sizes) &&
    knownWidgets(Object.keys(sizes)) &&
    Object.values(sizes).every((s) => ["small", "large", "medium"].includes(s as string))
  );
}
export function isSharedHome(v: unknown): v is SharedHome {
  if (!exactFields(v, ["layout", "templates"]) && !exactFields(v, ["layout", "templates", "screens"]))
    return false;
  const { layout, templates, screens } = v;
  if (!isSharedLayout(layout) || !Array.isArray(templates) || templates.length > templateLimit) return false;
  const names = new Set<string>();
  for (const entry of templates) {
    if (!exactFields(entry, ["name", "layout"]) || !isSharedLayout(entry.layout)) return false;
    const name = entry.name;
    if (
      typeof name !== "string" ||
      !name ||
      name !== name.trim() ||
      name.length > 40 ||
      names.has(name.toLowerCase())
    )
      return false;
    names.add(name.toLowerCase());
  }
  if (screens === undefined) return true;
  if (!exactFields(screens, ["mode", "layouts"]) || (screens.mode !== "auto" && screens.mode !== "off"))
    return false;
  const profiles = screens.layouts;
  return exactFields(profiles, homeProfiles) && homeProfiles.every((p) => isSharedLayout(profiles[p]));
}
export function isHomeRevision(v: unknown): v is HomeRevision {
  return (
    exactFields(v, ["revision", "preferences"]) &&
    typeof v.revision === "number" &&
    Number.isSafeInteger(v.revision) &&
    v.revision >= 0 &&
    (v.revision === 0 ? v.preferences === null : isSharedHome(v.preferences))
  );
}

// IDs are append-only. Recognize complete earlier sets before adding hidden cards
// to saved layouts, sync bases, screen profiles and imported templates.
export function upgradeLayout(_key: string, value: unknown): unknown {
  if (!record(value) || !exactFields(value.lanes, homeColumns) || !knownWidgets(value.hidden)) return value;
  const lanes = value.lanes;
  if (!homeColumns.every(c => knownWidgets(lanes[c]))) return value;
  const ids = homeColumns.flatMap(c => lanes[c] as Widget[]);
  if (ids.length < 5 || ids.length >= homeWidgetIds.length ||
      !homeWidgetIds.slice(0, ids.length).every(id => ids.includes(id))) return value;
  if (!value.hidden.every(id => ids.includes(id)) || value.hidden.length === ids.length) return value;
  const added = homeWidgetIds.slice(ids.length);
  const next = {
    ...value,
    lanes: {
      ...lanes,
      left: added.includes("quota") ? ["quota", ...lanes.left as Widget[]] : lanes.left,
      center: [...lanes.center as Widget[], "projects"],
      right: [...(added.includes("todos") ? ["todos"] : []), ...lanes.right as Widget[], ...(added.includes("custom") ? ["custom"] : [])],
    },
    hidden: [...value.hidden, ...added],
  };
  return isSharedLayout(next) ? next : value;
}
