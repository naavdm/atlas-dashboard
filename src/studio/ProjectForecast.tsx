import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  CalendarRange,
  ChartNoAxesColumn,
  Flag,
  Info,
  ListChecks,
  RotateCcw,
  SlidersHorizontal,
  TriangleAlert,
} from "lucide-react";
import type { Project } from "@shared/projects";
import { counted } from "@shared/wording";
import {
  forecastInput,
  projectForecast,
  type Forecast,
  type ForecastInput,
  type Scenario,
} from "../lib/project-forecast";
import { wallTime } from "../lib/time-slots";
import { useSources } from "./connections";
import { dayLabel, useCalendars, usePlannerData, useStudio, useTodoData } from "./state";
import { logged } from "./TimeSummary";
import { Modal } from "./ui";
import { ProjectSchedule } from "./ProjectSchedule";
import "./project-forecast.css";

const date = (day?: string | null) => (day ? dayLabel(day) : "—");
const duration = (m: number) => logged(Math.ceil(m));
const available = (r: Forecast) => (r.through ? duration(r.capacity) : "—");

function Summary({ result: r, input }: { result: Forecast; input: ForecastInput }) {
  const gap = r.capacity - r.remaining;
  function note() {
    if (input.hold) return "See project details";
    if (!r.through) return input.cutoff;
    if (r.target && r.target < input.today) return "Target passed";
    if (r.lateDays) return counted(r.lateDays, "workday") + " late";
    if (r.short) return "More time needed";
    if (r.missing) return counted(r.missing, "estimate") + " needed";
    if (r.unknown) return "Check milestone links";
    if (r.blocked) return counted(r.blocked, "blocked task");
    if (r.taskRisks) return counted(r.taskRisks, "task") + " at risk";
    if (r.milestones.some((m) => m.late)) return "Check milestone dates";
    if (!r.rows.length) return r.reviews ? "Review milestones" : "Add estimated tasks";
    if (!r.finish) return "Check the forecast range";
    if (!r.target) return "Try a target below";
    return r.covered ? duration(gap) + " to spare" : "Within the target";
  }
  return (
    <div className="pf-summary" role="status" aria-atomic="true">
      <div>
        <small>{r.target ? "Target · " + date(r.target) : "Delivery outlook"}</small>
        <strong className={r.risk ? "pf-warn" : ""}>{r.status}</strong>
        <span>{note()}</span>
      </div>
      <div>
        <small>{r.missing ? "Known work" : "Work remaining"}</small>
        <strong>{r.rows.length > r.missing ? duration(r.remaining) : "—"}</strong>
        <span>{counted(r.rows.length, "open task")}</span>
      </div>
      <div>
        <small>{r.covered && r.target ? "Time to target" : "Available time"}</small>
        <strong>{available(r)}</strong>
        <span>
          {!r.through
            ? "Check calendar"
            : r.covered && r.target && r.short
              ? duration(-gap) + " short"
              : "Through " + date((r.covered && r.target) || r.through)}
        </span>
      </div>
      <div>
        <small>Work ready</small>
        <strong>{date(r.finish)}</strong>
        <span>{!r.finish ? "Date uncertain" : r.reviews ? "Sign-off separate" : "Projected finish"}</span>
      </div>
    </div>
  );
}

