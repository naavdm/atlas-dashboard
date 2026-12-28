import { currentAgent, currentReading } from "@shared/connection-health";
import { currentHost, statusRows } from "@shared/status-checks";
import { useMemo, useState } from "react";
import { useUsage } from "./analytics";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useChoices, useRowLimit } from "../components/home/widget-options";
import { Card, Dial, Jump, Row } from "./Card";
import { useActivity, useSystem, bytes, areas } from "./feed";
import { usePlannerData, go, dateStamp, percent, useStudio } from "./state";
import { active, useSources } from "./connections";
import { actionable, getJobs, jobTimestamp, notices, outcomes } from "./operations";
import { useInsights } from "./insights";
import { InsightEvidence } from "./InsightEvidence";

export function StatusCard() {
  const mode = useChoices("status")[0];
  const limit = useRowLimit("status", 8);
  const query = useSystem(),
    sources = useSources();
  const s = query.data;
  const { now, prefs } = useStudio();
  const links = statusRows(active(sources.data), now, prefs.refresh);
  const errors = links.filter(({ health }) => health.needsAction);
  return (
    <Card
      id="status"
      page="activity"
      queries={[query, sources]}
      tools={s && <small>{s.preview ? "Preview" : "Local"}</small>}
    >
      {s && (
        <div className="ac-status">
          {currentHost(s.at, now, prefs.refresh) ? (
            <div className="ac-connect">
              <i />
              Atlas connected
            </div>
          ) : (
            <Row title="Last host check" meta={dateStamp(s.at)}
              click={query.isFetching ? undefined : () => void query.refetch()}>
              {query.isFetching ? "Checking…" : "Refresh"}
            </Row>
          )}
          {mode !== "links" &&
            (s.preview ? (
              <>
                <Row title="Workspace">Test data only</Row>
                <Row title="Host metrics">Private</Row>
              </>
            ) : (
              <>
                <Row title="CPU">{s.cpu === null ? "—" : s.cpu + "%"}</Row>
                <Row title="Memory">
                  {s.memory && s.free !== null ? percent(s.memory - s.free, s.memory) + "% used" : "—"}
                </Row>
                <Row title="Disk" alert={!!s.disk && s.available !== null && s.available / s.disk < 0.1}>
                  {s.available === null ? "—" : bytes(s.available) + " free"}
                </Row>
              </>
            ))}
          {mode !== "host" && (
            <>
              <Row title="Integrations" click={() => go("integrations")} alert={!!errors.length}>
                {errors.length
                  ? errors.length + " to check"
                  : links.length
                    ? links.length + " enabled"
                    : "Connect"}
              </Row>
              {mode === "links" &&
                links.slice(0, limit).map(({ row: l, health }) => (
                  <Row key={l.config.id} title={l.config.label} alert={health.needsAction}
                    click={() => go("integrations","manage:" + l.config.id)}>
                    {health.label}
                  </Row>
                ))}
            </>
          )}
        </div>
      )}
    </Card>
  );
}
export function Stream() {
  const limit = useRowLimit("activity", 10);
  const mode = useChoices("activity")[0],
    { query, planner, sources, lines } = useActivity();
  const rows = lines
    .filter((e) =>
      mode === "work" ? ["tasks", "projects"].includes(e.area) : mode === "failures" ? e.failed : true,
    )
    .slice(0, limit);
  return (
    <Card id="activity" page="activity" queries={[query, planner, sources]}>
      {rows.length ? (
        rows.map((e, i) => (
          <Row
            key={i}
            title={e.action + (e.target ? " · " + e.target : "")}
            click={() => go(e.area, e.ref)}
            alert={e.failed}
            meta={areas[e.area]}
          >
            {dateStamp(e.at)}
          </Row>
        ))
      ) : (
        <small>No matching activity yet.</small>
      )}
    </Card>
  );
}
export function Fact() {
  const choices = useChoices("insight");
  const days = Number(choices[0]);
  const { summary, planner, tasks, sources, facts:list, dismissed,dismiss,restore } = useInsights(days, "home");
  const [selected,set]=useState("");
  const [examining,learn]=useState("");
  const [undone,undo]=useState("");
  const previous=dismissed.find(f=>f.id===undone);
  const row=list.find(f=>f.id===selected)??list[0];
  const offset=list.indexOf(row);
  const open=list.find(f=>f.id===examining);
  const navigate=(step:number)=>{set(list[(offset+step+list.length)%list.length].id);undo("");};
  return (
    <Card
      id="insight"
      page="insights"
      queries={[planner, tasks, sources]}
      tools={
        list.length > 1 && (
          <div className="ac-arrows">
            <button
              aria-label="Previous insight"
              onClick={() => navigate(-1)}
            >
              <ChevronLeft size={14} />
            </button>
            <button aria-label="Next insight" onClick={() => navigate(1)}>
              <ChevronRight size={14} />
            </button>
          </div>
        )
      }
    >
      {open&&summary&&<InsightEvidence key={open.id} fact={open} first={summary.first} last={summary.last}
        close={()=>learn("")} dismiss={()=>{dismiss(open);learn("");undo(open.id);}}/>}
      {row ? (
        <button className="ac-fact" onClick={() => learn(row.id)} aria-live="polite" aria-haspopup="dialog" title="How Atlas calculated this">
          {row.message}
          {choices.includes("detail:show") && <small style={{ display: "block" }}>{row.detail}</small>}
        </button>
      ) : (
        <Jump page="insights">{dismissed.length?"Review dismissed insights":"Track work to see trends"}</Jump>
      )}
      {previous&&<button type="button" className="st-link ix-undo" onClick={()=>{restore(previous);set(previous.id);undo("");}}>Undo dismissal</button>}
    </Card>
  );
}
export function JobsDial() {
  const plan = usePlannerData(),
    sources = useSources();
  const { now, prefs } = useStudio();
  const jobs = getJobs(plan.data, sources.data, now, prefs.refresh);
  const failed = plan.isError || sources.isError;
  const running = jobs.filter((j) => j.enabled).length;
  const known = jobs.every((j) => j.enabled !== null);
  return (
    <button className="home-gauge-button" onClick={() => go("automations")} aria-label="Open Automations">
      <Dial
        widget="automationGauge"
        detail={
          !known
            ? "Activation unknown for some trackers"
            : jobs.length
              ? running + " active of " + jobs.length
              : "Open Automations"
        }
        value={jobs.length ? String(jobs.length) : "—"}
        percent={jobs.length && known ? percent(running, jobs.length) : undefined}
        caption={failed ? "Check" : !known ? "Tracked" : jobs.length ? running + " active" : "Set up"}
      />
    </button>
  );
}
export function Jobs() {
  const plan = usePlannerData(),
    sources = useSources();
  const mode = useChoices("jobs")[0];
  const limit = useRowLimit("jobs", 10);
  const { now, prefs } = useStudio();
  const rows = getJobs(plan.data, sources.data, now, prefs.refresh).filter((j) =>
    mode === "next" ? j.enabled && j.next : mode === "failed" ? actionable(j) && j.status === "failed" : jobTimestamp(j),
  );
  rows.sort((a, b) =>
    mode === "next"
      ? Date.parse(a.next!) - Date.parse(b.next!)
      : (Date.parse(jobTimestamp(b) ?? "") || 0) - (Date.parse(jobTimestamp(a) ?? "") || 0),
  );
  return (
    <Card id="jobs" page="automations" queries={[plan, sources]}>
      {rows.length ? (
        rows.slice(0, limit).map((j) => (
          <Row
            key={j.id}
            title={j.name}
            meta={j.source}
            alert={actionable(j)}
            click={() => go("automations", j.id)}
          >
            {j.unavailable ? "Last known" : mode === "next" ? dateStamp(j.next!) : j.notice ? notices[j.notice] : outcomes[j.status]}
          </Row>
        ))
      ) : (
        <Jump page="automations">No matching runs · Open trackers</Jump>
      )}
    </Card>
  );
}
export function Services() {
  const { now, prefs } = useStudio();
  const query = useSources(),
    mode = useChoices("services")[0];
  const limit = useRowLimit("services", Infinity);
  const list = statusRows(active(query.data), now, prefs.refresh).filter(({ row, health }) =>
    mode === "sites" ? row.config.source === "site" : mode !== "errors" || health.needsAction,
  );
  return (
    <Card id="services" page="integrations" queries={[query]}>
      {list.length ? (
        list.slice(0, limit).map(({ row: s, health }) => {
          const check = s.config.source === "site" && health.current && s.data?.items[0];
          return (
            <Row
              key={s.config.id}
              title={s.config.label}
              meta={s.checked ? dateStamp(s.checked) : null}
              alert={health.needsAction}
              click={() => go("integrations","manage:" + s.config.id)}
            >
              {check ? check.detail : health.label}
            </Row>
          );
        })
      ) : (
        <Jump page="integrations">No matching services · Manage</Jump>
      )}
    </Card>
  );
}
export function Agents() {
  const { now, prefs } = useStudio();
  const mode = useChoices("agents")[0];
  const {planner: plan, sources: query, data} = useUsage(mode !== "manual");
  const limit = useRowLimit("agents", mode === "manual" ? Infinity : 8);
  const available = active(query.data);
  const rows = useMemo(() => {
    // Shared readings are already normalized, deduplicated and newest first.
    const recentlySeen = new Map<string, string>();
    for (const r of data)
      if (r.agent && !recentlySeen.has(r.agent)) recentlySeen.set(r.agent, r.at);
    return [...recentlySeen];
  }, [data]);
  const gateways = available.filter((s) => s.data?.agent);
  const teams = available.filter((s) => s.data?.company);
  return (
    <Card id="agents" page="agents" queries={[query, plan]}>
      {mode === "manual" ? (
        plan.data?.agents.length ? (
          plan.data.agents.slice(0, limit).map(({ data: v }) => (
            <Row key={v.id} title={v.title} meta={v.role} click={() => go("agents","view:" + v.title)}>
              {v.active ? "In use" : "Inactive"}
            </Row>
          ))
        ) : (
          <Jump page="agents">Track an agent</Jump>
        )
      ) : (
        <>
          {teams.map((s) => (
            <Row
              key={s.config.id}
              title={s.config.label}
              alert={!!s.error}
              meta={s.error ? "Refresh delayed" : "Paperclip"}
              click={() => go("agents")}
            >
              {currentReading(s, now, prefs.refresh) ? s.data!.summary : "Activity unknown"}
            </Row>
          ))}
          {gateways.map((s) => (
            <Row
              key={s.config.id}
              title={s.config.label}
              meta={"Last recorded" + (s.data!.agent!.at ? " · " + dateStamp(s.data!.agent!.at) : "")}
            >
              {currentAgent(s, now, prefs.refresh) ? s.data!.agent!.status : "Activity unknown"}
            </Row>
          ))}
          {rows.slice(0, limit).map(([name, at]) => (
            <Row key={name} title={name} click={() => go("agents", "view:" + name)}>
              {dateStamp(at)}
            </Row>
          ))}
          {!rows.length && !gateways.length && !teams.length && <Jump page="agents">View agents</Jump>}
        </>
      )}
    </Card>
  );
}
