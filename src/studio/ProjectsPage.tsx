import { ProjectForecast } from "./ProjectForecast";
import { MilestoneList } from "./MilestoneWork";
import { CheckInButton, ProjectCheckIn, ReportImpact, type CheckInSession } from "./ProjectCheckIn";
import { PortfolioReview } from "./PortfolioReview";
import type { Destination, Focus } from "../lib/portfolio-review";
import { effectiveTime } from "@shared/time-ledger";
import { calendarClock } from "../lib/zoned";
import { counted } from "@shared/wording";
import { useEffect, useMemo, useState } from "react";
import { ReleaseLog } from "./ReleaseLog";
import { portfolio, type PortfolioRow } from "@shared/portfolio";
import { workQueue, projectAction, projectTaskGroups } from "@shared/project-work";
import { ProjectList, PortfolioSummary } from "./Portfolio";
import { useProjectPages } from "./ProjectPages";
import { ProjectWeekDialog } from "./ProjectWeek";
import { ProjectAssistant } from "./ProjectAssistant";
import type { ProjectWeek } from "../lib/project-week";
import { projectInstructions } from "../lib/project-instructions";
import { credentialText, credentialWarning } from "@shared/credential-text";
import { ProjectCompanion } from "./ProjectCompanion";
import { ImportRepository } from "./ProjectLinks";
import { ProjectConnections } from "./ProjectConnections";
import {
  changeLabel,
  progressDate,
  ProgressBreakdown,
  ProgressDialog,
  progressTimeline,
  ReportNotes,
  type ProgressReview,
} from "./ProjectProgress";
import { directoryDescription } from "./ProjectLinkReview";
import { projectFolderAccess } from "./ProjectFolderPicker";
import {
  ArrowLeft,
  ArrowUpRight,
  Archive,
  ArchiveRestore,
  GitBranch,
  BadgeCheck,
  Bot,
  CalendarClock,
  ChartNoAxesColumn,
  ChartSpline,
  ChevronDown,
  Flag,
  Folder,
  ListChecks,
  Pencil,
  Plus,
  Search,
  Pin,
  Trash2,
} from "lucide-react";
import {
  progress,
  finishedProject,
  strategies,
  projectStages,
  reportInput,
  type Report,
} from "@shared/tracking";
import {
  clearProjectPin,
  pinnedProject,
  priorities,
  projectRemovalNotice,
  type Project,
} from "@shared/projects";
import type { Todo } from "@shared/todos";
import { blank, Cover, Details, RepoCheck, type Session } from "../components/home/HomeProjects";
import { Roadmap, Dependencies, ProjectHistory } from "./ProjectRoadmap";
import {
  SaveForm,
  Segments,
  Title,
  Panel,
  Load,
  ErrorLine,
  Empty,
  Meter,
  OutLink,
  Stat,
  Modal,
  FormActions,
  projectNames,
  Fold,
} from "./ui";
import { go, dateStamp, dayLabel, useStudio, useTasks } from "./state";
import { logged } from "./TimeSummary";
import { useProjectUsage } from "./ProjectUsage";
import { ProjectSections, CompactCost, jumpProject, taskLabels, type TaskScope } from "./ProjectSections";
import type { RouteProps } from "./Navigation";
import { TaskEdit } from "./TaskEdit";
import { TaskLine } from "./TasksPage";
import { ProjectOverview } from "./ProjectOverview";
import { useUsage } from "./analytics";
import { ProjectRules } from "./ProjectRules";
import { InboxReports } from "./Imports";
import { Trend } from "./Charts";