function Capacity({ result: r, input }: { result: Forecast; input: ForecastInput }) {
  const [offset, setOffset] = useState(0);
  const days = r.days.slice(offset, offset + 7);
  const span = (input.endHour - input.startHour) * 60;
  const total = days.reduce((n, d) => n + d.used, 0);
  return (
    <section className="pf-capacity">
      <h3>
        <ChartNoAxesColumn size={17} />
        Capacity{" "}
        <small>
          {input.feeds ? counted(input.feeds, "calendar") : "Local schedule"} · {duration(total)} allocated
        </small>
      </h3>
      <div className="pf-legend">
        <span>Project</span>
        <span>Open</span>
        <span>Unavailable</span>
      </div>
      <div className="pf-bars">
        {days.map((d) => {
          const label = !d.enabled ? "Off" : d.clockChange ? "DST" : d.allDay ? "Busy" : duration(d.capacity);
          const desc =
            dayLabel(d.day, true) +
            " · " +
            duration(d.used) +
            " allocated · " +
            duration(d.capacity - d.used) +
            " open" +
            (d.enabled ? "" : " · Outside schedule");
          return (
            <div key={d.day} title={desc} role="img" aria-label={desc} data-target={d.day === r.target}>
              <small>{label}</small>
              <div className="pf-track">
                <div style={{ height: (100 * (d.capacity - d.used)) / span + "%" }} />
                <div style={{ height: (100 * d.used) / span + "%" }} />
              </div>
              <small>{date(d.day)}</small>
            </div>
          );
        })}
      </div>
      <div className="pf-week">
        <button className="st-link" disabled={!offset} onClick={() => setOffset(offset - 7)}>
          Previous
        </button>
        <span>
          {date(days[0]?.day)} – {date(days.at(-1)?.day)}
        </span>
        <button
          className="st-link"
          disabled={offset + 7 >= r.days.length}
          onClick={() => setOffset(offset + 7)}
        >
          Next week
        </button>
      </div>
    </section>
  );
}

