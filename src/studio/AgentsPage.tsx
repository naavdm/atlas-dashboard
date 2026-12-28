import { originNames, usageOrigin } from "@shared/usage-origin";
import { useDraftProject,usePlannerDraft} from "./DraftGuard";
import { CompanyDirectory } from "./Company";
import { agentSources } from "@shared/connections";
import { currentAgent } from "@shared/connection-health";
import { counted } from "@shared/wording";
import { useMemo, useState } from "react";
import { Bot, CircleCheckBig, Cpu, Plus, PlugZap, Server } from "lucide-react";
import { summarize } from "@shared/analytics";
import { agentDirectory } from "./operations";
import { AgentDetails } from "./AgentDetails";
import type { Item } from "@shared/planner";
import { compact, useMoney, useUsage } from "./analytics";
import { active, SourceNote } from "./connections";
import {
  SaveForm,
  Title,
  Modal,
  Segments,
  ColorPicker,
  ProjectField,
  FormActions,
  Panel,
  Load,
  Stat,
  Empty,
  OutLink,
  palette,
} from "./ui";
import { InboxReports } from "./Imports";
import { useTasks, usePlanner, dateStamp, go, useStudio } from "./state";

function EditAgent({ record, close }: { record?: Item<"agents">; close: () => void }) {
  const { data, busy, save, error, setError } = usePlanner(),
    tasks = useTasks();
  const {revision,conflict}=usePlannerDraft(data,"agents",record,close,()=>setError(""));
  const selectedProject=useDraftProject(record?.project??"",tasks.query.data);
  const [v, set] = useState<Item<"agents">>(
    () =>
      record ?? {
        id: crypto.randomUUID(),
        title: "",
        color: "ocean",
        role: "",
        provider: "",
        model: "",
        project: "",
        description: "",
        active: true,
      },
  );
  const fields = { title: "Agent name", role: "Role", provider: "Provider", model: "Model" };
  return (
    <Modal title={record ? "Edit agent" : "Track an agent"} close={close} busy={busy}>
      <SaveForm busy={busy}
        className="st-stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (conflict||busy||selectedProject.blocked)return;
          if (data.agents.some((a) => a.data.id !== v.id && a.data.title === v.title.trim()))
            return setError("Choose a unique agent name.");
          if (await save({ action: "agents", data:{...v,project:selectedProject.name},projectId:selectedProject.id }, revision)) close();
        }}
      >
        <p>
          Use the exact agent name in your usage records and project reports to bring them together. This
          creates a local profile.
        </p>
        <div className="st-fields">
          {(Object.keys(fields) as (keyof typeof fields)[]).map((k) => (
            <label key={k}>
              {fields[k]}
              <input
                maxLength={96}
                required={k === "title"}
                value={v[k]}
                onChange={(e) => set({ ...v, [k]: e.target.value })}
              />
            </label>
          ))}
        </div>
        <ProjectField data={tasks.data} value={selectedProject.name} change={selectedProject.select} />
        <label>
          Notes
          <textarea
            maxLength={2500}
            value={v.description}
            onChange={(e) => set({ ...v, description: e.target.value })}
          />
        </label>
        <ColorPicker value={v.color} change={(color) => set({ ...v, color })} />
        <label className="st-check">
          <input
            type="checkbox"
            checked={v.active}
            onChange={(e) => set({ ...v, active: e.target.checked })}
          />
          In use
        </label>
        {selectedProject.notice}
        {conflict??(
        <FormActions disabled={selectedProject.blocked}
          busy={busy}
          error={error}
          message="Remove this profile? Reports and usage stay."
          remove={
            record
              ? async () => {
                  if (await save({ action: "remove", collection: "agents", id: v.id }, revision)) close();
                }
              : undefined
          }
          save="Save profile"
        />
        )}
      </SaveForm>
    </Modal>
  );
}
export function AgentsPage({ detail }: { detail: string }) {
  const money = useMoney();
  const { data: rows, sources, planner } = useUsage(),
    tasks = useTasks();
  const [chosen, setDraft] = useState<Item<"agents"> | "new">();
  const draft = chosen ?? planner.data?.agents.find((r) => r.data.id === detail)?.data;
  const [term, search] = useState("");
  const [limit, more] = useState(24);
  const companies = active(sources.data).filter((s) => s.config.source === "paperclip");
  const names = originNames(sources.data?.sources);
  const feeds = sources.data?.sources.filter((s) => agentSources.includes(s.config.source)) ?? [];
  const reports = tasks.data.reports;
  const { now, prefs } = useStudio();
  const directory = useMemo(() => agentDirectory(planner.data, sources.data, rows, reports ?? [], now, prefs.refresh),
    [planner.data, sources.data, rows, reports, now, prefs.refresh]);
  const [inspect, view] = useState("");
  const focus = inspect || (detail.startsWith("view:") ? detail.slice(5) : "");
  const selected = directory.find((a) => a.name === focus);
  const [kind, filter] = useState<"all"|"usage"|"jobs"|"manual"|"issues">("all");
  const [sort, order] = useState("recent");
  const matches = useMemo(() => {
    const q = term.trim().toLowerCase();
    return directory.filter((a) =>
      (kind === "all" || (kind === "usage" && a.records.length) || (kind === "jobs" && a.jobs.length) ||
        (kind === "manual" && a.profile) || (kind === "issues" && a.reasons)) &&
      (!q || [a.name, a.profile?.role, ...a.projects].some((v) => v?.toLowerCase().includes(q)) ||
        a.jobs.some((j) => j.name.toLowerCase().includes(q)) ||
        a.records.some((r) => r.model.toLowerCase().includes(q) || r.provider.toLowerCase().includes(q))))
      .sort((a,b) => (sort === "recent" ? b.last - a.last : sort === "tokens" ? (b.tokenCount ? b.tokens : -1) - (a.tokenCount ? a.tokens : -1) : 0) || a.name.localeCompare(b.name));
  },[term,kind,directory,sort]);
  const models = active(sources.data).flatMap((s) => s.data?.items.filter((t) => t.kind === "model") ?? []);
  return (
    <>
      <Title help
        icon={Bot}
        title="Agents"
        tools={
          <>
            <button className="st-btn" onClick={() => go("integrations")}>
              <PlugZap size={16} />
              Integrations
            </button>
            <button className="st-btn primary" disabled={!planner.data} onClick={() => setDraft("new")}>
              <Plus size={16} />
              Track agent
            </button>
          </>
        }
      >
        Local profiles, recorded activity and agent reports. Atlas never starts an agent.
      </Title>
      <Load query={planner} />
      <Load query={sources} />
      <Load query={tasks.query} />
      <div className="st-metrics st-trio">
        <Stat
          icon={Bot}
          name="Tracked names"
          value={directory.length}
          detail={counted(planner.data?.agents.length ?? 0, "manual profile")}
        />
        <Stat
          icon={Cpu}
          name="Reported models"
          value={new Set(rows.map((r) => r.model).filter(Boolean)).size || "—"}
          detail="Usage records"
        />
        <Stat
          icon={CircleCheckBig}
          name="Project reports"
          value={reports?.length ?? 0}
          detail={(reports ?? []).filter((r) => r.state === "pending").length + " awaiting review"}
        />
      </div>
      {!!feeds.length && (
        <div className="st-tiles">
          {feeds.map((s) => {
            const g = s.data?.agent;
            return (
              <Panel
                key={s.config.id}
                title={(names.get(usageOrigin(s.config.id)) || s.config.label) + (s.config.source === "hermes" ? " · Hermes gateway" : s.config.source === "openclaw" ? " · Schedules" : " · Agent feed")}
                icon={Server}
                className="st-agent-source"
                tools={<button className="st-link" onClick={() => go("integrations","manage:" + s.config.id)}>Manage source</button>}
              >
                {g && (
                  <div>
                    <strong>Last recorded state · {g.status}</strong>
                    <p>
                      {!currentAgent(s, now, prefs.refresh)
                        ? "Current activity unknown"
                        : g.active === null ? "Active count unknown" : counted(g.active,"active agent")}
                      {g.at ? " · " + dateStamp(g.at) : " · Time unknown"}
                    </p>
                  </div>
                )}
                {!g && s.data && <p>{s.data.summary}</p>}
                <SourceNote source={s} />
                {s.config.enabled && <div className="st-tools st-agent-links">
                  <button className="st-link" onClick={() => go("automations","source:" + s.config.id)}>Schedules</button>
                  {!!s.data?.usage.length && <button className="st-link" onClick={() => go("usage",usageOrigin(s.config.id))}>Source usage</button>}
                </div>}
              </Panel>
            );
          })}
        </div>
      )}
      {companies.map((s) => (
        <CompanyDirectory key={s.config.id} source={s} />
      ))}
      <InboxReports />
      {directory.length > 0 ? (
        <>
          <Segments label="Agent view" value={kind} select={filter} values={{all:"All agents",usage:"Usage recorded",jobs:"With schedules", manual:"Profiles", issues:"Needs attention"}} />
          <div className="st-tools st-run-controls">
          <input className="grow"
            type="search"
            aria-label="Filter agents"
            placeholder="Find an agent, project, schedule or model…"
            value={term}
            onChange={(e) => search(e.target.value)}
          />
          <select className="st-auto" aria-label="Sort agents" value={sort} onChange={(e) => order(e.target.value)}>
            <option value="recent">Recent activity</option><option value="tokens">Most tokens</option><option value="name">Name</option>
          </select>
          </div>
          {!matches.length && <div className="st-between">
            <p>No agents match.</p>
            <button className="st-link" onClick={() => {search("");filter("all");}}>Clear filters</button>
          </div>}
          <div className="st-tiles">
            {matches.slice(0, limit).map(({name, profile, records: usage, reports: links, jobs, reasons}) => {
              const stats = summarize(usage);
              return (
                <Panel
                  key={name}
                  title={
                    <>
                      <Bot size={16} color={palette[profile?.color ?? "ocean"]} />
                      {name}
                    </>
                  }
                  tools={
                    profile && (
                      <button className="st-link" onClick={() => setDraft(profile)}>
                        Edit profile
                      </button>
                    )
                  }
                >
                  {profile && (
                    <>
                      <p>
                        {[
                          profile.active ? "In use" : "Inactive",
                          profile.role,
                          profile.provider,
                          profile.model,
                          profile.project,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      {profile.description && <small>{profile.description}</small>}
                    </>
                  )}
                  {usage.length > 0 && (
                    <div>
                      <div className="st-row">
                        <span>Activity</span>
                        <strong>{dateStamp(usage[0].at)}</strong>
                      </div>
                      <div className="st-row">
                        <span>Tokens</span>
                        <strong>{stats.tokenCount ? compact(stats.tokens) + (stats.partialCount || stats.tokenCount < usage.length ? " · partial" : "") : "Unreported"}</strong>
                      </div>
                      <div className="st-row">
                        <span>Recorded spend</span>
                        <strong>{stats.expenseCount ? money(stats.expenses) : "—"}</strong>
                      </div>
                      <div className="st-row">
                        <span>Sessions</span>
                        <strong>{stats.sessions || "—"}</strong>
                      </div>
                      <button className="st-link" onClick={() => go("usage", "agent:" + name)}>
                        Inspect usage
                      </button>
                    </div>
                  )}
                  {(links.length > 0 || jobs.length > 0) && (
                    <small>{[links.length ? counted(links.length,"project report") : "",
                      jobs.length ? counted(jobs.length,"automation") : "",
                      reasons > 0 ? reasons + " to check" : ""].filter(Boolean).join(" · ")}</small>
                  )}
                  <button type="button" className="st-btn st-bottom" aria-label={"View agent " + name}
                    onClick={() => view(name)}>View activity</button>
                </Panel>
              );
            })}
          </div>
          {matches.length > limit && (
            <button className="st-link" onClick={() => more(limit + 24)}>
              Show more agents
            </button>
          )}
        </>
      ) : companies.length || feeds.length ? null : (
        <Panel>
          <Empty
            icon={Bot}
            title="Build an agent directory"
            action={
              <button className="st-btn" onClick={() => go("integrations")}>
                Connect a source
              </button>
            }
          >
            Track agents manually, connect a local source or review a project report.
          </Empty>
        </Panel>
      )}
      {!!models.length && (
        <Panel title="Local models" icon={Cpu} tools={<OutLink url="https://ollama.com/">Ollama</OutLink>}>
          <div>
            {models.map((m) => (
              <div key={m.key} className="st-row">
                <strong>{m.title}</strong>
                <span>{m.detail}</span>
              </div>
            ))}
          </div>
        </Panel>
      )}
      {selected && <AgentDetails key={selected.name} agent={selected} close={() => {
        view("");
        if (detail) go("agents");
      }} />}
      {draft && (
        <EditAgent
          record={draft === "new" ? undefined : draft}
          close={() => {
            setDraft(undefined);
            if (detail) go("agents");
          }}
        />
      )}
    </>
  );
}
