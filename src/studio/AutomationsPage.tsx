import { useDraftProject,usePlannerDraft} from "./DraftGuard";
import { calendarClock } from "../lib/zoned";
import { jobSources } from "@shared/connections";
import { useMemo, useState } from "react";
import { CalendarClock, CircleCheckBig, Cpu, Pause, PlugZap, Plus, TriangleAlert } from "lucide-react";
import type { Item } from "@shared/planner";
import { summarize, type Reading } from "@shared/analytics";
import { useUsage, compact, localInput } from "./analytics";
import { SourceNote } from "./connections";
import { ProjectLinks, ResourceDetails, RunTimeline } from "./RunDetails";
import { actionable, duration, getJobs, jobTimestamp, notices, outcomes, runStats, usageByJob, type TrackedJob } from "./operations";
import { dateStamp, go, usePlanner, useStudio, useTasks } from "./state";
import { SaveForm, Title, Load, Empty, Panel, FormActions, Stat, Segments, Modal, ColorPicker, ProjectField } from "./ui";

type Manual = Item<"jobs">;
function JobEditor({ record, close, created }: { record?: Manual; close: () => void; created: () => void }) {
  const { data, save, error, busy, setError } = usePlanner();
  const tasks = useTasks();
  const {revision,conflict}=usePlannerDraft(data,"jobs",record,close,()=>setError(""));
  const selectedProject=useDraftProject(record?.project??"",tasks.query.data);
  const [v, set] = useState<Manual>(
    () =>
      record ?? {
        id: crypto.randomUUID(),
        title: "",
        schedule: "",
        history: [],
        color: "ocean",
        agent: "",
        description: "",
        enabled: true,
        next: null,
      },
  );
  const [next, setNext] = useState(v.next ? localInput(v.next) : "");
  return (
    <Modal title={record ? "Edit tracker" : "Track an automation"} busy={busy} close={close}>
      <SaveForm busy={busy}
        className="st-stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if(conflict||busy||selectedProject.blocked)return;
          const due = calendarClock.instant(next, v.next);
          if (next && !Number.isFinite(due))
            return setError("That local time does not exist in " + calendarClock.zone + ".");
          if (next && v.history.some((run) => Date.parse(run.at) >= due))
            return setError("Choose a next run after the latest recorded result, or clear the field.");
          if (
            await save(
              { action: "jobs", data: { ...v,project:selectedProject.name, next: next ? new Date(due).toISOString() : null },projectId:selectedProject.id },
              revision,
            )
          ) {
            if (!record) created();
            close();
          }
        }}
      >
        <p>
          Keep a local record of a job you run elsewhere. This tracker never executes a command or changes
          your schedules.
        </p>
        <label>
          Automation name
          <input
            required
            maxLength={100}
            value={v.title}
            onChange={(e) => set({ ...v, title: e.target.value })}
          />
        </label>
        <div className="st-fields">
          <label>
            Agent
            <input
              maxLength={96}
              list="st-job-agents"
              value={v.agent}
              onChange={(e) => set({ ...v, agent: e.target.value })}
            />
          </label>
          <label>
            Schedule label
            <input
              maxLength={140}
              value={v.schedule}
              onChange={(e) => set({ ...v, schedule: e.target.value })}
            />
          </label>
        </div>
        <ProjectField data={tasks.data} value={selectedProject.name} change={selectedProject.select} />
        <datalist id="st-job-agents">
          {data.agents.map((r) => (
            <option key={r.data.id} value={r.data.title} />
          ))}
        </datalist>
        <label>
          Next expected run
          <input type="datetime-local" value={next} onChange={(e) => setNext(e.target.value)} />
        </label>
        <label>
          Notes
          <textarea
            maxLength={1200}
            value={v.description}
            onChange={(e) => set({ ...v, description: e.target.value })}
          />
        </label>
        <label className="st-check">
          <input
            type="checkbox"
            checked={v.enabled}
            onChange={(e) => set({ ...v, enabled: e.target.checked })}
          />
          Mark active in Atlas
        </label>
        <ColorPicker value={v.color} change={(color) => set({ ...v, color })} />
        {selectedProject.notice}
        {conflict??(
        <FormActions disabled={selectedProject.blocked}
          busy={busy}
          error={error}
          message="Delete tracker and local run history?"
          save="Save tracker"
          remove={
            record
              ? async () => {
                  if (await save({ action: "remove", collection: "jobs", id: v.id }, revision)) close();
                }
              : undefined
          }
        />
        )}
      </SaveForm>
    </Modal>
  );
}
function RunHistory({ job: j, close }: { job: TrackedJob; close: () => void }) {
  const { data, save, error, busy, setError } = usePlanner();
  const [original]=useState(j.record);
  const {revision,conflict}=usePlannerDraft(data,"jobs",original,close,()=>setError(""));
  const [result, choose] = useState<Manual["history"][number]["result"]>("success");
  const [note, update] = useState("");
  const [seconds, measure] = useState("");
  const [at, stamp] = useState(localInput(new Date().toISOString()));
  const v = j.record;
  const [next, change] = useState(v?.next && Date.parse(v.next) > Date.now() ? localInput(v.next) : "");
  const timestamp = jobTimestamp(j);
  const rows = useUsage().data.filter((r) => r.jobId === j.id);
  const projects = [...new Set([j.record?.project, ...rows.map((r) => r.project)].filter((v): v is string => !!v))];
  const agents = [...new Set([j.agent, ...rows.map((r) => r.agent)].filter((v): v is string => !!v))];
  async function submit() {
    if (!v||busy||conflict) return;
    const when = calendarClock.instant(at);
    const due = calendarClock.instant(next, v.next);
    if (!Number.isFinite(when) || (next && !Number.isFinite(due)))
      return setError("Choose valid local times in " + calendarClock.zone + ".");
    if (when > Date.now()) return setError("Enter a past or current time for the result.");
    if (next && (due <= when || v.history.some((run) => Date.parse(run.at) >= due)))
      return setError("Choose a next run after the latest recorded result, or clear the field.");
    const durationMs = seconds === "" ? undefined : Math.round(Number(seconds) * 1000);
    if (durationMs !== undefined && (!Number.isSafeInteger(durationMs) || durationMs < 0))
      return setError("Enter a non-negative duration in seconds.");
    const added = { result, note, at: new Date(when).toISOString(), durationMs };
    const history = [added, ...v.history]
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
      .slice(0, 250);
    if (!history.includes(added))
      return setError("This result is older than the 250 saved runs. No change was made.");
    if (
      await save(
        { action: "jobs", data: { ...v, history, next: next ? new Date(due).toISOString() : null } },
        revision,
      )
    )
      close();
  }
  return (
    <Modal title={j.name} close={close} busy={busy}>
      <div className="st-stack">
        <p>
          {[j.source, j.schedule, activation(j)]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {j.unavailable && <small className="st-warn">Showing the last successful read. Check the source before acting on this schedule.</small>}
        {j.notice && <small className="st-warn">{notices[j.notice]}</small>}
        {j.previousNotice && <small className="st-warn">Previous result · {notices[j.previousNotice]}</small>}
        <div className="st-job-summary">
          <div className="st-row">
            <span>{j.status === "running" ? "Reported state" : "Latest execution"}</span>
            <strong>{outcomes[j.status]}</strong>
          </div>
          <div className="st-row">
            <span>{j.status === "running" ? "Reported start" : "Last run"}</span>
            <span>{timestamp ? dateStamp(timestamp) : "—"}</span>
          </div>
          <div className="st-row">
            <span>{v?.enabled && v.next && !j.next ? "Past expected time" : "Next expected run"}</span>
            <span>{j.next ? dateStamp(j.next) : v?.enabled && v.next ? dateStamp(v.next) : "—"}</span>
          </div>
        </div>
        {j.durationMs !== undefined && j.status !== "running" && (
          <div className="st-row"><span>Last duration</span><strong>{duration(j.durationMs)}</strong></div>
        )}
        {agents.length > 0 && <div className="st-agent-projects">
          {agents.slice(0,10).map((name) => <button key={name} className="st-link" onClick={() => go("agents","view:" + name)}>Agent · {name}</button>)}
        </div>}
        <ProjectLinks projects={projects} rows={rows} />
        <ResourceDetails rows={rows} detail={"job:" + j.id} />
        {j.limitedUsage && <small>Partial usage coverage · Only reported tokens are counted.</small>}
        {v && !rows.length && <small>
          To link costs, open <button type="button" className="st-link" onClick={() => go("usage", "job:" + j.id)}>AI Usage</button>
          {" → Log usage and choose this tracker under Automation."}
        </small>}
        {v ? (
          <>
            <p>{v.description}</p>
            <SaveForm busy={busy}
              className="st-stack"
              onSubmit={(e) => {
                e.preventDefault();
                void submit();
              }}
            >
              <div className="st-fields">
                <label>
                  Recorded at
                  <input type="datetime-local" value={at} required onChange={(e) => stamp(e.target.value)} />
                </label>
                <label>
                  Result
                  <select value={result} onChange={(e) => choose(e.target.value as typeof result)}>
                    <option value="success">Succeeded</option>
                    <option value="failed">Failed</option>
                    <option value="skipped">Skipped</option>
                  </select>
                </label>
              </div>
              <label>
                Duration in seconds (optional)
                <input type="number" min="0" max="31536000" step="0.001" value={seconds}
                  onChange={(e) => measure(e.target.value)} />
              </label>
              <label>
                Run note
                <input maxLength={200} value={note} onChange={(e) => update(e.target.value)} />
              </label>
              <label>
                Next expected run
                <input type="datetime-local" value={next} onChange={(e) => change(e.target.value)} />
              </label>
              {conflict??<FormActions busy={busy} error={error} save="Record result" />}
            </SaveForm>
            <small>This tracker keeps the latest 250 recorded results.</small>
          </>
        ) : (
          <>
            <small>
              {j.provider === "Home Assistant"
                ? "Home Assistant reports the most recent trigger, without an outcome."
                : (j.provider ?? "Source") + " reports the latest run."}{" "}
              {j.provider === "Home Assistant"
                ? ""
                : j.ledger
                  ? "Read-only history covers up to 500 results across this profile."
                  : j.history
                  ? j.provider === "OpenClaw"
                    ? "Recent outcomes include OpenClaw run logs, up to 500 results across the source."
                    : "History includes only results seen during refresh."
                  : "Enable local result history in Integrations to track outcomes."}{" "}
              Prompts, scripts and output stay private.
            </small>
            {j.sourceId && <button className="st-link" onClick={() => go("integrations","manage:" + j.sourceId)}>Manage source</button>}
          </>
        )}
        <RunTimeline job={j} />
      </div>
    </Modal>
  );
}
function activation(j: TrackedJob) {
  if (j.unavailable) return "Source unavailable";
  return j.completed ? "Completed" : j.enabled === null ? "Activation unknown" : j.enabled ? "Active" : "Paused";
}
const views = { all: "All", active: "Active", failed: "Failed", attention: "Needs attention", paused: "Paused", manual: "Manual" };
type Sort = "priority" | "usage" | "recent" | "duration" | "reliability";
function jobSearch(j: TrackedJob, rows: Reading[], query: string) {
  return !query || [j.source, j.name, j.schedule, j.agent, j.provider, j.record?.project]
    .some((value) => value?.toLowerCase().includes(query)) ||
    rows.some((r) => r.project.toLowerCase().includes(query) || r.agent.toLowerCase().includes(query));
}
export function AutomationsPage({ detail }: { detail: string }) {
  const { data, query } = usePlanner();
  const { data: usage, sources } = useUsage();
  const { now, prefs } = useStudio();
  const jobs = useMemo(() => getJobs(data, sources.data, now, prefs.refresh), [data, sources.data, now, prefs.refresh]);
  const byJob = useMemo(() => usageByJob(usage), [usage]);
  const connections = sources.data?.sources.filter((s) => jobSources.includes(s.config.source)) ?? [];
  const [view, pick] = useState<keyof typeof views>("all");
  const [q, filter] = useState("");
  const [scope, narrow] = useState(detail.startsWith("source:") ? detail.slice(7) : "");
  const [sort, order] = useState<Sort>("priority");
  const [edit, show] = useState<Manual | "new">();
  const [chosen, open] = useState<string>();
  const selected = jobs.find((j) => j.id === (chosen ?? detail));
  const [limit, more] = useState(40);
  const running = jobs.filter((j) => j.enabled);
  const matches = useMemo(() => {
    const term = q.trim().toLowerCase();
    const list = jobs.filter((j) => (!scope || scope === j.sourceId) &&
      (view === "all" ||
        (view === "manual" && j.record) ||
        (view === "active" && j.enabled) ||
        (view === "paused" && j.enabled === false && !j.completed) ||
        (view === "attention" && actionable(j)) ||
        (view === "failed" && j.status === "failed" && actionable(j))) &&
      jobSearch(j, byJob.get(j.id) ?? [], term));
    if (sort === "priority") return list;
    const value = (j: TrackedJob) => {
      if (sort === "recent") return Date.parse(jobTimestamp(j) ?? "") || -Infinity;
      if (sort === "usage") {
        const sum = summarize(byJob.get(j.id) ?? []);
        return sum.tokenCount ? sum.tokens : -Infinity;
      }
      const stats = runStats(j);
      if (sort === "duration") return stats.average ?? j.durationMs ?? -Infinity;
      return stats.rate === undefined ? -Infinity : -stats.rate;
    };
    return list.map((j) => ({ j, value: value(j) })).sort((a,b) => b.value - a.value).map((v) => v.j);
  }, [scope,sort,q,view,byJob,jobs]);
  return (
    <>
      <Title help
        icon={Cpu}
        title="Automations"
        tools={
          <>
            <button className="st-btn" onClick={() => go("integrations")}>
              <PlugZap size={16} />
              Integrations
            </button>
            <button className="st-btn primary" disabled={!query.data} onClick={() => show("new")}>
              <Plus size={16} />
              Add tracker
            </button>
          </>
        }
      >
        Read connected schedules or record results from other tools by hand.
      </Title>
      <Load query={query} />
      <Load query={sources} />
      {connections.length > 0 && <div className="st-run-sources">
      {connections.map((s) => (
        <div key={s.config.id} className="st-source-line">
          <strong>{s.config.label}</strong>
          <SourceNote source={s} />
          <button className="st-link" onClick={() => go("integrations","manage:" + s.config.id)}>Manage source</button>
        </div>
      ))}
      </div>}
      <div className="st-metrics">
        <Stat icon={Cpu} name="Active" value={running.length} detail={jobs.length + " tracked"} />
        <Stat
          icon={Pause}
          name="Paused"
          value={jobs.filter((j) => j.enabled === false && !j.completed).length}
          detail={
            jobs.some((j) => j.enabled === null)
              ? jobs.filter((j) => j.enabled === null).length + " unknown"
              : undefined
          }
        />
        <Stat
          icon={CircleCheckBig}
          name="Last run passed"
          value={jobs.filter((j) => !j.unavailable && j.enabled !== false && j.status === "success").length}
        />
        <Stat
          icon={TriangleAlert}
          name="Needs attention"
          value={jobs.filter(actionable).length}
          detail={jobs.filter((j) => actionable(j) && j.status === "failed").length + " failed executions"}
        />
      </div>
      {jobs.length > 0 ? (
        <Panel
          title="Schedules"
          icon={CalendarClock}
          tools={<Segments values={views} value={view} select={pick} label="Automation status" />}
        >
          <div className="st-tools st-run-controls">
          <input className="grow"
            type="search"
            aria-label="Find automation"
            placeholder="Search schedules, agents or projects…"
            value={q}
            onChange={(e) => filter(e.target.value)}
          />
          {(connections.length > 0 || scope) && <select className="st-auto" aria-label="Automation source" value={scope} onChange={(e) => narrow(e.target.value)}>
            <option value="">All sources</option>
            {connections.map((s) => <option key={s.config.id} value={s.config.id}>{s.config.label}</option>)}
          </select>}
          <select className="st-auto" aria-label="Sort schedules" value={sort} onChange={(e) => order(e.target.value as Sort)}>
            <option value="priority">Attention & upcoming</option>
            <option value="recent">Last run</option>
            <option value="usage">Most tokens</option>
            <option value="duration">Longest duration</option>
            <option value="reliability">Lowest success rate</option>
          </select>
          </div>
          <div>
            {matches.slice(0, limit).map((j) => {
              const records = byJob.get(j.id);
              const usage = records?.length ? summarize(records) : null;
              const stats = runStats(j);
              const timestamp = jobTimestamp(j);
              const time = stats.average ?? j.durationMs;
              return (
              <div className="st-row st-mobile-row" key={j.id}>
                <button className="st-job grow" onClick={() => open(j.id)}>
                  <div>
                    <strong>{j.name}</strong>
                    <small>
                      {[j.record ? "Manual" : j.provider, j.source !== "Manual" && j.source !== j.provider ? j.source : "", j.agent && j.agent !== j.source ? j.agent : "", j.schedule]
                        .filter(Boolean)
                        .join(" · ")}
                    </small>
                    <small>{[
                      usage && records
                        ? usage.tokenCount
                          ? compact(usage.tokens) + " tokens" + (j.limitedUsage || usage.partialCount || usage.tokenCount < records.length ? " · partial" : "")
                          : "No token count"
                        : "",
                      stats.rate !== undefined ? stats.passed + "/" + stats.total + " passed" : "",
                      time !== undefined ? duration(time) + (stats.average !== undefined ? " avg" : "") : "",
                    ].filter(Boolean).join(" · ")}</small>
                  </div>
                  <div>
                    <span
                      className={actionable(j) ? "st-late" : (!j.unavailable && j.enabled !== false && j.status === "success") ? "st-good" : ""}
                    >
                      {j.unavailable ? "Last known · " : ""}{j.notice ? notices[j.notice] : outcomes[j.status]}
                    </span>
                    <small>{timestamp ? dateStamp(timestamp) : j.status === "running" ? "Start unknown" : "Last run unknown"}</small>
                  </div>
                  <div>
                    {j.enabled ? j.record?.next && !j.next ? "Past expected" : "Next expected" : activation(j)}
                    <small>{j.next ? dateStamp(j.next) : j.enabled && j.record?.next ? dateStamp(j.record.next) : "—"}</small>
                  </div>
                </button>
                {j.record && (
                  <div className="st-tools">
                    <button className="st-btn" onClick={() => open(j.id)}>
                      Log result
                    </button>
                    <button className="st-link" onClick={() => show(j.record)}>
                      Edit
                    </button>
                  </div>
                )}
              </div>
            );})}
          </div>
          {matches.length === 0 && <div className="st-between">
            <p>No schedules match.</p>
            <button type="button" className="st-link" onClick={() => { narrow("");filter("");pick("all"); }}>Clear filters</button>
          </div>}
          {matches.length > limit && (
            <button className="st-link" onClick={() => more(limit + 40)}>
              Show more schedules
            </button>
          )}
        </Panel>
      ) : (
        <Panel>
          <Empty
            icon={Cpu}
            title={connections.length ? "No schedules available" : "Track your first automation"}
            action={
              <div className="st-tools">
                <button className="st-btn" onClick={() => go("integrations","connect:hermes")}>Connect Hermes</button>
                <button className="st-btn" onClick={() => go("integrations","connect:openclaw")}>Connect OpenClaw</button>
              </div>
            }
          >
            Add a local tracker or choose a Hermes profile or local agent feed to see its schedule and latest
            results.
          </Empty>
        </Panel>
      )}
      {edit && <JobEditor record={edit === "new" ? undefined : edit} close={() => show(undefined)}
        created={() => {narrow("");pick("all");filter("");order("priority");}} />}
      {selected && (
        <RunHistory
          key={selected.id}
          job={selected}
          close={() => {
            open(undefined);
            if (detail) go("automations");
          }}
        />
      )}
    </>
  );
}
