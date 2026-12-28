import { OutsideReview } from "./OutsideReview";
import { useMemo, useState, useLayoutEffect, useRef } from "react";
import { ArrowRight, CalendarDays, ChartNoAxesColumn, ChevronLeft, ChevronRight, Folder } from "lucide-react";
import { dailyTime } from "@shared/time-ledger";
import type { Planner } from "@shared/planner";
import type { Todos } from "@shared/todos";
import { weeklyReview } from "../lib/weekly-review";
import { calendarClock } from "../lib/zoned";
import { dayLabel, shift, useStudio } from "./state";
import { logged } from "./TimeSummary";
import { Modal } from "./ui";
import "./weekly-review.css";

const duration = (ms: number) => logged(ms / 60000);
const weekday = new Intl.DateTimeFormat(undefined, { timeZone: "UTC", weekday: "short" });
type Week = ReturnType<typeof weeklyReview>;

function Balance({ name, estimate, ms }: { name: string; estimate: number; ms: number }) {
  const delta = ms - estimate;
  return (
    <li>
      <div className="wr-between">
        <strong>{name}</strong>
        <span className={delta > 0 ? "st-warn" : ""}>
          {!ms
            ? "No log"
            : delta === 0
              ? "On plan"
              : duration(Math.abs(delta)) + (delta > 0 ? " over" : " below")}
        </span>
      </div>
      <div className="wr-meter" aria-hidden="true">
        <i style={{ width: (100 * Math.min(ms, estimate)) / Math.max(ms, estimate) + "%" }} />
        {delta > 0 && <i style={{ width: (100 * delta) / ms + "%" }} />}
      </div>
      <small>
        {duration(estimate)} planned · {duration(ms)} logged
      </small>
    </li>
  );
}

