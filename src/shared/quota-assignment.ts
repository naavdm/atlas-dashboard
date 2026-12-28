import type { PlannerChange } from "./planner";
import type { Project } from "./projects";
import type { SessionLink } from "./session-link";

type Target = Pick<SessionLink, "source" | "origin" | "session">;
type Choice = Pick<Project, "name" | "id" | "archived">;

export function quotaAssignment(target: Target, prior: SessionLink | undefined, choice: Choice, id: string) {
  const { source, origin, session } = target;
  if (!origin || !session || (source !== "codex" && source !== "claude") || choice.archived || !choice.name)
    return;
  if (prior && (prior.project || prior.origin !== origin || prior.source !== source || prior.session !== session))
    return;
  const data: SessionLink = { source, origin, session, id: prior?.id ?? id, project: choice.name, jobId: prior?.jobId };
  return { action: "assignments", projectId: choice.id ?? null, data } satisfies PlannerChange;
}

// An assignment without a project can already hold an automation. Only
// reverse our own project change, never a newer edit or another reader's link.
export function undoQuotaAssignment(saved: SessionLink, current?: SessionLink): PlannerChange | undefined {
  if (!current || !saved.project || !saved.origin || saved.id !== current.id || saved.origin !== current.origin ||
      saved.source !== current.source || saved.session !== current.session || saved.project !== current.project ||
      saved.jobId !== current.jobId) return;
  return saved.jobId
    ? { action: "assignments", data: { ...current, project: "" } }
    : { action: "remove", collection: "assignments", id: saved.id };
}
