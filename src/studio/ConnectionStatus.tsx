import { CodexTrackingResult } from "./CodexTracking";
import { BadgeCheck, CircleAlert, RefreshCw, Settings2 } from "lucide-react";
import { useEffect, useRef } from "react";
import { connectionAdvice } from "@shared/connection-health";
import { sourceHealth } from "@shared/status-checks";
import type { Connection, Source } from "@shared/connections";
import { localSources, localTokenSources, providers, needsToken, supportsToken } from "@shared/connections";
import { googleSource } from "@shared/google";
import { dateStamp, useStudio } from "./state";
import { Modal, ErrorLine } from "./ui";
import { useRetryGate, SourceNote, useConnectionAction } from "./connections";

export function connectionMethod(source: Source) {
  if (
    [
      "openai",
      "anthropic",
      "gemini",
      "openrouterFile",
      "cursor",
      "agentFeed",
      "reports",
      "metricFile",
    ].includes(source)
  )
    return "Local export";
  if (["ollama", "paperclip", "prometheus"].includes(source) || localTokenSources.includes(source))
    return "Local API";
  if (["tailscale", "docker"].includes(source)) return "Local tool";
  if (localSources.includes(source)) return "Local reader";
  if (googleSource(source) || ["outlook", "microsoft", "oneDrive"].includes(source))
    return "Sign-in or token";
  if (source === "rescuetime") return "Personal API key";
  if (needsToken.includes(source)) return "API token";
  if (supportsToken.includes(source)) return "Optional token";
  return "Public API";
}

// A local store can open successfully without containing any usable readings.
// Keep a next step visible on repeat visits, not just on the initial check.
export function waitingForLocalData(s: Connection) {
  const d = s.data;
  if (!s.config.enabled || s.error || !d || (s.usageSummary?.count ?? d.usage.length)) return;
  if (s.config.source === "codex")
    return "No session counters yet. Check the selected session location and refresh after Codex records usage.";
  if (s.config.source === "claude")
    return d.coverage?.files
      ? "No usable response counters. Check that Claude Code writes assistant usage in recent JSONL logs, then refresh."
      : "No transcripts found. Refresh after Claude Code saves a local session under .claude/projects.";
  if (d.jobs.length || d.agent || d.runLog?.length) return;
  if (s.config.source === "hermes")
    return "No jobs or sessions found. Check the Hermes profile and refresh after it records activity.";
  if (s.config.source === "openclaw")
    return "No scheduled jobs or measured runs. Refresh after OpenClaw records a scheduled run.";
}

// A provider can return data while a service is down. In those cases show
// the measurement first, in place of a green transport-only "Connected".
export function ReadingStatus({ row }: { row: Connection }) {
  const { now, prefs } = useStudio();
  const { notice } = sourceHealth(row, now, prefs.refresh);
  if (!notice) {
    const waiting = waitingForLocalData(row);
    return <>
      <SourceNote source={row} />
      {waiting && <small role="status">{waiting}</small>}
    </>;
  }
  return (
    <div className="st-source-note">
      <small role="status" className="st-warn">
        {notice.label}{row.updated ? " · Last read " + dateStamp(row.updated) : ""}
      </small>
      <small>{notice.advice}</small>
      {row.data?.warnings.map((warning) => <small key={warning}>{warning}</small>)}
    </div>
  );
}

export function ConnectionDetails({ row }: { row: Connection }) {
  const { now, prefs } = useStudio();
  const health = sourceHealth(row, now, prefs.refresh);
  const c = row.config;
  const auth = {
    none: "No credentials",
    needed: "Reconnect",
    stored: "Encrypted on this computer",
    session: "Session only",
  }[row.auth];
  const advice = connectionAdvice(row, now, prefs.refresh);
  return (
    <>
      {advice && <small>{advice}</small>}
      <details className="st-source-health">
        <summary>Sync details</summary>
        <dl>
          <div>
            <dt>Last successful read</dt>
            <dd>{row.updated === null ? "No reading this session" : dateStamp(row.updated)}</dd>
          </div>
          <div>
            <dt>Last attempt</dt>
            <dd>{row.checked === null ? "No check this session" : dateStamp(row.checked)}</dd>
          </div>
          <div>
            <dt>Refresh</dt>
            <dd>
              {!c.enabled
                ? "Checks paused"
                : health.minutes
                  ? "Every " + health.minutes + " min while visible"
                  : "Manual"}
            </dd>
          </div>
          <div>
            <dt>Method</dt>
            <dd>{connectionMethod(c.source)}</dd>
          </div>
          <div>
            <dt>Access</dt>
            <dd>
              {auth}
              {row.renewing ? " · sign-in renewal" : ""}
            </dd>
          </div>
        </dl>
        <small>Sync times show when Atlas read the source. Its records may be older.</small>
      </details>
    </>
  );
}