function DayDetails({ entry, inspect }: { entry: Week["days"][number]; inspect: () => void }) {
  const { day, plan, total } = entry;
  return (
    <section className="wr-detail">
      <h3 aria-live="polite">
        <CalendarDays size={17} />
        {weekday.format(Date.parse(day))}, {dayLabel(day)}
      </h3>
      <div className="wr-between">
        <span>Total logged</span>
        <strong>{duration(total)}</strong>
      </div>
      {plan ? (
        <>
          <div className="wr-between">
            <span>On estimated tasks</span>
            <strong>{duration(plan.tracked)}</strong>
          </div>
          <div className="wr-between">
            <span>Planned without estimates</span>
            <strong>{duration(plan.unestimated)}</strong>
          </div>
          <div className="wr-between">
            {plan.outside ? (
              <button className="st-link" data-outside="day" onClick={inspect}>
                Outside the plan <ArrowRight size={14} />
              </button>
            ) : (
              <span>Outside the plan</span>
            )}
            <strong>{duration(plan.outside)}</strong>
          </div>
          <div className="wr-between">
            <span>No linked task</span>
            <strong>{duration(plan.unlinked)}</strong>
          </div>
          <h4>Original plan</h4>
          <ul>
            {plan.rows.map((r) => (
              <Balance key={r.id} name={r.title} estimate={r.estimate} ms={r.ms} />
            ))}
            {plan.withoutEstimate.map((r) => (
              <li key={r.id}>
                <div className="wr-between">
                  <strong>{r.title}</strong>
                  <span>{duration(r.ms)}</span>
                </div>
                <small>No estimate</small>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <p>
          No saved plan for this day. Logged time counts toward the week, with no estimate or outside work
          inferred.
        </p>
      )}
    </section>
  );
}

export function WeeklyReview({
  todos,
  records,
  last,
  close,
  stale,
}: {
  todos: Todos;
  records: Planner["time"];
  last: string;
  close: () => void;
  stale: boolean;
}) {
  const { today, timeZone } = useStudio();
  const yesterday = shift(today, -1);
  const root = useRef<HTMLDivElement>(null);
  const [origin, inspect] = useState<"week" | "day" | "summary">();
  const [expanded, expand] = useState(false);
  const previous = useRef<typeof origin>(undefined);
  useLayoutEffect(() => {
    const target = origin
      ? "[data-outside-back]"
      : previous.current
        ? '[data-outside="' + previous.current + '"]'
        : null;
    previous.current = origin;
    if (!target) return;
    const dialog = root.current?.closest("dialog");
    if (!dialog) return;
    dialog.scrollTop = 0;
    (dialog.querySelector<HTMLElement>(target) ?? dialog.querySelector("button"))?.focus();
  }, [origin]);
  const [offset, setOffset] = useState(0);
  const [selected, select] = useState<string>();
  const end = shift(last, offset);
  const daily = dailyTime(records, calendarClock);
  const week = useMemo(() => weeklyReview(daily, todos, end, calendarClock), [daily, todos, end, timeZone]);
  const { first, days, coverage, total, estimated, samples, meanError, projects } = week;
  const recent = [...days].reverse();
  const active =
    days.find((d) => d.day === selected) ??
    recent.find((d) => d.plan) ??
    recent.find((d) => d.total) ??
    days[6];
  const peak = Math.max(1, ...days.map((d) => Math.max(d.plan?.planned ?? 0, d.total)));
  function move(n: number) {
    setOffset(n);
    select(undefined);
  }
  return (
    <Modal title={origin ? "Outside the plan" : "Weekly review"} wide close={close}>
      <div className="wr" ref={root}>
        {stale && <p role="alert">Refresh failed. Showing the last available records.</p>}
        {origin ? (
          <OutsideReview
            week={week}
            initialDay={origin === "day" ? active.day : undefined}
            back={() => inspect(undefined)}
          />
        ) : (
          <>
            <div className="wr-between wr-range">
              <div className="st-tools">
                <button
                  className="st-icon"
                  aria-label="Previous seven days"
                  disabled={shift(first, -7) < "2000-01-01"}
                  onClick={() => move(offset - 7)}
                >
                  <ChevronLeft size={17} />
                </button>
                <strong aria-live="polite">
                  {dayLabel(first, first.slice(0, 4) !== end.slice(0, 4))} – {dayLabel(end, true)}
                </strong>
                <button
                  className="st-icon"
                  aria-label="Next seven days"
                  disabled={end >= yesterday}
                  onClick={() =>
                    move(
                      Math.min(offset + 7, Math.round((Date.parse(yesterday) - Date.parse(last)) / 86400000)),
                    )
                  }
                >
                  <ChevronRight size={17} />
                </button>
              </div>
              <small>{coverage} of 7 days with a saved plan</small>
            </div>
            <div className="wr-stats">
              <div>
                Planned<strong>{estimated ? duration(week.planned) : "—"}</strong>
                <small>Original estimates</small>
              </div>
              <div>
                Logged<strong>{duration(total)}</strong>
                <small>
                  {week.noPlan ? duration(week.noPlan) + " on days without plans" : "All seven days"}
                </small>
              </div>
              <div>
                {week.outside > 0 ? (
                  <button className="wo-trigger" data-outside="week" onClick={() => inspect("week")}>
                    Outside the plan<strong>{duration(week.outside)}</strong>
                    <small>
                      View breakdown <ArrowRight size={14} />
                    </small>
                  </button>
                ) : (
                  <>
                    Outside the plan<strong>{coverage ? "0 min" : "—"}</strong>
                    <small>{coverage ? "Other linked tasks" : "No saved plans"}</small>
                  </>
                )}
              </div>
              <div>
                Average estimate error
                <strong>{meanError === null ? "—" : duration(meanError)}</strong>
                <small>
                  {samples} of {estimated} estimates with logs
                </small>
              </div>
            </div>
            <div className="wr-columns">
              <section>
                <div className="wr-between wr-range">
                  <h3>
                    <ChartNoAxesColumn size={18} />
                    Daily hours
                  </h3>
                  <small className="wr-key">
                    <i />
                    Planned
                    <i />
                    Logged
                  </small>
                </div>
                <div className="wr-chart" role="group" aria-label="Select a day to inspect">
                  {days.map(({ day, total, plan }) => {
                    const budget = plan?.planned ? duration(plan.planned) : plan ? "No estimates" : "No plan";
                    const description =
                      dayLabel(day) +
                      ", " +
                      budget +
                      (plan?.planned ? " planned" : "") +
                      ", " +
                      duration(total) +
                      " logged";
                    return (
                      <button
                        key={day}
                        aria-label={description}
                        title={description}
                        aria-pressed={day === active.day}
                        onClick={() => select(day)}
                      >
                        <span>{total ? duration(total) : "0"}</span>
                        <span className="wr-bars" aria-hidden="true">
                          <i style={{ height: (100 * (plan?.planned ?? 0)) / peak + "%" }} />
                          <i style={{ height: (100 * total) / peak + "%" }} />
                        </span>
                        <strong>
                          {weekday.format(Date.parse(day))} {Number(day.slice(-2))}
                        </strong>
                        <small className={plan?.planned ? "wr-budget" : ""}>{budget}</small>
                      </button>
                    );
                  })}
                </div>
                {projects.length ? (
                  <>
                    <h3>
                      <Folder size={17} />
                      Project estimates
                    </h3>
                    <small>Estimated tasks only · grouped by current project</small>
                    <ul>
                      {projects.map((p) => (
                        <Balance key={p.name} {...p} name={p.name || "No current project"} />
                      ))}
                    </ul>
                  </>
                ) : (
                  <p>
                    {coverage
                      ? "No estimates saved for this week. Add minutes to tasks before saving a plan."
                      : "Save a plan in Plan my day and log time against tasks. After the day ends, you’ll see project comparisons here."}
                  </p>
                )}
              </section>
              <DayDetails entry={active} inspect={() => inspect("day")} />
            </div>
            <details className="wr-foot" open={expanded} onToggle={(e) => expand(e.currentTarget.open)}>
              <summary>How the week adds up</summary>
              <div className="wr-breakdown">
                <div>
                  On estimated tasks<strong>{duration(week.matched)}</strong>
                </div>
                <div>
                  Without estimates<strong>{duration(week.unestimated)}</strong>
                </div>
                <div>
                  {week.outside > 0 ? (
                    <button data-outside="summary" className="st-link" onClick={() => inspect("summary")}>
                      Outside the plan <ArrowRight size={14} />
                    </button>
                  ) : (
                    "Outside the plan"
                  )}
                  <strong>{duration(week.outside)}</strong>
                </div>
                <div>
                  No linked task<strong>{duration(week.unlinked)}</strong>
                </div>
                <div>
                  Days without plans<strong>{duration(week.noPlan)}</strong>
                </div>
              </div>
              <small>
                Estimate error averages the absolute difference between each daily estimate and its logged
                time, including unfinished tasks. Days without a saved plan only contribute to logged hours.
              </small>
            </details>
          </>
        )}
      </div>
    </Modal>
  );
}
