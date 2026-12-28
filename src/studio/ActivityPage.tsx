import { type ReactNode, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  CircleCheckBig,
  CircleDot,
  CircleAlert,
  HardDrive,
  RefreshCw,
  Server,
} from "lucide-react";
import { dateStamp, go, useStudio } from "./state";
import { Panel, Title, Load, Stat, Empty, Meter, Fold, ErrorLine } from "./ui";
import { useConnectionAction, useRetryGate } from "./connections";
import type { Connection } from "@shared/connections";
import { currentHost, monitoringSource, statusRows } from "@shared/status-checks";
import { areas, useActivity, useSystem, bytes, duration } from "./feed";
import { HostTrends } from "./HostTrends";
import { dateKey } from "./metrics";

export function SystemPanel() {
  const { now, prefs } = useStudio();
  const query = useSystem(),
    s = query.data;
  const previous = s && (query.isError || !currentHost(s.at, now, prefs.refresh));
  return (
    <Panel
      title="System Status"
      icon={Server}
      tools={
        <button
          className="st-icon"
          disabled={query.isFetching}
          aria-label="Refresh system status"
          onClick={() => void query.refetch()}
        >
          <RefreshCw size={15} />
        </button>
      }
    >
      <Load query={query} />
      {s && (
        <>
          {previous && <small className="st-warn">Last successful check · {dateStamp(s.at)}</small>}
          <div className="st-between">
            <strong>{s.preview ? "Preview service" : s.platform + (s.cpus ? " · " + s.cpus + " logical CPUs" : "")}</strong>
            <small>Up {duration(s.uptime)}</small>
          </div>
          {s.preview ? (
            <p>Host metrics are private in this preview.</p>
          ) : (
            <>
              <div className="st-between">
                <span>Host CPU</span>
                <strong>{s.cpu === null ? "—" : s.cpu + "%"}</strong>
              </div>
              {s.cpu !== null && <Meter label="Host CPU" value={s.cpu} />}
              {s.memory && s.free !== null && (
                <>
                  <div className="st-between">
                    <span>Memory in use</span>
                    <strong>
                      {bytes(s.memory - s.free)} / {bytes(s.memory)}
                    </strong>
                  </div>
                  <Meter label="Memory in use" value={(1 - s.free / s.memory) * 100} />
                </>
              )}
              {s.disk && s.available !== null && (
                <>
                  <div className="st-between">
                    <span className="st-tools">
                      <HardDrive size={14} />
                      Disk available
                    </span>
                    <strong>
                      {bytes(s.available)} / {bytes(s.disk)}
                    </strong>
                  </div>
                  <Meter label="Disk in use" value={(1 - s.available / s.disk) * 100} />
                </>
              )}
              <small>Atlas server process · {s.atlasCpu != null && s.atlasCpu + "% CPU · "}{bytes(s.rss)} resident memory</small>
              <HostTrends status={s}/>
            </>
          )}
          {!previous && <small>Checked {dateStamp(s.at)}</small>}
        </>
      )}
    </Panel>
  );
}

// This action only rechecks a single configured monitor. Other providers
// keep their normal permissions and recovery workflow in Integrations.
function ServiceCheck({ row, children }: { row: Connection; children: ReactNode }) {
  const { send, busy, error } = useConnectionAction();
  const waiting = useRetryGate(row);
  return (
    <div className="grow">
      <div className="st-tools">
        {children}
        <button
          className="st-icon"
          aria-label={"Recheck " + row.config.label}
          title={waiting ? "Waiting for the provider" : "Recheck this monitor"}
          disabled={busy || waiting}
          onClick={() => void send({ action: "refresh", id: row.config.id, expectedRevision: row.configRevision, force: true })}
        >
          <RefreshCw size={15} className={busy ? "st-rotating" : ""} aria-hidden />
        </button>
      </div>
      <ErrorLine error={error} />
    </div>
  );
}