type PreviewProps = {
  result: Forecast;
  input: ForecastInput;
  scenario: Scenario;
  change: (s: Scenario) => void;
};
function Milestones({ result: r, input, scenario, change }: PreviewProps) {
  const [editing, edit] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const [scrollable, setScrollable] = useState(false);
  useLayoutEffect(() => {
    const node = list.current;
    if (!node) return;
    // Read-only milestones have no controls. Give the list a keyboard stop
    // only while some dates are out of view, including after text zoom.
    const measure = () => setScrollable(node.scrollHeight > node.clientHeight);
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    for (const row of node.children) observer.observe(row);
    measure();
    return () => observer.disconnect();
  }, [r.milestones.length]);
  function tryDate(i: number, value: string) {
    const dates = new Map(scenario.dates);
    if (value && value !== input.milestones[i].date) dates.set(i, value);
    else dates.delete(i);
    change({ ...scenario, dates });
  }
  return (
    <section>
      <h3>
        <Flag size={16} />
        Milestones <small>{counted(r.milestones.length, "open milestone")}</small>
        {!!r.milestones.length && (
          <button className="st-link" aria-expanded={editing} onClick={() => edit(!editing)}>
            {editing ? "Hide dates" : "Try dates"}
          </button>
        )}
      </h3>
      {r.milestones.length === 0 && (
        <p>Add a milestone and link tasks to see when each stage could finish.</p>
      )}
      <div
        ref={list}
        className="pf-scroll"
        tabIndex={scrollable ? 0 : undefined}
        role={scrollable ? "region" : undefined}
        aria-label={scrollable ? "Milestone forecast" : undefined}
      >
        {r.milestones.map((m, i) => (
          <div className="pf-pair" key={i}>
            <div>
              <b>{m.title}</b>
              <small>
                {scenario.dates?.has(i)
                  ? "Preview " + date(m.date)
                  : m.date
                    ? "Due " + date(m.date)
                    : "No due date"}
                {m.remaining > 0 && " · " + duration(m.remaining)}
                {m.review && " · Sign-off"}
              </small>
            </div>
            <div className={m.late ? "pf-warn" : ""}>
              <b>{m.finish ? "Ready " + date(m.finish) : m.status}</b>
              {m.date && (
                <small>
                  {m.date < input.today
                    ? "Overdue"
                    : m.late
                      ? "After deadline"
                      : m.finish
                        ? "By deadline"
                        : "Uncertain"}
                </small>
              )}
            </div>
            {editing && (
              <label>
                Saved · {date(input.milestones[i].date)}
                <input
                  type="date"
                  aria-label={"Try deadline · " + m.title}
                  value={m.date ?? ""}
                  onChange={(e) => tryDate(i, e.target.value)}
                />
              </label>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function TaskEstimates({ result: r, scenario, change }: PreviewProps) {
  const [search, find] = useState("");
  const [limit, more] = useState(12);
  const items = r.rows.filter((row) => row.task.title.toLowerCase().includes(search.trim().toLowerCase()));
  function adjust(id: string, value: string) {
    const remaining = new Map(scenario.remaining);
    if (value) remaining.set(id, Number(value));
    else remaining.delete(id);
    change({ ...scenario, remaining: remaining.size ? remaining : undefined });
  }
  return (
    <details>
      <summary>
        <ListChecks size={17} />
        Task estimates · {r.rows.length}
        {r.missing > 0 && <span className="pf-warn">{r.missing} missing</span>}
      </summary>
      <p>Enter minutes left to try a different estimate. Clear the field to use the original calculation.</p>
      {r.rows.length > 12 && (
        <input
          type="search"
          aria-label="Find a forecast task"
          placeholder="Find a task"
          value={search}
          onChange={(e) => {
            find(e.target.value);
            more(12);
          }}
        />
      )}
      <div className="pf-scroll">
        {items.slice(0, limit).map(({ task, reason, remaining, finish, late, actual, blocked, estimate }) => {
          const risk = late;
          return (
            <div key={task.id} className="pf-task">
              <div>
                <b>{task.title}</b>
                <small>
                  {estimate ? duration(estimate) + " estimated" : "No estimate"} · {duration(actual)} logged
                  {task.dueDate &&
                    " · Due " + date(task.dueDate) + (task.meta?.time ? " " + task.meta.time : "")}
                </small>
              </div>
              <div className={risk || reason || blocked ? "pf-warn" : ""}>
                {reason || (blocked ? "Blocked" : finish ? "Ready " + date(finish) : "No forecast")}
                {risk && <small>Deadline at risk</small>}
              </div>
              <label>
                <input
                  type="number"
                  min={1}
                  max={10080}
                  step={1}
                  aria-label={"Minutes left · " + task.title}
                  value={scenario.remaining?.get(task.id) ?? ""}
                  placeholder={remaining ? String(remaining) : "—"}
                  onChange={(e) => {
                    if (e.target.validity.valid) adjust(task.id, e.target.value);
                  }}
                />{" "}
                min
              </label>
            </div>
          );
        })}
        {items.length > limit && (
          <button className="st-link" onClick={() => more(limit + 24)}>
            Show more tasks
          </button>
        )}
        {!items.length && <p>No matching tasks.</p>}
      </div>
    </details>
  );
}

function Outlook({
  input,
  open,
}: {
  input: ForecastInput;
  open: (scenario: Scenario, history: boolean) => void;
}) {
  const [scenario, change] = useState<Scenario>({});
  const original = useMemo(() => projectForecast(input), [input]);
  const changed = !!(
    (scenario.start && scenario.start !== input.start) ||
    (scenario.target && scenario.target !== input.target) ||
    scenario.limit ||
    scenario.weekends ||
    scenario.pace ||
    scenario.dates?.size ||
    scenario.remaining?.size
  );
  const r = useMemo(
    () => (changed ? projectForecast(input, scenario) : original),
    [input, scenario, original, changed],
  );
  const notes = [
    (r.missing || r.unknown || r.blocked) && "Partial forecast",
    r.missing && counted(r.missing, "missing estimate"),
    r.unknown && "Review links on " + counted(r.unknown, "milestone"),
    r.blocked && counted(r.blocked, "blocked task"),
    r.taskRisks && counted(r.taskRisks, "task deadline") + " at risk",
    r.through &&
      input.cutoff &&
      (!r.target || !r.covered || !r.finish) &&
      "Calendar checked through " + date(r.through) + " · " + input.cutoff,
    input.hidden && counted(input.hidden, "hidden calendar") + " excluded",
  ].filter(Boolean);
  return (
    <>
      <Summary result={r} input={input} />
      {r.rows.length > 0 && (
        <div className="pf-book-actions">
          <small>
            {r.rows.some((row) => row.task.booking)
              ? "Open reservations are protected."
              : "Review exact times before booking."}
          </small>
          {r.rows.some((row) => row.task.booking) && (
            <button className="st-link" onClick={() => open(scenario, true)}>
              Saved schedules
            </button>
          )}
          {r.through && !input.hold && (
            <button className="st-btn primary" onClick={() => open(scenario, false)}>
              <CalendarRange size={16} /> Schedule work
            </button>
          )}
        </div>
      )}
      {!!notes.length && (
        <div className="pf-notice">
          <TriangleAlert size={16} />
          {notes.join(" · ")}
        </div>
      )}
      {!r.through ? (
        <p>
          Check work hours and refresh visible calendars before forecasting. Unverified days are excluded.
        </p>
      ) : (
        <>
          <div className="pf-columns">
            <Capacity result={r} input={input} key={r.through} />
            <Milestones result={r} input={input} scenario={scenario} change={change} />
          </div>
          <section className="pf-scenario">
            <h3>
              <SlidersHorizontal size={16} />
              Try a scenario
              <small>Preview only · Closing discards changes</small>
              {changed && (
                <button className="st-link" onClick={() => change({})}>
                  <RotateCcw size={14} />
                  Reset
                </button>
              )}
            </h3>
            <div className="pf-controls">
              <label>
                Start from
                <input
                  type="date"
                  min={input.today}
                  max={r.through}
                  value={r.start}
                  onChange={(e) => {
                    if (e.target.validity.valid) change({ ...scenario, start: e.target.value });
                  }}
                />
              </label>
              <label>
                Project target
                <input
                  type="date"
                  value={r.target ?? ""}
                  onChange={(e) => change({ ...scenario, target: e.target.value })}
                />
              </label>
              <label>
                Open time per day
                <select
                  value={scenario.limit ?? 0}
                  onChange={(e) => change({ ...scenario, limit: Number(e.target.value) || undefined })}
                >
                  <option value="0">All available</option>
                  {[30, 60, 120, 180, 240, 300, 360, 420, 480]
                    .filter((m) => m < (input.endHour - input.startHour) * 60)
                    .map((m) => (
                      <option key={m} value={m}>
                        Up to {duration(m)}
                      </option>
                    ))}
                </select>
              </label>
              <label>
                Working days
                <select
                  value={scenario.weekends ? "all" : "week"}
                  onChange={(e) => change({ ...scenario, weekends: e.target.value === "all" })}
                >
                  <option value="week">Mon – Fri</option>
                  <option value="all">Every day</option>
                </select>
              </label>
            </div>
            <div className="pf-pace">
              {input.pace ? (
                <label>
                  <input
                    type="checkbox"
                    checked={!!scenario.pace}
                    onChange={(e) => change({ ...scenario, pace: e.target.checked })}
                  />
                  Use recent pace · {input.pace.toFixed(2)}× estimates
                </label>
              ) : (
                <span>Using task estimates</span>
              )}
              <small>
                {counted(input.samples, "timed completion")} in 28 days{!input.pace && " · 3 needed for pace"}
              </small>
            </div>
            {changed && (
              <div className="pf-compare" role="status">
                <b>Saved plan → Preview</b>
                <span>
                  Work {duration(original.remaining)} → {duration(r.remaining)}
                </span>
                <span>
                  Capacity {available(original)} → {available(r)}
                </span>
                <span>
                  Ready {date(original.finish)} → {date(r.finish)}
                </span>
              </div>
            )}
          </section>
        </>
      )}
      <div className="pf-details">
        {r.rows.length > 0 && <TaskEstimates input={input} result={r} scenario={scenario} change={change} />}
        <details>
          <summary>
            <Info size={16} />
            How this works
          </summary>
          <p>
            <CalendarRange size={15} /> {wallTime(input.startHour * 60)} – {wallTime(input.endHour * 60)} ·{" "}
            {input.feeds ? counted(input.feeds, "visible calendar") : "Local schedule only"} · Up to six weeks
            from today.
          </p>
          <p>
            Atlas fills free minutes in deadline order, with prerequisites first. Work can span gaps and days.
            It respects planned dates and reservations. Other unscheduled work, future repeats and sign-off
            time are excluded.
          </p>
          <p>
            Events, other tasks’ time blocks and busy all-day events reduce capacity. A project booking is
            reserved for its task. The daily limit applies to open time only. Clock-change days are skipped.
            The target day is included.
          </p>
          <p>
            Remaining work subtracts credited project time linked to each task. Recent pace uses the median
            ratio of logged time to estimates on completed tasks. Partial logs can skew it. A manual preview
            overrides both.
          </p>
        </details>
      </div>
    </>
  );
}

export function ProjectForecast({ project, close }: { project: Project; close: () => void }) {
  const { prefs, now, today, timeZone } = useStudio();
  const todos = useTodoData(),
    planner = usePlannerData(),
    calendars = useCalendars(),
    sources = useSources();
  const queries = [todos, planner, calendars, sources];
  const [review, setReview] = useState<{
    input: ForecastInput;
    scenario: Scenario;
    history: boolean;
    epoch: number;
  }>();
  async function reload(milestone: number | null, buffer: number) {
    const [ts, pl, cal, src] = await Promise.all([
      todos.refetch(),
      planner.refetch(),
      calendars.refetch(),
      sources.refetch(),
    ]);
    const current = ts.data?.projects?.find((p) => p.name === project.name);
    if (!current || !ts.isSuccess || !pl.isSuccess || !cal.isSuccess || !src.isSuccess) return false;
    const updated = forecastInput(current, ts.data, pl.data, cal.data, src.data, Date.now(), prefs);
    setReview(
      (old) =>
        old && {
          ...old,
          input: updated,
          epoch: old.epoch + 1,
          scenario:
            old.input.revision === updated.revision ? { ...old.scenario, milestone, buffer } : { buffer },
        },
    );
    return true;
  }
  const failed = queries.some((q) => q.isError);
  const minute = Math.floor(now / 60000);
  const { startHour, endHour, refresh } = prefs;
  const input = useMemo(
    () =>
      !failed && todos.data && planner.data && calendars.data && sources.data
        ? forecastInput(
            project,
            todos.data,
            planner.data,
            calendars.data,
            sources.data,
            Math.max(minute * 60000, Date.now()),
            { startHour, endHour, refresh },
          )
        : null,
    [
      failed,
      project,
      todos.data,
      planner.data,
      calendars.data,
      sources.data,
      minute,
      startHour,
      endHour,
      refresh,
      timeZone,
    ],
  );
  return (
    <Modal title={"Delivery forecast · " + project.name} wide close={close}>
      <div className="pf-forecast">
        {failed ? (
          <div role="alert">
            Couldn’t load the schedule.{" "}
            <button className="st-link" onClick={() => queries.forEach((q) => void q.refetch())}>
              Retry forecast
            </button>
          </div>
        ) : input ? (
          <Outlook
            input={input}
            key={today + project.name + todos.data?.revision}
            open={(scenario, history) => setReview({ input, scenario, history, epoch: 0 })}
          />
        ) : (
          <p role="status">Checking your schedule…</p>
        )}
      </div>
      {review && (
        <ProjectSchedule
          {...review}
          key={review.epoch}
          close={close}
          back={() => setReview(undefined)}
          reload={reload}
        />
      )}
    </Modal>
  );
}
