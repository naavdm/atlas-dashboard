import { projectCheckIns } from "@shared/project-checkin";
import { localReleases } from "@shared/project-releases";
import { logged } from "./TimeSummary";
import { effectiveTime } from "@shared/time-ledger";
import { useMemo, useState } from "react";
import { ArrowUpRight, CalendarRange, History, Network } from "lucide-react";
import { projectStages } from "@shared/tracking";
import { summarize, type PortfolioRow } from "@shared/portfolio";
import { useProjectPages } from "./ProjectPages";
import type { Project } from "@shared/projects";
import type { Todos } from "@shared/todos";
import type { Planner } from "@shared/planner";
import { counted } from "@shared/wording";
import { dayLabel, go, dateStamp, shift, useStudio } from "./state";
import { Fold, Panel } from "./ui";
import { changeLabel, progressDate, ProgressDialog, type ProgressReview } from "./ProjectProgress";
import "./roadmap.css";

export function Roadmap({ rows, scope }: { rows: PortfolioRow[]; scope: string }) {
  const { today } = useStudio();
  const [range, zoom] = useState("all");
  const [openOnly, toggle] = useState(false);
  const entries = rows
    .filter((row) => !openOnly || !row.finished)
    .map((summary) => {
      const { p, waiting } = summary;
      const dated = p.milestones.filter((m) => m.date).sort((a, b) => a.date!.localeCompare(b.date!));
      const days = [p.tracking?.start, p.target, ...dated.map((m) => m.date)]
        .filter((d): d is string => !!d)
        .sort();
      return { p, dated, days, waiting, summary };
    })
    .sort(
      (a, b) =>
        (a.p.target ?? a.days[0] ?? "z").localeCompare(b.p.target ?? b.days[0] ?? "z") ||
        a.p.name.localeCompare(b.p.name),
    );
  const page = useProjectPages(entries, scope + "/" + openOnly);
  const dates = entries.flatMap((row) => row.days).sort();
  const start = range === "all" ? (dates[0] ?? today) : today;
  const finish = range === "all" ? (dates.at(-1) ?? today) : shift(today, Number(range) - 1);
  const end = finish > start ? finish : shift(start, 1);
  const duration = Date.parse(end) - Date.parse(start);
  const ratio = (day: string) =>
    Math.max(0, Math.min(100, ((Date.parse(day) - Date.parse(start)) * 100) / duration));
  const visible = (d: string) => d >= start && d <= end;
  return (
    <Panel
      title="Release roadmap"
      icon={CalendarRange}
      tools={
        <div className="st-tools">
          <label className="st-check">
            <input type="checkbox" checked={openOnly} onChange={(e) => toggle(e.target.checked)} />
            Open only
          </label>
          <select
            value={range}
            className="st-auto"
            aria-label="Roadmap period"
            onChange={(e) => zoom(e.target.value)}
          >
            <option value="all">All dates</option>
            <option value="30">Next 30 days</option>
            <option value="90">Next 90 days</option>
            <option value="365">Next year</option>
          </select>
        </div>
      }
    >
      {page.controls}
      {!!dates.length && (
        <div className="st-road-axis" aria-hidden="true">
          {(duration < 4 * 86400000 ? [0, 1] : [0, 0.25, 0.5, 0.75, 1]).map((n) => (
            <small key={n}>
              {dayLabel(shift(start, Math.round((duration * n) / 86400000)), n === 0 || n === 1)}
            </small>
          ))}
        </div>
      )}
      {!entries.length && <p>No open projects match your filters.</p>}
      <div>
        {page.items.map(({ p, days, dated, waiting, summary }) => {
          const first = days[0],
            last = days[days.length - 1];
          const late = p.target && p.target < today && !summary.finished;
          const milestone = p.tracking?.status !== "released" && dated.find((m) => !m.done);
          return (
            <div key={p.name} className="st-road" data-color={p.color}>
              <button
                className="st-road-item"
                type="button"
                aria-label={"Track " + p.name}
                onClick={() => go("projects", p.name)}
              >
                <span className="st-between">
                  <strong>
                    {p.name} <ArrowUpRight size={14} />
                  </strong>
                  <small className={late ? "st-late" : ""}>
                    {p.release && p.release + " · "}
                    {p.target ? (late ? "Late · " : "Due ") + dayLabel(p.target, true) : "No target"} ·{" "}
                    {summary.tracked.value != null
                      ? summary.tracked.value + "%"
                      : projectStages[p.tracking?.status ?? "active"]}
                  </small>
                </span>
                {first && last >= start && first <= end ? (
                  <span className="st-road-track" aria-hidden="true">
                    {visible(today) && <i className="current" style={{ left: ratio(today) + "%" }} />}
                    <i
                      className="segment"
                      style={{ left: ratio(first) + "%", width: ratio(last) - ratio(first) + "%" }}
                    />
                    {dated
                      .filter((m) => visible(m.date!))
                      .map((m, i) => (
                        <i
                          key={i}
                          className={m.done ? "mark checked" : "mark"}
                          title={m.title + " · " + dayLabel(m.date!)}
                          style={{ left: ratio(m.date!) + "%" }}
                        />
                      ))}
                    {p.target && visible(p.target) && (
                      <i className="finish" style={{ left: ratio(p.target) + "%" }} />
                    )}
                  </span>
                ) : (
                  <small>
                    {!first
                      ? "Set a start, milestone or target to put this project on the roadmap."
                      : "All dates fall outside this period."}
                  </small>
                )}
                <span className="st-between">
                  {p.tracking?.start && <small>Start · {dayLabel(p.tracking.start, true)}</small>}
                  {milestone && (
                    <small className={milestone.date! < today ? "st-warn" : ""}>
                      Next · {milestone.title} · {dayLabel(milestone.date!)}
                    </small>
                  )}
                  {waiting.length > 0 && <small className="st-warn">Waiting on {waiting.join(", ")}</small>}
                </span>
              </button>
              {!!dated.length && (
                <Fold title={counted(dated.length, "dated milestone")}>
                  {dated.map((m, i) => (
                    <button
                      type="button"
                      key={i}
                      className="st-link st-row"
                      onClick={() => go("calendar", m.date!)}
                    >
                      <span>
                        {m.done ? "Done · " : ""}
                        {m.title}
                      </span>
                      <small>{dayLabel(m.date!, true)}</small>
                    </button>
                  ))}
                </Fold>
              )}
            </div>
          );
        })}
      </div>
      {page.more}
      {!!dates.length && (
        <small>
          Bars span recorded dates. Diamonds mark milestones, squares mark targets and a vertical line marks
          today when visible. Released or 100% complete projects count as finished.
        </small>
      )}
    </Panel>
  );
}

