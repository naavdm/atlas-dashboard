import { useState, useId } from "react";
import { ArrowUpRight, CalendarRange, CircleAlert } from "lucide-react";
import type { PortfolioRow } from "@shared/portfolio";
import { Meter, Panel } from "./ui";
import { dayLabel, go, useStudio } from "./state";

import { Cover } from "../components/home/HomeProjects";
import { projectStages } from "@shared/tracking";
import { counted } from "@shared/wording";

export function ProjectList({ rows }: { rows: PortfolioRow[] }) {
  const { today } = useStudio();
  const id = useId();
  return (
    <section aria-label="Project overview" className="portfolio-list">
      <div className="portfolio-line portfolio-heading" aria-hidden="true">
        <span>Project</span>
        <span>Status</span>
        <span>Progress</span>
        <span>Open tasks</span>
        <span>Target</span>
      </div>
      {rows.map(({ p, tracked, open, lateTarget, concerns }, i) => {
        const stage = p.tracking?.status ?? "active";
        return (
          <button
            type="button"
            className="portfolio-line"
            key={p.name}
            data-color={p.color}
            aria-label={"Track " + p.name}
            aria-describedby={id + "-" + i}
            onClick={() => go("projects", p.name)}
          >
            <span className="portfolio-name">
              <Cover p={p} />
              <span>
                <strong>{p.name}</strong>
                {(p.release || p.category || (p.priority && p.priority !== "normal")) && (
                  <small>
                    {[
                      p.priority && p.priority !== "normal" && p.priority + " priority",
                      p.release,
                      p.category,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </small>
                )}
              </span>
            </span>
            <span className="portfolio-stage" data-stage={stage}>
              {p.archived ? "Archived" : projectStages[stage]}
            </span>
            <span className="portfolio-progress" title={tracked.basis}>
              {tracked.value === null ? (
                <small>No reading</small>
              ) : (
                <>
                  <Meter label={p.name + " progress"} value={tracked.value} />
                  <strong>{tracked.value}%</strong>
                </>
              )}
            </span>
            <span className="portfolio-tasks">{counted(open, "task")}</span>
            <span className={"portfolio-date" + (lateTarget ? " st-late" : "")}>
              {lateTarget && "Late · "}
              {p.target ? dayLabel(p.target, p.target.slice(0, 4) !== today.slice(0, 4)) : "No target"}
            </span>
            <ArrowUpRight aria-hidden size={16} />
            <span className="portfolio-sr" id={id + "-" + i}>
              {[
                projectStages[stage],
                tracked.value === null ? "Progress unknown" : tracked.value + "%",
                counted(open, "open task"),
                p.target,
                ...concerns,
              ]
                .filter(Boolean)
                .join(", ")}
            </span>
          </button>
        );
      })}
    </section>
  );
}

export function PortfolioSummary({ rows }: { rows: PortfolioRow[] }) {
  const { today } = useStudio();
  const [limit, more] = useState(5);
  const [maxDates, show] = useState(5);
  const attention = rows
    .filter((row) => row.concerns.length)
    .sort((a, b) => (a.earliest ?? "z").localeCompare(b.earliest ?? "z") || a.p.name.localeCompare(b.p.name));
  const upcoming = rows
    .flatMap((row) => row.upcoming.map((event) => ({ ...event, project: row.p.name })))
    .sort(
      (a, b) =>
        a.day.localeCompare(b.day) || a.project.localeCompare(b.project) || a.name.localeCompare(b.name),
    );
  if (!upcoming.length && !attention.length) return null;
  return (
    <div className={attention.length && upcoming.length ? "st-split" : "st-stack"}>
      {!!attention.length && (
        <Panel title="Needs attention" icon={CircleAlert} tools={<small>{attention.length}</small>}>
          <div>
            {attention.slice(0, limit).map(({ p, earliest, concerns }) => (
              <button
                type="button"
                className="st-row st-link"
                key={p.name}
                onClick={() => go("projects", p.name)}
              >
                <span className="st-source-note grow">
                  <strong>{p.name}</strong>
                  <small>{concerns.join(" · ")}</small>
                </span>
                {earliest && <small className="st-late">Late since {dayLabel(earliest)}</small>}
                <ArrowUpRight aria-hidden size={15} />
              </button>
            ))}
          </div>
          {attention.length > limit && (
            <button className="st-btn" onClick={() => more(limit + 10)}>
              More projects
            </button>
          )}
        </Panel>
      )}
      {!!upcoming.length && (
        <Panel title="Milestones and releases" icon={CalendarRange} tools={<small>{upcoming.length}</small>}>
          <div>
            {upcoming.slice(0, maxDates).map(({ day, name, project, kind }, i) => (
              <button
                type="button"
                className="st-row st-link"
                key={project + ":" + i}
                onClick={() => go("projects", project)}
              >
                <span className="st-source-note grow">
                  <strong>{name}</strong>
                  <small>
                    {project} · {kind}
                  </small>
                </span>
                <small className={day === today ? "st-accent" : ""}>
                  {day === today ? "Today" : dayLabel(day, day.slice(0, 4) !== today.slice(0, 4))}
                </small>
                <ArrowUpRight aria-hidden size={15} />
              </button>
            ))}
          </div>
          {upcoming.length > maxDates && (
            <button className="st-btn" onClick={() => show(maxDates + 10)}>
              More dates
            </button>
          )}
        </Panel>
      )}
    </div>
  );
}
