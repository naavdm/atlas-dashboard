import { useDraftProject, usePlannerDraft } from "./DraftGuard";
import { useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, Pencil, Plus, Target, Trash2 } from "lucide-react";
import type { Goal, Planner } from "@shared/planner";
import { projectTimeRoute } from "@shared/projects";
import type { Todos } from "@shared/todos";
import { dateStamp, dayLabel, fmt, go, usePlanner, useStudio, useTodoData } from "./state";
import {
  SaveForm,
  ColorPicker,
  Empty,
  ErrorLine,
  Fold,
  FormActions,
  Load,
  Meter,
  Modal,
  Panel,
  ProjectField,
  Segments,
  Stat,
  Title,
  palette,
} from "./ui";
import { goalAmount, goalMetrics, goalNumber, goalPair, goalSources } from "./metrics";
import { GoalTasks } from "./GoalTasks";
import type { RouteProps } from "./Navigation";
import { Trend } from "./Charts";
import { TaskEdit } from "./TaskEdit";

function EditGoal({
  goal,
  close,
  todos,
  parent,
  routine,
}: {
  goal?: Goal;
  close: () => void;
  todos: Todos | undefined;
  parent?: string;
  routine?: string;
}) {
  const { data, save, error, busy, setError } = usePlanner();
  const { revision, conflict } = usePlannerDraft(data, "goals", goal, close, () => setError(""));
  const projectChoice = useDraftProject(goal?.project ?? "", todos);
  const [g, set] = useState<Goal>(
    () =>
      goal ?? {
        id: crypto.randomUUID(),
        title: routine ? (data.routines.find((r) => r.data.id === routine)?.data.title ?? "") : "",
        description: "",
        color: "ocean",
        target: routine ? 10 : 100,
        due: null,
        archived: false,
        source: routine ? "habit" : "manual",
        unit: routine ? "checks" : "%",
        project: "",
        routine: routine ?? null,
        parent: parent ?? null,
      },
  );
  const parents = new Map(data.goals.map((x) => [x.data.id, x.data.parent]));
  const validParent = (id: string) => {
    const seen = new Set([g.id]);
    let cursor: string | null = id;
    while (cursor) {
      if (seen.has(cursor)) return false;
      seen.add(cursor);
      cursor = parents.get(cursor) ?? null;
    }
    return true;
  };
  const patch = (value: Partial<Goal>) => {
    if (value.project !== undefined) projectChoice.select(value.project);
    set({ ...g, ...value });
  };
  const metrics = {
    manual: "%",
    tasks: "tasks",
    linked: "tasks",
    milestones: "milestones",
    project: "%",
    habit: "checks",
    focus: "hours",
    linkedTime: "hours",
    subgoals: "%",
  };
  return (
    <Modal title={goal ? "Edit goal" : "New goal"} close={close} busy={busy}>
      <SaveForm busy={busy}
        className="st-stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (conflict || busy || projectChoice.blocked) return;
          if (
            await save(
              { action: "goals", data: { ...g, project: projectChoice.name }, projectId: projectChoice.id },
              revision,
            )
          ) {
            close();
            go("goals", g.id);
          }
        }}
      >
        <label>
          Goal title
          <input
            data-focus
            required
            value={g.title}
            maxLength={100}
            onChange={(e) => patch({ title: e.target.value })}
          />
        </label>
        <label>
          How to measure
          <select
            value={g.source}
            onChange={(e) => {
              const source = e.target.value as Goal["source"];
              if (source === g.source) return;
              patch({
                source,
                unit: source === "manual" && goal?.source === "manual" ? goal.unit : metrics[source],
                project: "",
                routine: source === "habit" ? (routine ?? goal?.routine ?? null) : null,
                weekly: null,
                start: null,
                ...(source === "project" || source === "subgoals" ? { target: 100 } : {}),
              });
            }}
          >
            {Object.entries(goalSources).map(([v, n]) => (
              <option key={v} value={v}>
                {n}
              </option>
            ))}
          </select>
        </label>
        {goal &&
          (g.source !== goal.source || g.unit !== goal.unit) &&
          data.progress.some((p) => p.id === g.id) && (
            <small role="status">
              {g.source === "manual"
                ? "Saved measurements use the selected unit. Changing it relabels earlier totals without converting them."
                : "Your measurements stay saved. Switch back to manual tracking to see them."}
            </small>
          )}
        {g.source === "subgoals" && (
          <small>
            Each direct subgoal contributes equally, up to 100%. Add subgoals after saving. Atlas waits for
            progress from each one.
          </small>
        )}
        {g.source === "linkedTime" && (
          <small>
            Only saved time entries linked to this goal count, including timers launched from linked tasks.
          </small>
        )}
        {g.source === "project" && (
          <>
            <label>
              Tracked project
              <select
                required
                value={projectChoice.name}
                onChange={(e) => patch({ project: e.target.value })}
              >
                <option value="">Choose a saved project</option>
                {todos?.projects?.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
            <small>
              {todos?.projects?.length
                ? "Follows the project’s verified percentage. Choose a target between 1 and 100. A proposal only counts after approval."
                : "Save a project first, or choose another measurement."}
            </small>
          </>
        )}
        {g.source === "habit" && (
          <>
            <label>
              Routine
              <select
                required
                value={g.routine ?? ""}
                onChange={(e) => patch({ routine: e.target.value || null })}
              >
                <option value="">Choose a routine</option>
                {data.routines.map(({ data: r }) => (
                  <option key={r.id} value={r.id}>
                    {r.title}
                  </option>
                ))}
              </select>
            </label>
            {!data.routines.length && <small>Create a routine first to use this source.</small>}
          </>
        )}
        {["tasks", "milestones", "focus"].includes(g.source) && (
          <ProjectField
            data={todos ?? { items: [], revision: 0 }}
            value={projectChoice.name}
            change={(project) => patch({ project })}
            all="All projects"
          />
        )}
        <div className="st-fields">
          <label>
            Target
            <input
              required
              type="number"
              readOnly={g.source === "subgoals"}
              step={g.source === "project" ? "1" : "any"}
              min={g.source === "project" ? "1" : "0.000001"}
              max={g.source === "project" ? "100" : "1000000000000"}
              value={g.target || ""}
              onChange={(e) => patch({ target: +e.target.value })}
            />
          </label>
          <label>
            Unit
            <input
              required
              maxLength={24}
              readOnly={g.source !== "manual"}
              value={g.unit}
              onChange={(e) => patch({ unit: e.target.value })}
            />
          </label>
          {["tasks", "linked", "habit", "focus", "linkedTime"].includes(g.source) && (
            <label>
              Count from
              <input
                type="date"
                min="2000-01-01"
                max={g.due ?? "2199-12-31"}
                value={g.start ?? ""}
                onChange={(e) => patch({ start: e.target.value || null })}
              />
              <small>Leave blank to include all matching work.</small>
            </label>
          )}
          <label>
            Target date
            <input
              type="date"
              min={g.start ?? "2000-01-01"}
              max="2199-12-31"
              value={g.due ?? ""}
              onChange={(e) => patch({ due: e.target.value || null })}
            />
          </label>
          {g.source !== "milestones" && g.source !== "subgoals" && (
            <label>
              Weekly increase target
              <input
                type="number"
                step="any"
                min="0.000001"
                max="1000000000000"
                placeholder="Optional"
                value={g.weekly ?? ""}
                onChange={(e) => patch({ weekly: e.target.value ? +e.target.value : null })}
              />
            </label>
          )}
          <label>
            Parent goal
            <select value={g.parent ?? ""} onChange={(e) => patch({ parent: e.target.value || null })}>
              <option value="">Independent</option>
              {data.goals
                .filter((x) => validParent(x.data.id))
                .map(({ data: row }) => (
                  <option key={row.id} value={row.id}>
                    {row.title}
                  </option>
                ))}
            </select>
          </label>
        </div>
        <label>
          Notes
          <textarea
            value={g.description}
            maxLength={2500}
            onChange={(e) => patch({ description: e.target.value })}
          />
        </label>
        <ColorPicker value={g.color} change={(color) => patch({ color })} />
        {goal && (
          <label className="st-check">
            <input
              type="checkbox"
              checked={g.archived}
              onChange={(e) => patch({ archived: e.target.checked })}
            />
            Archived
          </label>
        )}
        {projectChoice.notice}
        {conflict ?? (
          <FormActions
            busy={busy}
            error={error}
            save="Save goal"
            disabled={projectChoice.blocked}
            message="Remove this goal and its history?"
            remove={
              goal
                ? async () => {
                    if (await save({ action: "remove", collection: "goals", id: g.id }, revision)) {
                      close();
                      go("goals");
                    }
                  }
                : undefined
            }
          />
        )}
      </SaveForm>
    </Modal>
  );
}
function GoalDetail({ g, todos, edit }: { g: Goal; todos?: Todos; edit: () => void }) {
  const { prefs, configure, today, placeCard } = useStudio();
  const { data, save, busy, error, setError } = usePlanner();
  const [draftRevision, freeze] = useState<number>();
  const stale = draftRevision !== undefined && draftRevision !== data.revision;
  const [value, setValue] = useState("");
  // An untouched form follows the workspace day on a long-running dashboard.
  // Keep the intended day of a draft or an explicitly selected history date.
  const [selectedDate, setDate] = useState<string>();
  const [entryDate, pinEntry] = useState<string>();
  const date = selectedDate ?? entryDate ?? today;
  const measurement = useRef<HTMLInputElement>(null);
  function keepReadingFocus() {
    // Saving disables the action buttons. Keep keyboard users inside the
    // form without opening the on-screen keyboard after a tap.
    if (document.activeElement?.matches("button:focus-visible")) measurement.current?.focus();
  }
  const [creating, add] = useState(false);
  const [addingChild, subgoal] = useState(false);
  const [historySize, moreHistory] = useState(60);
  const metrics = goalMetrics(g, data, todos, today);
  const pin = prefs.pinGoal === g.id;
  const parent = data.goals.find((x) => x.data.id === g.parent);
  const children = data.goals.filter((x) => x.data.parent === g.id);
  const childReadings = children.map(({ data: c }) => ({
    goal: c,
    reading: goalMetrics(c, data, todos, today),
  }));
  const childTotal = childReadings.filter((c) => c.reading.reached).length;
  const composite = g.source === "subgoals";
  const existing = metrics.series.find((row) => row.day === date);
  const project = todos?.projects?.find((p) => p.name === g.project);
  return (
    <>
      <Title
        icon={Target}
        title={g.title}
        tools={
          <>
            <button className="st-btn" onClick={() => go("goals")}>
              <ArrowLeft size={16} />
              All goals
            </button>
            <button
              className="st-btn"
              disabled={g.archived && !pin}
              aria-pressed={pin}
              title="Selects this goal in the Goal progress widget on this device"
              onClick={() => configure({ pinGoal: pin ? undefined : g.id })}
            >
              {g.archived ? (pin ? "Unpin" : "Restore to pin") : pin ? "Pinned to Home" : "Pin to Home"}
            </button>
            <button className="st-btn primary" onClick={edit}>
              <Pencil size={15} />
              Edit goal
            </button>
          </>
        }
      >
        {goalSources[g.source]}
        {g.project && " · " + g.project}
        {g.archived && " · Archived"}
      </Title>
      <div className="st-metrics st-trio">
        {composite ? (
          <Stat
            name="Subgoals reached"
            value={childTotal + " / " + children.length}
            detail="Each carries equal weight"
          />
        ) : (
          <Stat
            name="Recorded"
            value={metrics.available ? goalAmount(g, metrics.value) : "—"}
            detail={"Target · " + goalAmount(g, g.target)}
          />
        )}
        <Stat
          name="Progress"
          value={metrics.available ? fmt(metrics.percent) + "%" : "—"}
          detail={
            !metrics.available
              ? g.source === "subgoals"
                ? children.length
                  ? "Awaiting subgoal progress"
                  : "Add a subgoal"
                : g.source === "manual"
                  ? "Add a measurement"
                  : g.source === "project"
                    ? "Awaiting project evidence"
                    : "Waiting for saved work"
              : metrics.reached
                ? "Target reached"
                : goalAmount(g, g.target - metrics.value) + " to go"
          }
        />
        <Stat
          name="Target date"
          value={
            <span className={metrics.late ? "st-late" : ""}>{g.due ? dayLabel(g.due, true) : "Open"}</span>
          }
          detail={
            metrics.late
              ? "Past due"
              : metrics.needed
                ? goalAmount(g, metrics.needed) + " needed per day"
                : undefined
          }
        />
      </div>
      <div className="st-split asym">
        <div className="st-stack">
          <Panel
            title="Progress"
            tools={
              pin &&
              !g.archived && (
                <button
                  type="button"
                  className="st-link"
                  onClick={() => placeCard("goalGauge")}
                  title="Open Edit Home with the Goal progress widget selected"
                >
                  Place on Home <ArrowUpRight size={14} />
                </button>
              )
            }
          >
            {g.description && <p className="st-preserve">{g.description}</p>}
            {metrics.available && <Meter value={metrics.percent} label="Goal progress" />}
            {metrics.series.length > 1 && (
              <Trend
                title={metrics.separateReadings ? "Recorded values · separate readings" : "Progress by day"}
                mode={metrics.separateReadings ? "bar" : "line"}
                format={(n) => goalAmount(g, n)}
                ceiling={g.target}
                data={metrics.series.slice(-120).map((p) => ({
                  name: dayLabel(p.day, true),
                  label: dayLabel(p.day),
                  value: p.value,
                }))}
              />
            )}
            {g.source === "manual" ? (
              <form
                className="st-stack"
                aria-busy={busy}
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (busy || stale || value === "") return;
                  keepReadingFocus();
                  if (await save({ action: "progress", id: g.id, day: date, value: +value }, draftRevision)) {
                    setValue("");
                    pinEntry(undefined);
                    freeze(undefined);
                  }
                }}
              >
                <div className="st-fields">
                  <label>
                    Measurement date
                    <input
                      type="date"
                      readOnly={busy}
                      required
                      min="2000-01-01"
                      max={today}
                      value={date}
                      onChange={(e) => {
                        freeze((rev) => rev ?? data.revision);
                        setDate(e.target.value);
                      }}
                    />
                  </label>
                  <label>
                    Recorded total ({g.unit})
                    <input
                      ref={measurement}
                      readOnly={busy}
                      type="number"
                      step="any"
                      min="0"
                      max="1000000000000"
                      required
                      value={value}
                      onChange={(e) => {
                        freeze((rev) => rev ?? data.revision);
                        pinEntry(e.target.value ? date : undefined);
                        setValue(e.target.value);
                      }}
                      placeholder={existing ? goalNumber(existing.value) : "Current total"}
                    />
                  </label>
                </div>
                {stale && !busy ? (
                  <div className="st-alert" role="status">
                    Your records changed.{" "}
                    {existing
                      ? "The latest total for this date is " + goalAmount(g, existing.value) + "."
                      : "This date has no saved total."}{" "}
                    <button
                      className="st-link"
                      type="button"
                      onClick={() => {
                        freeze(data.revision);
                        setError("");
                      }}
                    >
                      Review my entry against this version
                    </button>
                  </div>
                ) : (
                  <ErrorLine error={error} />
                )}
                <div className="st-between">
                  <button className="st-btn primary" disabled={busy || stale}>
                    {existing ? "Update measurement" : "Record progress"}
                  </button>
                  {existing && (
                    <button
                      type="button"
                      className="st-link danger"
                      disabled={busy || stale}
                      onClick={async () => {
                        keepReadingFocus();
                        if (
                          await save({ action: "progress", id: g.id, day: date, value: null }, draftRevision)
                        ) {
                          setValue("");
                          pinEntry(undefined);
                          freeze(undefined);
                        }
                      }}
                    >
                      <Trash2 size={15} />
                      Remove selected measurement
                    </button>
                  )}
                </div>
              </form>
            ) : g.source === "project" ? (
              <>
                <p>
                  Uses the project’s current progress and last recorded value for each day. Earlier values
                  remain visible when current progress is unavailable.
                </p>
                <button className="st-link" onClick={() => go("projects", g.project)}>
                  Open {g.project} <ArrowUpRight size={14} />
                </button>
              </>
            ) : (
              <div className="st-stack">
                <small>
                  {g.source === "subgoals"
                    ? "The average of direct subgoals, including archived ones. Each contributes up to 100%. Missing evidence keeps the total open."
                    : g.source === "habit"
                      ? "Each completed check-in adds one. Skips and missed days add nothing."
                      : g.source === "linkedTime"
                        ? "Includes saved time assigned to this goal. Overlapping minutes count once."
                        : g.source === "focus"
                          ? "Includes saved time for " +
                            (g.project || "all projects") +
                            ". Overlapping minutes count once."
                          : g.source === "linked"
                            ? "One per completed task linked to this goal. Reopening a task subtracts it."
                            : g.source === "tasks"
                              ? "One per completed task in " +
                                (g.project || "any project") +
                                ". Reopened tasks are excluded."
                              : "Counts the milestones currently marked done in " +
                                (g.project || "any project") +
                                "."}
                  {g.start ? " Starting " + dayLabel(g.start, true) + "." : ""}
                </small>
                {g.source === "habit" && g.routine && (
                  <button className="st-link" onClick={() => go("routines", g.routine!)}>
                    Open routine <ArrowUpRight size={14} />
                  </button>
                )}
                {(g.source === "linkedTime" || g.source === "focus") && (
                  <button
                    className="st-link"
                    onClick={() =>
                      go(
                        "time",
                        g.source === "linkedTime"
                          ? "goal:" + g.id
                          : project
                            ? projectTimeRoute(project)
                            : g.project,
                      )
                    }
                  >
                    Track time <ArrowUpRight size={14} />
                  </button>
                )}
                {(g.source === "tasks" || g.source === "milestones") && (
                  <button
                    className="st-link"
                    onClick={() =>
                      g.source === "tasks"
                        ? go("tasks", g.project ? "project:" + g.project : "")
                        : go("projects", g.project)
                    }
                  >
                    Open {g.source === "tasks" ? "tasks" : "projects"} <ArrowUpRight size={14} />
                  </button>
                )}
              </div>
            )}
          </Panel>
          {g.source !== "milestones" && g.source !== "subgoals" && (
            <Panel title="Pace">
              <div className="st-row">
                <span>Change in 7 days</span>
                <strong>
                  {metrics.weekly === null
                    ? "—"
                    : g.weekly
                      ? goalPair({ ...g, target: g.weekly }, metrics.weekly)
                      : goalAmount(g, metrics.weekly)}
                </strong>
              </div>
              {g.weekly && metrics.weekly !== null && (
                <Meter label="Weekly target" value={Math.max(0, (metrics.weekly * 100) / g.weekly)} />
              )}
              {metrics.perWeek !== null ? (
                <div className="st-row">
                  <span>Recent pace · {metrics.span} days</span>
                  <strong>{goalAmount(g, metrics.perWeek)}/week</strong>
                </div>
              ) : (
                <small>
                  A forecast needs three recorded days across at least a week in the last four weeks. Log a
                  recent measurement for manual goals.
                </small>
              )}
              {metrics.forecast && (
                <>
                  <div className="st-row">
                    <span>Estimated finish</span>
                    <strong>{dayLabel(metrics.forecast, true)}</strong>
                  </div>
                  {g.due && (
                    <strong className={metrics.forecast <= g.due ? "st-good" : "st-warn"}>
                      {metrics.forecast <= g.due ? "On track" : "Behind schedule"}
                    </strong>
                  )}
                  <small>Estimate assumes your recent pace continues.</small>
                </>
              )}
              {metrics.perWeek !== null && !metrics.forecast && !metrics.reached && (
                <small>Current pace does not project a finish in the next ten years.</small>
              )}
            </Panel>
          )}
          {composite ? (
            <Panel
              title="Subgoals"
              tools={
                <button className="st-link" onClick={() => subgoal(true)}>
                  <Plus size={16} /> Add subgoal
                </button>
              }
            >
              {childReadings.map(({ goal: c, reading: m }) => (
                <button key={c.id} className="st-row" onClick={() => go("goals", c.id)}>
                  <span className="grow goal-child">
                    <strong>{c.title}</strong>
                    <small>
                      {m.available ? goalPair(c, m.value) : "Awaiting evidence"}
                      {c.archived ? " · Archived" : ""}
                    </small>
                    {m.available && <Meter value={m.percent} label={c.title} />}
                  </span>
                  <span>{m.available ? fmt(m.percent) + "%" : "—"}</span>
                  <ArrowUpRight size={14} />
                </button>
              ))}
              {!children.length && (
                <p>Add a smaller target or select this goal as a parent when editing another.</p>
              )}
              {parent && (
                <button className="st-link" onClick={() => go("goals", parent.data.id)}>
                  Parent · {parent.data.title}
                </button>
              )}
            </Panel>
          ) : (
            <Panel title={g.source === "milestones" ? "Current total" : "History"}>
              {!metrics.series.length && <p>No measurements yet.</p>}
              <div className="st-history">
                {metrics.series
                  .slice(-historySize)
                  .reverse()
                  .map((v) => (
                    <div key={v.day} className="st-row">
                      <span>{dayLabel(v.day, true)}</span>
                      <strong>{goalAmount(g, v.value)}</strong>
                    </div>
                  ))}
              </div>
              {metrics.series.length > historySize && (
                <button className="st-link" onClick={() => moreHistory(historySize + 60)}>
                  Show earlier
                </button>
              )}
            </Panel>
          )}
        </div>
        <div className="st-stack">
          {todos && <GoalTasks goal={g} planner={data} todos={todos} add={() => add(true)} />}
          {!composite && (
            <Panel
              title="Related goals"
              tools={
                <button className="st-link" onClick={() => subgoal(true)}>
                  <Plus size={16} /> Add subgoal
                </button>
              }
            >
              {parent && (
                <button className="st-link" onClick={() => go("goals", g.parent!)}>
                  Parent · {parent.data.title}
                </button>
              )}
              {children.map(({ data: c }) => (
                <button className="st-row" key={c.id} onClick={() => go("goals", c.id)}>
                  {c.title}
                  <small>{goalPercent(c, data, todos, today)}</small>
                </button>
              ))}
              {!parent && !children.length && (
                <p>Choose a parent when creating or editing a goal to group related work.</p>
              )}
              <Fold title="Record details">
                <small>
                  Last goal edit · {dateStamp(data.goals.find((r) => r.data.id === g.id)!.modified)}
                </small>
              </Fold>
            </Panel>
          )}
        </div>
      </div>
      {addingChild && <EditGoal parent={g.id} todos={todos} close={() => subgoal(false)} />}
      {creating && <TaskEdit goal={g.id} project={g.project} close={() => add(false)} />}
    </>
  );
}

