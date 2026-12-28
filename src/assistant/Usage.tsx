import { useState, useEffect } from "react";
import { AudioLines, ChevronDown, RefreshCw } from "lucide-react";
import { workspaceRequest } from "../api/workspace";
import { duration, remaining, type UsageReport } from "./allowance";
import "./usage.css";

function Activity({ report: r }: { report: UsageReport }) {
  const today = r.days.find((row) => row.day === r.available.day);
  const left = remaining(r.available);
  const digits = (n: number) => n.toLocaleString();
  const held = today?.held ?? 0;
  const elapsed = today?.seconds ?? 0;
  const sent = today?.requests ?? 0;
  const known = r.days.some((d) => d.counted > 0);
  const partial = r.days.some((d) => d.counted < d.replies);
  const closed = r.days.reduce((n, d) => n + d.closed, 0);
  const voice = r.days.reduce((n, d) => n + d.seconds, 0);
  const sum = r.days.reduce((n, d) => n + d.tokens, 0);
  return (
    <div className="atlas-usage-body">
      <div className="atlas-usage-today">
        <div>
          <small>Live voice today</small>
          <strong>{duration(elapsed)}</strong>
          <span>{held ? duration(held) + " reserved" : "Closed calls"}</span>
          {r.voice !== undefined && (
            <progress
              aria-label="Voice time used or reserved today"
              max={r.voice * 60}
              value={Math.min(r.voice * 60, elapsed + held)}
            />
          )}
        </div>
        <div>
          <small>Model requests today</small>
          <strong>{digits(sent)}</strong>
          <span>Text and image analysis</span>
          {r.text !== undefined && (
            <progress aria-label="Model requests used today" max={r.text} value={Math.min(r.text, sent)} />
          )}
        </div>
        <div>
          <small>Live voice · 30 days</small>
          <strong>{duration(voice)}</strong>
          <span>
            {closed} closed {closed === 1 ? "call" : "calls"}
          </span>
        </div>
        <div>
          <small>Text tokens · 30 days</small>
          <strong>{known ? digits(sum) : "—"}</strong>
          <span>{!known ? "No token count" : partial ? "Partly reported" : "Reported by model"}</span>
        </div>
      </div>
      <p>
        {left ? left + " left under daily limits." : "No daily limits set."} Change limits in Atlas → Voice
        &amp; privacy.
      </p>
      <small>
        Dashboard host dates · {r.since} to {r.available.day}. This private record is separate from imported
        usage, costs, exports and page filters.
      </small>
      {r.days.length ? (
        <ul aria-label="Assistant activity by day">
          {r.days.map((d) => (
            <li key={d.day}>
              <strong>
                <time dateTime={d.day}>{d.day}</time>
              </strong>
              <span>
                {duration(d.seconds)} · {d.closed} closed
                {d.held > 0 && <small> · {duration(d.held)} reserved</small>}
              </span>
              <span>
                {d.replies} {d.replies === 1 ? "reply" : "replies"} / {d.requests} requested
              </span>
              <span>
                {d.counted ? digits(d.tokens) + " tokens" : "No token count"}
                {d.counted < d.replies && d.counted > 0 ? " · partial" : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p>No dated assistant activity in this window. Earlier totals stay under Recorded usage in Atlas.</p>
      )}
      <small>
        Calls count on their start date. Unconfirmed calls reserve time for that day. Failed requests can
        still count. Check your provider for actual charges.
      </small>
    </div>
  );
}

function Readings({ workspace }: { workspace: string }) {
  const [report, setReport] = useState<UsageReport>();
  const [failed, fail] = useState(false);
  const [pending, setPending] = useState(false);
  const [version, refresh] = useState(0);
  useEffect(() => {
    let active = true;
    fail(false);
    setPending(true);
    setReport(undefined);
    void workspaceRequest<UsageReport>("/atlas/owner/assistant/" + workspace + "/usage")
      .then((data) => {
        if (active) setReport(data);
      })
      .catch(() => {
        if (active) fail(true);
      })
      .finally(() => {
        if (active) setPending(false);
      });
    return () => {
      active = false;
    };
  }, [workspace, version]);
  return (
    <section aria-label="Private Atlas activity" aria-busy={pending}>
      <div className="st-between">
        <strong>Last 30 days</strong>
        <button className="st-link" type="button" disabled={pending} onClick={() => refresh((v) => v + 1)}>
          <RefreshCw size={14} /> Refresh activity
        </button>
      </div>
      {failed ? (
        <p role="alert">Couldn’t load local assistant activity. Refresh to try again.</p>
      ) : report ? (
        <Activity report={report} />
      ) : (
        <p role="status">Reading local activity…</p>
      )}
    </section>
  );
}
export function AssistantUsage({ workspace }: { workspace: string }) {
  const [open, show] = useState(false);
  return (
    <details className="st-fold atlas-usage" onToggle={(e) => show(e.currentTarget.open)}>
      <summary>
        <AudioLines size={16} /> Atlas assistant <small>· Private activity</small>
        <ChevronDown size={16} />
      </summary>
      {open && <Readings workspace={workspace} key={workspace} />}
    </details>
  );
}
