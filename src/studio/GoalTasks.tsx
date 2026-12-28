import { useMemo, useState } from "react";
import { visibleBlock } from "../lib/task-list";
import { Link2, Plus } from "lucide-react";
import type { Goal, Planner } from "@shared/planner";
import type { Todo, Todos } from "@shared/todos";
import { counted } from "@shared/wording";
import { dateKey, goalTaskDay } from "./metrics";
import { dayLabel, go, usePlannerData, useStudio, useTasks } from "./state";
import { ErrorLine, Fold, Modal, Panel } from "./ui";
import "./goal-tasks.css";

function taskInfo(g: Goal, t: Todo, today: string) {
  const block = visibleBlock(t,today);
  const completed = t.completedAt && dateKey(t.completedAt);
  return [
    t.project,
    completed
      ? "Done " + dayLabel(completed, true)
      : block
        ? dayLabel(block.day) + " · " + block.from + "–" + block.until
        : t.meta?.planned
          ? "Planned " + dayLabel(t.meta.planned)
          : t.dueDate
            ? "Due " + dayLabel(t.dueDate)
            : "Open",
    completed &&
      (g.source === "linked" || g.source === "tasks") &&
      (g.start && completed < g.start ? "Before start" : completed > today ? "After today" : ""),
    t.repeat && "Repeats",
  ]
    .filter(Boolean)
    .join(" · ");
}

function TaskList({ goal, tasks }: { goal: Goal; tasks: Todo[] }) {
  const { today } = useStudio();
  const [limit, show] = useState(20);
  return (
    <>
      {tasks.slice(0, limit).map((t) => (
        <button key={t.id} className="st-row" onClick={() => go("tasks", t.id)}>
          <span className="goal-task-text grow">
            <strong>{t.title}</strong>
            <small>{taskInfo(goal, t, today)}</small>
          </span>
          {goalTaskDay(goal, t, today) && <small className="st-good">Counted</small>}
        </button>
      ))}
      {tasks.length > limit && (
        <button className="st-link" onClick={() => show((n) => n + 20)}>
          Show more tasks
        </button>
      )}
    </>
  );
}

const same = (left: unknown, right: unknown) =>
  left === right || JSON.stringify(left) === JSON.stringify(right);

