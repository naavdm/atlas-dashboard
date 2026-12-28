import { useMemo, useState } from "react";
import { ArrowLeft, ArrowUpRight, Clock3, Layers3 } from "lucide-react";
import { groupOutside, type weeklyReview } from "../lib/weekly-review";
import { dayLabel } from "./state";
import { logged, timeSource } from "./TimeSummary";
import { Segments } from "./ui";

const duration = (ms: number) => logged(ms / 60000);
const weekday = new Intl.DateTimeFormat(undefined, { timeZone: "UTC", weekday: "short" });
type Week = ReturnType<typeof weeklyReview>;

export function OutsideReview({
  week,
  initialDay,
  back,
}: {
  week: Week;
  initialDay?: string;
  back: () => void;
}) {
  const [day, pickDay] = useState(initialDay);
  const [by, setBy] = useState<"task" | "project">("task");
  const [selected, select] = useState<string>();
  const [limit, more] = useState(12);
  const [groupLimit, expand] = useState(10);
  const { all, total, groups } = useMemo(() => groupOutside(week.outsideEntries, by, day), [week, by, day]);
  const active = groups.find((g) => g.key === selected);
  const rows = active?.entries ?? all;
  const peak = Math.max(1, ...week.days.map((d) => d.plan?.outside ?? 0));
  function reset() {
    select(undefined);
    more(12);
    expand(10);
  }
  return (
    <>
      <div className="wr-between wr-range">
        <button className="st-link" data-outside-back onClick={back}>
          <ArrowLeft size={16} /> Weekly review
        </button>
        <small>
          {dayLabel(week.first, week.first.slice(0, 4) !== week.last.slice(0, 4))} –{" "}
          {dayLabel(week.last, true)}
        </small>
      </div>
      <div className="wo-days" role="group" aria-label="Filter outside work by day">
        <button
          aria-pressed={!day}
          onClick={() => {
            pickDay(undefined);
            reset();
          }}
        >
          Full week<strong>{duration(week.outside)}</strong>
        </button>
        {week.days.map((d) => (
          <button
            key={d.day}
            aria-pressed={day === d.day}
            disabled={!d.plan}
            onClick={() => {
              pickDay(d.day);
              reset();
            }}
          >
            {weekday.format(Date.parse(d.day))} {Number(d.day.slice(-2))}
            <strong>{d.plan ? duration(d.plan.outside) : "No plan"}</strong>
            <span className="wr-meter">
              <i style={{ width: (100 * (d.plan?.outside ?? 0)) / peak + "%" }} />
            </span>
          </button>
        ))}
      </div>
      <div className="wr-columns wo-columns">
        <section>
          <div className="wr-between wr-range">
            <h3>
              <Layers3 size={17} />
              Breakdown
            </h3>
            <Segments
              label="Group outside work"
              values={{ task: "Tasks", project: "Projects" }}
              value={by}
              select={(value) => {
                setBy(value);
                reset();
              }}
            />
          </div>
          {total > 0 ? (
            <ul>
              {groups.slice(0, groupLimit).map((g) => {
                const labels = new Set(g.entries.map((e) => (by === "task" ? e.record.project : e.taskId)));
                const project = g.entries[0].record.project;
                const subject =
                  by === "task"
                    ? labels.size === 1
                      ? project || "No project recorded"
                      : labels.size + " projects"
                    : labels.size + (labels.size === 1 ? " task" : " tasks");
                return (
                  <li key={g.key}>
                    <button
                      className="wo-group"
                      aria-pressed={active === g}
                      onClick={() => {
                        select(active === g ? undefined : g.key);
                        more(12);
                      }}
                    >
                      <span className="wr-between">
                        <strong>{g.label || "No project recorded"}</strong>
                        <span>{duration(g.ms)}</span>
                      </span>
                      <span className="wr-meter">
                        <i style={{ width: (100 * g.ms) / total + "%" }} />
                      </span>
                      <small>
                        {subject} · {Math.round((100 * g.ms) / total)}%
                      </small>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p>No outside work logged for this {day ? "day" : "week"}.</p>
          )}
          {groups.length > groupLimit && (
            <button className="st-link" onClick={() => expand(groupLimit + 20)}>
              Show more groups
            </button>
          )}
        </section>
        <section className="wr-detail">
          <div className="wr-between wr-range">
            <h3 aria-live="polite">
              <Clock3 size={17} />
              Time entries · {duration(active?.ms ?? total)}
            </h3>
            {active && (
              <button
                className="st-link"
                onClick={() => {
                  select(undefined);
                  more(12);
                }}
              >
                Clear filter
              </button>
            )}
          </div>
          <small>
            {active
              ? active.label || "No project recorded"
              : day
                ? dayLabel(day, true)
                : "All days with a saved plan"}
          </small>
          <ul>
            {rows.slice(0, limit).map(({ day, record: r, task }) => (
              <li key={day + r.id}>
                <a
                  className="wo-entry"
                  href={"#time/" + encodeURIComponent("entry:" + r.id)}
                  target="_blank"
                  rel="noopener"
                  title="Open the full entry in Time in a new tab"
                >
                  <span className="wr-between">
                    <strong>{task}</strong>
                    <span>
                      {duration(r.creditedMs)} <ArrowUpRight size={14} />
                    </span>
                  </span>
                  <small>
                    {dayLabel(day)} · {r.project || "No project recorded"} · {timeSource(r)}
                  </small>
                  {r.title && r.title !== task && <small>{r.title}</small>}
                </a>
              </li>
            ))}
          </ul>
          {rows.length > limit && (
            <button className="st-link" onClick={() => more(limit + 20)}>
              Show more entries
            </button>
          )}
        </section>
      </div>
      <small className="wr-foot">
        Only linked tasks outside the original daily plan count here. Projects come from the time entries.
        Each row shows the time credited that day and opens the full record in a new tab.
      </small>
    </>
  );
}
