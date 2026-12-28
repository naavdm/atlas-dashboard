import { useMemo } from "react";
import { hostSnapshot, type HostSnapshot } from "@shared/host-trends";
import { workspaceRequest } from "../api/workspace";
import { systemSchema } from "@shared/connections";
import { failedChecks } from "@shared/status-checks";
import { activitySchema, type EventLine } from "@shared/activity";
import type { Planner } from "@shared/planner";
import { usePlannerData, useResource } from "./state";
import { active, useSources } from "./connections";
import { notices, observedRuns, outcomes } from "./operations";

async function readSystem(path: string, previous?: HostSnapshot) {
  return hostSnapshot(systemSchema.parse(await workspaceRequest(path)), previous);
}
export const useSystem = () => useResource<HostSnapshot>("system", systemSchema, true, 30000, readSystem);
export const bytes = (value: number | null) =>
  value === null
    ? "—"
    : value >= 1073741824
      ? (value / 1073741824).toFixed(1) + " GB"
      : Math.round(value / 1048576) + " MB";
export const duration = (seconds: number) => {
  const days = Math.floor(seconds / 86400),
    hours = Math.floor((seconds % 86400) / 3600),
    mins = Math.floor((seconds % 3600) / 60);
  return days ? days + "d " + hours + "h" : hours ? hours + "h " + mins + "m" : mins + "m";
};
export const areas: Record<string, string> = {
  home: "Home",
  tasks: "Tasks",
  projects: "Projects",
  calendar: "Calendar",
  routines: "Routines",
  widgets: "Widget builder",
  notes: "Notes",
  usage: "AI Usage",
  goals: "Goals",
  time: "Time",
  agents: "Agents",
  automations: "Automations",
  integrations: "Integrations",
};
const names = {
  rules: "project rule",
  rates: "model rate",
  allowances: "manual allowance",
  widgets: "widget",
  notes: "note",
  progress: "measurement",
  check: "routine log",
  goals: "goal",
  time: "time entry",
  usage: "usage",
  jobs: "tracker",
  agents: "agent profile",
  assignments: "session assignment",
  links: "bookmark",
  routines: "routine",
  events: "event",
  counters: "counter",
};
const route = {
  rules: "usage",
  rates: "usage",
  allowances: "usage",
  widgets: "widgets",
  notes: "notes",
  progress: "goals",
  check: "routines",
  goals: "goals",
  time: "time",
  usage: "usage",
  jobs: "automations",
  agents: "agents",
  assignments: "usage",
  links: "notes",
  routines: "routines",
  events: "calendar",
  counters: "notes",
};
export type Line = EventLine & { failed?: boolean };
function logs(p: Planner): Line[] {
  const records = new Map<string, string>();
  for (const rows of [
    p.goals,
    p.widgets,
    p.notes,
    p.routines,
    p.events,
    p.counters,
    p.links,
    p.jobs,
    p.agents,
    p.time,
  ]) {
    for (const { data: r } of rows) records.set(r.id, r.title);
  }
  const lines: Line[] = p.audit.map((row) => ({
    at: Date.parse(row.at),
    area: route[row.kind],
    action: { created: "Added", updated: "Updated", removed: "Removed" }[row.action] + " " + names[row.kind],
    target: records.get(row.id),
  }));
  for (const { data: j } of p.jobs)
    for (const h of j.history)
      lines.push({
        at: Date.parse(h.at),
        area: "automations",
        action: outcomes[h.result],
        target: j.title,
        ref: j.id,
        failed: h.result === "failed",
      });
  return lines;
}
export function useActivity() {
  const query = useResource("activity", activitySchema, true, 60000),
    sources = useSources(),
    planner = usePlannerData();
  const lines = useMemo(() => {
    const rows: Line[] = [...(query.data ?? []), ...(planner.data ? logs(planner.data) : [])];
    for (const s of active(sources.data)) {
      for (const at of failedChecks(s))
        rows.push({
          at,
          area: "integrations",
          action: s.config.source === "site" ? "Website check failed" : "Service check failed",
          target: s.config.label,
          ref: "manage:" + s.config.id,
          failed: true,
        });
      if (s.error && s.checked)
        rows.push({
          at: s.checked,
          area: "integrations",
          action: "Refresh failed",
          target: s.config.label,
          ref: "manage:" + s.config.id,
          failed: true,
        });

      for (const report of s.data?.reports ?? [])
        rows.push({
          at: Date.parse(report.observedAt),
          area: "projects",
          target: report.project,
          action: "Report from " + report.agent,
          ref: report.project,
        });
    }
    for (const r of observedRuns(sources.data))
      rows.push({
        at: Date.parse(r.at),
        area: "automations",
        action: r.source + " · " + (r.notice ? notices[r.notice] : outcomes[r.result]),
        target: r.name,
        ref: r.id,
        failed: r.result === "failed" || r.notice === "delivery-failed",
      });
    return rows.sort((a, b) => b.at - a.at).slice(0, 4000);
  }, [query.data, sources.data, planner.data]);
  return { query, planner, sources, lines };
}
