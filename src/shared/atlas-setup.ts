import { homeWidgetIds, type SharedHome, type SharedLayout } from "./atlas-home-preferences.js";

export const starterIds = ["overview", "focus", "planner"] as const;
export type StarterId = (typeof starterIds)[number];
export type AtlasSetup = { name: string; starter: StarterId };
export type AtlasSetupResult = { companyId: string; issuePrefix: string };
export const workspaceNameLimit = 64;

// The gallery and the saved layouts share a single source of truth. Hidden
// widgets still need a position so they can be enabled in the editor later.
type Enabled = "clock" | "year" | "deadline" | "focus" | "note" | "quota" | "todos" | "projects";
export const starterColumns: Record<StarterId, Record<keyof SharedLayout["lanes"], Enabled[]>> = {
  overview: { left: ["quota", "clock"], center: ["year", "deadline", "projects", "focus"], right: ["todos", "note"] },
  focus: { left: ["focus", "clock"], center: [], right: ["note"] },
  planner: { left: ["year", "deadline"], center: ["todos"], right: ["note"] },
};

export function starterHome(starter: StarterId): SharedHome {
  const { left, center, right } = starterColumns[starter];
  const visible = new Set<string>([...left, ...center, ...right]);
  const hidden = homeWidgetIds.filter(id => !visible.has(id));
  const lanes: SharedLayout["lanes"] = {
    left: [...left], center: [...center], right: [...right, "custom"],
  };
  if (!visible.has("todos")) lanes.right.unshift("todos");
  if (!visible.has("quota")) lanes.left.unshift("quota");
  if (!visible.has("clock")) lanes.left.push("clock");
  if (!visible.has("projects")) lanes.center.push("projects");
  if (!visible.has("focus")) lanes.center.push("focus");
  if (!visible.has("deadline")) lanes.center.push("year", "deadline");
  return { layout: { lanes, hidden, sizes: {} }, templates: [] };
}
