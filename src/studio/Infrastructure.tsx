import { useState } from "react";
import { pointsSchema, pointSchema } from "@shared/recovery";
import { currentHost, sourceHealth, statusRows } from "@shared/status-checks";
import { useChoices, useRowLimit } from "../components/home/widget-options";
import { workspaceRequest } from "../api/workspace";
import { Card, Row, Jump } from "./Card";
import { Meter, OutLink } from "./ui";
import { active, incoming, statusOf, useSources } from "./connections";
import { bytes, useSystem } from "./feed";
import { useAction, useResource, useStudio, percent, fmt, dateStamp, dayLabel, endpoint, go } from "./state";

export function HostCard({ storage = false }: { storage?: boolean }) {
  const id = storage ? "storage" : "resources";
  const mode = useChoices(id)[0];
  const query = useSystem(),
    s = query.data;
  const { now, prefs } = useStudio();
  const disk = s?.disk && s.available !== null ? s.disk - s.available : null;
  return (
    <Card id={id} page="activity" queries={[query]}>
      {s?.preview ? (
        <small>Host readings are private in this preview.</small>
      ) : (
        s && (
          <>
            {!currentHost(s.at, now, prefs.refresh) && <small>Last host check · {dateStamp(s.at)}</small>}
            {!storage && mode !== "disk" && (
              <>
                <Row title="CPU" meta={s.cpus ? s.cpus + " logical processors" : ""}>
                  {s.cpu === null ? "—" : s.cpu + "%"}
                </Row>
                {s.cpu !== null && <Meter value={s.cpu} label="CPU use" />}
                <Row title="Memory" meta={s.memory ? bytes(s.memory) + " total" : ""}>
                  {s.free === null ? "—" : bytes(s.free) + " free"}
                </Row>
                {!!s.memory && s.free !== null && (
                  <Meter value={percent(s.memory - s.free, s.memory)} label="Memory use" />
                )}
                <Row title="Atlas server" meta="Resident memory">
                  {bytes(s.rss)}
                </Row>
              </>
            )}
            {(storage || mode !== "cpu") &&
              (disk !== null && !!s.disk ? (
                <div>
                  {storage && (
                    <div className="ac-highlight">
                      <b>{bytes(mode === "used" ? disk : s.available)}</b>
                      {mode === "used" ? "used" : "free"}
                    </div>
                  )}
                  <Row title="Workspace disk" meta={bytes(s.disk) + " capacity"} alert={disk / s.disk > 0.9}>
                    {percent(disk, s.disk)}% used
                  </Row>
                  <Meter value={percent(disk, s.disk)} label="Workspace disk use" />
                  <Row title={mode === "used" ? "Available" : "In use"}>
                    {bytes(mode === "used" ? s.available : disk)}
                  </Row>
                </div>
              ) : (
                <small>Disk information unavailable.</small>
              ))}
          </>
        )
      )}
    </Card>
  );
}
export function NetworkCard() {
  const q = useSystem(),
    sources = useSources();
  const n = q.data?.network;
  const { now, prefs } = useStudio();
  const choices = useChoices("network");
  const all = choices[0] === "all";
  const sites = active(sources.data).filter(
    (s) => s.config.source === "site" || s.config.source === "tailscale",
  );
  return (
    <Card id="network" page="integrations" queries={[q, sources]}>
      {q.data?.preview ? (
        <small>Network details are private in this preview.</small>
      ) : n ? (
        <>
          {q.data && !currentHost(q.data.at, now, prefs.refresh) && <small>Last host check · {dateStamp(q.data.at)}</small>}
          <Row title="Network interfaces" meta="With non-loopback addresses">
            {n.adapters}
          </Row>
          {!choices.includes("protocols:off") && <Row title="IPv4 · IPv6">{n.ipv4 + " · " + n.ipv6}</Row>}
        </>
      ) : (
        <small>Interface data unavailable.</small>
      )}
      {all &&
        (sites.length ? (
          statusRows(sites, now, prefs.refresh).map(({ row: s, health }) => (
            <Row
              key={s.config.id}
              title={s.config.label}
              meta={s.updated ? (health.current ? "" : "Last known · ") + dateStamp(s.updated) : undefined}
              click={() => go("integrations", "manage:" + s.config.id)}
              alert={health.needsAction}
            >
              {health.current ? s.data?.summary : health.label}
            </Row>
          ))
        ) : (
          <Jump page="integrations">Add a website check</Jump>
        ))}
    </Card>
  );
}
export function UptimeCard() {
  const query = useSources(),
    { now } = useStudio();
  const choices = useChoices("uptime");
  const mode = choices[0];
  const count = choices.includes("checks:10") ? 10 : choices.includes("checks:20") ? 20 : 40;
  const start = mode === "all" ? 0 : now - 86400000 * (mode === "week" ? 7 : 1);
  const sites = active(query.data).filter((s) => s.config.source === "site");
  return (
    <Card
      id="uptime"
      page="integrations"
      queries={[query]}
      hint={sites.length ? "Observed checks only · Unknowns excluded" : undefined}
    >
      {sites.length ? (
        sites.map((s) => {
          const history = s.config.history ? (s.observations ?? []).filter((o) => Date.parse(o.at) >= start) : [];
          const known = history.filter((h) => h.result === "success" || h.result === "failed");
          const up = known.filter((h) => h.result === "success").length;
          return (
            <div key={s.config.id}>
              <Row
                title={s.config.label}
                click={() => go("integrations", "manage:" + s.config.id)}
                meta={
                  s.config.history
                    ? up +
                      " passed · " +
                      (known.length - up) +
                      " failed · " +
                      (history.length - known.length) +
                      " unknown"
                    : "Enable local result history"
                }
                alert={known.length > up}
              >
                {known.length ? fmt((100 * up) / known.length) + "% passed" : "—"}
              </Row>
              {!choices.includes("checks:off") && !!history.length && (
                <div className="ac-history" aria-hidden>
                  {history
                    .slice(0, count)
                    .reverse()
                    .map((h) => (
                      <i key={h.at} data-result={h.result} title={dateStamp(h.at) + " · " + h.result} />
                    ))}
                </div>
              )}
            </div>
          );
        })
      ) : (
        <Jump page="integrations">Track a website</Jump>
      )}
    </Card>
  );
}
export function DockerCard() {
  const q = useSources(),
    mode = useChoices("docker")[0];
  const { now, prefs } = useStudio();
  const limit = useRowLimit("docker", Infinity);
  const source = active(q.data).find((s) => s.config.source === "docker");
  const health = source && sourceHealth(source, now, prefs.refresh);
  const containers = incoming(q.data).filter(
    ({ item: r }) =>
      r.kind === "container" && (mode === "all" || (mode === "running") === (r.detail === "running")),
  );
  return (
    <Card id="docker" page="integrations" queries={[q]}>
      {!source || !health ? (
        <Jump page="integrations">Connect Docker</Jump>
      ) : (
        <>
          <Row title={source.config.label} alert={health.needsAction}
            click={() => go("integrations", "manage:" + source.config.id)}
            meta={source.updated ? (health.current ? "" : "Last known · ") + dateStamp(source.updated) : undefined}>
            {health.label}
          </Row>
          {source.data && <small>{source.data.summary}</small>}
          {containers.slice(0, limit).map(({ item: r }) => (
            <Row key={r.key} title={r.title} alert={health.current && r.state === "failed"}>
              {r.detail}
            </Row>
          ))}
          {!containers.length && source.data && <p>No matching containers.</p>}
        </>
      )}
    </Card>
  );
}
export function WeatherCard() {
  const q = useSources(),
    choices = useChoices("weather"),
    mode = choices[0];
  const { prefs } = useStudio();
  const locations = active(q.data).filter((s) => s.config.source === "weather");
  function temperature(text: string) {
    return choices.includes("units:f") || (!choices.includes("units:c") && prefs.temperature === "F")
      ? text.replace(/-?\d+(?:\.\d+)?°C/g, (v) => Math.round(parseFloat(v) * 1.8 + 32) + "°F")
      : text;
  }
  return (
    <Card
      id="weather"
      page="integrations"
      queries={[q]}
      hint={!!locations.length && <OutLink url="https://open-meteo.com/">Weather data by Open-Meteo</OutLink>}
    >
      {locations.length ? (
        locations.map((s) => {
          const [current, ...days] = s.data?.items ?? [];
          return (
            <div key={s.config.id}>
              <small>
                {s.config.label} · {s.error || !s.updated ? statusOf(s) : dateStamp(s.updated)}
              </small>
              {current && (
                <div className="ac-highlight">
                  <b>{temperature(current.detail)}</b>
                  {current.title}
                </div>
              )}
              {mode === "forecast" &&
                days.map((r) => (
                  <Row title={r.due ? dayLabel(r.due) : r.title} meta={r.title} key={r.key}>
                    {temperature(r.detail)}
                  </Row>
                ))}
            </div>
          );
        })
      ) : (
        <Jump page="integrations">Add a location</Jump>
      )}
    </Card>
  );
}
export function BackupCard() {
  const q = useResource("recovery", pointsSchema, true, 0);
  const { workspace } = useStudio();
  const mode = useChoices("backups")[0];
  const limit = useRowLimit("backups", 3);
  const latest = q.data?.points[0];
  const [stamp, confirm] = useState<{ id: string; at: number }>();
  const { busy, run, error } = useAction();
  return (
    <Card id="backups" page="settings" detail="backups" queries={[q]}>
      {latest ? (
        <>
          <small>Local recovery · {q.data!.points.length} saved</small>
          {q.data!.points.slice(0, mode === "history" ? limit : 1).map((p) => (
            <Row title={p.label} meta={dateStamp(p.at)} key={p.id}>
              {fmt(Math.ceil(p.size / 1024))} KB
            </Row>
          ))}
          <button
            className="ac-empty"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                confirm(undefined);
                const point = pointSchema.parse(
                  await workspaceRequest(
                    endpoint("recovery", workspace.id),
                    "POST",
                    { action: "check", id: latest.id },
                    90000,
                  ),
                );
                if (point.id === latest.id) confirm({ id: point.id, at: Date.now() });
              })
            }
          >
            {busy
              ? "Checking…"
              : stamp?.id === latest.id
                ? "Verified · " + dateStamp(stamp.at)
                : "Verify latest backup"}
          </button>
          {error && (
            <small role="alert" className="ac-warning">
              {error}
            </small>
          )}
        </>
      ) : (
        <Jump page="settings" detail="backups">
          Create a recovery point
        </Jump>
      )}
      {!!q.data?.damaged && (
        <small className="ac-warning">Unreadable records in backup storage · {q.data.damaged}</small>
      )}
    </Card>
  );
}