function ReportImport({ name, close }: { name: string; close: () => void }) {
  const { save, busy, error, setError } = useTasks();
  const [text, set] = useState("");
  async function submit() {
    if (credentialText(text)) return setError(credentialWarning);
    let result;
    try {
      result = reportInput.safeParse(JSON.parse(text));
    } catch {
      return setError("Enter a JSON object.");
    }
    if (!result.success)
      return setError("Check the fields and include an ISO timestamp and at least one piece of evidence.");
    if (result.data.project !== name) return setError("This report belongs to a different project.");
    if (await save({ action: "propose", report: result.data })) {
      close();
      jumpProject("reports");
    }
  }
  return (
    <Modal title="Import progress report" close={close} busy={busy}>
      <SaveForm busy={busy}
        className="st-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <p>
          Request a JSON report from your agent for <strong>{name}</strong>. You review the evidence before
          the report can affect progress.
        </p>
        <Fold title="Instructions for your agent">
          <textarea
            readOnly
            aria-label="Instructions for your agent"
            rows={6}
            onFocus={(e) => e.target.select()}
            value={projectInstructions(name, "report") ?? credentialWarning}
          />
        </Fold>
        <label>
          Report file
          <input
            type="file"
            accept=".json,application/json"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              if (!file) return;
              if (file.size > 48000) return setError("Choose a JSON report under 48 KB.");
              try {
                set(await file.text());
              } catch {
                setError("Couldn’t open this file.");
              }
            }}
          />
        </label>
        <label>
          Report JSON
          <textarea required maxLength={48000} rows={7} value={text} onChange={(e) => set(e.target.value)} />
        </label>
        <FormActions busy={busy} error={error} save="Add for review" />
      </SaveForm>
    </Modal>
  );
}
function Evidence({ report: r, latest, current, work }: {
  report: Report;
  latest?: Report;
  current?: boolean;
  work?: { project: Project; tasks: Todo[]; reports: Report[] };
}) {
  const { save, busy, error } = useTasks();
  const [value, set] = useState(String(r.percent));
  return (
    <article className="st-reviewed st-stack">
      <div className="st-between">
        <strong>
          {r.agent} · {r.percent}% proposed
        </strong>
        <span className="st-badge">
          {r.state === "accepted"
            ? "Approved · " + r.approved + "%"
            : r.state === "rejected"
              ? "Rejected"
              : "Pending review"}
        </span>
      </div>
      <small>
        Observed {dateStamp(r.observedAt)}
        {r.reviewedAt ? " · Reviewed " + dateStamp(r.reviewedAt) : ""}
        {current && " · Used in current progress"}
      </small>
      {latest && Date.parse(r.observedAt) < Date.parse(latest.observedAt) && (
        <small className="st-warn">
          A newer observation is already approved. Approving this report keeps it in history and leaves
          current progress unchanged.
        </small>
      )}
      <ReportNotes report={r} />
      {work && <ReportImpact {...work} report={r} value={value} />}
      {r.state === "pending" && (
        <SaveForm busy={busy}
          className="st-tools"
          onSubmit={(e) => {
            e.preventDefault();
            void save({ action: "review", reportId: r.id, approved: Number(value) });
          }}
        >
          <label>
            Approved %
            <input
              type="number"
              min={0}
              max={100}
              required
              value={value}
              onChange={(e) => set(e.target.value)}
            />
          </label>
          <button className="st-btn primary" disabled={busy}>
            Approve
          </button>
          <button
            type="button"
            className="st-btn danger"
            disabled={busy}
            onClick={() => void save({ action: "review", reportId: r.id, approved: null })}
          >
            Reject
          </button>
        </SaveForm>
      )}
      <ErrorLine error={error} />
    </article>
  );
}

