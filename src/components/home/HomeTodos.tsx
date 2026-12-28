import { TaskTimerButton } from "../../studio/Stopwatch";
import { TopThreeButton } from "../../studio/TopThree";
import { HomePageLink } from "./HomePageLink";
import { dayLabel, useStudio, useTodoData } from "../../studio/state";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Check, ChevronRight, ListChecks, Plus, Trash2, X } from "lucide-react";
import { workspaceRequest, WorkspaceRequestError } from "../../api/workspace";
import { localDate } from "../../lib/atlas-home";
import { calendarClock } from "../../lib/zoned";
import { visibleBlock, dailyPicks, prioritiesFirst, inMyDay, nextDay, taskLists } from "../../lib/task-list";
import { defaultProjectColor } from "@shared/projects";
import { nextOccurrence, repeatLabel, weekday, type Repeat } from "@shared/recurrence";
import { TaskRepeat, TaskRepeatLabel } from "./TaskRepeat";
import { taskMeta, todosSchema, type Todo, type TodoCommand } from "@shared/todos";
import { useChoices } from "./widget-options";
import { useTaskFeedback } from "../../studio/useTaskFeedback";
import "./todos.css";

type View = "day" | "open" | "today" | "done" | "projects";
type Draft = Pick<Todo, "title" | "project" | "dueDate" | "id"> & {
  planned: string | null;
  creating: boolean;
  revision: number;
  completed: boolean;
  repeat: Repeat | null;
};
type Change<T = TodoCommand> = T extends TodoCommand ? Omit<T, "expectedRevision" | "requestId"> : never;

function dueLabel(date: string, today: string, tomorrow: string) {
  if (date === today) return "Today";
  if (date === tomorrow) return "Tomorrow";
  return dayLabel(date, date.slice(0, 4) !== today.slice(0, 4));
}

function summarize(items: Todo[], today: string) {
  const groups = new Map<string, { name: string; total: number; done: number; late: number }>();
  for (const task of items) {
    const row = groups.get(task.project) ?? { name: task.project, total: 0, done: 0, late: 0 };
    row.total++;
    if (task.completedAt) row.done++;
    else if (task.dueDate && task.dueDate < today) row.late++;
    groups.set(task.project, row);
  }
  return [...groups.values()].sort((a, b) => b.late - a.late || a.name.localeCompare(b.name));
}

export type PlanJump = { view: "day" | "open"; date: string };
export function HomeTodos({ companyId, now, jump }: { companyId: string; now: number; jump?: PlanJump }) {
  const [start] = useChoices("todos");
  return (
    <TodoPanel
      key={companyId + start}
      companyId={companyId}
      now={now}
      jump={jump}
      initial={
        start === "day" || start === "projects" || start === "today" || start === "done" ? start : "open"
      }
    />
  );
}

