import type { Connection } from "./connections";

const labels = {
  paused: "Paused",
  reconnect: "Reconnect",
  delayed: "Refresh delayed",
  failed: "Check connection",
  pending: "Awaiting refresh",
  stale: "Refresh overdue",
  connected: "Connected",
};
export type ConnectionState = keyof typeof labels;
const day = 86_400_000;

function recent(stamp: number, now: number) {
  return Number.isFinite(stamp) && stamp <= now + 60_000 && now - stamp <= day;
}

// A successful file read says nothing about when its author last ran.
// Manual and slow checks still need a limit before we claim current state.
export function currentReading(s: Connection, now = Date.now(), refresh = "auto") {
  return (
    !!s.updated &&
    recent(s.updated, now) &&
    connectionHealth(s, now, refresh).state === "connected" &&
    (s.config.source !== "agentFeed" || recent(Date.parse(s.data?.agent?.at ?? ""), now))
  );
}

// Hermes' gateway snapshot is independent of its job list. A stale gateway
// must not suppress a separately verified, current schedule.
export function currentAgent(s: Connection, now = Date.now(), refresh = "auto") {
  return currentReading(s, now, refresh) && recent(Date.parse(s.data?.agent?.at ?? ""), now);
}

// Planning and integration status must agree, even when automatic refresh is off.
export function calendarNeedsCheck(updated: number, now: number, minutes: number) {
  return now - updated > Math.max(30, Math.min(120, minutes * 2)) * 60000 || updated > now + 60_000;
}

// Last successful *read* and age of the source records are separate. A read
// can legitimately return an empty list or a historical export.
export function connectionHealth(s: Connection, now: number, refresh = "auto") {
  const minutes = refresh === "manual" ? 0 : s.config.minutes * (refresh === "slow" ? 5 : 1);
  const stale = minutes > 0 && s.updated !== null && now - s.updated > minutes * 2 * 60_000;
  const state: ConnectionState = !s.config.enabled
    ? "paused"
    : s.auth === "needed"
      ? "reconnect"
      : s.error
        ? s.updated === null
          ? "failed"
          : "delayed"
        : s.updated === null || !s.data
          ? "pending"
          : stale
            ? "stale"
            : "connected";
  return {
    state,
    label: labels[state],
    lastSuccess: s.updated,
    minutes,
    needsAction: state !== "connected" && state !== "paused",
  };
}

export function connectionAdvice(s: Connection, now: number, refresh = "auto") {
  const { state } = connectionHealth(s, now, refresh);
  switch (state) {
    case "connected":
      return "";
    case "paused":
      return "Checking is paused. Enable this source in its settings to read it again.";
    case "reconnect":
      return s.renewing
        ? "Reconnect and sign in again. Choose the account that owns this data."
        : "Reconnect with a new token. Check its read permissions and expiry.";
    case "pending":
      return "Refresh to check this source. In-memory readings are cleared when Atlas stops.";
    case "stale":
      return "Two refresh intervals have passed. Checks run while Atlas is open and visible.";
    default:
      if (s.retryAt && s.retryAt <= now) return "You can try refreshing again.";
      if (s.retryAt || /rate limit|too many requests/i.test(s.error ?? ""))
        return "Automatic and manual checks will wait. Reduce the refresh frequency in settings if this repeats.";
      if (/network|offline|time[ -]?out|timed out|reach/i.test(s.error ?? ""))
        return "Check connectivity and refresh when the source is available.";
      return "Check the requirements in settings, then refresh to try again.";
  }
}