function TaskLinks({ goal, planner, close }: { goal: Goal; planner: Planner; close: () => void }) {
  const { today } = useStudio();
  const { data, save, busy, error, setError, lastConflict } = useTasks();
  const query = usePlannerData();
  const [snapshot, review] = useState(goal);
  const [search, find] = useState("");
  const [scope, filter] = useState("all");
  const [limit, show] = useState(40);
  // Only changed rows are submitted. Keep the reviewed task versions so
  // a background refresh can never silently invert the owner's selection.
  const [changes, select] = useState(new Map<string, Todo>());
  const rows = useMemo(() => {
    const priority = (t: Todo) =>
      t.meta?.goal === goal.id
        ? 0
        : t.meta?.goal
          ? 4
          : t.completedAt
            ? 3
            : t.meta?.block || t.meta?.planned
              ? 1
              : 2;
    return data.items.slice().sort((a, b) => priority(a) - priority(b));
  }, [data.items, goal.id]);
  const byId = new Map(rows.map((t) => [t.id, t]));
  const names = new Map(planner.goals.map(({ data: g }) => [g.id, g.title]));
  const changed = [...changes].filter(([id, t]) => !same(byId.get(id), t));
  const stale = !same(goal, snapshot) || !!changed.length;
  const assigned = (t: Todo) => t.meta?.goal === goal.id;
  const checked = (t: Todo) => assigned(t) !== changes.has(t.id);
  const searchTerm = search.trim().toLowerCase();
  const matches = rows.filter((t) => {
    if (scope === "changes") return changes.has(t.id);
    if (scope === "linked" && !assigned(t)) return false;
    if (scope === "open" && t.completedAt) return false;
    if (scope === "done" && !t.completedAt) return false;
    return (
      !searchTerm ||
      [t.title, t.project, ...(t.meta?.tags ?? [])].join(" ").toLowerCase().includes(searchTerm)
    );
  });
  const added = [...changes.values()].filter((t) => !assigned(t)).length;
  const repeats = [...changes.values()].some((t) => t.repeat);
  const removed = changes.size - added;
  const completed =
    goal.source === "linked" ? rows.filter((t) => goalTaskDay(goal, t, today, checked(t))).length : null;
  async function apply() {
    if (!changes.size || stale || busy || goal.archived) return;
    const ok = await save(
      {
        action: "batch",
        ids: [...changes.keys()],
        patch: { toggleGoal: goal.id, expectedPlanner: planner.revision },
      },
      data.revision,
    );
    if (ok) close();
    else if (lastConflict.current) await query.refetch();
  }
  return (
    <Modal title="Link tasks" close={close} busy={busy}>
      <div className="st-stack goal-picker">
        <div>
          <strong>{goal.title}</strong>
          <small>
            {goal.source === "linked"
              ? "Completed tasks count immediately" +
                (goal.start ? " from " + dayLabel(goal.start, true) : "") +
                "."
              : goal.source === "linkedTime"
                ? "New time entries started from these tasks suggest this goal. Past entries stay unchanged."
                : "Links organize work. Your chosen progress calculation stays the same."}{" "}
            Each task can link to one goal.
          </small>
        </div>
        <div className="st-fields">
          <input
            type="search"
            data-focus
            aria-label="Find tasks to link"
            placeholder="Task, project or label…"
            value={scope === "changes" ? "" : search}
            disabled={scope === "changes"}
            onChange={(e) => {
              find(e.target.value);
              show(40);
            }}
          />
          <select
            aria-label="Show tasks"
            value={scope}
            onChange={(e) => {
              filter(e.target.value);
              show(40);
            }}
          >
            <option value="all">All tasks</option>
            <option value="open">Open</option>
            <option value="done">Completed</option>
            <option value="linked">Already linked</option>
            <option value="changes">My changes · {changes.size}</option>
          </select>
        </div>
        <div className="goal-options" role="group" aria-label="Available tasks">
          {matches.slice(0, limit).map((t) => {
            const other = t.meta?.goal && !assigned(t) ? t.meta.goal : null;
            const changed = changes.has(t.id);
            const info = "goal-item-" + t.id;
            return (
              <label key={t.id} className="st-check" data-pending={changed}>
                <input
                  type="checkbox"
                  checked={checked(t)}
                  aria-label={t.title}
                  aria-describedby={info}
                  disabled={busy || !!other || (!changed && changes.size >= 500)}
                  onChange={() => {
                    const next = new Map(changes);
                    if (changed) next.delete(t.id);
                    else next.set(t.id, t);
                    select(next);
                    setError("");
                  }}
                />
                <span className="goal-task-text grow">
                  <strong>{t.title}</strong>
                  <small id={info}>
                    {taskInfo(goal, t, today)}
                    {other && " · Edit task to switch from " + (names.get(other) ?? "another goal")}
                    {changed && (assigned(t) ? " · Unlink" : " · Link")}
                  </small>
                </span>
              </label>
            );
          })}
          {matches.length > limit && (
            <button className="st-link" onClick={() => show((n) => n + 40)}>
              Show more tasks
            </button>
          )}
          {!matches.length && (
            <small>{scope === "changes" ? "No changes selected." : "No matching tasks."}</small>
          )}
        </div>
        {repeats && (
          <small role="status">The next occurrence of a repeating task inherits this selection.</small>
        )}
        {changes.size >= 500 && <small role="status">Save these 500 changes before selecting more.</small>}
        {stale && !busy ? (
          <div className="st-alert" role="alert">
            Saved tasks or goals changed. Review the current list before saving.
            <button
              className="st-link"
              onClick={() => {
                const next = new Map(changes);
                for (const [id] of changed) next.delete(id);
                select(next);
                review(goal);
                setError("");
                filter("all");
                find("");
                show(40);
              }}
            >
              Refresh and drop changed selections
            </button>
          </div>
        ) : (
          <ErrorLine error={error} />
        )}
        <footer className="st-actions">
          <small role="status">
            {stale
              ? "Review required"
              : [
                  added && "Link " + added,
                  removed && "Unlink " + removed,
                  completed !== null && completed + " / " + goal.target + " completed",
                ]
                  .filter(Boolean)
                  .join(" · ") || counted(matches.length, "task")}
          </small>
          <button
            type="button"
            className="st-btn primary"
            disabled={!changes.size || busy || stale || goal.archived}
            onClick={apply}
          >
            {busy ? "Saving…" : "Save links"}
          </button>
        </footer>
      </div>
    </Modal>
  );
}

export function GoalTasks({
  goal,
  planner,
  todos,
  add,
}: {
  goal: Goal;
  planner: Planner;
  todos: Todos;
  add: () => void;
}) {
  const { today } = useStudio();
  const [picking, pick] = useState(false);
  const assigned = todos.items.filter((t) => t.meta?.goal === goal.id);
  const automatic = goal.source === "tasks";
  const countedTasks = automatic ? todos.items.filter((t) => goalTaskDay(goal, t, today)) : [];
  return (
    <Panel
      title="Linked tasks"
      className="goal-tasks"
      tools={
        !goal.archived && (
          <div className="st-tools">
            {!!todos.items.length && (
              <button className="st-link" onClick={() => pick(true)}>
                <Link2 size={15} />
                Link tasks
              </button>
            )}
            <button className="st-link" onClick={add}>
              <Plus size={16} />
              Add task
            </button>
          </div>
        )
      }
    >
      {goal.source === "linkedTime" ? (
        <small>
          Timers started from these tasks suggest this goal. Only saved time linked to the goal counts.
        </small>
      ) : automatic ? (
        <small>Matching completed tasks count automatically, even without a direct link.</small>
      ) : goal.source !== "linked" ? (
        <small>To count these tasks directly, choose Tasks assigned to this goal in Edit goal.</small>
      ) : (
        !assigned.length && (
          <small>
            {goal.archived
              ? "No linked tasks."
              : "Link existing tasks or add one to start tracking completions."}
          </small>
        )
      )}
      <TaskList goal={goal} tasks={assigned} />
      {automatic && !!countedTasks.length && (
        <Fold title={counted(countedTasks.length, "task") + " counted automatically"}>
          <TaskList goal={goal} tasks={countedTasks} />
        </Fold>
      )}
      {picking && !goal.archived && <TaskLinks goal={goal} planner={planner} close={() => pick(false)} />}
    </Panel>
  );
}
