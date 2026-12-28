import { useEffect, useRef, useState } from "react";
import type { Item } from "@shared/planner";
import { usePlannerData, useTodoData } from "./state";
import { ProjectField } from "./ui";

export type TimeContext = Pick<
  Item<"time">,
  "project" | "title" | "category" | "taskId" | "goalId" | "routineId"
>;

// Keep the identity selected when the draft was opened. A later name match
// may refer to a different project if the original was deleted and recreated.
export function useTimeProject(name: string) {
  const query = useTodoData();
  const lookup = (value: string) => ({
    id: query.data?.projects?.find((p) => p.name === value)?.id,
  });
  const [picked, set] = useState(() => (query.data ? lookup(name) : undefined));
  useEffect(() => {
    if (!picked && query.data) set(lookup(name));
  }, [name, picked, query.data]);
  const id = picked?.id;
  const project = id ? query.data?.projects?.find((p) => p.id === id) : undefined;
  const missing = !!id && !!query.data && !project;
  return {
    query,
    project: missing ? "" : (project?.name ?? name),
    projectId: missing ? undefined : id,
    missing,
    pick: (value: string) => set(lookup(value)),
  };
}

export function TimeLinks({
  value,
  change,
  free = false,
}: {
  value: TimeContext;
  change: (data: TimeContext) => void;
  free?: boolean;
}) {
  const { data } = useTodoData();
  const planner = usePlannerData().data;
  const [search, find] = useState("");
  const q = search.trim().toLowerCase();
  const tasks =
    data?.items.filter(
      (t) =>
        t.id === value.taskId ||
        ((!value.project || t.project === value.project) && (!q || t.title.toLowerCase().includes(q))),
    ) ?? [];
  const task = tasks.find((t) => t.id === value.taskId);
  // A task can suggest a goal. Once the person chooses a goal (including
  // “No goal”), changing tasks must never override that choice.
  const goalPicked = useRef(false);
  const ownGoal = goalPicked.current || (!!value.goalId && value.goalId !== task?.meta?.goal);
  const goals = planner?.goals.map((r) => r.data).filter((g) => !g.archived || g.id === value.goalId) ?? [];
  const routines =
    planner?.routines.map((r) => r.data).filter((r) => !r.archived || r.id === value.routineId) ?? [];
  const visible = tasks
    .filter((t) => t.id !== value.taskId)
    .sort((a, b) => +!!a.completedAt - +!!b.completedAt)
    .slice(0, 100);
  if (task) visible.unshift(task);
  const linked = [value.taskId, value.goalId, value.routineId].filter(Boolean).length;
  const [expanded,expand]=useState(!!linked);
  return (
    <>
      <ProjectField
        value={value.project}
        free={free}
        data={data ?? { items: [], revision: 0 }}
        change={(project) => {
          const keep = task?.project === project;
          change({
            ...value,
            project,
            taskId: keep ? value.taskId : undefined,
            goalId: keep || ownGoal ? value.goalId : undefined,
          });
        }}
      />
      <label>
        Category
        <input
          placeholder="Optional"
          value={value.category ?? ""}
          maxLength={48}
          onChange={(e) => change({ ...value, category: e.target.value })}
        />
      </label>
      {(!!data?.items.length || !!goals.length || !!routines.length || !!linked) && (
        <details className="st-fold" open={expanded} onToggle={e=>expand(e.currentTarget.open)}>
          <summary>Link to work{linked ? " · " + linked : ""}</summary>
          <div className="st-stack">
            {(tasks.length > 100 || !!search) && (
              <label>
                Find a task
                <input
                  type="search"
                  value={search}
                  onChange={(e) => find(e.target.value)}
                  placeholder="Search by title"
                />
              </label>
            )}
            {(!!data?.items.length || !!value.taskId) && (
              <label>
                Linked task
                <select
                  value={value.taskId ?? ""}
                  onChange={(e) => {
                    const selected = tasks.find((t) => t.id === e.target.value);
                    change({
                      ...value,
                      taskId: selected?.id,
                      project: selected?.project ?? value.project,
                      title:
                        (!value.title || value.title === task?.title.slice(0, 120)) && selected
                          ? selected.title.slice(0, 120)
                          : value.title,
                      goalId: ownGoal ? value.goalId : (selected?.meta?.goal ?? undefined),
                    });
                  }}
                >
                  <option value="">No task</option>
                  {value.taskId && !task && <option value={value.taskId}>Previous task unavailable</option>}
                  {visible.map((t) => (
                    <option value={t.id} key={t.id}>
                      {t.title}
                      {t.completedAt ? " · completed" : ""}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {tasks.length > 100 && (
              <small>Showing the first 100 matches. Search for a more specific title.</small>
            )}
            {(!!goals.length || !!value.goalId) && (
              <label>
                Linked goal
                <select
                  value={value.goalId ?? ""}
                  onChange={(e) => {
                    goalPicked.current = true;
                    change({ ...value, goalId: e.target.value || undefined });
                  }}
                >
                  <option value="">No goal</option>
                  {value.goalId && !goals.some((g) => g.id === value.goalId) && (
                    <option value={value.goalId}>Previous goal unavailable</option>
                  )}
                  {goals.map((g) => (
                    <option value={g.id} key={g.id}>
                      {g.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {(!!routines.length || !!value.routineId) && (
              <label>
                Linked routine
                <select
                  value={value.routineId ?? ""}
                  onChange={(e) => change({ ...value, routineId: e.target.value || undefined })}
                >
                  <option value="">No routine</option>
                  {value.routineId && !routines.some((r) => r.id === value.routineId) && (
                    <option value={value.routineId}>Previous routine unavailable</option>
                  )}
                  {routines.map((r) => (
                    <option value={r.id} key={r.id}>
                      {r.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <small>
              Links organize time without completing work or changing a goal’s measurement method.
            </small>
          </div>
        </details>
      )}
    </>
  );
}
