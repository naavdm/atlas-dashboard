import { useContext, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { sourceKey } from "./usage-prime";
import { CalendarRange } from "lucide-react";
import {
  counterDatesReply,
  selectedCounter,
  type CounterDatesReply,
  type CounterDatesRequest,
} from "@shared/counter-dates";
import type { Reading } from "@shared/analytics";
import type { Connections } from "@shared/connections";
import { workspaceRequest, WorkspaceRequestError } from "../api/workspace";
import { dayLabel, endpoint, fmt, SetupProjection, useStudio } from "./state";

export function CounterDates({
  row,
  sources,
  plannerRevision,
  todoRevision,
}: {
  row: Reading;
  sources: Connections;
  plannerRevision: number;
  todoRevision: number;
}) {
  const { workspace, timeZone, masked, inDisplay } = useStudio();
  const staged = useContext(SetupProjection);
  if (
    masked ||
    inDisplay ||
    staged ||
    workspace.preview ||
    row.source !== "codex" ||
    !row.origin ||
    row.conflict ||
    (row.copies ?? 1) > 1 ||
    (row.projectCandidates?.length ?? 0) > 1
  )
    return null;
  const source = row.origin;
  const selected = selectedCounter(sources, { ...row, source });
  if (!selected) return null;
  const { connectionRevision, updated } = selected;
  const request: CounterDatesRequest = {
    consent: "read-one-counter-tail",
    source,
    connectionRevision,
    updated,
    id: row.id,
    at: row.at,
    total: row.total,
    project: row.project,
    plannerRevision,
    todoRevision,
    zone: timeZone,
  };
  return (
    <Inspection key={JSON.stringify([workspace.id, request])} workspace={workspace.id} request={request} />
  );
}

function Inspection({ workspace, request }: { workspace: string; request: CounterDatesRequest }) {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<"reading" | CounterDatesReply | { error: string }>();
  const sequence = useRef(0);
  function close() {
    sequence.current++;
    setOpen(false);
    setResult(undefined);
  }
  useEffect(() => {
    if (!open) return;
    const visibility = () => {
      if (document.hidden) close();
    };
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", close);
    return () => {
      sequence.current++;
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("pagehide", close);
    };
  }, [open]);
  async function inspect() {
    if (result === "reading" || document.hidden) return;
    const pending = ++sequence.current;
    setResult("reading");
    try {
      const value = await workspaceRequest(endpoint("codex-counter-dates", workspace), "POST", request);
      if (sequence.current !== pending) return;
      const reply = counterDatesReply.parse(value);
      if (reply.total !== request.total) throw Error();
      setResult(reply);
    } catch (e) {
      if (sequence.current !== pending) return;
      if (e instanceof WorkspaceRequestError && e.status === 409) {
        // Another tab may have disabled the source or changed the project.
        // Pull the current workspace snapshot without asking Codex to rescan.
        void client.invalidateQueries({ queryKey: sourceKey(workspace) });
      }
      setResult({
        error:
          e instanceof WorkspaceRequestError && e.status < 500
            ? e.message
            : "Couldn’t read this session. Check your connection and try again.",
      });
    }
  }
  return (
    <div>
      <button
        type="button"
        className="st-link"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <CalendarRange size={15} aria-hidden="true" />
        {open ? "Hide daily tokens" : "View tokens by day"}
      </button>
      {open && (
        <div className="st-stack">
          <small>
            This session only · {request.zone}. Report totals and costs stay on their original date.
          </small>
          <div aria-live="polite">
            {result === "reading" ? (
              <small>Checking local counters…</small>
            ) : result && "total" in result ? (
              <Summary info={result} />
            ) : (
              <>
                <small>
                  Allow a one-time scan of up to 256 KiB at the end of this local Codex file. It may contain
                  private text. Atlas extracts only token counts and dates, and saves no results.
                </small>
                {result && <p className="st-warn">{result.error}</p>}
              </>
            )}
          </div>
          {(!result || result === "reading" || "error" in result) && (
            <div>
              <button type="button" className="st-btn" disabled={result === "reading"} onClick={inspect}>
                Read counters once
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Summary({ info }: { info: CounterDatesReply }) {
  const [limit, more] = useState(7);
  const dated = info.total - info.opening - info.across;
  const peak = Math.max(1, ...info.days.map(([, n]) => n));
  return (
    <div className="usage-counter-dates">
      <strong>
        {dated ? `${fmt(dated)} of ${fmt(info.total)} tokens dated` : "No increases within a single day"}
      </strong>
      <div>
        {info.days.slice(0, limit).map(([day, n]) => (
          <div key={day} className="usage-counter-day">
            <time dateTime={day}>{dayLabel(day, true)}</time>
            <strong>+{fmt(n)}</strong>
            <span aria-hidden="true">
              <i style={{ width: (100 * n) / peak + "%" }} />
            </span>
          </div>
        ))}
        {info.days.length > limit && (
          <button className="st-link" type="button" onClick={() => more(limit + 7)}>
            Show more dates ({info.days.length - limit} left)
          </button>
        )}
        {!!info.opening && (
          <div className="st-row">
            <span>Opening balance · undated</span>
            <strong>{fmt(info.opening)}</strong>
          </div>
        )}
        {!!info.across && (
          <div className="st-row">
            <span>Across midnight · unallocated</span>
            <strong>{fmt(info.across)}</strong>
          </div>
        )}
        <div className="st-row">
          <span>Session total</span>
          <strong>{fmt(info.total)}</strong>
        </div>
      </div>
      <small>
        Only increases between readings on the same day count toward that date. Dates can fall outside this
        report. {info.tail && "Earlier history falls outside the file segment. "}
      </small>
    </div>
  );
}