// A command being accepted and a provider actually returning data are distinct.
// Always use the current source, including pending authorizations and retries.
export function VerifiedRead({
  row,
  close,
  edit,
  onVerified,
}: {
  row: Connection;
  close: () => void;
  edit: () => void;
  onVerified?: (id: string) => void;
}) {
  const { send, busy, error } = useConnectionAction();
  const { now, prefs } = useStudio();
  const notified = useRef(false);
  const revision = useRef(row.configRevision).current;
  const changed = revision !== row.configRevision;
  const waiting = useRetryGate(row);
  const { source, id, label, enabled } = row.config;
  const health = sourceHealth(row, now, prefs.refresh);
  const success = !changed && health.state === "connected";
  useEffect(() => {
    if (!success || notified.current || !onVerified) return;
    notified.current = true;
    onVerified(id);
  }, [success, id, onVerified]);
  const noData = success && !!waitingForLocalData(row);
  const clear = success && !health.notice && !noData;
  if (changed) return (
    <Modal title={providers[source]} busy={busy} close={close}>
      <div className="st-stack">
        <p role="status">This connection changed. Review it before checking again.</p>
        <button type="button" className="st-btn" onClick={edit} disabled={busy}>Review settings</button>
      </div>
    </Modal>
  );
  const Icon = clear ? BadgeCheck : CircleAlert;
  return (
    <Modal title={providers[source]} busy={busy} close={close}>
      <div className="st-stack">
        <div className="st-row" role="status">
          <Icon size={20} className={clear ? "st-good" : "st-warn"} aria-hidden />
          <strong>
            {busy
              ? "Checking source…"
              : success
                ? noData ? "Connected · No readings yet" : health.notice ? "Connected · Review reading" : "Read verified"
                : enabled
                  ? "Connection needs attention"
                  : "Paused"}
          </strong>
        </div>
        <p>
          {label}
          {row.data && " · " + row.data.summary}
        </p>
        <ReadingStatus row={row} />
        {!busy && source === "codex" && <CodexTrackingResult row={row} />}
        {clear && row.data && !(source === "codex" && row.config.intervals) && <small>{readingEvidence(row)}</small>}
        <ConnectionDetails row={row} />
        <ErrorLine error={error} />
        <footer className="st-actions">
          <button type="button" className="st-link" onClick={edit} disabled={busy}>
            <Settings2 size={15} aria-hidden />
            {row.auth === "needed" ? "Reconnect" : "Review settings"}
          </button>
          {enabled && row.auth !== "needed" && (
            <button
              type="button"
              className="st-btn"
              disabled={busy || waiting}
              onClick={() => void send({ action: "refresh", id, expectedRevision: revision, force: true })}
            >
              <RefreshCw size={15} aria-hidden /> Check again
            </button>
          )}
          <button type="button" className="st-btn primary" disabled={busy} onClick={close}>
            {success ? "Done" : "Finish later"}
          </button>
        </footer>
      </div>
    </Modal>
  );
}

export function readingEvidence(s: Connection) {
  const d = s.data;
  if (!d) return "";
  if (["codex", "claude"].includes(s.config.source))
    return (s.usageSummary?.count ?? d.usage.length)
      ? "Open AI Usage to explore session totals. Subscription limits use a separate quota connection."
      : "The reader found no usable session counters. Refresh after a session is recorded.";
  if (d.trackedTime)
    return d.trackedTime.length
      ? "Open Time to review and import completed timers."
      : "No completed intervals in the last seven days.";
  if (d.codingTime)
    return d.codingTime.length
      ? "Open Time to review estimated coding hours."
      : "No daily estimates returned for the last seven days.";
  if (d.rescueDays)
    return d.rescueDays.length
      ? "Open Time to see daily activity. This stays separate from logged hours."
      : "RescueTime skips today. Check again after a day with tracked activity.";
  if (d.calendar)
    return d.calendar.length
      ? "Your calendar events are available in Calendar."
      : "The calendar returned no events for the supported date range.";
  if (s.config.source === "openclaw" || s.config.source === "hermes") {
    const usage = s.usageSummary?.count ?? d.usage.length;
    if (usage && d.jobs.length) return "See Automations for schedules and AI Usage for reported counters.";
    if (usage) return "Open AI Usage to review recorded totals.";
    if (d.jobs.length) return "Schedules are available in Automations. No usage counters were returned.";
    if (d.agent) return "See Agents for the gateway status. No usage counters were returned.";
  }
  if (d.jobs.length) return "See Automations for schedules and observed outcomes.";
  if (s.usageSummary?.count || d.usage.length) return "Open AI Usage to review recorded totals.";
  if (d.items.some((i) => ["task", "issue", "review"].includes(i.kind)))
    return "Review tasks in Tasks → Connected before copying them into Atlas.";
  if (d.reports.length) return "Review incoming reports in Projects before applying them.";
  return "";
}