export function Dependencies({ project, data }: { project: Project; data: Todos }) {
  const all = useMemo(() => summarize(data.projects ?? [], data), [data]);
  const before = project.tracking?.depends ?? [];
  const after = (data.projects ?? []).filter((p) => p.tracking?.depends?.includes(project.name));
  if (!before.length && !after.length) return null;
  return (
    <Panel title="Dependencies" icon={Network}>
      {!!before.length && (
        <div>
          {before.map((key) => {
            const row = all.get(key);
            if (!row) return null;
            const deadline = project.tracking?.start ?? project.target;
            const dateRisk = !!(!row.finished && row.p.target && deadline && row.p.target > deadline);
            return (
              <button key={key} type="button" className="st-row st-link" onClick={() => go("projects", key)}>
                <span className="grow">{key}</span>
                <small className={row.finished ? "" : "st-warn"}>
                  {row.finished ? "Cleared" : dateRisk ? "Timing conflict" : "Waiting"}
                  {row.p.target && " · " + dayLabel(row.p.target, true)}
                </small>
                <ArrowUpRight size={14} />
              </button>
            );
          })}
        </div>
      )}
      {!!after.length && (
        <div>
          <small>Required by</small>
          {after.map((p) => (
            <button key={p.name} className="st-row st-link" onClick={() => go("projects", p.name)}>
              {p.name}
              <ArrowUpRight size={14} />
            </button>
          ))}
        </div>
      )}
      <small>
        Releasing a project or reaching 100% clears it as a prerequisite. Dates and progress stay independent.
      </small>
    </Panel>
  );
}

