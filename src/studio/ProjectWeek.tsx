import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  Bot,
  ChartNoAxesColumn,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock3,
  ListChecks,
  Pencil,
  Plus,
} from "lucide-react";
import { dailyTime } from "@shared/time-ledger";
import type { Planner } from "@shared/planner";
import type { Todo, Todos } from "@shared/todos";
import { calendarClock } from "../lib/zoned";
import { projectWeek, timeBuckets, type ProjectWeek } from "../lib/project-week";
import { dayLabel, shift, useStudio } from "./state";
import { logged, timeSource } from "./TimeSummary";
import { EditTime } from "./EditTime";
import { Modal } from "./ui";
import "./weekly-review.css";
import "./project-week.css";

const duration = (ms: number) => logged(ms / 60000);
const weekday = new Intl.DateTimeFormat(undefined, { timeZone: "UTC", weekday: "short" });
type Slice = ProjectWeek | ProjectWeek["days"][number];
type Bucket = keyof typeof timeBuckets;

function Ledger({ view }: { view: Slice }) {
  const [picked, select] = useState<Bucket>();
  const [limit, more] = useState(5);
  const buckets = (Object.keys(timeBuckets) as Bucket[]).filter((key) => view.buckets[key] > 0);
  return (
    <>
      <h3>
        <Clock3 size={17} />
        Where time went
      </h3>
      {!view.logged ? (
        <p>No time logged for this project in this period.</p>
      ) : (
        <ul className="pw-ledger">
          {buckets.map((key) => {
            const ms = view.buckets[key];
            const active = key === picked;
            const entries = active ? view.entries.filter((r) => r.bucket === key) : [];
            return (
              <li key={key}>
                <button
                  className="pw-row"
                  aria-expanded={active}
                  onClick={() => {
                    select(active ? undefined : key);
                    more(5);
                  }}
                >
                  <span>{timeBuckets[key]}</span>
                  <span className="wr-meter" aria-hidden="true">
                    <i style={{ width: (ms / view.logged) * 100 + "%" }} />
                  </span>
                  <strong>{duration(ms)}</strong>
                  <ChevronDown size={16} />
                </button>
                {active && (
                  <div className="pw-entries">
                    {entries.slice(0, limit).map(({ record, day }) => (
                      <a
                        key={day + record.id}
                        className="wo-entry"
                        href={"#time/" + encodeURIComponent("entry:" + record.id)}
                        target="_blank"
                        rel="noopener"
                      >
                        <div className="wr-between">
                          <strong>{record.title || "Untitled entry"}</strong>
                          <span>
                            {duration(record.creditedMs)} <ArrowUpRight size={14} />
                          </span>
                        </div>
                        <small>
                          {dayLabel(day)} · {timeSource(record)} · Open in Time in a new tab
                        </small>
                      </a>
                    ))}
                    {entries.length > limit && (
                      <button className="st-link" onClick={() => more(limit + 10)}>
                        More entries
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </>
  );
}

function Estimates({ view, edit }: { view: Slice; edit: (id: string) => void }) {
  const [limit, more] = useState(5);
  return (
    <section className="wr-detail">
      <h3>
        <ListChecks size={18} />
        Task estimates
      </h3>
      {view.rows.length ? (
        <>
          <p>
            {duration(view.planned)} planned · {duration(view.matched)} on these tasks
          </p>
          <ul>
            {view.rows.slice(0, limit).map((r) => {
              const delta = r.ms - r.estimate;
              return (
                <li key={r.day + r.id}>
                  <div className="wr-between">
                    <button
                      className="pw-task"
                      onClick={() => edit(r.id)}
                      aria-label={"Edit task " + r.title + " · " + dayLabel(r.day)}
                    >
                      {r.title} <Pencil size={12} />
                    </button>
                    <span className={delta > 0 ? "st-warn" : ""}>
                      {!r.ms
                        ? "No log"
                        : !delta
                          ? "On plan"
                          : duration(Math.abs(delta)) + (delta > 0 ? " over" : " below")}
                    </span>
                  </div>
                  <div className="wr-meter" aria-hidden="true">
                    <i
                      style={{ width: (100 * Math.min(r.ms, r.estimate)) / Math.max(r.ms, r.estimate) + "%" }}
                    />
                    {delta > 0 && <i style={{ width: (100 * delta) / r.ms + "%" }} />}
                  </div>
                  <small>
                    {dayLabel(r.day)} · {duration(r.estimate)} planned · {duration(r.ms)} logged
                  </small>
                  {r.other > 0 && (
                    <small className="pw-other">{duration(r.other)} logged outside this project</small>
                  )}
                </li>
              );
            })}
          </ul>
          {view.rows.length > limit && (
            <button className="st-link" onClick={() => more(limit + 10)}>
              Show more estimates
            </button>
          )}
        </>
      ) : (
        <p>
          {view.coverage ? "No estimates for this project." : "No original plan saved for this period."} Add
          estimates to project tasks and save your day in Plan my day to compare future work.
        </p>
      )}
      {view.moved && (
        <small className="pw-other">
          Estimates follow the current task project. Hours stay on the project recorded in Time, even after a
          task moves or is removed.
        </small>
      )}
    </section>
  );
}

export function ProjectWeekDialog({
  project,
  todos,
  records,
  stale,
  close,
  edit,
  assist,
}: {
  project: string;
  todos: Todos;
  records: Planner["time"];
  stale: boolean;
  close: () => void;
  edit: (task: Todo) => void;
  assist?: (week?: ProjectWeek) => void;
}) {
  const { today, timeZone } = useStudio();
  const [offset, setOffset] = useState(0);
  const [selected, select] = useState<string>();
  const [adding, log] = useState(false);
  const [saved, notice] = useState("");
  const last = shift(today, offset - 1);
  const daily = dailyTime(records, calendarClock);
  const week = useMemo(
    () => projectWeek(daily, todos, project, last, calendarClock),
    [daily, todos, project, last, timeZone],
  );
  const { first, days, coverage, previous } = week;
  const active = days.find((d) => d.day === selected);
  const view = active ?? week;
  const scope = active?.day ?? "week-" + first;
  const peak = Math.max(1, ...days.map((d) => Math.max(d.planned, d.logged)));
  const delta = week.logged - previous;
  function move(n: number) {
    setOffset(n);
    select(undefined);
    notice("");
  }
  return (
    <Modal title={"Weekly review · " + project} wide close={close}>
      <div className="wr pw">
        {stale && <p role="alert">Refresh failed. Showing the last available records.</p>}
        <div className="wr-between wr-range">
          <div className="st-tools">
            <button
              className="st-icon"
              aria-label="Previous seven days"
              disabled={week.previousFirst < "2000-01-01"}
              onClick={() => move(offset - 7)}
            >
              <ChevronLeft size={17} />
            </button>
            <strong aria-live="polite">
              {dayLabel(first, first.slice(0, 4) !== last.slice(0, 4))} – {dayLabel(last, true)}
            </strong>
            <button
              className="st-icon"
              aria-label="Next seven days"
              disabled={!offset}
              onClick={() => move(offset + 7)}
            >
              <ChevronRight size={17} />
            </button>
            {offset !== 0 && (
              <button className="st-link" onClick={() => move(0)}>
                Latest
              </button>
            )}
          </div>
          <div className="st-tools">
            {assist && (
              <button className="st-btn" onClick={() => assist(stale ? undefined : week)}>
                <Bot size={16} />
                Track with AI
              </button>
            )}
            <button className="st-btn" onClick={() => log(true)}>
              <Plus size={16} />
              Log time
            </button>
          </div>
        </div>
        {saved && <p role="status">{saved}</p>}
        <div className="wr-stats" aria-label="Seven-day totals" role="group">
          <div>
            <span>Time logged</span>
            <strong>{duration(week.logged)}</strong>
            <small>
              {!previous
                ? "No logs in prior week"
                : !delta
                  ? "Same as prior week"
                  : duration(Math.abs(delta)) + (delta > 0 ? " more" : " less") + " than prior week"}
            </small>
          </div>
          <div>
            <span>Planned time</span>
            <strong>{week.rows.length ? duration(week.planned) : "—"}</strong>
            <small>{coverage} of 7 days with a plan</small>
          </div>
          <div>
            <span>Outside the plan</span>
            <strong>{coverage ? duration(week.buckets.outside) : "—"}</strong>
            <small>Extra tasks on planned days</small>
          </div>
          <div>
            <span>Over estimate</span>
            <strong className={week.over ? "st-warn" : ""}>
              {week.rows.length ? duration(week.over) : "—"}
            </strong>
            <small>
              {week.overruns
                ? week.overruns + (week.overruns === 1 ? " daily overrun" : " daily overruns")
                : week.matched
                  ? "No overruns"
                  : "No matched logs"}
            </small>
          </div>
        </div>
        <div className="wr-columns">
          <section>
            <div className="wr-between wr-range">
              <h3>
                <ChartNoAxesColumn size={18} />
                Daily breakdown
              </h3>
              <small className="wr-key">
                <i />
                Planned
                <i />
                Logged
              </small>
            </div>
            <div className="wr-chart" role="group" aria-label="Filter details by day">
              {days.map((d) => (
                <button
                  key={d.day}
                  aria-pressed={active === d}
                  aria-label={
                    dayLabel(d.day) +
                    ", " +
                    duration(d.logged) +
                    " logged, " +
                    (!d.saved ? "no saved plan" : duration(d.planned) + " planned")
                  }
                  onClick={() => select(active === d ? undefined : d.day)}
                >
                  <span>{duration(d.logged)}</span>
                  <span className="wr-bars" aria-hidden="true">
                    <i style={{ height: (100 * d.planned) / peak + "%" }} />
                    <i style={{ height: (100 * d.logged) / peak + "%" }} />
                  </span>
                  <strong>
                    {weekday.format(Date.parse(d.day))} {Number(d.day.slice(-2))}
                  </strong>
                  <span className="wr-budget">{d.saved ? duration(d.planned) : "—"}</span>
                </button>
              ))}
            </div>
            <div className="wr-between wr-range pw-selection">
              <strong aria-live="polite">
                {active ? dayLabel(active.day, true) : "All seven days"} · {duration(view.logged)}
              </strong>
              {active ? (
                <button className="st-link" onClick={() => select(undefined)}>
                  Show whole week
                </button>
              ) : (
                <small>Choose a day to explore</small>
              )}
            </div>
            <Ledger key={scope} view={view} />
          </section>
          <Estimates
            key={scope}
            view={view}
            edit={(id) => {
              const task = todos.items.find((t) => t.id === id);
              if (task) edit(task);
            }}
          />
        </div>
        <small className="wr-foot">
          Previous week · {dayLabel(week.previousFirst)} – {dayLabel(week.previousLast, true)} ·{" "}
          {duration(previous)} logged. Overruns count each task separately on each day.
        </small>
        {adding && (
          <EditTime
            initial={{ project, title: "" }}
            initialDay={active?.day ?? last}
            close={() => log(false)}
            onSaved={(entry) => notice("Time saved for " + dayLabel(calendarClock.day(entry.at)) + ".")}
          />
        )}
      </div>
    </Modal>
  );
}
