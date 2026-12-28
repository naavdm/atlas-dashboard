import { z } from "zod";
import type { Todos } from "@shared/todos";

const pick = z.object({ name: z.string().max(48), id: z.string().uuid().optional() }).strict();
type Pick = z.infer<typeof pick>;
export const focusTargetKey = (id: string) => "atlas.focus-link:" + id;
export function focusTarget(id: string): Pick {
  try {
    const current = localStorage.getItem(focusTargetKey(id));
    if (current) return pick.parse(JSON.parse(current));
    // Older versions remembered just the project name.
    return pick.parse({ name: localStorage.getItem("atlas.focus-project:" + id) ?? "" });
  } catch {
    return { name: "" };
  }
}
export function selectFocusTarget(id: string, name: string, projectId?: string) {
  localStorage.setItem(focusTargetKey(id), JSON.stringify(pick.parse({ name, id: projectId })));
}
export function resolveFocusTarget(target: Pick, todos?: Todos): Pick {
  if (!todos || (!target.id && !target.name)) return target;
  const project = todos.projects?.find((p) => (target.id ? p.id === target.id : p.name === target.name));
  if (project) return { name: project.name, id: project.id };
  // Legacy labels are usable only if the workspace still includes them.
  // Never reuse a new project's name if the original ID disappeared.
  if (!target.id && todos.items.some((t) => t.project === target.name)) return target;
  return { name: "" };
}
