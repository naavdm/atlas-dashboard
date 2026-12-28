import { settingsSections } from "./sections";
import type { Planner } from "@shared/planner";
import { projectNames, type Todos } from "@shared/todos";
import type { HomeDeadlinesState } from "@shared/atlas-home";
import { providers, connectors, type Connections } from "@shared/connections";
import { getJobs } from "./operations";

// Build only while search is open. Keep notes, search text and labels in
// memory. Navigation uses record IDs for sensitive items.
export type Result = {
  id: string;
  title: string;
  kind: string;
  detail: string;
  hint?: string;
  body?: string;
};
export function searchIndex(
  pages: { title: string; id: string }[],
  todos?: Todos,
  planner?: Planner,
  sources?: Connections,
  deadlines?: HomeDeadlinesState,
) {
  const entries: Result[] = pages.map((p) => ({ id: p.id, title: p.title, detail: "", kind: "Page" }));
  function add(id: string, kind: string, title: string, detail: string, hint?: string, body?: string) {
    entries.push({ id, title, kind, detail, hint, body });
  }
  const projects = new Map(todos?.projects?.map((p) => [p.name, p]));
  for (const name of todos ? projectNames(todos) : []) {
    const p = projects.get(name);
    add(
      "projects",
      "Project",
      name,
      name,
      [p?.archived ? "Archived" : "", p?.category, p?.release, p?.target].filter(Boolean).join(" · "),
      [
        p?.tracking?.description,
        p?.priority,
        p?.repository,
        ...(p?.repositories ?? []),
        ...(p?.directories?.map((d) => d.label) ?? []),
      ]
        .filter(Boolean)
        .join(" "),
    );
    for (const m of p?.milestones ?? []) {
      add(
        "projects",
        "Milestone",
        m.title,
        name,
        [m.done ? "Completed" : "", name, m.date].filter(Boolean).join(" · "),
      );
    }
  }
  const namesById = new Map((todos?.projects ?? []).map((p) => [p.id, p.name]));
  for (const r of todos?.releases ?? []) {
    const name = namesById.get(r.projectId);
    if (name) add("projects", "Release", r.title, "open-release:" + r.id, name + " · " + r.day, r.notes);
  }
  for (const d of deadlines?.items ?? []) add("calendar", "Deadline", d.title, d.dueDate, d.dueDate);
  for (const { data: n } of planner?.notes ?? []) add("notes", "Note", n.title, n.id, n.project, n.body);
  for (const { data: e } of planner?.events ?? [])
    add("calendar", "Event", e.title, e.day + "~" + e.id, e.day, e.project + " " + e.location);
  for (const task of todos?.items ?? [])
    add(
      "tasks",
      "Task",
      task.title,
      task.id,
      [task.completedAt ? "Completed" : "", task.project, task.dueDate].filter(Boolean).join(" · "),
      [
        task.meta?.description,
        task.meta?.planned,
        task.meta?.block?.day,
        task.meta?.stage,
        task.meta?.priority,
        task.meta?.tags.join(" "),
        task.meta?.checklist.map((i) => i.title).join(" "),
      ].join(" "),
    );
  for (const { data: g } of planner?.goals ?? [])
    add("goals", "Goal", g.title, g.id, g.project, g.description);
  for (const { data: r } of planner?.routines ?? [])
    add("routines", "Routine", r.title, r.id, r.time ?? "", r.description);
  for (const { data: a } of planner?.agents ?? [])
    add("agents", "Agent", a.title, a.id, a.role, a.description);
  for (const { data: n } of planner?.links ?? []) add("notes", "Bookmark", n.title, "links:" + n.id);
  for (const { data: n } of planner?.counters ?? [])
    add("notes", "Counter", n.title, "counters:" + n.id, n.unit);
  for (const s of sources?.sources ?? [])
    add("integrations", "Connection", s.config.label, "manage:" + s.config.id, providers[s.config.source]);
  for (const job of getJobs(planner, sources))
    add("automations", "Automation", job.name, job.id, job.source, job.schedule);
  for (const [key, [name, keywords]] of Object.entries(settingsSections))
    add("settings", "Setting", name, key, undefined, keywords);
  for (const key of connectors) add("integrations", "Integration", providers[key], "catalog:" + key);
  return entries;
}
export const scopes = {
  all: "All",
  action: "Actions",
  tasks: "Tasks",
  projects: "Projects",
  calendar: "Calendar",
  notes: "Notes",
  goals: "Goals",
  routines: "Routines",
  agents: "Agents",
  automations: "Automations",
  integrations: "Integrations",
  settings: "Settings",
  page: "Pages",
} as const;
export type SearchScope = keyof typeof scopes;
export type Capture = "paste" | "task" | "note" | "focus" | "briefing" | "progress";

