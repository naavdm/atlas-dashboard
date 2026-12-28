import { useId } from "react";
import type { Config, Connection } from "@shared/connections";
import { codexTracking } from "@shared/codex-tracking";
import { useStudio } from "./state";

export function CodexTracking({ config, original, patch }: {
  config: Config;
  original?: Config;
  patch: (change: Partial<Config>) => void;
}) {
  const id = useId();
  return (
    <div className="st-counter-choice" role="group" aria-labelledby={id}>
      <strong id={id}>Track token use by project and session?</strong>
      <label className="st-check">
        <input type="checkbox" checked={!!config.intervals} aria-describedby={id + "-totals"}
          onChange={(e) => patch({
            intervals: e.target.checked,
            intervalDetails: e.target.checked ? config.intervalDetails : undefined,
          })} />
        Measure token changes between checks
      </label>
      <small id={id + "-totals"}>
        Save local counters with hashed session IDs and up to 500 intervals. The first usable reading sets a baseline.
        Tracking doesn’t read prompts.
      </small>
      {config.intervals && (
        <>
          <label className="st-check">
            <input type="checkbox" checked={!!config.intervalDetails} aria-describedby={id + "-sessions"}
              onChange={(e) => patch({ intervalDetails: e.target.checked })} />
            Keep session breakdowns
          </label>
          <small id={id + "-sessions"}>
            See which sessions and linked projects used tokens. Keep up to 1,024 increases locally.
            Project links can be assigned by hand in AI Usage.
          </small>
        </>
      )}
      {!config.intervals && !original?.intervals && <small>Leave off to see session totals only.</small>}
      {original?.intervals && !config.intervals ? (
        <small role="status" className="st-warn">Saving clears local interval history and breakdowns. Existing backups stay intact.</small>
      ) : original?.intervalDetails && !config.intervalDetails ? (
        <small role="status" className="st-warn">Saving clears local breakdowns. Totals, assignments and backups stay intact.</small>
      ) : null}
    </div>
  );
}

export function CodexTrackingResult({ row }: { row: Connection }) {
  const { now, prefs, workspace, masked } = useStudio();
  const status = codexTracking(row, Math.max(now, Date.now()), prefs.refresh);
  if (!status || masked || workspace.preview) return null;
  return (
    <div className="st-counter-choice" role="status">
      <strong className={status.ready ? "st-good" : "st-warn"}>{status.title}</strong>
      <small>{status.note}</small>
    </div>
  );
}
