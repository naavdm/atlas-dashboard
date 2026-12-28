import "./connected-time.css";
import { useMemo, useState } from "react";
import { Clock3, RefreshCw, Settings2 } from "lucide-react";
import { type CodingTime, type RescueDays, timeLabel, type TrackedTime } from "@shared/connected-time";
import type { Connection } from "@shared/connections";
import type { Item, Planner } from "@shared/planner";
import { logged } from "./TimeSummary";
import { effectiveTime, elapsedMinutes } from "@shared/time-ledger";
import { counted } from "@shared/wording";
import { dateStamp, dayLabel, go, usePlanner, useTodoData } from "./state";
import { useRetryGate, SourceNote, useConnectionAction, useSources } from "./connections";
import { ErrorLine, Meter, Modal, Panel, ProjectField, projectNames } from "./ui";

// WakaTime estimates are not authenticated work intervals. Keep them out of
// the time ledger and billing even if project names happen to match Atlas.
function CodingBreakdown({ days }: { days: CodingTime }) {
  const sums = new Map<string, number>();
  for (const day of days) for (const p of day.projects) sums.set(p.name, (sums.get(p.name) ?? 0) + p.seconds);
  const projects = [...sums].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const peak = Math.max(...days.map((d) => d.seconds), 1);
  const [limit, show] = useState(8);
  return (
    <details className="st-fold">
      <summary>Estimated coding by day and project</summary>
      <div className="st-stack">
        <small>WakaTime dates and estimates only. These hours are kept separate from logged work.</small>
        <div className="st-split st-connected-time-fields">
          <div>
            <strong>By day</strong>
            {days.map((d) => (
              <div key={d.day} className="st-row">
                <small>{dayLabel(d.day)}</small>
                <span className="grow">
                  <Meter value={(d.seconds / peak) * 100} label={"Relative coding time for " + d.day} />
                </span>
                <span>{timeLabel(d.seconds)}</span>
              </div>
            ))}
          </div>
          <div>
            <strong>By project</strong>
            {!projects.length && <p>No project breakdown was returned.</p>}
            {projects.slice(0, limit).map(([name, seconds]) => (
              <div key={name} className="st-row">
                <span className="grow">{name}</span>
                <span>{timeLabel(seconds)}</span>
              </div>
            ))}
            {projects.length > limit && (
              <button className="st-link" onClick={() => show((n) => n + 25)}>
                Show more projects
              </button>
            )}
          </div>
        </div>
      </div>
    </details>
  );
}

const spanLabel = (minutes: number) => (Number.isInteger(minutes) ? minutes + " min" : logged(minutes));
function total(rows: Planner["time"]) {
  return elapsedMinutes(effectiveTime(rows));
}

