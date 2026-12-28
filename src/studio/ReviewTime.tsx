import { useMemo, useState } from "react";
import { Clock3, Plus } from "lucide-react";
import { dailyTime } from "@shared/time-ledger";
import type { Item } from "@shared/planner";
import type { Todos } from "@shared/todos";
import { calendarClock } from "../lib/zoned";
import { PlanComparison } from "./PlanComparison";
import { reviewPlan, reviewTime } from "../lib/review-time";
import { logged } from "./TimeSummary";
import { dayLabel, type usePlanner } from "./state";
import { useTimeAssignment, Unassigned } from "./TimeAssignment";
import { Segments, palette } from "./ui";
import "./review-time.css";

type Project = ReturnType<typeof reviewTime>["projects"][number];
const colors = Object.values(palette);
const otherColor = "#527185";
const tint = (group: Project, i: number) =>
  group.taskOnly ? "#98bcff" : !group.project ? "#93aabe" : (colors[i] ?? otherColor);
const duration = (ms: number) => logged(ms / 60000);

function ProjectTime({ group, color }: { group: Project; color: string }) {
  const [limit, show] = useState(6);
  const name = group.taskOnly
    ? "Task only"
    : ["Task only", "Unassigned"].includes(group.project)
      ? group.project + " (project)"
      : group.project;
  return (
    <details>
      <summary>
        <i aria-hidden style={{ backgroundColor: color }} />
        <span>{name}</span>
        <small>{duration(group.ms)}</small>
      </summary>
      <ul>
        {group.rows.slice(0, limit).map((row) => (
          <li key={row.key}>
            <span>
              {row.title}
              {row.count > 1 && <small>{row.count} entries</small>}
            </span>
            <small>{duration(row.ms)}</small>
          </li>
        ))}
      </ul>
      {group.rows.length > limit && (
        <button type="button" className="st-link" onClick={() => show(limit + 20)}>
          More activities · {limit} of {group.rows.length}
        </button>
      )}
    </details>
  );
}

export function ReviewTime({
  ledger,
  tasksReady,
  todos,
  today,
  add,
  saved,
  disabled,
}: {
  ledger: ReturnType<typeof usePlanner>;
  tasksReady: boolean;
  todos: Todos;
  today: string;
  add: () => void;
  saved?: Item<"time">;
  disabled: boolean;
}) {
  const records = ledger.data.time;
  const assignment = useTimeAssignment(ledger, todos, today);
  const daily = dailyTime(records, calendarClock);
  const report = useMemo(() => reviewTime(daily, todos.items, today), [daily, todos.items, today]);
  const { total, projects } = report;
  const original = tasksReady && todos.originalDays?.find((d) => d.day === today);
  const [basis, setBasis] = useState<"original" | "current">("original");
  const baseline = original && basis === "original" ? original : undefined;
  const comparison = useMemo(
    () => (tasksReady ? reviewPlan(report, todos.items, today, calendarClock, baseline) : null),
    [report, todos.items, today, tasksReady, baseline],
  );
  const [limit, show] = useState(3);
  // Keep the new destination in view even if it is below the fold.
  const pinned = (group: Project) => !group.project || group.project === assignment.destination;
  const visible = projects.filter((group, i) => i < limit || pinned(group));
  const hidden = projects.length - visible.length;
  // Bound the bar independently of list expansion. Keep unassigned work visible.
  const segments = visible.filter((group, i) => i < colors.length || pinned(group));
  const color = (group: Project, i: number) =>
    group.project && group.project === assignment.destination && i >= colors.length
      ? "#e4d692"
      : tint(group, i);
  const rest = total - segments.reduce((n, group) => n + group.ms, 0);
  const hiddenMs = total - visible.reduce((n, group) => n + group.ms, 0);
  // Only the latest planner write should have a receipt in this review.
  const latest = ledger.data.audit.at(-1);
  const justLogged =
    saved && latest?.kind === "time" && latest.action === "created" && latest.id === saved.id;
  const credited = justLogged && daily.find((r) => r.id === saved.id && calendarClock.day(r.at) === today);
  return (
    <>
      {original && (
        <Segments
          label="Compare estimates"
          values={{ original: "Original plan", current: "Current plan" }}
          value={basis}
          select={setBasis}
        />
      )}
      {comparison && <PlanComparison plan={comparison} basis={original ? basis : undefined} />}
      <section className="dr-time" aria-label="Tracked time">
        <div className="dp-between">
          <strong>
            <Clock3 size={16} aria-hidden />
            {total ? duration(total) + " tracked" : "No time logged"}
          </strong>
          <button className="st-link" type="button" disabled={disabled} onClick={add} aria-haspopup="dialog">
            <Plus size={15} aria-hidden /> Log time
          </button>
        </div>
        {assignment.feedback}
        {justLogged && (
          <small role="status">
            {credited
              ? "Saved · " + duration(credited.creditedMs) + " counted today"
              : calendarClock.day(saved.at) !== today
                ? "Saved for " + dayLabel(calendarClock.day(saved.at), true)
                : "Saved · Already covered by another entry"}
          </small>
        )}
        {!!total && (
          <>
            <div className="dr-time-bar" aria-hidden>
              {segments.map((group, i) => (
                <i
                  key={group.taskOnly ? "tasks" : "project:" + group.project}
                  style={{ flexGrow: group.ms, background: color(group, i) }}
                />
              ))}
              {rest > 0 && <i style={{ flexGrow: rest, background: otherColor }} />}
            </div>
            {visible.map((group, i) =>
              group.unassigned.length ? (
                <Unassigned
                  key={"unassigned:" + ledger.data.revision}
                  entries={group.unassigned}
                  ms={group.ms}
                  disabled={disabled || assignment.pending}
                  review={assignment.review}
                />
              ) : (
                <ProjectTime
                  key={group.taskOnly ? "tasks" : "project:" + group.project}
                  group={group}
                  color={color(group, i)}
                />
              ),
            )}
            {!!hidden && (
              <button type="button" className="st-link" onClick={() => show(limit + 10)}>
                Show more projects ({hidden}) · {duration(hiddenMs)}
              </button>
            )}
          </>
        )}
      </section>
    </>
  );
}