export const actions = [
  ["day", "Plan my day", "Review your work on Home", "today schedule tomorrow"],
  ["task", "New task", "Type >task followed by a title", "add to do capture"],
  ["note", "New note", "Type >note followed by a title", "write capture"],
  ["focus", "Focus session", "Set up or resume a timer", "pomodoro"],
  ["event", "New event", "Add to the local calendar", "schedule meeting"],
  ["progress", "Goal progress", "Record a measurement", "goal check in"],
  ["briefing", "Daily briefing", "Review today and what’s next", "agenda"],
  [
    "assistant",
    "Configure with AI",
    "Review a proposal before applying it",
    "setup codex claude hermes openclaw",
  ],
  ["guided", "Guided setup", "Personalize Home step by step", "onboarding"],
  ["quota", "Set up AI quota", "Choose a source or enter a reading", "allowance limits tokens"],
  ["calendar", "Connect a calendar", "View available integrations", "ics outlook google"],
  ["project", "Import a repository", "Review a project link", "project github gitlab bitbucket"],
  ["paste", "Paste a task list", "Review one task per line", "clipboard checklist bullets"],
  ["files", "Import tasks", "Review a file before adding tasks", "csv json"],
  ["recovery", "Backups and recovery", "Manage recovery points in Settings", "restore data export"],
] as const;
export type ActionId = (typeof actions)[number][0];
const commands: Result[] = actions.map(([detail, title, hint, body]) => ({
  id: "action",
  kind: "Action",
  detail,
  title,
  hint,
  body,
}));

// The index and its normalized fields are kept only for the life of this palette.
// Long note bodies are folded lazily. Changing the query reuses prior work.
const normalize = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}+/gu, "");
type Fields = { title: string; meta: string; body?: string };
const cache = new WeakMap<Result, Fields>();
function fields(row: Result) {
  let key = cache.get(row);
  if (!key) {
    const title = normalize(row.title);
    key = { title, meta: title + " " + normalize(row.kind + " " + (row.hint ?? "")) };
    cache.set(row, key);
  }
  return key;
}

export function searchEntries(index: Result[], query: string, filter: SearchScope = "all") {
  const text = query.trim();
  const scope = text.startsWith(">") ? "action" : filter;
  const source = scope === "action" ? commands : index;
  const phrase = scope === "action" ? text.replace(/^>\s*/, "") : text;
  if (scope === "action") {
    const capture = /^(task|note)\s+(.+)$/iu.exec(phrase);
    if (capture) {
      const match = commands.find((c) => c.detail === capture[1].toLowerCase())!;
      return { scope, rows: [{ ...match, hint: capture[2] }], draft: capture[2] };
    }
  }
  const q = normalize(phrase);
  const words = q.split(/\s+/);
  const buckets: Result[][] = [[], [], [], [], []];
  for (const r of source) {
    if (scope === "page" && r.kind !== "Page") continue;
    if (scope !== "all" && scope !== "page" && scope !== "action" && (r.id !== scope || r.kind === "Page"))
      continue;
    // Do not surface private record titles until someone searches or selects a category.
    if (!q) {
      if (scope !== "all" || r.kind === "Page") buckets[0].push(r);
      continue;
    }
    const key = fields(r);
    const { title, meta } = key;
    if (scope === "action") {
      // Keep short commands like “ai” from matching the middle of “daily”.
      const terms = (title + " " + r.body).split(/[^a-z0-9]+/);
      if (!words.every((word) => terms.some((term) => term.startsWith(word)))) continue;
    }
    if (title === q) buckets[0].push(r);
    else if (title.startsWith(q)) buckets[1].push(r);
    else if (title.includes(q)) buckets[2].push(r);
    else if (scope === "action" || words.every((w) => meta.includes(w))) buckets[3].push(r);
    else if (q.length >= 2 && r.body) {
      const body = (key.body ??= normalize(r.body));
      if (words.every((w) => meta.includes(w) || body.includes(w))) buckets[4].push(r);
    }
  }
  return { scope, rows: buckets.flat(), draft: scope === "action" ? "" : text };
}
