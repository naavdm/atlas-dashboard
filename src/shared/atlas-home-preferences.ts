// Portable settings for a single verified workspace owner. Only structure belongs here.
import { cardIds, cardMap, cards, isCard } from "./cards";
export const homeWidgetIds = [
  "year",
  "deadline",
  "clock",
  "focus",
  "note",
  "quota",
  "custom",
  "todos",
  "projects",
  "twin",
  "calendar",
  ...cardIds,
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
  ...cardMap((id) => Object.keys(cards[id].options)),
  calendar: ["agenda", "today", "tomorrow"],
  twin: ["both", "metrics", "figure"],
  projects: ["cards", "list"],
  todos: ["open", "today", "projects", "done", "day"],
  custom: ["time", "percent"],
  quota: ["remaining", "used"],
  year: dial,
  deadline: dial,
  clock: ["local", "12", "24"],
  focus: ["current", "15", "25", "45"],
  note: ["normal", "large", "mono"],
} satisfies Record<Widget, string[]>;
export type WidgetSettings = Partial<Record<Widget, string[]>>;
// A legacy one-item setting remains the primary view. Extras are strictly
// enumerated, one token per group. No free text or record IDs enter Home sync.
export const widgetControls = {
  accent: [
    "Accent",
    { default: "Theme", ice: "Ice", mint: "Mint", sky: "Sky", iris: "Iris", rose: "Rose", gold: "Gold" },
  ],
  surface: ["Background", { default: "Theme", tint: "Tinted", ink: "Midnight", clear: "Clear" }],
  spacing: ["Spacing", { default: "Theme", tight: "Compact", airy: "Roomy" }],
  corner: ["Corners", { default: "Theme", square: "Square", soft: "Soft" }],
  title: ["Heading", { default: "Theme", natural: "Natural", bold: "Larger" }],
  rows: ["Items shown", { default: "Auto", 3: "3", 5: "5", 10: "10", 20: "20" }],
  ring: ["Ring weight", { default: "Standard", fine: "Fine", bold: "Bold" }],
  date: ["Date", { default: "Full", short: "Short", off: "Hidden" }],
  zone: ["Time zone label", { default: "Show", off: "Hide" }],
  range: ["Time period", { default: "Auto", 7: "7 days", 30: "30 days" }],
  agenda: ["Upcoming week length", { default: "7 days", 3: "3 days", 5: "5 days" }],
  chart: ["History chart", { default: "Show", off: "Hide" }],
  meta: ["Task details", { default: "Show", off: "Hide" }],
  sort: ["Sort projects", { default: "Original", az: "A to Z", za: "Z to A" }],
  sky: ["Figure backdrop", { default: "Full", orbits: "Rings", plain: "Plain" }],
  measures: ["Reading bars", { default: "Show", off: "Hide" }],
  counter: ["Character count", { default: "Show", off: "Hide" }],

  hours: ["Working hours", { default: "Show", off: "Hide" }],
  progress: ["Progress bar", { default: "Show", off: "Hide" }],
  lines: ["Text preview", { default: "Show", off: "Hide" }],
  detail: ["Explanation", { default: "On hover", show: "Always" }],
  units: ["Temperature", { default: "Workspace", c: "°C", f: "°F" }],
  names: ["Activity title", { default: "Show", off: "Hide" }],
  alias: ["Widget title", { default: "Custom name", slot: "Slot name" }],
  protocols: ["IP version counts", { default: "Show", off: "Hide" }],
  mean: ["Period average", { default: "Show", off: "Hide" }],
  cityDate: ["City date", { default: "Show", off: "Hide" }],
  checks: ["Check history", { default: "40", 10: "10", 20: "20", off: "Hidden" }],
  duration: ["Time units", { default: "Hours & minutes", minutes: "Minutes" }],
  links: ["Source limit", { default: "Auto", 3: "3", 5: "5", 10: "10", 20: "20" }],
} as const;
export type Control = keyof typeof widgetControls;
export const appearance: Control[] = ["accent", "surface", "spacing", "corner", "title"];
const extras: Record<Widget, Control[]> = {
  insight: ["detail"],
  agents: ["rows"],
  budget: ["progress"],
  services: ["rows"],
  habits: ["rows"],
  week: ["duration"],
  bookmarks: ["rows"],
  counters: ["rows"],
  briefing: ["rows"],
  zones: ["cityDate"],
  resources: ["progress"],
  network: ["protocols"],
  uptime: ["checks"],
  docker: ["rows"],
  backups: ["rows"],
  weather: ["units"],
  storage: ["progress"],
  health: ["chart", "mean"],
  sleep: ["chart", "mean"],
  output: ["chart"],
  distribution: ["progress"],
  commits: ["rows"],
  focusStats: ["progress"],
  stopwatch: ["names"],
  customA: ["alias"],
  customB: ["alias"],
  customC: ["alias"],
  customD: ["alias"],
  serverMonitor: ["rows"],
  cloudStorage: ["progress"],
  twin: ["sky", "measures"],
  quota: ["chart"],
  todos: ["meta"],
  projects: ["sort"],
  calendar: ["agenda"],
  clock: ["date", "zone"],
  focus: ["progress"],
  note: ["counter"],
  custom: ["hours", "progress"],
  year: ["ring"],
  deadline: ["ring"],
  automationGauge: ["ring"],
  goalGauge: ["ring"],
  activity: ["rows"],
  jobs: ["rows"],
  trajectory: ["rows"],
  milestones: ["rows"],
  focusQueue: ["rows"],
  notes: ["rows", "lines"],
  usage: ["range", "rows"],
  builds: ["rows"],
  reviews: ["rows"],
  status: ["links"],
};
export function contentControls(id: Widget): Control[] {
  return extras[id];
}
export function controlValue(tokens: readonly string[], key: Control) {
  return tokens.find((t) => t.startsWith(key + ":"))?.slice(key.length + 1) ?? "default";
}
export function settingLimit(id: Widget) {
  return 1 + appearance.length + contentControls(id).length;
}
export function defaultSetting(id: Widget) {
  return settingChoices[id].slice(0, 1);
}
export function validSettings(v: unknown): v is WidgetSettings {
  if (!record(v)) return false;
  const keys = Object.keys(v);
  return (
    knownWidgets(keys) &&
    keys.every((id) => {
      const tokens = v[id];
      if (
        !Array.isArray(tokens) ||
        !settingChoices[id].includes(tokens[0]) ||
        tokens.length > settingLimit(id)
      )
        return false;
      const allowed = new Set([...appearance, ...contentControls(id)]);
      for (const token of tokens.slice(1)) {
        if (typeof token !== "string") return false;
        const [group, value, ...rest] = token.split(":");
        const key = group as Control;
        if (
          !allowed.delete(key) ||
          rest.length ||
          !value ||
          value === "default" ||
          !Object.hasOwn(widgetControls[key][1], value)
        )
          return false;
      }
      return true;
    })
  );
}
// Explicit heights are measured in CSS pixels. Widths are relative track weights.
export type HomeGeometry = {
  heights: Partial<Record<Widget, number>>;
  tracks: Partial<Record<(typeof homeColumns)[number], number>>;
  dials: Partial<Record<Widget, number>>;
};
export function validGeometry(value: unknown): value is HomeGeometry {
  if (!exactFields(value, ["heights", "tracks", "dials"])) return false;
  const within = (v: unknown, min: number, max: number, ids: readonly string[]) =>
    record(v) &&
    Object.entries(v).every(
      ([key, n]) => ids.includes(key) && typeof n === "number" && Number.isInteger(n) && n >= min && n <= max,
    );
  return (
    within(value.heights, 120, 2400, homeWidgetIds) &&
    within(value.tracks, 1, 10000, homeColumns) &&
    within(value.dials, 1, 10000, ["year", "deadline", "automationGauge", "goalGauge"])
  );
}
export type SharedLayout = {
  geometry?: HomeGeometry;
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
  if (!record(v)) return false;
  const keys = ["lanes", "hidden", "sizes"];
  if (Object.hasOwn(v, "settings")) {
    if (!validSettings(v.settings)) return false;
    keys.push("settings");
  }
  if (Object.hasOwn(v, "geometry")) {
    if (!validGeometry(v.geometry)) return false;
    keys.push("geometry");
  }
  if (!exactFields(v, keys)) return false;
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
  if (!homeColumns.every((c) => knownWidgets(lanes[c]))) return value;
  const ids = homeColumns.flatMap((c) => lanes[c] as Widget[]);
  if (
    ids.length < 5 ||
    ids.length >= homeWidgetIds.length ||
    !homeWidgetIds.slice(0, ids.length).every((id) => ids.includes(id))
  )
    return value;
  if (!value.hidden.every((id) => ids.includes(id)) || value.hidden.length === ids.length) return value;
  const added = homeWidgetIds.slice(ids.length);
  const additions = (lane: string) => added.filter((id) => isCard(id) && cards[id].lane === lane);
  const next = {
    ...value,
    lanes: {
      ...lanes,
      left: [
        ...(added.includes("quota") ? ["quota"] : []),
        ...(lanes.left as Widget[]),
        ...additions("left"),
      ],
      center: [
        ...(lanes.center as Widget[]),
        ...added.filter((id) => id === "projects" || id === "twin"),
        ...additions("center"),
      ],
      right: [
        ...(added.includes("todos") ? ["todos"] : []),
        ...(lanes.right as Widget[]),
        ...added.filter((id) => id === "custom" || id === "calendar"),
        ...additions("right"),
      ],
    },
    hidden: [...value.hidden, ...added],
  };
  return isSharedLayout(next) ? next : value;
}
