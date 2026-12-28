import { monitoringSource, statusRows } from "@shared/status-checks";
import { useChoices, useRowLimit } from "../components/home/widget-options";
import { Card, Row, Jump } from "./Card";
import { active, useSources } from "./connections";
import { dateStamp, go, useStudio } from "./state";

export function ServerMonitor() {
  const q = useSources();
  const mode = useChoices("serverMonitor")[0];
  const limit = useRowLimit("serverMonitor", Infinity);
  const { now, prefs } = useStudio();
  const sources = statusRows(
    active(q.data).filter((s) => monitoringSource(s.config.source)),
    now,
    prefs.refresh,
  );
  const issuesOnly = mode === "issues";
  const shown = issuesOnly ? sources.filter(({ health }) => health.needsAction) : sources;
  return (
    <Card id="serverMonitor" page="integrations" queries={[q]}>
      {!sources.length ? (
        <Jump page="integrations">Connect a monitoring source</Jump>
      ) : !shown.length ? (
        <small>No failed checks reported.</small>
      ) : (
        shown.map(({ row: s, health }) => {
          // A website's only item repeats the summary and exposes the host
          // behind the owner's chosen display name.
          const observed =
            s.config.source === "site"
              ? []
              : (s.data?.items ?? []).filter((r) => !issuesOnly || (health.current && r.state === "failed"));
          const detail = health.current ? s.data?.summary : undefined;
          const showNotice = health.notice && (!health.notice.failed || s.config.source === "docker");
          return (
            <div key={s.config.id}>
              <Row
                title={s.config.label}
                alert={health.needsAction}
                click={() => go("integrations", "manage:" + s.config.id)}
                meta={s.updated ? (health.current ? "" : "Last known · ") + dateStamp(s.updated) : undefined}
              >
                {showNotice ? health.label : (detail ?? health.label)}
              </Row>
              {mode !== "summary" &&
                observed.slice(0, limit).map((r) => (
                  <Row key={r.key} title={r.title} alert={health.current && r.state === "failed"}>
                    {r.detail || r.state}
                  </Row>
                ))}
            </div>
          );
        })
      )}
    </Card>
  );
}
