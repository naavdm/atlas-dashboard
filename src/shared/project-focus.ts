import type { Project } from "./projects";
import type { Tracking } from "./tracking";

export const focusRequests = ["main", "standard", "side", "pause", "resume"] as const;
export type FocusRequest = (typeof focusRequests)[number];
export type ProjectStanding = { priority: NonNullable<Project["priority"]>; stage: Tracking["status"] };
export type FocusEdit = {
  action: "setProjectFocus";
  projectId: string;
  projectName: string;
  choice: FocusRequest;
  requestId: string;
  expectedRevision: number;
};

export function currentStanding(p: Project): ProjectStanding {
  return { priority: p.priority ?? "normal", stage: p.tracking?.status ?? "active" };
}
export function equivalent(a: ProjectStanding, b: ProjectStanding) {
  return a.priority === b.priority && a.stage === b.stage;
}
export function requestedStanding(
  before: ProjectStanding,
  choice: FocusRequest,
): ProjectStanding | undefined {
  const { priority, stage } = before;
  if (stage === "released") return;
  switch (choice) {
    // Urgent work already belongs in the main group. Do not dilute its urgency.
    case "main":
      return { stage, priority: priority === "urgent" ? "urgent" : "high" };
    case "side":
      return { stage, priority: "low" };
    case "standard":
      return { stage, priority: "normal" };
    case "pause":
      if (stage !== "paused") return { priority, stage: "paused" };
      break;
    case "resume":
      if (stage === "paused") return { priority, stage: "active" };
      break;
  }
}
export function describeStanding({ priority, stage }: ProjectStanding) {
  const group = {
    urgent: "Main · urgent",
    high: "Main · high",
    normal: "Normal priority",
    low: "Side · low",
  }[priority];
  const state = {
    active: "In progress",
    planning: "Planning",
    paused: "Paused",
    blocked: "Blocked",
    released: "Released",
  }[stage];
  return group + " · " + state;
}
