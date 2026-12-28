import { useState } from "react";
import { CircleCheck, Activity, Pause, AlertCircle, RefreshCw, SlidersHorizontal } from "lucide-react";
import { providers, type Connection } from "@shared/connections";
import { statusRows } from "@shared/status-checks";
import { connectionAdvice } from "@shared/connection-health";
import { usageOrigin } from "@shared/usage-origin";
import { ErrorLine, Modal } from "./ui";
import { dateStamp, useStudio } from "./state";
import { useConnectionAction, useRetryGate, retryStamp } from "./connections";
import { waitingForLocalData } from "./ConnectionStatus";
import "./connection-review.css";

type ReviewRow = ReturnType<typeof statusRows>[number];

function Check({
  item: { row, health },
  name,
  manage,
}: {
  item: ReviewRow;
  name: string;
  manage: (r: Connection) => void;
}) {
  const { prefs, now } = useStudio();
  const { busy, send, error } = useConnectionAction();
  const waiting = useRetryGate(row);
  const c = row.config;
  const paused = !c.enabled;
  const empty = !paused && !health.needsAction && waitingForLocalData(row);
  const action = health.notice?.advice || connectionAdvice(row, now, prefs.refresh) || empty;
  const canCheck = !paused && row.auth !== "needed";
  const revise = paused ? "Settings" : canCheck ? "Manage" : "Reconnect";
  const Icon = paused ? Pause : health.needsAction ? AlertCircle : empty ? Activity : CircleCheck;
  const checked = row.checked && (!row.updated || row.checked > row.updated) ? dateStamp(row.checked) : "";
  return (
    <article className="cr-source" aria-label={name}>
      <div className="cr-label">
        <strong>{name}</strong>
        <small>
          {providers[c.source]} ·{" "}
          {!c.enabled ? "Off" : health.minutes ? "Every " + health.minutes + " min" : "Manual"}
        </small>
      </div>
      <div className="cr-read">
        <span className={paused ? "" : health.needsAction || empty ? "st-warn" : "st-good"} role="status">
          <Icon size={16} aria-hidden />
          {busy ? "Checking…" : empty ? "Waiting for data" : health.label}
        </span>
        <small>Last successful read · {row.updated ? dateStamp(row.updated) : "None this session"}</small>
        {!!checked && <small>Last attempt · {checked}</small>}
        {canCheck && waiting && row.retryAt && (
          <small>Next check available · {retryStamp(row.retryAt)}</small>
        )}
      </div>
      <div className="cr-tools">
        {canCheck && (
          <button
            className="st-btn"
            disabled={busy || waiting}
            aria-label={"Check " + name}
            type="button"
            onClick={() =>
              void send({ action: "refresh", id: c.id, expectedRevision: row.configRevision, force: true })
            }
          >
            <RefreshCw size={15} aria-hidden className={busy ? "st-rotating" : ""} />
            {waiting ? "Waiting" : "Check"}
          </button>
        )}
        <button
          className={canCheck ? "st-link" : "st-btn"}
          type="button"
          disabled={busy}
          aria-label={revise + " " + name}
          onClick={() => manage(row)}
        >
          <SlidersHorizontal size={15} aria-hidden />
          {revise}
        </button>
      </div>
      {(action || error || (!paused && row.error)) && (
        <div className="cr-next">
          {!paused && row.error && <small className="st-warn">{row.error}</small>}
          {action && <small>{action}</small>}
          <ErrorLine error={error} />
        </div>
      )}
    </article>
  );
}

export function ConnectionReview({
  rows,
  names,
  close,
  manage,
}: {
  rows: Connection[];
  names: Map<string, string>;
  close: () => void;
  manage: (r: Connection) => void;
}) {
  const { now, prefs } = useStudio();
  const ordered = statusRows(rows, now, prefs.refresh);
  // Keep keyboard focus on the checked row. A successful retry must not
  // make a different action jump under the pointer in the same dialog.
  const [order] = useState(() => new Map(ordered.map(({ row }, i) => [row.config.id, i])));
  const rank = ({ row }: ReviewRow) => order.get(row.config.id) ?? order.size;
  ordered.sort((a, b) => rank(a) - rank(b));
  const attention = ordered.filter((x) => x.health.needsAction).length;
  const paused = ordered.filter((x) => x.health.state === "paused").length;
  const empty = ordered.filter((x) => !x.health.needsAction && waitingForLocalData(x.row)).length;
  const counts = [
    ["Needs attention", attention],
    ["Waiting for data", empty],
    ["Checked", ordered.length - paused - attention - empty],
    ["Paused", paused],
  ] as const;
  return (
    <Modal title="Connection review" wide close={close}>
      <div className="cr-review">
        <section aria-label="Connection status totals">
          {counts.map(([label, count]) => (
            <div key={label}>
              <strong className={count && label === "Needs attention" ? "st-warn" : ""}>{count}</strong>
              <small>{label}</small>
            </div>
          ))}
        </section>
        <small>
          All saved integrations · Check reads one source. It never writes to the provider. Last successful
          reads are kept for this session.
        </small>
        {ordered.map((item) => (
          <Check
            key={item.row.config.id}
            item={item}
            name={names.get(usageOrigin(item.row.config.id)) ?? item.row.config.label}
            manage={manage}
          />
        ))}
        {!ordered.length && <p>No saved connections remain.</p>}
        <footer className="st-actions">
          <button className="st-btn primary" type="button" onClick={close}>
            Done
          </button>
        </footer>
      </div>
    </Modal>
  );
}