export function ProjectHistory({
  project: p,
  data,
  planner,
  openLog,
}: {
  openLog?: () => void;
  project: Project;
  data: Todos;
  planner?: Planner;
}) {
  const [limit, more] = useState(6);
  const [scope, select] = useState("All activity");
  const [review, inspect] = useState<ProgressReview>();
  const releases = useMemo(() => localReleases(p, data.releases), [p, data.releases]);
  const lines = useMemo(() => {
    const rows: { at: string; area: string; action: string; detail: string; review?: ProgressReview }[] = [];
    for (const entry of projectCheckIns(p, data))
      rows.push({
        at: entry.at,
        area: "Check-ins",
        action: "Project check-in" + (entry.value === null ? "" : " · " + entry.value + "%"),
        detail: [entry.update, entry.next && "Next · " + entry.next,
          entry.decision && (entry.decision.approved === null ? "Report rejected" : "Report approved · " + entry.decision.approved + "%")]
          .filter(Boolean).join(" · ") || "Reviewed current work",
      });
    for (const release of releases)
      rows.push({
        at: release.recorded.at,
        area: "Releases",
        action: "Recorded release · " + release.title,
        detail: "Release date · " + dayLabel(release.day, true),
      });
    const points = data.history?.filter((point) => point.name === p.name) ?? [];
    points.forEach((point, index) => {
      const previous = points[index + 1];
      rows.push({
        at: point.at,
        area: "Progress",
        action: point.percent === null ? "Progress unavailable" : "Progress · " + point.percent + "%",
        detail: changeLabel(point, previous),
        review: point.calculation ? { point, previous } : undefined,
      });
    });
    for (const r of data.reports ?? [])
      if (r.project === p.name) {
        rows.push({ at: r.observedAt, area: "Reports", action: "Report · " + r.agent, detail: r.summary });
        if (r.reviewedAt)
          rows.push({
            at: r.reviewedAt,
            area: "Reports",
            action: r.state === "accepted" ? "Approved · " + r.approved + "%" : "Rejected report",
            detail: r.agent,
          });
      }
    for (const t of data.items)
      if (t.project === p.name) {
        rows.push({ at: t.createdAt, area: "Tasks", action: "Task added", detail: t.title });
        if (t.completedAt)
          rows.push({ at: t.completedAt, area: "Tasks", action: "Task completed", detail: t.title });
      }
    for (const r of planner?.notes ?? [])
      if (r.data.project === p.name)
        rows.push({
          at: r.modified,
          area: r.data.decision ? "Decisions" : "Notes",
          action: r.data.decision ? "Decision saved" : "Note saved",
          detail: r.data.title,
        });
    for (const r of effectiveTime(planner?.time ?? []))
      if (r.project === p.name && r.creditedMs)
        rows.push({
          at: r.at,
          area: "Time",
          action: logged(r.creditedMs / 60000) + " logged",
          detail: r.title,
        });
    return rows.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  }, [p.name, data, planner, releases]);
  if (!lines.length && !openLog) return null;
  const choices = [...new Set(lines.map((row) => row.area))].sort();
  const filter = choices.includes(scope) ? scope : "All activity";
  const selected = filter === "All activity" ? lines : lines.filter((row) => row.area === filter);
  return (
    <Panel
      title="Project activity"
      anchor="project-activity"
      icon={History}
      tools={
        openLog && (
          <button
            type="button"
            className="st-link"
            aria-label="Release log"
            aria-haspopup="dialog"
            onClick={openLog}
          >
            Release log{releases.length ? " · " + releases.length : ""}
          </button>
        )
      }
    >
      {(lines.length > 6 || filter !== "All activity") && choices.length > 1 && (
        <select
          aria-label="Show project activity"
          value={filter}
          onChange={(e) => {
            select(e.target.value);
            more(6);
          }}
        >
          <option>All activity</option>
          {choices.map((key) => (
            <option key={key}>{key}</option>
          ))}
        </select>
      )}
      <div>
        {selected.slice(0, limit).map((row, i) => (
          <div className="st-row" key={i}>
            <div className="grow">
              {row.review ? (
                <button
                  type="button"
                  className="st-link"
                  aria-haspopup="dialog"
                  aria-label={row.action + " · " + row.detail + " · " + progressDate(row.at) + " · View calculation"}
                  onClick={() => inspect(row.review)}
                >
                  <strong>{row.action}</strong> <ArrowUpRight size={14} />
                </button>
              ) : <strong>{row.action}</strong>}
              <br />
              <small>{row.detail}</small>
            </div>
            <small>{dateStamp(row.at)}</small>
          </div>
        ))}
      </div>
      {selected.length > limit && (
        <button className="st-link" onClick={() => more(limit + 20)}>
          Show earlier activity · {selected.length - limit}
        </button>
      )}
      <small>Based on retained progress history, current records and reviewed evidence.</small>
      {review && <ProgressDialog review={review} reports={data.reports} close={() => inspect(undefined)} />}
    </Panel>
  );
}