function TodoPanel({
  companyId,
  now,
  initial,
  jump,
}: {
  companyId: string;
  now: number;
  initial: View;
  jump?: PlanJump;
}) {
  const { prefs, timeZone } = useStudio();
  const { feedback, confirmTask } = useTaskFeedback();
  const listId = useId();
  const key = ["atlas-home", "todos", companyId];
  const endpoint = "/atlas/owner/todos/" + encodeURIComponent(companyId);
  const cache = useQueryClient();
  const [view, changeView] = useState<View>(initial);
  const hideDetails = useChoices("todos").includes("meta:off");
  const [limit, setLimit] = useState(30);
  function setView(next: View) {
    setLimit(30);
    changeView(next);
  }
  const [filter, setFilter] = useState<{name: string; id?: string} | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [warning, setWarning] = useState("");
  const pending = useRef<{ signature: string; requestId: string; expectedRevision: number } | null>(null);
  const query = useTodoData();
  const state = query.data;
  const items = state?.items ?? [];
  const today = useMemo(() => localDate(now, timeZone), [now, timeZone]);
  const tomorrow = nextDay(today);
  const savedProjects = state?.projects;
  const colors = useMemo(() => new Map(savedProjects?.map((p) => [p.name, p.color])), [savedProjects]);
  const color = (project: string) => colors.get(project) ?? defaultProjectColor(project);
  // Typing in the inline editor only changes the draft. Reuse the list
  // ordering and project options until the saved snapshot or day changes.
  const projects = useMemo(() => summarize(items, today), [items, today]);
  const editing = !!draft;
  const suggestions = useMemo(() => {
    if (!editing) return null;
    const names = new Set([...(savedProjects ?? []).map((p) => p.name), ...projects.map((p) => p.name)]);
    return [...names].filter(Boolean).map((name) => <option key={name} value={name} />);
  }, [editing, savedProjects, projects]);
  const selected = filter?.id ? state?.projects?.find((p) => p.id === filter.id)?.name : filter?.name;
  const active = selected !== undefined && projects.some((p) => p.name === selected) ? selected : null;
  const lists = useMemo(() => taskLists(items, active, today), [items, active, today]);
  const picks = useMemo(() => dailyPicks(state, today), [state, today]);
  const rows = useMemo(() => view === "projects" ? [] : view === "day" || view === "open"
    ? prioritiesFirst(lists[view], picks) : lists[view], [lists, view, picks]);

  const tabs = useRef<HTMLDivElement>(null);
  const lastJump = useRef<PlanJump | undefined>(undefined);
  useEffect(() => {
    if (!jump || jump === lastJump.current || !state || draft || jump.date !== today) return;
    lastJump.current = jump;
    setFilter(null);
    setView(jump.view);
    const target = tabs.current?.querySelector<HTMLButtonElement>('[data-view="' + jump.view + '"]');
    target?.focus({ preventScroll: true });
    // Revealing the tab alone can leave every new task below the fold on
    // a stacked Home. Keep the saved widget order and reveal the panel.
    const panel = target?.closest<HTMLElement>(".tasks-panel");
    const viewport = panel?.closest<HTMLElement>("#main-content");
    const tall = panel && panel.offsetHeight > (viewport?.clientHeight ?? window.innerHeight);
    (panel ?? target)?.scrollIntoView({ block: tall ? "start" : "nearest", inline: "nearest" });
  }, [jump, state, draft, today]);

  function edit(task?: Todo) {
    if (!state) return;
    setConfirm(false);
    setWarning("");
    setDraft({
      planned: task ? (task.meta?.planned ?? null) : view === "day" ? today : null,
      creating: !task,
      id: task?.id ?? crypto.randomUUID(),
      revision: state.revision,
      title: task?.title ?? "",
      project: task?.project ?? active ?? "",
      completed: !!task?.completedAt,
      repeat: task?.repeat ?? null,
      dueDate: task ? task.dueDate : view === "today" ? today : null,
    });
  }

  function changeDate(dueDate: string | null) {
    if (!draft) return;
    let repeat = draft.repeat;
    if (dueDate && repeat?.unit === "month") repeat = { ...repeat, day: Number(dueDate.slice(-2)) };
    if (
      dueDate &&
      repeat?.unit === "week" &&
      repeat.weekdays.length === 1 &&
      draft.dueDate &&
      repeat.weekdays[0] === weekday(draft.dueDate)
    )
      repeat = { ...repeat, weekdays: [weekday(dueDate)] };
    setDraft({ ...draft, dueDate, repeat });
  }

  async function save(change: Change) {
    if (busy || !state) return;
    setBusy(true);
    setWarning("");
    const signature = JSON.stringify(change);
    if (pending.current?.signature !== signature) {
      pending.current = {
        signature,
        requestId: crypto.randomUUID(),
        expectedRevision: draft && !draft.creating ? draft.revision : state.revision,
      };
    }
    const { requestId, expectedRevision } = pending.current;
    try {
      const result = todosSchema.parse(
        await workspaceRequest(endpoint, "POST", { ...change, requestId, expectedRevision }),
      );
      await cache.cancelQueries({ queryKey: key });
      cache.setQueryData(key, result);
      void cache.invalidateQueries({ queryKey: ["atlas-home", "activity", companyId] });
      pending.current = null;
      if (change.action === "complete") confirmTask(change.done);
      if (change.action === "create" || change.action === "edit") {
        const updated = result.items.find((t) => t.id === change.id);
        setView(
          updated?.completedAt
            ? "done"
            : view === "day" && updated && inMyDay(updated, today)
              ? "day"
              : view === "today" && updated?.dueDate === today
                ? "today"
                : "open",
        );
        if (updated?.project !== active) setFilter(null);
      }
      setDraft(null);
    } catch (error) {
      if (error instanceof WorkspaceRequestError && error.status < 500) pending.current = null;
      setWarning(
        error instanceof WorkspaceRequestError
          ? error.message
          : "Couldn’t confirm the change. Check the list and retry.",
      );
      await cache.invalidateQueries({ queryKey: key });
    } finally {
      setBusy(false);
    }
  }

  const stale = draft && !draft.creating && state && draft.revision !== state.revision;
  const invalidRepeat =
    draft?.repeat && (!draft.dueDate || !nextOccurrence(draft.dueDate, today, draft.repeat));
  return (
    <section className="home-panel tasks-panel" aria-label="To-dos">
      <header className="home-panel-heading">
        <h2>
          <HomePageLink to="tasks" enabled={!draft}>
            <ListChecks size={18} aria-hidden /> To-dos
          </HomePageLink>
        </h2>
        {feedback}
        {!draft && <TopThreeButton home disabled={busy || !state} />}
        {!draft && (
          <button
            className="task-add"
            aria-label="Add to-do"
            disabled={busy || !state}
            onClick={() => edit()}
          >
            <Plus size={16} /> Add
          </button>
        )}
      </header>
      {query.isPending && <p>Loading tasks…</p>}
      {query.isError && (
        <p role="alert">
          Couldn’t refresh tasks. <button onClick={() => void query.refetch()}>Retry</button>
        </p>
      )}
      {warning && <p role="alert">{warning}</p>}
      {draft ? (
        <form
          className="task-form"
          onKeyDown={(e) => {
            if (e.key === "Escape" && !busy) setDraft(null);
          }}
          onSubmit={(e) => {
            e.preventDefault();
            if (confirm || stale || invalidRepeat || !draft.title.trim()) return;
            const { id, title, project, dueDate, repeat, planned } = draft;
            const prior = items.find((t) => t.id === id)?.meta;
            void save({
              action: draft.creating ? "create" : "edit",
              id,
              title,
              project,
              dueDate,
              repeat,
              ...(draft.creating || planned !== (prior?.planned ?? null)
                ? {
                    meta: taskMeta.parse({
                      ...(draft.creating ? { priority: prefs.priority } : prior),
                      planned,
                    }),
                  }
                : {}),
            });
          }}
        >
          <label>
            Task
            <input
              disabled={busy || confirm}
              autoFocus
              required
              maxLength={160}
              value={draft.title}
              placeholder="What needs doing?"
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
          </label>
          <div className="task-fields">
            <label>
              Project
              <input
                disabled={busy || confirm}
                list={listId}
                maxLength={48}
                placeholder="Optional"
                value={draft.project}
                onChange={(e) => setDraft({ ...draft, project: e.target.value })}
              />
            </label>
            <datalist id={listId}>{suggestions}</datalist>
            <label>
              Due date
              <input
                disabled={busy || confirm}
                required={!!draft.repeat}
                type="date"
                min="2000-01-01"
                max="2199-12-31"
                value={draft.dueDate ?? ""}
                onChange={(e) => changeDate(e.target.value || null)}
              />
            </label>
          </div>
          <div className="task-dates" role="group" aria-label="Quick due date">
            {(
              [
                ["Today", today],
                ["Tomorrow", tomorrow],
                ["No date", null],
              ] as const
            ).map(([label, date]) => (
              <button
                type="button"
                key={label}
                disabled={busy || confirm || (!!draft.repeat && !date)}
                aria-pressed={draft.dueDate === date}
                onClick={() => changeDate(date)}
              >
                {label}
              </button>
            ))}
          </div>
          {!draft.completed && (
            <div className="task-fields">
              <label>
                Planned day
                <input
                  type="date"
                  disabled={busy || confirm}
                  min="2000-01-01"
                  max="2199-12-31"
                  value={draft.planned ?? ""}
                  onChange={(e) => setDraft({ ...draft, planned: e.target.value || null })}
                />
              </label>
              <button
                type="button"
                className="task-add task-plan"
                disabled={busy || confirm}
                aria-pressed={draft.planned === today}
                onClick={() => setDraft({ ...draft, planned: draft.planned === today ? null : today })}
              >
                {draft.planned === today ? "Clear plan" : "Plan today"}
              </button>
            </div>
          )}
          {!draft.completed && (
            <TaskRepeat
              today={today}
              dueDate={draft.dueDate}
              repeat={draft.repeat}
              disabled={busy || confirm}
              onChange={(repeat) =>
                setDraft({ ...draft, repeat, dueDate: repeat ? (draft.dueDate ?? today) : draft.dueDate })
              }
            />
          )}
          {stale && <p role="alert">The list changed. Cancel and reopen this task before editing it.</p>}
          <div className="task-actions">
            {confirm ? (
              <>
                <span>{draft.repeat ? "Delete this task and stop repeating?" : "Delete this task?"}</span>
                <button type="button" disabled={busy} onClick={() => setConfirm(false)}>
                  Keep
                </button>
                <button
                  type="button"
                  className="remove"
                  disabled={busy || !!stale}
                  onClick={() => void save({ action: "remove", id: draft.id })}
                >
                  Delete
                </button>
              </>
            ) : (
              <>
                {!draft.creating && (
                  <button
                    type="button"
                    className="remove"
                    aria-label="Delete task"
                    disabled={busy || !!stale}
                    onClick={() => setConfirm(true)}
                  >
                    <Trash2 size={16} />
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setDraft(null);
                    setWarning("");
                  }}
                >
                  Cancel
                </button>
                <button
                  className="task-add"
                  type="submit"
                  disabled={busy || !!stale || !!invalidRepeat || !draft.title.trim()}
                >
                  {busy ? "Saving…" : draft.creating ? "Add task" : "Save"}
                </button>
              </>
            )}
          </div>
        </form>
      ) : (
        state && (
          <>
            <div ref={tabs} className="task-views" role="group" aria-label="To-do views">
              {(["open", "day", "today", "done", "projects"] as const).map((v) => (
                <button
                  key={v}
                  data-view={v}
                  title={v === "day" ? "Planned or due today" : v === "today" ? "Due today only" : undefined}
                  aria-pressed={view === v}
                  onClick={() => {
                    if (v === "projects") setFilter(null);
                    setView(v);
                  }}
                >
                  {v === "projects"
                    ? "Projects"
                    : (v === "open"
                        ? "Open"
                        : v === "day"
                          ? "My Day"
                          : v === "today"
                            ? "Due today"
                            : "Done") +
                      " " +
                      lists[v].length}
                </button>
              ))}
            </div>
            {active !== null && (
              <button
                className="task-filter"
                aria-label="Clear project filter"
                onClick={() => {
                  setLimit(30);
                  setFilter(null);
                }}
              >
                {active || "No project"} <X size={14} />
              </button>
            )}
            <div className="task-list" key={JSON.stringify([view, active])}>
              {view === "projects"
                ? projects.slice(0, limit).map((p) => (
                    <button
                      key={p.name}
                      className="task-project"
                      onClick={() => {
                        setFilter({ name: p.name, id: state?.projects?.find((entry) => entry.name === p.name)?.id });
                        setView(p.done === p.total ? "done" : "open");
                      }}
                    >
                      <span data-color={p.name ? color(p.name) : undefined}>{p.name || "No project"}</span>
                      <small>
                        {p.done} / {p.total} done
                      </small>
                      <span className="task-track">
                        <span style={{ width: (100 * p.done) / p.total + "%" }} />
                      </span>
                      {p.late > 0 && <small className="task-late">{p.late} overdue</small>}
                    </button>
                  ))
                : rows.slice(0, limit).map((t) => {
                    const rank = picks.indexOf(t.id) + 1;
                    const block = visibleBlock(t, today, calendarClock.minute(now));
                    const description = [
                      rank && "Daily priority " + rank,
                      t.project,
                      t.meta?.planned && "Planned " + t.meta.planned,
                      block && "Scheduled "+block.day+" "+block.from+"–"+block.until,
                      t.dueDate && "Due " + t.dueDate,
                      t.repeat && repeatLabel(t.repeat),
                    ]
                      .filter(Boolean)
                      .join(", ");
                    return (
                      <div key={t.id} className="task-row">
                        <button
                          role="checkbox"
                          aria-checked={!!t.completedAt}
                          aria-label={t.title}
                          disabled={busy}
                          aria-description={description}
                          onClick={() =>
                            void save({ action: "complete", id: t.id, done: !t.completedAt, timeZone })
                          }
                        >
                          <span>{t.completedAt && <Check size={15} />}</span>
                        </button>
                        <button
                          className="task-edit"
                          aria-label={"Edit " + t.title}
                          aria-description={description}
                          disabled={busy}
                          onClick={() => edit(t)}
                        >
                          <span className="task-title">{rank > 0 && <span className="top-rank">{rank}</span>}{t.title}</span>
                          {!hideDetails && (t.project || t.repeat || (!t.completedAt && (t.meta?.planned || t.meta?.block))) && (
                            <small className="task-meta">
                              {t.project && <span data-color={color(t.project)}>{t.project}</span>}
                              {!t.completedAt && block && <span>{dueLabel(block.day,today,tomorrow)} · {block.from}–{block.until}</span>}
                          {!t.completedAt && t.meta?.planned && t.meta.planned!==block?.day && (
                                <span>Plan · {dueLabel(t.meta.planned, today, tomorrow)}</span>
                              )}
                              {t.repeat && <TaskRepeatLabel rule={t.repeat} />}
                            </small>
                          )}
                          {t.dueDate && (
                            <time
                              dateTime={t.dueDate}
                              title={t.dueDate}
                              className={
                                t.completedAt
                                  ? ""
                                  : t.dueDate < today
                                    ? "task-late"
                                    : t.dueDate === today
                                      ? "task-today"
                                      : ""
                              }
                            >
                              {!t.completedAt && t.dueDate < today && "Overdue · "}
                              {dueLabel(t.dueDate, today, tomorrow)}
                            </time>
                          )}
                          {!rank && <ChevronRight size={14} aria-hidden />}
                        </button>
                        {rank > 0 && (
                          <TaskTimerButton className="top-timer" disabled={busy} task={t} />
                        )}
                      </div>
                    );
                  })}
              {(view === "projects" ? projects : rows).length > limit && (
                <button className="task-more" onClick={() => setLimit((n) => n + 30)}>
                  Show more · {limit} of {(view === "projects" ? projects : rows).length}
                </button>
              )}
              {!(view === "projects" ? projects : rows).length && (
                <div className="task-empty">
                  {view === "done"
                    ? "Completed tasks will appear here."
                    : view === "projects"
                      ? "Add a task with a project to see its progress."
                      : view === "day"
                        ? "Nothing else planned or due today."
                        : view === "today"
                          ? "Nothing due today."
                          : lists.done.length
                            ? "All caught up."
                            : "What’s next?"}
                  {view !== "done" && (
                    <button onClick={() => edit()}>
                      <Plus size={15} /> Add a task
                    </button>
                  )}
                </div>
              )}
            </div>
          </>
        )
      )}
    </section>
  );
}