function ReviewIntervals({
  intervals,
  source,
  finish,
}: {
  intervals: TrackedTime;
  source: Connection;
  finish: (count?: number) => void;
}) {
  const { data, busy, error, save } = usePlanner();
  const provider = source.config.source === "clockify" ? "clockify" : "toggl";
  const name = provider === "clockify" ? "Clockify" : "Toggl";
  const todos = useTodoData();
  // Review a single snapshot. Never silently expand what was selected after
  // a background read, project rename or change to the local time ledger.
  const [snapshot] = useState(() => ({
    intervals,
    revision: data.revision,
    updated: source.updated,
    projects: todos.data,
    existing: new Set(data.time.map((r) => r.data.id)),
    id: crypto.randomUUID(),
  }));
  const names = projectNames(snapshot.projects ?? { items: [], revision: 0 });
  const [checked, pick] = useState(new Set<string>());
  const [only, filter] = useState("");
  const [project, change] = useState("");
  const [limit, more] = useState(12);
  const available = snapshot.intervals.filter((r) => !snapshot.existing.has(r.id));
  const options = [...new Set(available.map((r) => r.project))].sort();
  const rows = only ? available.filter((r) => r.project === options[+only - 1]) : available;
  const entries = useMemo(
    () =>
      snapshot.intervals.flatMap((r): Item<"time">[] => {
        if (!checked.has(r.id)) return [];
        return [
          {
            id: r.id,
            title: provider === "clockify" ? "Clockify" : "Toggl Track",
            kind: "manual",
            imported: provider,
            project: project || (names.includes(r.project) ? r.project : ""),
            at: new Date(r.from).toISOString(),
            minutes: Math.max(1, Math.round((r.until - r.from) / 60000)),
            blocks: [{ from: r.from, until: r.until }],
          },
        ];
      }),
    [snapshot, checked, project, provider],
  );
  const raw = elapsedMinutes(entries);
  const net = useMemo(
    () =>
      entries.length
        ? total(data.time.concat(entries.map((data) => ({ created: data.at, modified: data.at, data })))) -
          total(data.time)
        : 0,
    [entries, data.time],
  );
  const changed =
    snapshot.updated !== source.updated ||
    data.revision !== snapshot.revision ||
    todos.data?.revision !== snapshot.projects?.revision ||
    !!source.error ||
    source.auth === "needed";
  async function submit() {
    if (
      !changed &&
      !busy &&
      entries.length &&
      (await save({ action: "timeImport", id: snapshot.id, entries }, snapshot.revision))
    )
      finish(entries.length);
  }
  return (
    <Modal title={"Review " + name + " time"} close={() => finish()} busy={busy} wide>
      <div className="st-stack">
        <small>
          Only completed intervals you select will be saved in Atlas. {name} stays unchanged. Exact project
          names match automatically. Other intervals start unassigned.
        </small>
        {available.length < snapshot.intervals.length && (
          <small>{counted(snapshot.intervals.length - available.length, "existing interval")} skipped.</small>
        )}
        <div className="st-split st-connected-time-fields">
          <label>
            {name} project
            <select
              value={only}
              disabled={busy}
              onChange={(e) => {
                filter(e.target.value);
                pick(new Set());
                more(12);
              }}
            >
              <option value="">All projects</option>
              {options.map((name, i) => (
                <option key={i} value={i + 1}>
                  {name || "Without a project"}
                </option>
              ))}
            </select>
          </label>
          <ProjectField
            data={snapshot.projects ?? { items: [], revision: 0 }}
            label="Assign selected time"
            value={project}
            change={change}
            all="Exact match"
          />
        </div>
        <div className="st-between">
          <button
            type="button"
            className="st-link"
            disabled={busy || !rows.length}
            onClick={() => pick(checked.size === rows.length ? new Set() : new Set(rows.map((r) => r.id)))}
          >
            {checked.size === rows.length ? "Clear selection" : "Select all " + rows.length}
          </button>
          <small>{counted(rows.length, "available interval")}</small>
        </div>
        <div>
          {rows.slice(0, limit).map((r) => (
            <label key={r.id} className="st-row st-check">
              <input
                type="checkbox"
                checked={checked.has(r.id)}
                disabled={busy}
                onChange={(e) => {
                  const next = new Set(checked);
                  if (e.target.checked) next.add(r.id);
                  else next.delete(r.id);
                  pick(next);
                }}
              />
              <span className="grow st-source-note">
                <strong>{r.project || "Without a project"}</strong>
                <small>
                  {dateStamp(r.from)} → {dateStamp(r.until)}
                </small>
                <small>Atlas · {project || (names.includes(r.project) ? r.project : "Unassigned")}</small>
              </span>
              <span>{timeLabel((r.until - r.from) / 1000)}</span>
            </label>
          ))}
          {rows.length > limit && (
            <button type="button" className="st-link" onClick={() => more((v) => v + 25)}>
              Show more intervals
            </button>
          )}
        </div>
        <small role="status">
          {counted(entries.length, "interval")} selected · {spanLabel(raw)} · {spanLabel(net)} added after
          overlap checks
        </small>
        {entries.length > 0 && Math.abs(net - raw) > 1e-6 && (
          <small>
            Overlaps count once. Earlier intervals can shift time between projects. Atlas rounds each entry to
            minutes.
          </small>
        )}
        {changed && (
          <p className="st-warn">Your data changed. Close this review and check the latest intervals.</p>
        )}
        <ErrorLine error={error} />
        <button
          type="button"
          className="st-btn primary"
          disabled={busy || changed || !entries.length}
          onClick={() => void submit()}
        >
          Import selected time
        </button>
      </div>
    </Modal>
  );
}

