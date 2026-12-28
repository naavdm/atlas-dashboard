import { calendarNeedsCheck, connectionHealth, currentReading } from "./connection-health";
import { calendarSources, type Connection, type Source } from "./connections";

export function monitoringSource(source: Source) {
  return ["site", "tailscale", "docker", "kuma", "prometheus", "homeassistant"].includes(source);
}

// Service outcomes and read errors are independent. In particular, a 503 from
// a monitored URL is a successful observation of a failing HEAD check.
function issue(label: string, advice: string, failed = false) {
  return { label, advice, failed };
}
export function reportedIssue(s: Connection) {
  const { source } = s.config;
  const data = s.data;
  if (!data) return;
  const { items, warnings } = data;
  const first = items[0];
  if (source === "github" || source === "gitlab" || source === "bitbucket") {
    // Repository readers also return recent workflow *history*. A failed
    // build in that list isn't a connection error or current branch health.
    if (warnings.some((w) => w.includes("unavailable.") || w.startsWith("Skipped ")))
      return issue("Partial read", "Some repository data was missing. Review access and refresh.");
    return;
  }
  if (calendarSources.includes(source)) {
    if (!data.calendar) return issue("No event list", "Refresh before using this calendar to find free time.");
    if (warnings.length)
      return issue("Partial calendar", "Some events may be missing. Check this calendar before reserving time.");
  }
  if (source === "todoist" && warnings.length)
    return issue("Partial task list", "Check the reported limits and project access before copying tasks.");
  if (["codex", "claude", "hermes", "openclaw"].includes(source)) {
    if (data.countersPartial || data.coverage?.conflicts ||
        (source !== "codex" && (data.coverage?.partial || data.coverage?.skipped))) {
      return issue("Partial usage", "Open AI Usage to review coverage. Some counters could not be reconciled.");
    }
  }
  if (!monitoringSource(source)) return;
  if (source === "docker") {
    if (items.some((r) => r.state === "failed"))
      return issue("Container issue", "Check dead or restarting containers in Docker.", true);
    // An empty engine, stopped container or paused workload is valid.
    return;
  }
  if (!first) return issue("No readings", "Check the selected monitor or target, then refresh.");
  if (source === "site") {
    if (first.state === "failed")
      return issue(
        /^HTTP [45]\d{2}\b/.exec(first.detail)?.[0] ?? "Check failed",
        "The site answered the HEAD check outside the 2xx–3xx range. Check whether it accepts HEAD.",
        true,
      );
    if (first.state !== "passed") return issue("Unknown result", "Refresh to check this site again.");
    return;
  }
  if (source === "tailscale") {
    // Only the first item describes the control connection. The others
    // are aggregate peer counts, including peers with unknown availability.
    if (first.state === "passed") return;
    if (first.state === "failed") return issue("Control offline", "Check Tailscale on the Atlas host.", true);
    if (first.detail === "Sign in")
      return issue("Sign in", "Sign in to Tailscale on the Atlas host, then refresh.");
    if (first.detail === "Approval needed")
      return issue("Approval needed", "Check device approval in Tailscale.");
    if (first.detail === "Stopped") return issue("Stopped", "Start Tailscale on the Atlas host when needed.");
    return issue(
      first.state === "pending" ? "Starting" : "State unknown",
      "Check Tailscale on the Atlas host and refresh.",
    );
  }
  if (source === "homeassistant") {
    // A real sensor value or an intentionally off switch also uses the
    // neutral item state. Only the reader can identify a missing value.
    if (first.state === "failed") return issue("Unavailable", "Check this entity in Home Assistant.", true);
    if (warnings.length)
      return issue("Unknown reading", "Wait for Home Assistant to report a value and refresh.");
    return;
  }
  if (items.some((r) => r.state === "failed"))
    return source === "kuma"
      ? issue("Monitor down", "Check the affected monitors in Uptime Kuma.", true)
      : issue("Target down", "Check the affected scrape targets in Prometheus.", true);
  if (items.some((r) => r.state !== "passed") || warnings.some((w) => w.includes("may be partial")))
    return issue(
      "Incomplete",
      "Some checks are pending, in maintenance or unknown. Review the latest results.",
    );
}

export function sourceHealth(s: Connection, now: number, refresh = "auto") {
  const health = connectionHealth(s, now, refresh);
  const current = health.state === "connected" && currentReading(s, now, refresh);
  const monitored = monitoringSource(s.config.source);
  const repository = ["github", "gitlab", "bitbucket"].includes(s.config.source);
  function noticeForRead() {
    if (health.state !== "connected") return;
    if (calendarSources.includes(s.config.source) &&
        (!s.updated || calendarNeedsCheck(s.updated, now, health.minutes)))
      return issue("Check calendar", "Refresh before using this calendar to find free time.");
    if (current) return reportedIssue(s);
    if (s.config.source === "agentFeed")
      return issue("Old snapshot", "Request a fresh snapshot from your agent and refresh the feed.");
    if (monitored || repository || s.config.source === "todoist")
      return issue("Last known", "Refresh to get a current reading.");
  }
  const notice = noticeForRead();
  return {
    ...health,
    current,
    notice,
    label: notice?.label ?? health.label,
    needsAction: health.needsAction || !!notice,
  };
}

// A compact view must keep a failing source visible even when the owner
// has limited its row count. Never change the stored connection order.
export function statusRows(rows: Connection[], now: number, refresh = "auto") {
  const priority = (h: ReturnType<typeof sourceHealth>) => {
    if (h.notice?.failed || h.state === "reconnect" || h.state === "failed" || h.state === "delayed")
      return 2;
    return h.needsAction ? 1 : h.state === "paused" ? -1 : 0;
  };
  return rows
    .map((row) => ({ row, health: sourceHealth(row, now, refresh) }))
    .sort((a, b) => priority(b.health) - priority(a.health));
}

// System metrics are sampled every 30s while open, 150s in slow mode.
// Manual snapshots get the same short freshness window as regular checks.
export function currentHost(at: number, now: number, refresh = "auto") {
  return at > 0 && at <= now + 60_000 && now - at <= (refresh === "slow" ? 300_000 : 60_000);
}

// Only retain explicit failures, not unknown results, stale snapshots or
// guesses about a service's current state. Keys prevent the current check
// being counted twice when website history is enabled.
export function failedChecks(s: Connection) {
  const failed = new Set<number>();
  const source = s.config.source;
  if (!s.config.enabled || !monitoringSource(source)) return [];
  if (source === "site" && s.config.history) {
    for (const row of s.observations ?? []) {
      if (row.result === "failed") failed.add(Date.parse(row.at));
    }
  }
  if (s.updated && !s.error && reportedIssue(s)?.failed) failed.add(s.checked ?? s.updated);
  return [...failed].filter(Number.isFinite);
}
