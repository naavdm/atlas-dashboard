import { counted } from "@shared/wording";
import { calendarClock } from "../lib/zoned";
import { ArrowUpRight, BriefcaseBusiness, GitBranch, NotebookPen, Plus, Timer } from "lucide-react";
import { useMemo, useState } from "react";
import { projectReviewRows } from "@shared/attribution";
import { projectRepositories, projectTimeRoute, type Project } from "@shared/projects";
import { connectedMilestones, milestoneKey } from "@shared/tracking";
import { gitlabMatches } from "@shared/gitlab";
import type { Todo } from "@shared/todos";
import { effectiveTime, timeValue } from "@shared/time-ledger";
import { remoteName } from "./ProjectLinks";
import { ProjectUsage, RecentWork, type ProjectUsageData } from "./ProjectUsage";
import { SessionReview } from "./ProjectReview";
import { logged } from "./TimeSummary";
import { active } from "./connections";
import { ProjectRepositories } from "./ProjectRepositories";
import { useMoney } from "./analytics";
import { RecordEdit } from "./NotesPage";
import { Panel, Load, Meter, Fold } from "./ui";
import { go, fmt, dayLabel } from "./state";

export function ProjectOverview({
  project: p,
  tasks,
  minutes,
  usage,
  edit,
}: {
  project: Project;
  tasks: Todo[];
  minutes?: number;
  usage: ProjectUsageData;
  edit: () => void;
}) {
  const money = useMoney();
  const { data, sources, planner, rows, sums } = usage;
  const [note, addNote] = useState<"note" | "decision">();
  const [noteLimit, showNotes] = useState(5);
  const notebook =
    planner.data?.notes
      .filter((n) => n.data.project === p.name)
      .sort((a, b) => b.modified.localeCompare(a.modified)) ?? [];
  const related = notebook.filter((n) => !n.data.decision);
  const decisions = notebook.filter((n) => n.data.decision);
  // Links give context even when a goal spans projects. Its own source
  // and date window still control which evidence contributes to progress.
  const taskGoals = new Set(tasks.map((t) => t.meta?.goal));
  const timeGoals = new Set(
    planner.data?.time.filter((t) => t.data.project === p.name).map((t) => t.data.goalId),
  );
  const goals =
    planner.data?.goals.filter(
      ({ data: g }) => !g.archived && (g.project === p.name || taskGoals.has(g.id) || timeGoals.has(g.id)),
    ) ?? [];
  const pending = useMemo(() => projectReviewRows(data, p.name), [data, p.name]);
  const worked =
    planner.data &&
    timeValue(
      effectiveTime(planner.data.time).filter((t) => t.project === p.name),
      new Map(p.hourlyRate === undefined ? [] : [[p.name, p.hourlyRate]]),
    );
  const budget = p.tracking?.budget,
    estimated = p.tracking?.hours;
  const open = tasks.filter((t) => !t.completedAt);
  const remaining = open.reduce((n, t) => n + (t.meta?.minutes ?? 0), 0);
  const scheduled = open.filter((t) => t.meta?.minutes).length;
  const hours = minutes === undefined ? undefined : minutes / 60;
  const remotes = new Set(projectRepositories(p));
  const candidates = active(sources.data).filter((s) => remotes.has(remoteName(s)));
  const links = candidates.filter((s) => gitlabMatches(p, s));
  const git = p.tracking?.github;
  const milestones = connectedMilestones(links);
  const current = git && milestones.get(milestoneKey(git));
  const replaced =
    git &&
    !current &&
    [...milestones.values()].some(
      (row) =>
        !!row.gitlab === !!git.gitlab &&
        row.repository.toLowerCase() === git.repository.toLowerCase() &&
        row.number === git.number,
    );
  const observed =
    git &&
    !git.gitlab?.paused &&
    current &&
    Date.parse(current.recorded) >= Date.parse(git.recorded) &&
    current.title === git.title &&
    current.open === git.open &&
    current.closed === git.closed &&
    current;
  return (
    <>
      <Panel
        title="Effort and cost"
        anchor="project-effort"
        icon={Timer}
        tools={
          <button className="st-link" onClick={edit}>
            Set targets
          </button>
        }
      >
        <Load query={planner} />
        <Load query={sources} />
        <div className="st-source-note">
          <div className="st-between">
            <button className="st-link" onClick={() => go("time", projectTimeRoute(p))}>
              Time logged <ArrowUpRight size={14} />
            </button>
            <strong
              className={estimated !== undefined && hours !== undefined && hours > estimated ? "st-late" : ""}
            >
              {minutes === undefined ? "—" : logged(minutes)}
              {estimated !== undefined ? " / " + logged(estimated * 60) : ""}
            </strong>
          </div>
          {!!estimated && hours !== undefined && (
            <Meter value={(hours * 100) / estimated} label="Planned hours used" />
          )}
          {worked && (worked.focus > 0 || worked.confirmed > 0) && (
            <div>
              <small>
                {logged(worked.confirmed)} confirmed · {logged(worked.focus)} focus
              </small>
              {worked.rated > 0 && (
                <div className="st-between">
                  <small>Estimated time value · {money(p.hourlyRate!)}/h confirmed</small>
                  <strong>{money(worked.value)}</strong>
                </div>
              )}
            </div>
          )}
          {!!open.length && (
            <small>
              {remaining
                ? fmt(remaining / 60) +
                  " h estimated on " +
                  scheduled +
                  " of " +
                  counted(open.length, "open task")
                : "No estimates on open tasks"}
            </small>
          )}
        </div>
        <ProjectUsage rows={rows} sums={sums} project={p.name} budget={budget} planner={planner.data} />
        {pending.length > 0 && (
          <div className="st-source-note">
            <small>Possible AI matches are excluded from project totals until confirmed.</small>
            <SessionReview rows={pending} />
          </div>
        )}
        {planner.data && <RecentWork project={p.name} tasks={tasks} rows={rows} planner={planner.data} />}
      </Panel>
      <Panel
        title="Project notebook"
        anchor="project-notebook"
        icon={BriefcaseBusiness}
        tools={
          <div className="st-tools">
            <button className="st-link" disabled={!planner.data} onClick={() => addNote("note")}>
              <NotebookPen size={14} />
              Add note
            </button>
            <button className="st-link" disabled={!planner.data} onClick={() => addNote("decision")}>
              <Plus size={14} />
              Add decision
            </button>
          </div>
        }
      >
        {goals.map(({ data: g }) => (
          <button className="st-row st-link" key={g.id} onClick={() => go("goals", g.id)}>
            <span className="grow">Goal · {g.title}</span>
            {g.project !== p.name && (
              <small>
                {[taskGoals.has(g.id) && "Tasks", timeGoals.has(g.id) && "Time"].filter(Boolean).join(" · ")}
              </small>
            )}
          </button>
        ))}
        {!!decisions.length && (
          <Fold title={"Decisions · " + decisions.length}>
            {decisions.map(({ data: r, modified }) => (
              <button className="st-row st-link" key={r.id} onClick={() => go("notes", r.id)}>
                <span className="grow">{r.title}</span>
                <small>{dayLabel(calendarClock.day(modified))}</small>
              </button>
            ))}
          </Fold>
        )}
        {related.length ? (
          <div>
            {related.slice(0, noteLimit).map(({ data: r }) => (
              <button className="st-row st-link" key={r.id} onClick={() => go("notes", r.id)}>
                {r.title}
              </button>
            ))}
            {related.length > noteLimit && (
              <button className="st-link" onClick={() => showNotes((limit) => limit + 20)}>
                Show more notes · {related.length - noteLimit} left
              </button>
            )}
          </div>
        ) : !decisions.length ? (
          <small>Keep release notes and decisions with this project.</small>
        ) : null}
      </Panel>
      {git && (
        <Panel icon={GitBranch} title={git.title}>
          {git.gitlab && (
            <small>
              GitLab · Visible issues in {git.repository}
              {git.gitlab.group ? " · Group milestone" : ""}
            </small>
          )}
          <strong>
            {git.closed} closed · {git.open} open
          </strong>
          <small>
            {observed
              ? "Checked " +
                new Date(observed.recorded).toLocaleString(undefined, { timeZone: calendarClock.zone })
              : "Saved snapshot · " +
                new Date(git.recorded).toLocaleString(undefined, { timeZone: calendarClock.zone })}
          </small>
          {git.gitlab?.paused && (
            <small className="st-warn">
              Tracking paused until the linked project returns complete counts.
            </small>
          )}
          {replaced ? (
            <button className="st-link" onClick={edit}>
              Review milestone link
            </button>
          ) : (
            !observed && (
              <button className="st-link" onClick={() => go("integrations")}>
                Check {git.gitlab ? "GitLab" : "GitHub"} connection
              </button>
            )
          )}
          {current && (
            <a
              className="st-link"
              target="_blank"
              rel="noreferrer"
              href={
                git.gitlab
                  ? "https://gitlab.com/" + git.repository + "/-/issues"
                  : "https://github.com/" + p.repository + "/milestone/" + git.number
              }
            >
              {git.gitlab ? "Open project issues" : "Open milestone"} <ArrowUpRight size={14} />
            </a>
          )}
        </Panel>
      )}
      <ProjectRepositories project={p} data={sources.data} edit={edit} />
      {note && (
        <RecordEdit
          draft={{ kind: "notes", project: p.name, decision: note === "decision" }}
          close={() => addNote(undefined)}
        />
      )}
    </>
  );
}