function DailyActivity({ days }: { days: RescueDays }) {
  const longest = Math.max(...days.map((day) => day.hours));
  return (
    <details className="st-fold">
      <summary>Daily activity and Productivity Pulse</summary>
      <div className="st-stack">
        <small>
          RescueTime dates exclude today. Only reported days appear. These hours stay out of project and billing totals.
        </small>
        <table className="st-rescue-days" aria-label="RescueTime daily activity">
          <thead>
            <tr><th scope="col">Date</th><th scope="col">Tracked</th><th scope="col">Pulse</th></tr>
          </thead>
          <tbody>
            {days.map(({day, hours, pulse}) => (
              <tr key={day}>
                <th scope="row"><time dateTime={day}>{dayLabel(day, true)}</time></th>
                <td>
                  <div className="st-rescue-hours">
                    <span aria-hidden>
                      <Meter label={"Relative time for " + day} value={longest ? (hours / longest) * 100 : 0} />
                    </span>
                    <span>{timeLabel(hours * 3600)}</span>
                  </div>
                </td>
                <td>{pulse === null ? <small>—</small> : pulse}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <small>
          Pulse is RescueTime’s 0–100 score, weighted by time in each productivity level. A dash means no score is available.
        </small>
      </div>
    </details>
  );
}

function ProviderTime({ source }: { source: Connection }) {
  const { send, busy, error } = useConnectionAction();
  const { data, query } = usePlanner();
  const [review, show] = useState(false);
  const [copied, note] = useState(0);
  const { config: c } = source;
  const waiting = useRetryGate(source);
  const intervals = source.data?.trackedTime;
  const estimates = source.data?.codingTime;
  const available = useMemo(() => {
    if (!intervals?.length) return false;
    const existing = new Set(data.time.map((r) => r.data.id));
    return intervals.some((r) => !existing.has(r.id));
  }, [intervals, data.time]);
  return (
    <section className="st-stack">
      <div className="st-between">
        <div className="st-source-note">
          <strong>{c.label}</strong>
          {c.enabled && source.data && <span>{source.data.summary}</span>}
        </div>
        <div className="st-tools">
          {c.enabled && source.auth !== "needed" && (
            <button
              className="st-icon"
              aria-label={"Refresh " + c.label}
              disabled={busy || waiting}
              onClick={() => {
                note(0);
                void send({ action: "refresh", id: c.id, expectedRevision: source.configRevision, force: true });
              }}
            >
              <RefreshCw size={16} className={busy ? "st-rotating" : ""} />
            </button>
          )}
          <button
            className="st-icon"
            aria-label={"Manage " + c.label}
            onClick={() => go("integrations", "manage:" + c.id)}
          >
            <Settings2 size={16} />
          </button>
        </div>
      </div>
      <SourceNote source={source} />
      <ErrorLine error={error} />
      {c.enabled && !!estimates?.length && <CodingBreakdown days={estimates} />}
      {c.enabled && !!source.data?.rescueDays?.length && <DailyActivity days={source.data.rescueDays} />}
      {c.enabled && !!intervals?.length && (
        <>
          <div className="st-tools">
            {available ? (
              <button
                type="button"
                className="st-btn"
                disabled={busy || !query.data || !!source.error || source.auth === "needed"}
                onClick={() => {
                  note(0);
                  show(true);
                }}
              >
                Review intervals
              </button>
            ) : (
              query.data && <small>No new intervals to import.</small>
            )}
            {!!copied && <small role="status">{counted(copied, "interval")} imported into Time.</small>}
          </div>
          {review && (
            <ReviewIntervals
              intervals={intervals}
              source={source}
              finish={(n = 0) => {
                show(false);
                note(n);
              }}
            />
          )}
        </>
      )}
    </section>
  );
}

export function ConnectedTime() {
  const { data } = useSources();
  const providers = data?.sources.filter((s) => ["wakatime", "toggl", "clockify", "rescuetime"].includes(s.config.source));
  if (!providers?.length) return null;
  return (
    <Panel title="Connected time" icon={Clock3}>
      {providers.map((source) => (
        <ProviderTime key={source.config.id} source={source} />
      ))}
    </Panel>
  );
}
