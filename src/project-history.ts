import { createHash } from "node:crypto";
import {
  historyLimit,
  sameInputs,
  type ProgressCalculation,
  type ProgressPoint,
} from "./shared/progress-history";
import { progress, milestoneKey } from "./shared/tracking";
import type { Todo, Todos } from "./shared/todos";

type Reading = Pick<ProgressPoint, "name" | "percent" | "basis"> & { calculation: ProgressCalculation };

// Compare the actual before and after states. Looking only at the retained
// timeline would create a new date on an unrelated edit in older workspaces
// with missing or trimmed history, or after a portable restore.
export function captureProgressBefore(state: Todos) {
  const values = new Map<string, Reading>();
  if (!state.projects?.length) return values;
  const groups = new Map<string, Todo[]>();
  for (const item of state.items) {
    const group = groups.get(item.project) ?? [];
    group.push(item);
    groups.set(item.project, group);
  }
  for (const p of state.projects) {
    const tasks = groups.get(p.name) ?? [];
    const { parts, method, basis, value: percent } = progress(p, tasks, state.reports);
    const keys = new Set(parts.map((part) => part.source));
    const weighted = keys.has("weighted");
    // A replacement task list or a new distribution of the same points
    // can have the same denominator. Store a comparison key, never the text.
    const scope = createHash("sha256")
      .update(
        JSON.stringify([
          keys.has("tasks") ? tasks.map((t) => t.id).sort() : null,
          weighted || keys.has("milestones")
            ? p.milestones.map((m) => JSON.stringify([
                m.title, weighted ? (m.weight ?? 1) : 1,
                ...(m.work ? [m.work.mode, !!m.work.needsReview, [...m.work.ids].sort()] : []),
              ])).sort()
            : null,
          keys.has("github") && p.tracking?.github ? milestoneKey(p.tracking.github) : null,
        ]),
      )
      .digest("hex")
      .slice(0, 24);
    values.set(p.name, { name: p.name, percent, basis, calculation: { method, parts, scope } });
  }
  return values;
}

export function addHistory(state: Todos, at: string, before: Map<string, Reading>) {
  const additions: ProgressPoint[] = [];
  const latest = new Map<string, ProgressPoint>();
  for (const row of state.history ?? []) if (!latest.has(row.name)) latest.set(row.name, row);
  for (const current of captureProgressBefore(state).values()) {
    const prior = before.get(current.name);
    if (
      prior &&
      prior.calculation.scope === current.calculation.scope &&
      sameInputs(prior.calculation, current.calculation)
    ) {
      // Restored records may contradict an older point. Distinguish the
      // date we noticed this from an actual change in project completion.
      const old = latest.get(current.name);
      if (
        old &&
        (old.percent !== current.percent ||
          (old.calculation &&
            (old.calculation.scope !== current.calculation.scope ||
              !sameInputs(old.calculation, current.calculation))))
      )
        additions.push({ ...current, at, reconciled: true });
    } else additions.push({ ...current, at });
  }
  if (!additions.length) return;
  const rows = [...additions, ...(state.history ?? [])];
  if (rows.length <= historyLimit) {
    state.history = rows;
    return;
  }
  // Keep the most recent pair for every project, including parked work.
  // Fill the rest of the shared budget with the newest remaining changes.
  const protectedRows = new Set<ProgressPoint>();
  const kept = new Map<string, number>();
  const known = new Set(state.projects?.map((project) => project.name));
  for (const row of rows) {
    // Older stores may predate restore-time ownership checks. Only named
    // projects receive reserved space. Other rows share the ordinary cap.
    if (!known.has(row.name)) continue;
    const n = kept.get(row.name) ?? 0;
    if (n >= 2) continue;
    protectedRows.add(row);
    kept.set(row.name, n + 1);
  }
  let remaining = historyLimit - protectedRows.size;
  state.history = rows.filter((row) => protectedRows.has(row) || remaining-- > 0);
}
