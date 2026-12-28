import { useMemo, useState } from "react";
import {
  ArrowRight,
  Bot,
  Check,
  CircleAlert,
  History,
  ListChecks,
  NotebookPen,
  SquareCheckBig,
} from "lucide-react";
import {
  checkInChanges,
  checkInInput,
  previewCheckIn,
  projectCheckIns,
  retainedCheckIns,
  workReadings,
  type CheckInInput,
  type CheckIn,
} from "@shared/project-checkin";
import type { Project } from "@shared/projects";
import type { Todo, Todos } from "@shared/todos";
import { progress, strategies, reportRecency, type Report } from "@shared/tracking";
import { counted } from "@shared/wording";
import { credentialText, credentialWarning } from "@shared/credential-text";
import { milestoneReview, workQueue } from "@shared/project-work";
import { summarize } from "@shared/portfolio";
import { dayLabel, dateStamp, useTasks, useStudio } from "./state";
import { ErrorLine, Fold, Modal, SaveForm } from "./ui";
import "./project-checkin.css";

const percent = (value: number | null) => (value === null ? "—" : value + "%");
const validPercent = (s: string) => s.trim() !== "" && Number.isInteger(+s) && +s >= 0 && +s <= 100;
const date = (day: string | null) => (day ? dayLabel(day, true) : "No target");

function ChangeList({ changes }: { changes: { label: string; title: string }[] }) {
  const [limit, more] = useState(4);
  return (
    <>
      <ul className="pci-feed">
        {changes.slice(0, limit).map(({ label, title }, i) => (
          <li key={i}>
            <small>{label}</small>
            <span>{title}</span>
          </li>
        ))}
      </ul>
      {changes.length > limit && (
        <button type="button" className="st-link" onClick={() => more(limit + 8)}>
          Show more · {changes.length - limit} remaining
        </button>
      )}
    </>
  );
}

