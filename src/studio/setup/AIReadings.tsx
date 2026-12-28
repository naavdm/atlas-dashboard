import { codexTracking } from "@shared/codex-tracking";
import { RetrySessions } from "../RetrySessions";
import { connectionHealth } from "@shared/connection-health";
import type { Connection } from "@shared/connections";
import { counted } from "@shared/wording";
import { period, quotaPercent, useQuotaReading, useReportedClock } from "../../components/home/AiQuota";
import { useStudio } from "../state";
import { setupReadingReady } from "./suggestions";

type Reader = "codex" | "claude";

// Subscribe to checks the user already requested. Choosing a chip or opening
// the review must never launch a CLI or start a polling interval.
export function useSetupReading(provider: Reader) {
  const { workspace, now, masked } = useStudio();
  const reading = useQuotaReading(workspace.id, provider, false);
  const report = reading.data;
  const { clock } = useReportedClock(now, report);
  const unavailable = { verified: false, text: "Set up on your computer" };
  if (workspace.preview || masked) return unavailable;
  if (!workspace.quotaSources[provider] || report?.status === "off")
    return { verified: false, text: "Reader off" };
  if (reading.isFetching) return { verified: false, text: "Checking…" };
  if (!reading.isError && provider === "codex" && report?.status === "unavailable") {
    if (report.reason === "login") return { verified: false, text: "Check Codex sign-in · Open quota setup" };
    if (report.reason === "launch") return { verified: false, text: "Check CLI installation · Open quota setup" };
  }
  if (reading.isError || report?.status === "unavailable")
    return { verified: false, text: "Check failed · Retry in quota setup" };
  if (!report) return { verified: false, text: "Ready to check" };
  if (report.status !== "ready")
    return { verified: false, text: report.status === "unsupported" ? "No supported limits" : "Waiting for a report" };
  const windows = report.windows.filter((w) => w.reset > clock);
  if (!windows.length) return { verified: false, text: "Window ended · Check again" };
  const last = report.at > clock || clock - report.at > 600_000;
  return {
    verified: true,
    text: (last ? "Last known · " : "") + windows.map((w) =>
      period(w.minutes) + " · " + quotaPercent(100 - w.used) + " left"
    ).join(" · "),
  };
}

export function AIReadings({
  provider, row, blocked, manage, quota,
}: {
  provider: Reader;
  row?: Connection;
  blocked: boolean;
  manage: () => void;
  quota: (source: Reader) => void;
}) {
  const { now, prefs, workspace, masked } = useStudio();
  const limit = useSetupReading(provider);
  const health = row && connectionHealth(row, now, prefs.refresh);
  const ready = row && setupReadingReady(row, Math.max(now, Date.now()), prefs.refresh);
  const tracking = row && !blocked && !workspace.preview && !masked && provider === "codex"
    ? codexTracking(row, Math.max(now, Date.now()), prefs.refresh) : undefined;
  const records = row?.usageSummary?.count ?? row?.data?.usage.length ?? 0;
  const usage = blocked ? "Available on your computer"
    : !row ? provider === "codex" ? "Connect to track tokens by project and session" : "Import local token counts"
    : ready ? counted(records, "usage record")
    : health?.state !== "connected" ? health?.label
    : provider === "codex" ? "No counters yet · Check your session location"
    : "No counters yet · Check after a Claude Code response";
  return (
    <>
      <div className="az-reading">
        <div>
          <strong>Token usage</strong>
          <small role="status" className={ready ? "st-good" : ""}>{usage}</small>
          {tracking && (
            <small role="status">
              {tracking.title} · {row?.config.intervalDetails ? "By session" : "Totals only"}
            </small>
          )}
          {!tracking && ready && provider === "codex" && !blocked && !workspace.preview && !masked && (
            <small>Manage to track changes over time.</small>
          )}
        </div>
        <div className="st-tools">
          {!blocked && row?.config.enabled && row.auth !== "needed" && (!ready || !!tracking) && (
            <RetrySessions key={row.config.id} row={row} />
          )}
          <button type="button" className="st-btn" onClick={manage}>
            {blocked ? "Details" : row ? "Manage" : "Connect"}
          </button>
        </div>
      </div>
      <div className="az-reading">
        <div>
          <strong>Subscription quota</strong>
          <small role="status" className={limit.verified ? "st-good" : ""}>{limit.text}</small>
        </div>
        <button type="button" className="st-btn" onClick={(event) => {
          event.currentTarget.focus({ preventScroll: true });
          quota(provider);
        }}>
          Quota setup
        </button>
      </div>
    </>
  );
}
