import { homeWidgetIds, type SharedHome, type SharedLayout } from "./atlas-home-preferences.js";

import { cards, isCard } from "./cards";
export const starterIds = ["overview", "focus", "planner", "full", "developer", "daily"] as const;
export type StarterId = (typeof starterIds)[number];
export type AtlasSetup = { name: string; starter: StarterId };
export type AtlasSetupResult = { companyId: string; issuePrefix: string };
export const workspaceNameLimit = 64;

// The gallery and the saved layouts share a single source of truth. Hidden
// widgets still need a position so they can be enabled in the editor later.
type Enabled = (typeof homeWidgetIds)[number];
export const starterColumns: Record<StarterId, Record<keyof SharedLayout["lanes"], Enabled[]>> = {
  overview: {
    left: ["quota", "clock"],
    center: ["year", "deadline", "projects", "focus"],
    right: ["todos", "note"],
  },
  focus: { left: ["focus", "clock"], center: [], right: ["note"] },
  planner: { left: ["year", "deadline"], center: ["todos"], right: ["calendar", "note"] },
  developer: {
    left: ["status", "quota", "projects"],
    center: ["twin", "year", "automationGauge", "goalGauge", "deadline", "activity"],
    right: ["todos", "insight", "calendar"],
  },
  daily: {
    left: ["focus", "week"],
    center: ["briefing", "todos"],
    right: ["habits", "goalGauge", "year", "deadline", "notes"],
  },
  full: {
    left: ["quota", "projects", "clock"],
    center: ["twin", "year", "deadline", "focus"],
    right: ["todos", "calendar", "custom", "note"],
  },
};

export function starterHome(starter: StarterId, simple = false, firstDay = false): SharedHome {
  if (simple) {
    const { layout } = starterHome("planner");
    layout.lanes.left.unshift("focus", "clock");
    layout.lanes.center = layout.lanes.center.filter((x) => x !== "focus");
    layout.lanes.left = layout.lanes.left.filter((id, i) => i === layout.lanes.left.indexOf(id));
    layout.hidden = homeWidgetIds.filter((x) => !["clock", "focus", "todos", "note", "calendar"].includes(x));
    layout.settings = { todos: ["day"], calendar: ["today"] };
    layout.sizes = { todos: "large", clock: "small", note: "small" };
    if (firstDay) {
      // Keep My Day, the new project and today's calendar visible without
      // any external data. Reuse the normal layout and widget registry.
      layout.hidden = layout.hidden.filter((widget) => widget !== "projects");
      layout.lanes.left = ["projects", ...layout.lanes.left];
      layout.lanes.center = layout.lanes.center.filter((widget) => widget !== "projects");
      layout.settings.projects = ["list"];
    }
    return { layout, templates: [] };
  }
  const { left, center, right } = starterColumns[starter];
  const visible = new Set<string>([...left, ...center, ...right]);
  const hidden = homeWidgetIds.filter((id) => !visible.has(id));
  const lanes: SharedLayout["lanes"] = {
    left: [...left],
    center: [...center],
    right: [...right],
  };
  if (!visible.has("note")) lanes.right.push("note");
  if (!visible.has("custom")) lanes.right.push("custom");
  if (!visible.has("calendar")) lanes.right.push("calendar");
  if (!visible.has("todos")) lanes.right.unshift("todos");
  if (!visible.has("quota")) lanes.left.unshift("quota");
  if (!visible.has("clock")) lanes.left.push("clock");
  if (!visible.has("twin")) lanes.center.unshift("twin");
  if (!visible.has("projects")) lanes.center.push("projects");
  if (!visible.has("focus")) lanes.center.push("focus");
  if (!visible.has("deadline")) lanes.center.push("year", "deadline");
  for (const id of hidden) if (isCard(id)) lanes[cards[id].lane].push(id);
  const sizes: SharedLayout["sizes"] =
    starter === "developer"
      ? { insight: "small", activity: "small", status: "medium", twin: "medium" }
      : starter === "full"
        ? { clock: "small", custom: "small", focus: "small", note: "small", twin: "large", todos: "large" }
        : {};
  return { layout: { lanes, hidden, sizes }, templates: [] };
}
