import { randomUUID } from "node:crypto";
import { digest, LocalError } from "./files";
import { defaultProjectColor, projectLimit, type Project } from "./shared/projects";
import { taskMeta, todoLimit, type Todos, type Todo } from "./shared/todos";
import { trackingSchema } from "./shared/tracking";
import {
  nameKey,
  planNotes,
  standing,
  taskNotes,
  nativePriority,
  type ProjectCopy,
} from "./shared/tracker-copy";

type Source = { project: string; source: string };
export function copyTracker(state: Todos & { trackerCopies?: Source[] }, copy: ProjectCopy, at: string) {
  const projects = state.projects ?? [];
  const tasks: Todo[] = [];
  const added: Project[] = [];
  const saved = (state.trackerCopies ?? []).filter((s) => projects.some((p) => p.id === s.project));
  if (
    projects.length + copy.records.length > projectLimit ||
    state.items.length + copy.records.reduce((n, r) => n + r.tasks.length, 0) > todoLimit
  )
    throw new LocalError(409, "Choose fewer projects or tasks. The selection exceeds the workspace limit.");
  const names = new Set(
    [
      ...projects.map((p) => p.name),
      ...state.items.map((t) => t.project),
      ...(state.reports ?? []).map((r) => r.project),
      ...(state.history ?? []).map((h) => h.name),
    ].map(nameKey),
  );
  for (const p of copy.records) {
    // Preserve duplicate detection across edits, without making old source ids
    // public or reviving stale device/agent grants after a project is removed.
    const source = digest(["atlas-projects/1", copy.company, p.id]);
    if (saved.some((r) => r.source === source))
      throw new LocalError(
        409,
        "A selected project was already imported. Check renamed and archived projects.",
      );
    if (names.has(nameKey(p.name)))
      throw new LocalError(
        409,
        "A project name is already in use. Review projects and unassigned task groups first.",
      );
    names.add(nameKey(p.name));
    const project = randomUUID();
    saved.push({ source, project });
    const ids = new Map(p.tasks.map((t) => [t.id, randomUUID()]));
    const { stage, priority, archived } = standing(p);
    for (const t of p.tasks) {
      tasks.push({
        id: ids.get(t.id)!,
        title: t.title,
        project: p.name,
        dueDate: t.due || null,
        createdAt: at,
        completedAt: t.completedAt,
        meta: taskMeta.parse({
          description: taskNotes(t),
          priority: nativePriority(t.priority),
          stage: t.state === "In progress" ? "doing" : t.state === "Blocked" ? "waiting" : "queue",
          depends: t.dependencies.map((id) => ids.get(id)!),
        }),
      });
    }
    added.push({
      id: project,
      name: p.name,
      priority,
      archived,
      color: defaultProjectColor(p.name),
      target: p.due || null,
      repository: "",
      release: "",
      cover: null,
      links: [],
      tracking: trackingSchema.parse({ description: planNotes(p), status: stage, method: "weighted" }),
      milestones: p.milestones.map((m) => {
        const linked = p.tasks.filter((t) => t.milestone === m.id).map((t) => ids.get(t.id)!);
        return {
          title: m.title,
          done: m.done,
          weight: m.weight,
          ...(linked.length ? { work: { mode: "automatic" as const, ids: linked } } : {}),
        };
      }),
    });
  }
  state.projects = [...added, ...projects];
  state.items.unshift(...tasks);
  state.trackerCopies = saved;
}