function Summary({
  p,
  previous,
  data,
  tasks,
  today,
}: {
  p: Project;
  previous?: CheckIn;
  data: Todos;
  tasks: Todo[];
  today: string;
}) {
  const info = useMemo(() => {
    const changes = checkInChanges(previous, tasks, p);
    const lines: { label: string; title: string }[] = [];
    const line = (label: string, title: string) => lines.push({ label, title });
    if (previous && changes) {
      for (const row of changes.completed) line("Completed", row.title);
      for (const m of changes.steps) line(m.action, m.title);
      for (const row of changes.reopened) line("Reopened", row.title);
      for (const r of data.releases ?? [])
        if (r.projectId === p.id && r.recorded.at > previous.at) line("Released", r.title);
      if (previous.method !== (p.tracking?.method ?? "auto"))
        line(
          "Tracking changed",
          strategies[previous.method] + " → " + strategies[p.tracking?.method ?? "auto"],
        );
      if (previous.target !== p.target)
        line("Target changed", date(previous.target) + " → " + date(p.target));
      for (const r of data.reports ?? [])
        if (r.project === p.name && r.reviewedAt && r.reviewedAt > previous.at)
          line(
            r.state === "accepted" ? "Approved" : "Rejected",
            r.agent + (r.approved === null ? "" : " · " + percent(r.approved)),
          );
      for (const row of changes.added) line(row.completedAt ? "Added · done" : "Added", row.title);
      if (changes.removed) line("Left project", counted(changes.removed, "task"));
      if (changes.removedSteps) line("Removed or renamed", counted(changes.removedSteps, "milestone"));
      const blocked = p.tracking?.status === "blocked" || !!p.tracking?.blockers;
      if (previous.blocked && !blocked) line("Blocker cleared", "Project unblocked");
    } else {
      for (const row of tasks
        .filter((t) => t.completedAt)
        .sort((a, b) => b.completedAt!.localeCompare(a.completedAt!)))
        line("Completed", row.title);
      for (const m of p.milestones) if (m.done) line("Met milestone", m.title);
    }
    const work = workQueue(tasks, data.items, today);
    const all = p.tracking?.depends?.length ? summarize(data.projects ?? [], data) : undefined;
    const waiting = p.tracking?.depends?.filter((name) => !all?.get(name)?.finished) ?? [];
    const blockers = [
      p.tracking?.blockers || (p.tracking?.status === "blocked" ? "Marked as blocked" : ""),
      ...waiting.map((name) => "Waiting on " + name),
      ...work.rows.filter((t) => work.blocked.has(t.id)).map((t) => "Waiting · " + t.title),
    ].filter(Boolean);
    const late = work.rows
      .filter((t) => !t.completedAt && t.dueDate && t.dueDate < today)
      .map((t) => ({ label: "Late · " + dayLabel(t.dueDate!), title: t.title }));
    if (p.tracking?.status !== "released")
      for (const step of p.milestones)
        if (!step.done && step.date && step.date < today)
          late.push({ label: "Late · " + dayLabel(step.date), title: step.title });
    const step = p.milestones
      .filter((m) => !m.done)
      .sort((a, b) => (a.date ?? "z").localeCompare(b.date ?? "z"))[0];
    const waitingOn = work.rows.find((t) => work.blocked.has(t.id));
    const prerequisite = waitingOn?.meta?.depends
      .map((id) => data.items.find((t) => t.id === id && !t.completedAt))
      .find(Boolean);
    const suggested =
      p.tracking?.status === "released"
        ? "Review remaining work before reopening this project."
        : p.tracking?.status === "paused"
          ? "Review the pause before planning new work."
          : waiting.length
            ? "Check the prerequisite · " + waiting[0]
            : p.tracking?.status === "blocked" || p.tracking?.blockers
              ? "Resolve the project blocker before starting new work."
              : (milestoneReview(p, work) ?? work.next?.title ??
                (work.blocked.size
                  ? prerequisite
                    ? "Unblock " + waitingOn!.title + " · " + prerequisite.title
                    : "Review " + waitingOn!.title
                  : step?.title));
    return { lines, blockers, late, suggested };
  }, [p, previous, data, tasks, today]);
  const priorTask = previous?.taskId && tasks.find((t) => t.id === previous.taskId);
  return (
    <section className="pci-stack">
      <div className="pci-heading">
        <h3>
          <History size={17} />
          {previous ? "Since your last check-in" : "Work so far"}
        </h3>
        <small>{previous ? dateStamp(previous.at) : "First check-in"}</small>
      </div>
      {previous?.next && (
        <p className="pci-prior">
          <small>{priorTask && priorTask.completedAt ? "Previous step · done" : "Previous step"}</small>
          {previous.next}
        </p>
      )}
      {info.lines.length ? (
        <ChangeList changes={info.lines} />
      ) : (
        <p>
          {previous
            ? "No task or milestone changes recorded."
            : "Save a first check-in to start comparing changes."}
        </p>
      )}
      <div className="pci-heading">
        <h3>
          <CircleAlert size={17} />
          Needs attention
        </h3>
      </div>
      {info.blockers.length + info.late.length > 0 ? (
        <ChangeList
          changes={[...info.blockers.map((title) => ({ label: "Blocked", title })), ...info.late]}
        />
      ) : (
        <p>No blockers, late tasks or late milestones.</p>
      )}
      {info.suggested && (
        <div className="pci-suggest">
          <ListChecks size={19} />
          <span>
            <small>Suggested next</small>
            <strong>{info.suggested}</strong>
          </span>
        </div>
      )}
    </section>
  );
}

function Comparison({ project, tasks, report }: { project: Project; tasks: Todo[]; report: Report }) {
  const reads = useMemo(() => workReadings(project, tasks), [project, tasks]);
  return (
    <div className="pci-comparison">
      {reads.map((r) => (
        <div key={r.label} className="pci-reading">
          <span>
            {r.label} · {r.done}/{r.total}
          </span>
          <span className="pci-meter">
            <i style={{ width: percent(r.value) }} />
          </span>
          <strong>{percent(r.value)}</strong>
        </div>
      ))}
      <div className="pci-reading pci-estimate">
        <span>Agent proposal</span>
        <span className="pci-meter">
          <i style={{ width: percent(report.percent) }} />
        </span>
        <strong>{percent(report.percent)}</strong>
      </div>
      <small>
        {!reads.length
          ? "No task or milestone counts to compare."
          : report.percent === 100 && reads.some((r) => r.done < r.total)
            ? "The report proposes 100% while recorded work is still open."
            : reads.every((r) => r.value === report.percent)
              ? "The percentages match. Check the evidence before accepting."
              : "Different percentages. Check that the scope matches."}
      </small>
    </div>
  );
}

function reportEffect(
  before: ReturnType<typeof progress>,
  after: ReturnType<typeof progress>,
  report: Report,
) {
  if (after.latest?.id !== report.id) return "A newer approval remains in use.";
  if (!after.parts.some((v) => v.source === "agent"))
    return strategies[before.method] + " tracking excludes agent estimates.";
  if (after.method === "hybrid") return "Hybrid tracking averages the available sources.";
  return "The approved estimate sets project progress.";
}

