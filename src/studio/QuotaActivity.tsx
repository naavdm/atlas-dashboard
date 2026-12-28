import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { quotaActivity } from "@shared/quota-activity";
import { originNames, usageOrigin } from "@shared/usage-origin";
import { calendarClock } from "../lib/zoned";
import { useUsage } from "./analytics";
import { RetrySessions } from "./RetrySessions";
import { QuotaSessions, useQuotaWriter } from "./QuotaSessions";
import { Modal } from "./ui";
import type { QuotaProvider } from "./quota-boundary";

function ActivityList({ provider, start, end, writer }: {
  provider: QuotaProvider; start: number; end: number; writer: ReturnType<typeof useQuotaWriter>;
}) {
  const { data, planner, sources } = useUsage();
  const [picked, choose] = useState<string>();
  const [limit, more] = useState(6);
  const readers = sources.data?.sources.filter((s) => s.config.enabled && s.config.source === provider) ?? [];
  const names = useMemo(() => originNames(sources.data?.sources), [sources.data]);
  const reader = picked ? readers.find((s) => s.config.id === picked) : readers[0];
  const result = useMemo(
    () => reader && quotaActivity(reader, data, planner.data?.assignments ?? [], start, end),
    [reader, data, planner.data?.assignments, start, end],
  );
  if (sources.isError || planner.isError)
    return <p role="alert">Couldn’t load local activity. Check the connection and reopen this interval.</p>;
  if (!sources.data || !planner.data) return <p role="status">Loading saved activity…</p>;
  const codex = provider === "codex";
  if (!reader || !result) return (
    <p>{picked ? "This reader is no longer available. Reopen this interval." :
      "Connect " + (codex ? "Codex" : "Claude Code") + " sessions in Integrations to compare activity. Quota and session tracking are separate."}</p>
  );
  const { items, tokens, warnings } = result;
  const name = names.get(usageOrigin(reader.config.id));
  return (
    <>
      {readers.length > 1 && (
        <label>Session reader
          <select disabled={writer.busy} value={reader.config.id} onChange={(e) => { choose(e.target.value); more(6); }}>
            {readers.map(({ config }) => (
              <option key={config.id} value={config.id}>{names.get(usageOrigin(config.id))}</option>
            ))}
          </select>
        </label>
      )}
      {(!reader.data || reader.error || !reader.updated || reader.updated < end) && (
        <div className="st-stack">
          <small>{!reader.data ? "Session records haven’t loaded for this reader."
            : "Session records may not cover the end of this interval."}</small>
          <RetrySessions key={reader.config.id} row={reader} label="Refresh local sessions" />
        </div>
      )}
      <div className="qa-summary">
        <small>{readers.length === 1 ? name + " · " : ""}{codex ? "Measured increases" : "Recorded responses"}</small>
        <strong>{tokens === undefined ? "No measured total" : tokens.toLocaleString() + " tokens"}</strong>
      </div>
      {codex && (
        <small>
          {reader.config.intervals
            ? "Only whole checks count. Session labels reflect current links. Lifetime totals are excluded."
            : "Session updates only. Enable Measure token changes between checks in Integrations for future counts."}
        </small>
      )}
      {warnings.map((warning) => <small key={warning} className="st-warn">{warning}</small>)}
      {!!items.length && (
        <QuotaSessions key={[reader.config.id, start, end].join(":")} items={items.slice(0, limit)}
          provider={provider} origin={reader.config.id} writer={writer} />
      )}
      {reader.data && !items.length && tokens === undefined && (
        <small>No matching session activity was recorded. Usage may still have occurred.</small>
      )}
      {items.length > limit && (
        <button type="button" className="st-link" onClick={() => more(limit + 12)}>
          Show more ({items.length - limit} left)
        </button>
      )}
      <small>
        Atlas can’t verify that these sessions used the same account or assign quota percentages to them.
      </small>
    </>
  );
}

const options = (): Intl.DateTimeFormatOptions => ({
  month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit",
  timeZone: calendarClock.zone, timeZoneName: "short",
});

export function QuotaActivity({
  provider, label, from, to, change, reason, start, end, previous, next, close, expanded, toggleRange,
}: {
  provider: QuotaProvider;
  label: string;
  from: { label: string; value: number };
  to: { label: string; value: number };
  change: string;
  reason?: string;
  start: number;
  end: number;
  expanded: boolean;
  toggleRange?: () => void;
  previous?: () => void;
  next?: () => void;
  close: () => void;
}) {
  const writer = useQuotaWriter();
  return (
    <Modal title="Quota activity" close={close} busy={writer.busy}>
      <div className="st-stack qa-body">
        <div className="st-between">
          <strong>{label} · Remaining</strong>
          <div className="st-tools">
            <button type="button" className="st-icon" aria-label="Earlier interval" disabled={!previous || writer.busy} onClick={previous}>
              <ChevronLeft size={17} />
            </button>
            <button type="button" className="st-icon" aria-label="Later interval" disabled={!next || writer.busy} onClick={next}>
              <ChevronRight size={17} />
            </button>
          </div>
        </div>
        <div aria-live="polite" aria-atomic="true" className="qa-range">
          <div><strong>{from.label}</strong><span className="dr-meter" aria-hidden><i style={{width: from.value + "%"}} /></span><small>{new Date(start).toLocaleString(undefined, options())}</small></div>
          <span aria-hidden>→</span>
          <div><strong>{to.label}</strong><span className="dr-meter" aria-hidden><i style={{width: to.value + "%"}} /></span><small>{new Date(end).toLocaleString(undefined, options())}</small></div>
          <small className={reason ? "st-warn" : "st-accent"}>{reason ? reason + " · Change unknown" : change}</small>
        </div>
        {toggleRange && (
          <button type="button" className="st-link" disabled={writer.busy} onClick={toggleRange}>
            {expanded ? "Return to selected interval" : "Include nearby readings"}
          </button>
        )}
        <ActivityList writer={writer} provider={provider} start={start} end={end} />
      </div>
    </Modal>
  );
}