function goalPercent(g: Goal, data: Planner, todos: Todos | undefined, today: string) {
  const m = goalMetrics(g, data, todos, today);
  return m.available ? fmt(m.percent) + "%" : "—";
}

function Summary({ g, data, todos }: { g: Goal; data: Planner; todos?: Todos }) {
  const { today } = useStudio();
  const m = goalMetrics(g, data, todos, today);
  return (
    <button
      className="home-panel st-goal st-stack"
      style={{ "--tone": palette[g.color] } as React.CSSProperties}
      onClick={() => go("goals", g.id)}
    >
      <span className="st-between">
        <strong>{g.title}</strong>
        <ArrowUpRight size={16} />
      </span>
      <small>
        {goalSources[g.source]}
        {g.project && " · " + g.project}
      </small>
      <span className="st-between">
        <span>{m.available ? goalPair(g, m.value) : "— / " + goalAmount(g, g.target)}</span>
        <b>{m.available ? fmt(m.percent) + "%" : "Awaiting evidence"}</b>
      </span>
      {m.available && <Meter value={m.percent} label={g.title} />}
      <small className={m.late ? "st-late" : m.reached ? "st-good" : ""}>
        {m.reached
          ? "Target reached"
          : g.due
            ? (m.late ? "Late · " : "Due ") + dayLabel(g.due, true)
            : "Open"}
      </small>
    </button>
  );
}
export function GoalsPage({ detail }: RouteProps) {
  const { data, query } = usePlanner();
  const work = useTodoData();
  const todos = work.data;
  const [draft, setDraft] = useState<{ goal?: Goal } | null>(null);
  const [view, setView] = useState<"active" | "archived">("active");
  const current = data.goals.find((r) => r.data.id === detail);
  const fromRoutine = detail.startsWith("routine:")
    ? data.routines.find((x) => x.data.id === detail.slice(8))?.data
    : undefined;
  const rows = data.goals.filter((r) => r.data.archived === (view === "archived"));
  return (
    <>
      <Load query={query} />
      <Load query={work} />
      {current ? (
        <GoalDetail
          key={current.data.id}
          g={current.data}
          todos={todos}
          edit={() => setDraft({ goal: current.data })}
        />
      ) : (
        <>
          <Title
            help
            icon={Target}
            title="Goals"
            tools={
              <button className="st-btn primary" disabled={!query.data} onClick={() => setDraft({})}>
                <Plus size={16} />
                New goal
              </button>
            }
          >
            Set targets, record measurements or connect your work.
          </Title>
          <div className="st-tools">
            <Segments
              label="Goals"
              values={{ active: "Active", archived: "Archived" }}
              value={view}
              select={setView}
            />
          </div>
          <div className="st-tiles">
            {rows.map(({ data: g }) => (
              <Summary key={g.id} g={g} data={data} todos={todos} />
            ))}
          </div>
          {!rows.length && query.data && (
            <Panel>
              <Empty icon={Target} title={view === "active" ? "Set your first target" : "No archived goals"}>
                Track a number, a project, your time or a daily habit.
              </Empty>
            </Panel>
          )}
        </>
      )}
      {fromRoutine && (
        <EditGoal routine={fromRoutine.id} todos={todos} close={() => go("routines", fromRoutine.id)} />
      )}
      {draft && <EditGoal goal={draft.goal} todos={todos} close={() => setDraft(null)} />}
    </>
  );
}