// The original report queue and the check-in use the same project calculation.
export function ReportImpact({
  project,
  tasks,
  reports,
  report,
  value,
}: {
  project: Project;
  tasks: Todo[];
  reports: Report[];
  report: Report;
  value: string;
}) {
  if (!validPercent(value)) return null;
  const before = progress(project, tasks, reports);
  const after = previewCheckIn(
    project,
    tasks,
    reports,
    { update: "", next: "", createTask: false, decision: { reportId: report.id, approved: +value } },
    new Date().toISOString(),
  ).result;
  return (
    <div className="pci-impact">
      <Comparison project={project} tasks={tasks} report={report} />
      <strong>
        Project if approved · {percent(before.value)} → {percent(after.value)}
      </strong>
      <small>{reportEffect(before, after, report)}</small>
    </div>
  );
}

export type CheckInSession = { project: Project; data: Todos };
export function ProjectCheckIn({
  initial,
  close,
}: {
  initial: CheckInSession;
  close: (message?: string) => void;
}) {
  const { today } = useStudio();
  const { save, busy, error, query, data: live, setError } = useTasks();
  const [{ project: p, data }, reload] = useState(initial);
  const tasks = useMemo(() => data.items.filter((t) => t.project === p.name), [data, p.name]);
  const reports = useMemo(() => data.reports?.filter((r) => r.project === p.name) ?? [], [data, p.name]);
  const pending = useMemo(
    () => reports.filter((r) => r.state === "pending").sort((a, b) => reportRecency(b, a)),
    [reports],
  );
  const history = useMemo(() => projectCheckIns(p, data), [data, p]);
  const previous = history[0];
  const before = useMemo(() => progress(p, tasks, reports), [p, tasks, reports]);
  const manual = before.parts.some((v) => v.source === "manual");
  const [estimate, estimateAt] = useState(String(p.tracking?.manual ?? 0));
  const [blockers, block] = useState(p.tracking?.blockers ?? "");
  const [update, note] = useState("");
  const [next, plan] = useState("");
  const [createTask, create] = useState(false);
  const [index, select] = useState(0);
  const report = pending[index];
  const [decision, decide] = useState("later");
  const [approved, adjust] = useState(String(report?.percent ?? 0));
  const [clear, confirm] = useState(false);
  const changed = live.revision !== data.revision;
  const latest = live.projects?.find((row) => (p.id ? row.id === p.id : row.name === p.name));
  const stale = changed || query.isError || !latest;
  const entry: CheckInInput = {
    update: update.trim(),
    next: next.trim(),
    createTask: createTask && !!next.trim(),
    ...(manual && validPercent(estimate) && +estimate !== p.tracking?.manual ? { manual: +estimate } : {}),
    ...(blockers.trim() !== (p.tracking?.blockers ?? "") ? { blockers: blockers.trim() } : {}),
    ...(report && decision !== "later"
      ? { decision: { reportId: report.id, approved: decision === "reject" ? null : +approved } }
      : {}),
  };
  const valid =
    (!manual || validPercent(estimate)) &&
    (decision !== "approve" || validPercent(approved)) &&
    checkInInput.safeParse(entry).success;
  const at = new Date().toISOString();
  const after = valid ? previewCheckIn(p, tasks, reports, entry, at).result : before;
  const accepted = report && decision === "approve";
  const hypothetical =
    report && decision === "later" && valid
      ? previewCheckIn(
          p,
          tasks,
          reports,
          { ...entry, decision: { reportId: report.id, approved: report.percent } },
          at,
        ).result
      : undefined;
  const key = { projectId: p.id, projectName: p.name };
  const completed = tasks.filter((t) => t.completedAt).length;
  const met = p.milestones.filter((m) => m.done).length;
  function refresh() {
    if (!latest) return;
    reload({ project: latest, data: live });
    select(0);
    decide("later");
    create(false);
    confirm(false);
    setError("");
    adjust(
      String(
        live.reports
          ?.filter((r) => r.project === latest.name && r.state === "pending")
          .sort((a, b) => reportRecency(b, a))[0]?.percent ?? 0,
      ),
    );
    block(latest.tracking?.blockers ?? "");
    estimateAt(String(latest.tracking?.manual ?? 0));
  }
  async function submit() {
    if (busy || stale || !valid || clear || p.archived) return;
    if (await save({ action: "checkIn", ...key, entry, expectedProgress: after.value }, data.revision)) {
      close(
        "Check-in saved · " +
          p.name +
          (entry.createTask ? " · Task created" : "") +
          (entry.decision
            ? entry.decision.approved === null
              ? " · Report rejected"
              : " · Report approved"
            : ""),
      );
    }
  }
  const editor = (
    <section className="pci-stack">
      <div className="pci-heading">
        <h3>
          <NotebookPen size={17} />
          Your update
        </h3>
        <small>{strategies[before.method]}</small>
      </div>
      {manual && (
        <label>
          Manual progress %
          <input
            required
            type="number"
            min={0}
            max={100}
            value={estimate}
            onChange={(e) => estimateAt(e.target.value)}
          />
        </label>
      )}
      <label>
        What changed?
        <textarea
          placeholder="Decisions, wins or context for next time"
          rows={2}
          maxLength={800}
          value={update}
          onChange={(e) => note(e.target.value)}
        />
      </label>
      <label>
        Next step
        <input
          value={next}
          maxLength={160}
          placeholder="What comes next?"
          onChange={(e) => {
            plan(e.target.value);
            if (!e.target.value.trim()) create(false);
          }}
        />
      </label>
      {next.trim() && (
        <label className="pci-check">
          <input type="checkbox" checked={createTask} onChange={(e) => create(e.target.checked)} />
          Create a project task for this step
        </label>
      )}
      <Fold title={p.tracking?.blockers ? "Edit project blockers" : "Add a project blocker"}>
        <label>
          Project blockers
          <textarea maxLength={2000} rows={2} value={blockers} onChange={(e) => block(e.target.value)} />
        </label>
        {p.tracking?.status === "blocked" && (
          <small>Change the blocked stage separately in Edit project.</small>
        )}
      </Fold>
    </section>
  );
  const targetDays = p.target ? Math.round((Date.parse(p.target) - Date.parse(today)) / 86400000) : null;
  const targetStatus =
    targetDays === null
      ? "No target set"
      : p.tracking?.status === "released" || before.value === 100
        ? "Completed"
        : targetDays === 0
          ? "Due today"
          : targetDays < 0
            ? counted(-targetDays, "day") + " overdue"
            : counted(targetDays, "day") + " left";
  return (
    <Modal title={"Project check-in · " + p.name} wide busy={busy} close={() => close()}>
      <SaveForm
        className="st-stack pci"
        busy={busy}
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="pci-stats">
          <div>
            <small>Progress</small>
            <strong>{percent(before.value)}</strong>
            <small>{previous ? "Previously " + percent(previous.value) : strategies[before.method]}</small>
          </div>
          <div>
            <small>Tasks done</small>
            <strong>
              {completed} <span>/ {tasks.length}</span>
            </strong>
            <small>
              {previous
                ? "Previously " + previous.tasks.done + " / " + previous.tasks.total
                : counted(tasks.length - completed, "open task")}
            </small>
          </div>
          <div>
            <small>Milestones</small>
            <strong>
              {met} <span>/ {p.milestones.length}</span>
            </strong>
            <small>
              {previous ? "Previously " + previous.steps.done + " / " + previous.steps.total : "Completed"}
            </small>
          </div>
          <div>
            <small>Target</small>
            <strong
              className={
                p.target && p.target < today && before.value !== 100 && p.tracking?.status !== "released"
                  ? "st-warn"
                  : ""
              }
            >
              {p.target ? dayLabel(p.target) : "—"}
            </strong>
            <small>{targetStatus}</small>
          </div>
        </div>
        <div className="pci-columns">
          <div className="pci-stack">
            <Summary p={p} tasks={tasks} previous={previous} data={data} today={today} />
            {report && <Fold title="Add an update or next step">{editor}</Fold>}
            {!!history.length && (
              <Fold title={"Check-in history · " + history.length}>
                {history.map((r) => (
                  <div key={r.id} className="pci-log">
                    <strong>
                      {dateStamp(r.at)} · {percent(r.value)}
                    </strong>
                    {r.update && <p>{r.update}</p>}
                    {r.next && <small>Next · {r.next}</small>}
                    {r.decision && (
                      <small>
                        {r.decision.approved === null
                          ? "Report rejected"
                          : "Approved report · " + percent(r.decision.approved)}
                      </small>
                    )}
                  </div>
                ))}
                <small>Atlas keeps the latest {retainedCheckIns} check-ins per project.</small>
                <button type="button" className="st-link" disabled={stale} onClick={() => confirm(true)}>
                  Clear check-in history
                </button>
              </Fold>
            )}
          </div>
          <div className="pci-stack">
            {report && (
              <section className="pci-stack">
                <div className="pci-heading">
                  <h3>
                    <Bot size={18} />
                    Agent proposal
                  </h3>
                  <small>{counted(pending.length, "report")} pending</small>
                </div>
                {pending.length > 1 && (
                  <select
                    aria-label="Pending report"
                    value={index}
                    onChange={(e) => {
                      const i = +e.target.value;
                      select(i);
                      adjust(String(pending[i].percent));
                      decide("later");
                    }}
                  >
                    {pending.map((r, i) => (
                      <option key={r.id} value={i}>
                        {r.agent} · {dateStamp(r.observedAt)} · {r.percent}%
                      </option>
                    ))}
                  </select>
                )}
                <div className="pci-report">
                  <div className="pci-heading">
                    <strong>{report.agent}</strong>
                    <small>{dateStamp(report.observedAt)}</small>
                  </div>
                  <p>{report.summary}</p>
                  <Comparison project={p} tasks={tasks} report={report} />
                  {!!report.blockers.length && (
                    <p className="st-warn">Reported blockers · {report.blockers.join(" · ")}</p>
                  )}
                  <Fold title={"View evidence · " + report.evidence.length}>
                    <ul className="st-evidence">
                      {report.evidence.map((v, i) => (
                        <li key={i}>{v}</li>
                      ))}
                    </ul>
                  </Fold>
                </div>
                <div className="pci-controls">
                  <label>
                    Report decision
                    <select value={decision} onChange={(e) => decide(e.target.value)}>
                      <option value="later">Leave pending</option>
                      <option value="approve">Approve estimate</option>
                      <option value="reject">Reject report</option>
                    </select>
                  </label>
                  {accepted && (
                    <label>
                      Approved %
                      <input
                        type="number"
                        min={0}
                        max={100}
                        required
                        value={approved}
                        onChange={(e) => adjust(e.target.value)}
                      />
                    </label>
                  )}
                </div>
                {valid && (
                  <small>
                    {hypothetical
                      ? "If approved · " +
                        percent(hypothetical.value) +
                        " project progress. " +
                        reportEffect(before, hypothetical, report)
                      : accepted
                        ? reportEffect(before, after, report)
                        : "Rejecting keeps the report in history."}
                  </small>
                )}
              </section>
            )}
            {!report && editor}
          </div>
        </div>
        {p.archived && !stale && <div role="alert">Restore this project before checking in.</div>}
        {stale && (
          <div role="alert" className="st-between">
            <span>
              {query.isError
                ? "Refresh failed."
                : !latest
                  ? "Project no longer available."
                  : "Workspace changed. Refresh to keep your notes and recheck all other choices."}
            </span>
            {query.isError ? (
              <button type="button" className="st-btn" onClick={() => void query.refetch()}>
                Retry
              </button>
            ) : (
              latest && (
                <button className="st-btn" type="button" onClick={refresh}>
                  Refresh review
                </button>
              )
            )}
          </div>
        )}
        <ErrorLine
          error={
            error ||
            (!valid
              ? [update, next, blockers].some(credentialText)
                ? credentialWarning
                : "Check your text and use whole percentages from 0 to 100."
              : "")
          }
        />
        <footer className="st-actions st-between">
          {clear ? (
            <>
              <strong>Clear check-ins for this project? Tasks and approvals stay.</strong>
              {/* Keep Cancel distinct from the submit button when the footer switches back. */}
              <button key="cancel-clear" type="button" className="st-link" onClick={() => confirm(false)}>
                Cancel
              </button>
              <button
                type="button"
                className="st-btn danger"
                disabled={stale}
                onClick={async () => {
                  if (await save({ action: "clearCheckIns", ...key }, data.revision))
                    close("Check-in history cleared");
                }}
              >
                Confirm clear
              </button>
            </>
          ) : (
            <>
              <div className="pci-outcome" role="status">
                {!valid ? (
                  <strong>Check inputs</strong>
                ) : before.value === after.value ? (
                  before.value === null ? (
                    <span>No progress reading</span>
                  ) : (
                    <>
                      <span>Progress stays at</span>
                      <strong>{percent(after.value)}</strong>
                    </>
                  )
                ) : (
                  <>
                    <span>After saving</span>
                    <strong>
                      {percent(before.value)} <ArrowRight size={16} /> {percent(after.value)}
                    </strong>
                  </>
                )}
                {entry.createTask && <small>+1 task</small>}
              </div>
              <button
                key="save-check-in"
                disabled={busy || stale || !valid || !!p.archived}
                type="submit"
                className="st-btn primary"
              >
                <Check size={17} />
                {accepted ? "Approve & save" : decision === "reject" ? "Reject & save" : "Save check-in"}
              </button>
            </>
          )}
        </footer>
      </SaveForm>
    </Modal>
  );
}

export function CheckInButton({ open }: { open: () => void }) {
  return (
    <button type="button" className="st-btn" aria-haspopup="dialog" onClick={open}>
      <SquareCheckBig size={16} />
      Check in
    </button>
  );
}
