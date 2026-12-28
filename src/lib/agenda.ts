import { taskBlocks } from "./task-list";
import { routineDue } from "@shared/routine-plan";
import { calendarClock } from "./zoned";
import type { Connections } from "@shared/connections";
import type { Calendar, CalendarEvent } from "@shared/calendar";
import type { HomeDeadline } from "@shared/atlas-home";
import type { Planner } from "@shared/planner";
import type { Todo, Todos } from "@shared/todos";
import { scheduled } from "@shared/recurrence";
export { scheduled };

export const agendaLabels = {
  events: "Events",
  tasks: "Tasks",
  projects: "Projects",
  deadlines: "Deadlines",
  goals: "Goals",
  routines: "Routines",
  connected: "Connected tasks",
};
export type Layer = keyof typeof agendaLabels;
export type AgendaRow = {
  title: string;
  label: string;
  color: Calendar["color"];
  kind: Layer;
  series?: string;
  on?: string;
  project?: string;
  task?: Todo;
  scheduled?: boolean;
  planned?: boolean;
  event?: CalendarEvent;
  calendarDay?: string;
  id: string;
  time?: string;
  location?: string;
  end?: string;
};
// Only a real all-day calendar event claims the whole date. A planned
// task, routine or deadline is a reminder unless an actual time is saved.
export function agendaTime(row: Pick<AgendaRow, "time" | "kind">) {
  return row.time ?? (row.kind === "events" ? "All day" : "Anytime");
}
const tones = { ocean: "cyan", iris: "violet", mint: "mint", sunset: "amber", rose: "rose" } as const;
export function agendaFor(
  day: string,
  layers: Layer[],
  items: Calendar[],
  todos?: Todos,
  deadlines?: HomeDeadline[],
  planner?: Planner,
  after?: number,
  sources?: Connections,
  zone = calendarClock,
) {
  const rows: AgendaRow[] = [];
  const { start, end } = zone.bounds(day);
  const utc = Date.parse(day);
  if (layers.includes("events")) {
    const calendars: Pick<Calendar, "id" | "name" | "color" | "events">[] = items.filter((c) => c.visible);
    for (const s of sources?.sources ?? [])
      if (s.config.enabled && s.config.calendarVisible !== false && s.data?.calendar)
        calendars.push({
          id: "cloud-" + s.config.id,
          name: s.config.label,
          color: s.config.calendarColor ?? (s.config.source === "outlook" ? "blue" : "mint"),
          events: s.data.calendar,
        });
    for (const c of calendars)
      for (const [i, original] of c.events.entries()) {
        // Floating appointments retain local time on the viewing device, even
        // if a server imported the file in another time zone.
        if (original.floating && (original.start >= utc + 86400000 || original.end < utc)) continue;
        const e = original.floating
          ? {
              ...original,
              start: zone.floating(original.start),
              end: zone.floating(original.end),
            }
          : original;
        if (
          e.allDay
            ? e.start > utc || e.end <= utc
            : e.start >= end || Math.max(e.end, e.start + 1) <= Math.max(start, after ?? 0)
        )
          continue;
        rows.push({
          title: e.title,
          label: [c.name, e.free ? "Free" : e.tentative ? "Tentative" : ""].filter(Boolean).join(" · "),
          color: c.color,
          kind: "events",
          event: e,
          calendarDay: day,
          id: c.id + "-" + i,
          end: e.allDay ? undefined : e.end >= end ? "24:00" : zone.minute(e.end),
          time: e.allDay ? undefined : e.start < start ? "00:00" : zone.minute(e.start),
          location: e.location,
        });
      }
    for (const { data: e } of planner?.events ?? []) {
      function include(r: Pick<typeof e, "title" | "from" | "until" | "location">, on: string) {
        if (after && r.until && zone.instant(day + "T" + r.until, undefined, false) <= after) return;
        rows.push({
          title: r.title,
          label: e.project || "Local event",
          color: tones[e.color],
          kind: "events",
          id: e.repeat ? e.id + "~" + on : e.id,
          series: e.id,
          on: e.repeat ? on : undefined,
          time: r.from ?? undefined,
          end: r.until ?? undefined,
          location: r.location,
        });
      }
      if (
        (!e.ends || e.ends >= day) &&
        scheduled(e.day, day, e.repeat) &&
        !e.exceptions?.some((x) => x.on === day)
      )
        include(e, day);
      for (const x of e.exceptions ?? []) if (x.value?.day === day) include(x.value, x.on);
    }
  }
  if (layers.includes("tasks"))
    for (const t of todos?.items ?? []) {
      if (t.completedAt) continue;
      const due = t.dueDate === day;
      const planned = t.meta?.planned === day;
      const slots = taskBlocks(t).filter(b => b.day === day);
      const block = slots[0];
      if (!due && !planned && !block) continue;
      const labels = [
        block ? "Scheduled" : planned ? "Planned" : null,
        due ? "Due" + (t.meta?.time && block ? " " + t.meta.time : "") : null,
        t.project,
      ].filter(Boolean);
      rows.push({
        title: t.title,
        label: labels.join(" · "),
        kind: "tasks",
        color: block ? "cyan" : due ? "mint" : "blue",
        task: t,
        id: t.id,
        scheduled: !!block,
        planned,
        time: block?.from ?? (due ? (t.meta?.time ?? undefined) : undefined),
        end: block?.until,
      });
      // Repeated rows still act on the same task. Give each occurrence its
      // own render key without making a second copy of the task.
      for (const other of slots.slice(1)) {
        rows.push({ title: t.title, label: ["Scheduled", t.project].filter(Boolean).join(" · "),
          kind: "tasks", color: "cyan", task: t, id: t.id, scheduled: true, planned,
          time: other.from, end: other.until });
      }
    }
  if (layers.includes("connected")) {
    const localKeys = new Set(todos?.items.map((t) => t.external?.key).filter(Boolean));
    for (const s of sources?.sources ?? [])
      if (s.config.enabled) {
        for (const item of s.data?.items ?? []) {
          const key = s.config.source + ":" + item.key;
          if (!["task", "issue", "review"].includes(item.kind) || item.due !== day || localKeys.has(key))
            continue;
          rows.push({
            title: item.title,
            time: item.time,
            label: s.config.label + (s.error ? " · Last known" : " · Read only"),
            color: "cyan",
            kind: "connected",
            id: key,
          });
        }
      }
  }
  if (layers.includes("deadlines"))
    for (const d of deadlines ?? [])
      if (d.dueDate === day)
        rows.push({ title: d.title, label: "Deadline", color: "rose", kind: "deadlines", id: d.id });
  if (layers.includes("projects"))
    for (const p of todos?.projects ?? []) {
      if (p.archived) continue;
      for (const [i, m] of p.milestones.entries())
        if (m.date === day && !m.done)
          rows.push({
            title: m.title,
            label: "Milestone · " + p.name,
            color: "violet",
            kind: "projects",
            project: p.name,
            id: p.name + "~" + i,
          });
      if (p.target === day)
        rows.push({
          title: p.release || p.name,
          label: "Release · " + p.name,
          color: "violet",
          kind: "projects",
          project: p.name,
          id: p.name,
        });
    }
  if (layers.includes("goals"))
    for (const { data: g } of planner?.goals ?? [])
      if (!g.archived && g.due === day)
        rows.push({ title: g.title, label: "Goal", color: "amber", kind: "goals", id: g.id });
  if (layers.includes("routines")) {
    const recorded = new Set(planner?.checks.filter((c) => c.day === day).map((c) => c.id));
    for (const { data: r } of planner?.routines ?? [])
      if (!recorded.has(r.id) && routineDue(r, planner?.checks ?? [], day))
        rows.push({
          title: r.title,
          label: r.weeklyTarget ? "Flexible routine" : "Routine",
          color: "blue",
          kind: "routines",
          id: r.id,
          time: r.time ?? undefined,
        });
  }
  return rows.sort((a, b) => (a.time ?? "").localeCompare(b.time ?? ""));
}
