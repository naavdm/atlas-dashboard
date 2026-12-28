import type { SetupContent } from "./setup-plan";
import { existingLink, linkDetails, type SetupProjectLink } from "./setup-project";
import type { Planner } from "./planner";
import { projectLimit, defaultProjectColor } from "./projects";
import { copiedWork } from "./day-sources";
import { taskMeta, todoLimit, type DaySource, type Todos } from "./todos";

type Added = { kind: "routines" | "goals" | "jobs"; id: string };
export type SetupSnapshot = { todos: Todos; planner: Planner };
type Draft =
  | ({ ok: true; created: Added[]; task: string | null } & SetupSnapshot)
  | { ok: false; status: 400 | 409; message: string };

// The same projection powers the read-only preview and the confirmed journal
// command. Copy only collections receiving new rows. Existing records keep
// their identities and are never mutated. The server always issues fresh IDs.
export function setupDraft(
  { project, tasks = [], goal, routine, automation }: SetupContent,
  today: string,
  current: SetupSnapshot,
  at: string,
  nextId: () => string,
  projectId?: string,
  projectLink?: SetupProjectLink,
  fromTools: DaySource[] = [],
): Draft {
  const todos: Todos = {
    ...current.todos,
    items: [...current.todos.items],
    ...(project ? { projects: [...(current.todos.projects ?? [])] } : {}),
  };
  const planner: Planner = {
    ...current.planner,
    ...(routine ? { routines: [...current.planner.routines] } : {}),
    ...(goal ? { goals: [...current.planner.goals] } : {}),
    ...(automation ? { jobs: [...current.planner.jobs] } : {}),
  };

  const existing = projectId ? todos.projects?.find((p) => p.id === projectId && !p.archived) : undefined;
  if (projectId && (!existing || project))
    return {
      ok: false,
      status: 409,
      message: "This project is no longer available. Review the project before applying.",
    };
  const projectName = existing?.name ?? project?.name ?? "";
  const routineId = nextId(),
    goalId = nextId();
  if (
    todos.items.length + tasks.length + fromTools.length > todoLimit ||
    (project && (todos.projects?.length ?? 0) >= projectLimit) ||
    (routine && planner.routines.length >= 300) ||
    (goal && planner.goals.length >= 500) ||
    (automation && planner.jobs.length >= 250)
  )
    return {
      ok: false,
      status: 409,
      message: "These items would exceed your workspace limits. Review the list and free up space.",
    };
  if (projectLink && (!project || existingLink(projectLink, todos.projects ?? [])))
    return {
      ok: false,
      status: 409,
      message: "This link belongs to another project. Remove the link or choose a saved project instead.",
    };
  if (project) {
    const same = (name: string) => name.toLowerCase() === project.name.toLowerCase();
    if (todos.projects?.some((p) => same(p.name)) || todos.items.some((t) => same(t.project)))
      return {
        ok: false,
        status: 409,
        message:
          "This project already exists. Choose a new name or clear the proposed project to select an existing one.",
      };
    (todos.projects ??= []).unshift({
      id: nextId(),
      name: project.name,
      target: project.target ?? null,
      color: defaultProjectColor(project.name),
      cover: null,
      repository: "",
      ...linkDetails(projectLink),
      release: "",
      milestones: [],
      links: [],
    });
  }
  const lines = tasks.map((row) => ({
    id: nextId(),
    title: row.title,
    project: projectName,
    dueDate: row.due ?? null,
    createdAt: at,
    completedAt: null,
    meta: taskMeta.parse({
      planned: row.today ? today : (row.planned ?? null),
      minutes: row.minutes ?? 0,
      checklist: (row.checklist ?? []).map((title) => ({ title, done: false })),
      priority: row.priority ?? "normal",
      goal: goal?.source === "tasks" ? goalId : null,
    }),
  }));
  const copies = fromTools.map((item) =>
    copiedWork(item, nextId(), today, projectName, at, goal?.source === "tasks" ? goalId : undefined),
  );
  todos.items.unshift(...lines, ...copies);
  const created: Added[] = [];
  const times = { created: at, modified: at };
  if (routine) {
    planner.routines.unshift({
      ...times,
      data: {
        id: routineId,
        title: routine.title,
        start: today,
        archived: false,
        time: routine.time ?? null,
        description: "",
        color: "mint",
        schedule:
          routine.days === "daily"
            ? { unit: "day", every: 1 }
            : { unit: "week", every: 1, weekdays: routine.days === "weekdays" ? [0, 1, 2, 3, 4] : [5, 6] },
      },
    });
    created.push({ kind: "routines", id: routineId });
  }
  if (goal) {
    const linked = goal.source === "tasks";
    const source = linked
      ? ("linked" as const)
      : goal.source === "routine"
        ? ("habit" as const)
        : goal.source;
    const start = source === "habit" || source === "focus" || source === "linked" ? today : null;
    if (start && goal.due && goal.due < start)
      return { ok: false, status: 400, message: "Give your new goal a deadline from today onward." };
    planner.goals.unshift({
      ...times,
      data: {
        id: goalId,
        title: goal.title,
        source,
        color: "ocean",
        target: source === "focus" ? goal.target / 60 : goal.target,
        unit: { tasks: "tasks", routine: "check-ins", project: "%", focus: "hours", manual: "units" }[
          goal.source
        ],
        due: goal.due ?? null,
        description: "",
        start,
        project: source === "project" || source === "focus" ? projectName : "",
        routine: source === "habit" ? routineId : null,
        parent: null,
        archived: false,
      },
    });
    created.push({ kind: "goals", id: goalId });
  }
  if (automation) {
    const id = nextId();
    planner.jobs.unshift({
      ...times,
      data: {
        id,
        title: automation.title,
        schedule: automation.schedule,
        color: "iris",
        agent: "",
        description: "",
        next: null,
        history: [],
        enabled: false,
      },
    });
    created.push({ kind: "jobs", id });
  }
  return { ok: true, created, todos, planner, task: lines[0]?.id ?? copies[0]?.id ?? null };
}