function ProjectTracker({
  p,
  edit,
  rows,
  openLog,
  checkIn,
  setDraft,
}: {
  openLog: () => void;
  checkIn: () => void;
  p: Project;
  edit: () => void;
  rows: PortfolioRow[];
  setDraft: (draft: { task?: Todo }) => void;
}) {
  const { workspace, timeZone, today, configure, prefs } = useStudio();
  const { query: taskQuery, data, save, error, busy } = useTasks();
  const usage = useProjectUsage(p.name);
  const { planner } = usage;
  const [forecast, showForecast] = useState(false);
  const [weekly, showWeek] = useState(false);
  const [assistant, assist] = useState<{ week?: ProjectWeek }>();
  const [importing, showImport] = useState(false);
  const [reading, inspect] = useState<ProgressReview>();
  const [remove, setRemove] = useState(false);
  const [listSize, expand] = useState(12);
  const [lateOnly, filterSteps] = useState(false);
  const showSteps = (late: boolean) => {
    filterSteps(late);
    jumpProject("steps");
  };
  const [scope, setScope] = useState<TaskScope>("all");
  const [search, find] = useState("");
  const work = useMemo(
    () =>
      workQueue(
        data.items.filter((t) => t.project === p.name),
        data.items,
        today,
      ),
    [data.items, p.name, today],
  );
  const tasks = work.rows;
  const taskMilestones = useMemo(() => {
    const names = new Map<string, string>();
    for (const step of p.milestones) for (const id of step.work?.ids ?? []) names.set(id, step.title);
    return names;
  }, [p.milestones]);
  const groups = useMemo(() => projectTaskGroups(work, today), [work, today]);
  const term = search.trim().toLowerCase();
  const matches = term
    ? groups[scope].filter((t) =>
        [t.title, ...(t.meta?.tags ?? []), ...(t.meta?.checklist.map((c) => c.title) ?? [])]
          .join(" ")
          .toLowerCase()
          .includes(term),
      )
    : groups[scope];
  const showTasks = (scope: TaskScope) => {
    find("");
    setScope(scope);
    expand(12);
    jumpProject("tasks");
  };
  const next = projectAction(p, work, rows);
  const real = data.projects?.some((row) => row.name === p.name);
  const reports = data.reports?.filter((r) => r.project === p.name) ?? [];
  const result = progress(p, tasks, reports);
  const method = result.method;
  const retained = (data.history ?? []).filter((point) => point.name === p.name);
  const { history, separate } = progressTimeline(retained, result);
  const graph = history.length > 1;
  const sameDay = graph && calendarClock.day(history[0].at) === calendarClock.day(history.at(-1)!.at);
  const sameMinute = sameDay && calendarClock.minute(history[0].at) === calendarClock.minute(history.at(-1)!.at);
  const automatic = p.tracking?.method === "manual"
    ? progress({ ...p, tracking: { ...p.tracking, method: "auto" } }, tasks)
    : undefined;
  const done = groups.done.length;
  const upcoming =
    p.tracking?.status !== "released" &&
    p.milestones
      .filter((m) => m.date && m.date >= today && !m.done)
      .sort((a, b) => a.date!.localeCompare(b.date!))[0];
  const lateSteps =
    p.tracking?.status === "released"
      ? 0
      : p.milestones.filter((m) => m.date && m.date < today && !m.done).length;
  const minutes =
    planner.data &&
    effectiveTime(planner.data.time)
      .filter((r) => r.project === p.name)
      .reduce((n, r) => n + r.creditedMs, 0) / 60000;
  const late = p.target && p.target < today && !finishedProject(p, result.value);
  const pending = reports.filter((r) => r.state === "pending");
  const closed = reports.filter((r) => r.state !== "pending");
  const pin = pinnedProject(prefs, p);
  return (
    <>
      <Title
        icon={Folder}
        title={p.name}
        tools={
          <>
            <button className="st-link" onClick={() => go("projects")}>
              <ArrowLeft size={16} />
              All projects
            </button>
            {real && !p.archived && <CheckInButton open={checkIn} />}
            {real && !p.archived && p.tracking?.status !== "released" && (
              <button className="st-btn" onClick={() => showForecast(true)}>
                <ChartSpline size={16} />
                Forecast
              </button>
            )}
            <button
              className="st-btn"
              disabled={planner.isPending || (!planner.data && planner.isFetching)}
              onClick={() => (planner.data ? showWeek(true) : void planner.refetch())}
            >
              <ChartNoAxesColumn size={16} />
              {planner.isError && !planner.data ? "Retry weekly review" : "Weekly review"}
            </button>
            {real && (
              <button className="st-btn" onClick={() => assist({})}>
                <Bot size={16} /> Track with AI
              </button>
            )}
            <ProjectSections
              project={p}
              data={data}
              groups={groups}
              pending={pending.length}
              usage={usage}
              showTasks={showTasks}
              showSteps={showSteps}
              releases={real ? openLog : undefined}
            />
            <button
              className="st-icon tracker-pin"
              title={pin ? "Pinned to tracker" : !real ? "Set up this project to pin it" : "Pin to tracker"}
              aria-label={pin ? "Pinned to tracker" : "Pin to tracker"}
              disabled={p.archived || !real}
              aria-pressed={pin}
              onClick={() => configure(pin ? clearProjectPin : { pinProject: p.name, pinProjectId: p.id })}
            >
              <Pin size={16} />
            </button>
            <button className="st-btn primary" onClick={edit}>
              <Pencil size={15} />
              {real ? "Edit project" : "Set up project"}
            </button>
          </>
        }
      >
        {p.archived ? "Archived" : projectStages[p.tracking?.status ?? "active"]}
        {p.priority && p.priority !== "normal" && " · " + p.priority + " priority"}
        {p.category && " · " + p.category}
        {p.release && " · " + p.release}
      </Title>
      <div className="st-metrics overview-band project-overview-band">
        <Stat
          icon={BadgeCheck}
          name="Progress"
          value={result.value === null ? "—" : result.value + "%"}
          detail={strategies[method]}
        />
        <Stat
          icon={CalendarClock}
          name="Target"
          value={<span className={late ? "st-late" : ""}>{p.target ? dayLabel(p.target, true) : "—"}</span>}
          detail={
            late
              ? "Past target"
              : p.tracking?.start
                ? (p.tracking.start > today ? "Starts " : "Started ") + dayLabel(p.tracking.start, true)
                : p.release
          }
        />
        <Stat icon={ListChecks} name="Tasks" value={done + " / " + tasks.length} detail="Completed" />
        <Stat
          icon={Flag}
          name="Time logged"
          value={minutes === undefined ? "—" : logged(minutes)}
          detail={
            p.tracking?.hours !== undefined && minutes !== undefined && minutes > p.tracking.hours * 60 ? (
              <span className="st-late">{logged(minutes - p.tracking.hours * 60)} over plan</span>
            ) : (
              "Local time entries"
            )
          }
        />
        <CompactCost usage={usage} budget={p.tracking?.budget} />
      </div>
      {!remove && <ErrorLine error={error} />}
      <div className="st-split asym project-detail">
        <div className="st-stack">
          <Panel anchor="project-progress" title={graph ? "Progress history" : "Progress"} tools={<small>{result.basis}</small>}>
            {p.tracking?.description && <p className="st-preserve">{p.tracking.description}</p>}
            {p.tracking?.blockers && <p className="st-late st-preserve">Blocked · {p.tracking.blockers}</p>}
            {next && (
              <div className="st-between">
                <button
                  className="st-link"
                  onClick={() => {
                    if (next.kind === "task") setDraft({ task: next.task });
                    if (next.kind === "project") go("projects", next.name);
                    if (next.kind === "edit") edit();
                    if (next.kind === "steps") showSteps(false);
                    if (next.kind === "new") setDraft({});
                  }}
                >
                  Next · {next.label}
                  <ArrowUpRight size={14} />
                </button>
              </div>
            )}
            {(groups.doing.length > 0 ||
              groups.blocked.length > 0 ||
              groups.overdue.length > 0 ||
              pending.length > 0 ||
              lateSteps > 0) && (
              <div className="project-attention" aria-label="Project work" role="group">
                {groups.doing.length > 0 && (
                  <button className="st-link" onClick={() => showTasks("doing")}>
                    {groups.doing.length} in progress
                  </button>
                )}
                {groups.blocked.length > 0 && (
                  <button className="st-link" onClick={() => showTasks("blocked")}>
                    <span className="st-warn">{counted(groups.blocked.length, "task")} blocked</span>
                  </button>
                )}
                {groups.overdue.length > 0 && (
                  <button className="st-link" onClick={() => showTasks("overdue")}>
                    <span className="st-late">{counted(groups.overdue.length, "task")} overdue</span>
                  </button>
                )}
                {lateSteps > 0 && (
                  <button className="st-link" onClick={() => showSteps(true)}>
                    <span className="st-late">{counted(lateSteps, "milestone")} late</span>
                  </button>
                )}
                {pending.length > 0 && (
                  <button className="st-link" onClick={() => jumpProject("reports")}>
                    {counted(pending.length, "report")} to review
                  </button>
                )}
              </div>
            )}
            {upcoming && (
              <button className="st-link project-next-step" onClick={() => go("calendar", upcoming.date!)}>
                Next milestone · {dayLabel(upcoming.date!)} · {upcoming.title}
                <ArrowUpRight size={14} />
              </button>
            )}
            {result.value === null && (
              <small>
                {method === "github"
                  ? "Choose a connected milestone with open or closed items."
                  : method === "agent"
                    ? "Progress starts after you approve a report."
                    : method === "hybrid"
                      ? "None of the selected sources has progress evidence yet."
                      : ["weighted", "milestones"].includes(method)
                        ? "Add a milestone to start tracking."
                        : "Add a task or choose a different progress method to start tracking."}
              </small>
            )}
            <ProjectConnections key={p.id ?? p.name} project={p} data={usage.sources.data} />
            {graph ? (
              <Trend
                title="Progress by recorded change"
                mode={separate ? "bar" : "line"}
                drillLabel={history.every((row) => row.calculation) ? "View calculation" : "View reading"}
                drill={(i) => inspect({ point: history[i], previous: retained[history.length - i] })}
                ceiling={100}
                format={(n) => n + "%"}
                data={history.map((row, i) => ({
                  value: row.percent!,
                  label: sameMinute ? "#" + (i + 1) : sameDay ? calendarClock.minute(row.at) : dayLabel(calendarClock.day(row.at)),
                  name: progressDate(row.at),
                  hint: changeLabel(row, history[i - 1]),
                }))}
              />
            ) : result.value !== null ? (
              <Meter label="Release progress" value={result.value} />
            ) : null}
            {separate && <small>The calculation or tracked work changed. Each bar is a separate reading.</small>}
            {reading && <ProgressDialog review={reading} reports={reports} close={() => inspect(undefined)} />}
            <Fold title="How progress is calculated">
              <ProgressBreakdown calculation={result} />
              {automatic && automatic.value !== null && (
                <small>
                  Automatic would show {automatic.value}% from {automatic.basis}. Only your manual estimate counts.
                </small>
              )}
            </Fold>
            {method === "hybrid" && result.missing.length > 0 && (
              <small>Missing evidence · {result.missing.join(", ")} excluded from the average.</small>
            )}
            {result.usesReport && result.latest && (
              <small>
                Approved evidence from {result.latest.agent} · {dateStamp(result.latest.observedAt)}
              </small>
            )}
          </Panel>
          <Dependencies project={p} data={data} />
          <Panel
            title={lateOnly ? "Late milestones" : "Milestones"}
            anchor="project-steps"
            tools={
              !!p.milestones.length && (
                <button className="st-link" onClick={edit}>
                  Manage
                </button>
              )
            }
          >
            {lateOnly && (
              <button className="st-link" onClick={() => showSteps(false)}>
                Show all milestones
              </button>
            )}
            {lateOnly && !lateSteps ? (
              <small role="status">No late milestones remain.</small>
            ) : !p.milestones.length ? (
              <button className="st-link" onClick={edit}>
                {" "}
                <Plus size={15} /> Add a milestone
              </button>
            ) : (
              <MilestoneList
                p={p}
                data={data}
                lateOnly={lateOnly}
                blocked={work.blocked}
                disabled={busy}
                editTask={(task) => setDraft({ task })}
                toggle={(i) =>
                  void save({
                    action: "saveProject",
                    previous: p.name,
                    project: {
                      ...p,
                      milestones: p.milestones.map((v, j) => i === j ? { ...v, done: !v.done } : v),
                    },
                  })
                }
              />
            )}
          </Panel>
          <Panel
            title="Project tasks"
            anchor="project-tasks"
            tools={
              <button className="st-btn" onClick={() => setDraft({})}>
                <Plus size={15} />
                Add task
              </button>
            }
          >
            {(tasks.length > 8 || scope !== "all" || search) && (
              <div className="project-task-toolbar">
                <input
                  type="search"
                  aria-label="Search project tasks"
                  placeholder="Task, subtask or label…"
                  value={search}
                  onChange={(e) => {
                    find(e.target.value);
                    expand(12);
                  }}
                />
                <select
                  aria-label="Show project tasks"
                  value={scope}
                  onChange={(e) => {
                    setScope(e.target.value as TaskScope);
                    expand(12);
                  }}
                >
                  {(Object.keys(taskLabels) as TaskScope[]).map((key) => (
                    <option key={key} value={key}>
                      {taskLabels[key]} · {groups[key].length}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {matches.length ? (
              <div>
                {matches.slice(0, listSize).map((t) => (
                  <TaskLine
                    key={t.id}
                    task={t}
                    milestone={taskMilestones.get(t.id)}
                    blocked={work.blocked.has(t.id)}
                    disabled={busy}
                    edit={() => setDraft({ task: t })}
                    toggle={() => void save({ action: "complete", id: t.id, done: !t.completedAt, timeZone })}
                  />
                ))}
              </div>
            ) : tasks.length ? (
              <small role="status">No matching tasks.</small>
            ) : (
              <p>No tasks assigned yet.</p>
            )}
            {(scope !== "all" || search) && (
              <button className="st-link" onClick={() => showTasks("all")}>
                Clear task filters
              </button>
            )}
            {matches.length > listSize && (
              <button className="st-link" onClick={() => expand(listSize + 50)}>
                Show more · {counted(matches.length - listSize, "task")} left
              </button>
            )}
          </Panel>
          <ProjectHistory
            project={p}
            data={data}
            planner={planner.data}
            openLog={real ? openLog : undefined}
          />
        </div>
        <div className="st-stack">
          {real && <InboxReports project={p.name} />}
          <ProjectOverview project={p} tasks={tasks} minutes={minutes} edit={edit} usage={usage} />
          <details className="st-fold project-reports" open={pending.length > 0 || undefined}>
            <summary>
              Agent reports{pending.length ? " · " + pending.length + " pending" : ""}
              <ChevronDown size={16} />
            </summary>
            <Panel
              title="Report review"
              anchor="project-reports"
              icon={Bot}
              tools={
                real && (
                  <button className="st-btn" onClick={() => showImport(true)}>
                    Import report
                  </button>
                )
              }
            >
              {!real ? (
                <p>Save the project to accept reports.</p>
              ) : (
                !pending.length && <p>No reports awaiting review.</p>
              )}
              {pending.map((report) => (
                <Evidence key={report.id} report={report} latest={result.latest} work={{ project: p, tasks, reports }} />
              ))}
              {!!closed.length && (
                <Fold title={"Review history · " + closed.length}>
                  {closed.map((report) => (
                    <Evidence key={report.id} report={report} current={result.usesReport && result.latest?.id === report.id} />
                  ))}
                </Fold>
              )}
              {real && !result.parts.some((input) => input.source === "agent") && (
                <small>
                  Approved reports are excluded. In Edit project, choose Approved report or include it in Hybrid.
                </small>
              )}
              {real && !workspace.preview && (
                <ProjectCompanion project={p} tasks={tasks} percent={result.value} />
              )}
            </Panel>
          </details>
          <Panel title="Repository and links" anchor="project-links">
            {p.repository && <RepoCheck companyId={workspace.id} repo={p.repository} />}
            {p.repositories?.map((remote) => (
              <OutLink key={remote} url={"https://" + remote}>
                {remote}
              </OutLink>
            ))}
            {p.directories?.map((d) => (
              <small key={d.key}>{directoryDescription(d)}</small>
            ))}
            {p.links.map((link, i) => (
              <OutLink key={i} url={link.url}>
                {link.label}
              </OutLink>
            ))}
            {!p.links.length && !p.repository && !p.repositories?.length && !p.directories?.length && (
              <button className="st-link" onClick={edit}>
                Link a repository, directory or shortcut
              </button>
            )}
          </Panel>
          <div className="st-tools">
            {real && !remove && (
              <button
                className="st-link"
                disabled={busy}
                onClick={async () => {
                  if (
                    await save({
                      action: "saveProject",
                      previous: p.name,
                      project: { ...p, archived: !p.archived },
                    })
                  ) {
                    if (!p.archived && pin) configure(clearProjectPin);
                  }
                }}
              >
                {p.archived ? (
                  <>
                    <ArchiveRestore size={15} />
                    Restore project
                  </>
                ) : (
                  <>
                    <Archive size={15} />
                    Archive project
                  </>
                )}
              </button>
            )}
            {remove ? (
              <>
                <span>{projectRemovalNotice}</span>
                <ErrorLine error={error} />
                <button
                  disabled={busy}
                  className="st-btn danger"
                  onClick={async () => {
                    if (await save({ action: "removeProject", previous: p.name })) {
                      if (pin) configure(clearProjectPin);
                      go("projects");
                    }
                  }}
                >
                  Confirm removal
                </button>
                <button className="st-btn" onClick={() => setRemove(false)}>
                  Keep
                </button>
              </>
            ) : (
              <button className="st-link danger" onClick={() => setRemove(true)}>
                <Trash2 size={14} />
                Remove project
              </button>
            )}
          </div>
        </div>
      </div>
      {forecast && real && (
        <ProjectForecast project={p} close={() => showForecast(false)} />
      )}
      {weekly && planner.data && (
        <ProjectWeekDialog
          project={p.name}
          todos={data}
          records={planner.data.time}
          stale={planner.isError || taskQuery.isError}
          close={() => showWeek(false)}
          edit={(task) => setDraft({ task })}
          assist={real ? (week) => assist({ week }) : undefined}
        />
      )}
      {assistant && real && (
        <ProjectAssistant
          project={p}
          tasks={tasks}
          percent={result.value}
          week={assistant.week}
          close={() => assist(undefined)}
          importReport={() => {
            assist(undefined);
            showWeek(false);
            showImport(true);
          }}
        />
      )}
      {importing && <ReportImport name={p.name} close={() => showImport(false)} />}
    </>
  );
}

function MappingButton() {
  const { data, sources } = useUsage();
  const [open, show] = useState(false);
  if (!data.some((r) => r.origin)) return null;
  return (
    <>
      <button className="st-link" onClick={() => show(true)}>
        Project rules
      </button>
      {open && <ProjectRules rows={data} connections={sources.data} close={() => show(false)} />}
    </>
  );
}

export function ProjectsPage({ detail }: RouteProps) {
  const { today, workspace } = useStudio();
  const { query, data } = useTasks();
  const [session, open] = useState<Session | null>(null);
  const [checkIn, showCheckIn] = useState<CheckInSession>();
  const [notice, notify] = useState("");
  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => notify(""), 5000);
    return () => window.clearTimeout(timeout);
  }, [notice]);
  const startCheckIn = (project: Project) => {
    notify("");
    showCheckIn({ project, data });
  };
  const [log,release]=useState<{original:Project;entry?:string}>();
  useEffect(()=>{
    // This reserved route is longer than any valid project name.
    if(!detail.startsWith("open-release:")||detail.length!==49||!query.data)return;
    const match=data.releases?.find(r=>r.id===detail.slice(13));
    const project=match&&data.projects?.find(p=>p.id===match.projectId);
    if(project&&match) release({original:project,entry:match.id});
    go("projects",project?.name);
  },[detail,query.data,data]);
  // Keep the dialog alive even when a refresh moves the selected project
  // off its name-based route. Never turn its draft into an orphaned task.
  const [draft, setDraft] = useState<{ project: Project; task?: Todo }>();
  const [filter, search] = useState("");
  const [view, setView] = useState<"projects" | "review" | "gallery" | "roadmap">("projects");
  const [focus, choose] = useState<Focus>("all");
  const [selected, pick] = useState("");
  const [destination, jump] = useState<{name: string; section: Destination}>();
  const [status, restrict] = useState("all");
  const [order, sort] = useState("name");
  const cards = useMemo(() => {
    const defined = new Map(data.projects?.map((p) => [p.name, p]));
    return projectNames(data).map((name) => defined.get(name) ?? blank(name));
  }, [data]);
  const rows = useMemo(() => portfolio(cards, data, today), [cards, data, today]);
  const active = rows.filter((r) => !r.p.archived);
  const archived = rows.length - active.length;
  const attention = active.filter((r) => r.concerns.length).length;
  const pending = active.reduce((sum, r) => sum + r.pending, 0);
  const current =
    cards.find((p) => p.name === detail) ?? cards.find((p) => p.name === detail.replace(/~\d+$/, ""));
  useEffect(() => {
    if (current && destination) {
      if (current.name === destination.name) jumpProject(destination.section);
      jump(undefined);
    }
  }, [current, destination]);
  const edit = (project?: Project) =>
    open({
      project: project ?? blank(),
      previous: project?.name ?? null,
      revision: data.revision,
      edit: true,
    });
  const create = (
    <>
      <MappingButton />
      <button
        className="st-btn"
        disabled={!query.data}
        onClick={() =>
          go("projects", projectFolderAccess(workspace.preview) ? "import/directory" : "import/repository")
        }
      >
        <GitBranch size={16} /> Import project
      </button>
      <button className="st-btn primary" disabled={!query.data} onClick={() => edit()}>
        <Plus size={16} />
        New project
      </button>
    </>
  );
  const text = filter.trim().toLowerCase();
  const filtered = rows.filter(
    ({ p, concerns, finished }) =>
      !!p.archived === (status === "archived") &&
      (status === "archived" ||
        status === "all" ||
        (status === "attention" && concerns.length > 0) ||
        (status === "open" && !finished) ||
        status === (p.tracking?.status ?? "active")) &&
      [
        p.name,
        p.release,
        p.repository,
        ...(p.repositories ?? []),
        p.category,
        p.priority,
        p.tracking?.description,
      ].some((field) => field?.toLowerCase().includes(text)),
  );
  if (view === "projects" || view === "gallery") {
    if (order === "target") filtered.sort((a, b) => (a.p.target ?? "z").localeCompare(b.p.target ?? "z"));
    if (order === "progress") filtered.sort((a, b) => (b.tracked.value ?? -1) - (a.tracked.value ?? -1));
    if (order === "tasks") filtered.sort((a, b) => b.open - a.open);
    if (order === "priority")
      filtered.sort(
        (a, b) => priorities.indexOf(a.p.priority ?? "normal") - priorities.indexOf(b.p.priority ?? "normal"),
      );
  }
  const scope = JSON.stringify([text, status, order, view]);
  const page = useProjectPages(filtered, scope);
  return (
    <>
      <Load query={query} />
      {notice && <div className="pci-notice" role="status">{notice}</div>}
      {checkIn && <ProjectCheckIn initial={checkIn} close={(message) => {
        showCheckIn(undefined);
        if (message) notify(message);
      }} />}
      {current ? (
        <ProjectTracker
          key={current.id ?? current.name}
          p={current}
          edit={() => edit(current)}
          rows={rows}
          checkIn={() => startCheckIn(current)}
          openLog={()=>release({original:current})}
          setDraft={(change) => setDraft({ project: current, ...change })}
        />
      ) : (
        <>
          <Title icon={Folder} title="Projects" tools={create}>
            {counted(active.length, "project")}
            {archived > 0 && " · " + archived + " archived"}
            {attention > 0 && (
              <span className="st-warn">
                {" "}
                · {attention} need{attention === 1 ? "s" : ""} attention
              </span>
            )}
            {pending > 0 && " · " + counted(pending, "report") + " awaiting review"}
          </Title>
          {view !== "review" && <InboxReports />}
          {cards.length > 0 ? (
            <>
              <div className="project-toolbar">
                <div className="st-search grow st-project-search">
                  <Search size={16} />
                  <input
                    aria-label="Search projects"
                    type="search"
                    value={filter}
                    onChange={(e) => search(e.target.value)}
                    placeholder="Find a project or release"
                  />
                </div>
                <select
                  className="st-auto"
                  aria-label="Filter projects"
                  value={status}
                  onChange={(e) => {
                    if (e.target.value === "archived" && view === "review") setView("projects");
                    restrict(e.target.value);
                  }}
                >
                  <option value="all">All projects</option>
                  <option value="attention">Needs attention · {attention}</option>
                  <option value="open">Open projects</option>
                  <option value="archived">Archived · {archived}</option>
                  {Object.entries(projectStages).map(([v, label]) => (
                    <option key={v} value={v}>
                      {label}
                    </option>
                  ))}
                </select>
                {(view === "projects" || view === "gallery") && (
                  <select
                    className="st-auto"
                    aria-label="Sort projects"
                    value={order}
                    onChange={(e) => sort(e.target.value)}
                  >
                    <option value="name">Name</option>
                    <option value="target">Target date</option>
                    <option value="progress">Most progress</option>
                    <option value="tasks">Most open tasks</option>
                    <option value="priority">Priority</option>
                  </select>
                )}
                <Segments
                  label="Projects view"
                  values={{ projects: "Overview", review: "Review", gallery: "Gallery", roadmap: "Roadmap" }}
                  value={view}
                  select={(value) => {
                    if (value === "review" && status === "archived") restrict("all");
                    choose("all");
                    pick("");
                    setView(value);
                  }}
                />
              </div>
              {(view === "review" || (view === "projects" && active.length > 0 && status !== "archived")) && (
                <PortfolioReview
                  rows={rows}
                  filtered={filtered}
                  data={data}
                  stale={query.isError}
                  checkIn={startCheckIn}
                  review={view === "review"}
                  focus={focus}
                  choose={(key) => {
                    choose(key);
                    pick("");
                    setView("review");
                  }}
                  selected={selected}
                  pick={pick}
                  scope={scope}
                  act={(action, { row: { p } }) => {
                    if (action.kind === "edit") edit(p);
                    if (action.kind === "task") {
                      const project = cards.find(c => c.name === action.task?.project) ?? p;
                      setDraft({ project, task: action.task });
                    }
                    if (action.kind === "open") {
                      pick(p.name);
                      if (action.section) jump({ name: action.name, section: action.section });
                      go("projects", action.name);
                    }
                  }}
                />
              )}
              {view !== "roadmap" && view !== "review" && page.controls}
              {view !== "review" && filtered.length > 0 &&
                (view === "projects" ? (
                  <ProjectList rows={page.items} />
                ) : view === "roadmap" ? (
                  <Roadmap rows={filtered} scope={scope} />
                ) : (
                  <div className="st-tiles">
                    {page.items.map(({ p, tracked: { value, basis }, lateTarget: late, finished }) => {
                      return (
                        <button
                          key={p.name}
                          className="home-panel st-cover-btn"
                          data-color={p.color}
                          aria-label={"Track " + p.name}
                          onClick={() => go("projects", p.name)}
                        >
                          <Cover p={p} />
                          <span className="st-stack">
                            <span className="st-between">
                              <strong>{p.name}</strong>
                              <ArrowUpRight size={17} />
                            </span>
                            <span className="st-between">
                              <span className="st-badge">
                                {p.archived ? "Archived" : projectStages[p.tracking?.status ?? "active"]}
                              </span>
                              <small className={late ? "st-late" : ""}>
                                {p.target
                                  ? (late ? "Late · " : finished ? "Target · " : "Due ") +
                                    dayLabel(p.target, true)
                                  : p.release}
                              </small>
                            </span>
                            {p.tracking?.description && (
                              <span className="st-description">{p.tracking.description}</span>
                            )}
                            <Meter value={value ?? 0} label="Progress" />
                            <span className="st-between">
                              <small>{basis}</small>
                              <strong>{value === null ? "—" : value + "%"}</strong>
                            </span>
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              {view !== "review" && view !== "roadmap" && page.more}
              {view !== "review" && view !== "roadmap" && status !== "archived" && <PortfolioSummary rows={filtered} />}
              {!filtered.length && (
                <div className="st-between">
                  <p>
                    {!active.length && archived
                      ? "All projects are archived."
                      : "No projects match your filters."}
                  </p>
                  <button
                    className="st-btn"
                    onClick={() => {
                      search("");
                      choose("all");
                      if (!active.length && archived) setView("projects");
                      restrict(!active.length && archived ? "archived" : "all");
                    }}
                  >
                    {!active.length && archived ? "Show archived" : "Clear filters"}
                  </button>
                </div>
              )}
            </>
          ) : (
            query.data && (
              <Panel>
                <Empty icon={Folder} title="Plan your first release">
                  Create a project, or give any task a project name. Use the edit screen to set milestones and
                  choose how progress is calculated.
                </Empty>
              </Panel>
            )
          )}
        </>
      )}
      {log&&<ReleaseLog {...log} close={()=>{
        const current=log.original.id&&data.projects?.find(p=>p.id===log.original.id);
        release(undefined);
        if(log.original.id&&(!current||current.name!==log.original.name))
          go("projects",current?current.name:undefined);
      }}/>}
      {draft && (
        <TaskEdit
          task={draft.task}
          project={draft.project.name}
          close={() => {
            const active = draft.project.id && cards.find((p) => p.id === draft.project.id);
            setDraft(undefined);
            if (draft.project.id && (!active || active.name !== draft.project.name))
              go("projects", active ? active.name : undefined);
          }}
        />
      )}
      {!current && ["import/repository", "import/directory"].includes(detail) && query.data && (
        <ImportRepository
          key={detail}
          directory={detail === "import/directory"}
          cards={cards}
          close={() => go("projects")}
        />
      )}
      {session && (
        <Details
          projects={data.projects}
          session={session}
          companyId={workspace.id}
          today={today}
          items={data.items}
          reports={data.reports}
          close={() => open(null)}
          onSaved={(p) => go("projects", p?.name)}
        />
      )}
    </>
  );
}