export function ActivityPage() {
  const { today, now, prefs } = useStudio();
  const { query, planner, sources, lines } = useActivity();
  const [limit, more] = useState(35);
  const [filter, choose] = useState("");
  const [term, search] = useState("");
  const [issues, show] = useState(false);
  const checks = statusRows(sources.data?.sources ?? [], now, prefs.refresh);
  const enabled = checks.filter(({ row }) => row.config.enabled);
  const attention = enabled.filter(({ health }) => health.needsAction).length;
  const filtered = lines.filter(
    (e) =>
      (!filter || e.area === filter) &&
      (!issues || e.failed) &&
      [e.target, e.action, areas[e.area]].join(" ").toLowerCase().includes(term.toLowerCase()),
  );
  const failed = lines.filter((e) => e.failed).length;
  return (
    <>
      <Title help
        icon={Activity}
        title="Activity"
        tools={
          <button
            className="st-btn"
            disabled={query.isFetching || planner.isFetching || sources.isFetching}
            onClick={() => {
              void query.refetch();
              void planner.refetch();
              void sources.refetch();
            }}
          >
            <RefreshCw size={16} />
            Refresh activity
          </button>
        }
      >
        Recent workspace changes, job results and connection checks.
      </Title>
      <Load query={query} />
      <Load query={planner} />
      <Load query={sources} />
      <div className="st-metrics st-trio">
        <Stat
          icon={Activity}
          name="Today"
          value={lines.filter((e) => dateKey(e.at) === today).length}
          detail="Recorded events"
        />
        <Stat icon={Server} name="Connections" value={sources.data ? enabled.length : "—"}
          detail={!sources.data || sources.isError ? "Status unavailable" : attention + " need attention"} />
        <Stat icon={CircleAlert} name="Failed checks" value={failed} detail="In this feed" />
      </div>
      <div className="st-split asym">
        <Panel
          title="Activity Stream"
          tools={
            <button className="st-btn" aria-pressed={issues} onClick={() => show(!issues)}>
              Failures only
            </button>
          }
        >
          <div className="st-tools">
            <input
              type="search"
              className="grow"
              aria-label="Search activity"
              placeholder="Search events…"
              value={term}
              onChange={(e) => search(e.target.value)}
            />
            <select
              aria-label="Area"
              className="st-auto"
              value={filter}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">All areas</option>
              {Object.entries(areas).map(([v, title]) => (
                <option key={v} value={v}>
                  {title}
                </option>
              ))}
            </select>
          </div>
          <div>
            {filtered.slice(0, limit).map((e, i) => (
              <button className="st-row" key={i} onClick={() => go(e.area, e.ref)}>
                {e.failed ? (
                  <CircleAlert size={16} className="st-late" />
                ) : (
                  <CircleDot size={15} className="st-accent" />
                )}
                <div className="grow">
                  <small>
                    {areas[e.area]} · {dateStamp(e.at)}
                  </small>
                  <div>
                    {e.action}
                    {e.target && (
                      <>
                        {" "}
                        · <strong>{e.target}</strong>
                      </>
                    )}
                  </div>
                </div>
                <ArrowUpRight size={15} />
              </button>
            ))}
          </div>
          {!filtered.length && (
            <Empty icon={CircleCheckBig} title={issues ? "No matching failures" : "No matching activity"} />
          )}
          {filtered.length > limit && (
            <button className="st-link" onClick={() => more(limit + 50)}>
              Show more · {filtered.length - limit} remaining
            </button>
          )}
          <Fold title="What’s included">
            <p>
              Recent local activity and the latest Hermes and connected agent results plus any local
              observations you enabled. Service failures include the latest observed check and any retained
              website failures. The feed keeps up to 4,000 recent
              events, subject to each source’s history limit. Titles reflect the current record.
            </p>
          </Fold>
        </Panel>
        <div className="st-stack">
          <SystemPanel />
          <Panel
            title="Connections"
            tools={
              <button className="st-link" onClick={() => go("integrations")}>
                Manage
              </button>
            }
          >
            {sources.data && !sources.data.sources.length && <p>No connections configured.</p>}
            <div>
              {checks.map(({ row: s, health }) => {
                const canCheck = !sources.isError && !sources.data?.preview && s.config.enabled &&
                  s.auth !== "needed" && monitoringSource(s.config.source);
                const link = (
                  <button className="st-row grow" onClick={() => go("integrations","manage:" + s.config.id)}>
                    <span className="grow">
                      <strong>{s.config.label}</strong>
                      {s.updated !== null && <small className="st-agent-state">Last read · {dateStamp(s.updated)}</small>}
                    </span>
                    <small className={sources.isError || health.needsAction ? "st-warn" : health.state === "connected" ? "st-good" : ""} aria-live="polite">
                      {sources.isError ? "Last known" : health.label}
                    </small>
                  </button>
                );
                return (
                  <div key={s.config.id} className="st-row">
                    {canCheck ? <ServiceCheck row={s}>{link}</ServiceCheck> : link}
                  </div>
                );
              })}
            </div>
          </Panel>
        </div>
      </div>
    </>
  );
}
