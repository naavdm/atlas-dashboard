import { useState } from "react";
import { counted } from "@shared/wording";
import { dateStamp, go } from "./state";
import { compact } from "./analytics";
import { ProjectLinks, ResourceDetails } from "./RunDetails";
import { SourceNote } from "./connections";
import { Modal } from "./ui";
import { actionable, jobTimestamp, notices, outcomes, type AgentRecord } from "./operations";

export function AgentDetails({ agent, close }: { agent: AgentRecord; close: () => void }) {
  const { profile, name, records, jobs, links, reports, projects } = agent;
  const [limit, more] = useState(8);
  const [history, expand] = useState(8);
  const recent = [
    ...records.slice(0, 40).map((r) => ({
      at: Date.parse(r.at),
      title: [r.provider, r.model, r.project].filter(Boolean).join(" · "),
      sub:
        r.tokenState === "missing"
          ? "No token count"
          : compact(r.total) + " tokens" + (r.tokenState === "partial" ? " · partial" : ""),
      click: () => go("usage", "agent:" + name),
    })),
    ...reports.map((r) => ({
      at: Date.parse(r.observedAt),
      title: "Report · " + r.project,
      sub: (r.approved ?? r.percent) + "% · " + r.state,
      click: () => go("projects", r.project),
    })),
    ...jobs.flatMap((j) => {
      const observed = jobTimestamp(j);
      return observed
        ? [
            {
              at: Date.parse(observed),
              title: j.name,
              sub: (j.unavailable ? "Last known · " : "") + (j.notice ? notices[j.notice] : outcomes[j.status]),
              click: () => go("automations", j.id),
            },
          ]
        : [];
    }),
  ]
    .sort((a, b) => b.at - a.at)
    .slice(0, 40);
  return (
    <Modal title={name} close={close} wide>
      <div className="st-stack">
        {profile && (
          <div>
            <strong>
              {[profile.active ? "In use" : "Inactive", profile.role, profile.provider, profile.model]
                .filter(Boolean)
                .join(" · ")}
            </strong>
            {profile.description && <p>{profile.description}</p>}
          </div>
        )}
        <small>
          Records share this exact agent name. A saved profile or recent session doesn’t establish live
          availability.
        </small>
        {!!links.length && (
          <div className="st-agent-current">
            {links.map((s) => (
              <div key={s.config.id}>
                <button
                  type="button"
                  className="st-link"
                  onClick={() => go("integrations", "manage:" + s.config.id)}
                >
                  {s.config.label} · Manage
                </button>
                {s.data?.agent && (
                  <small className="st-agent-state">
                    Last recorded state · {s.data.agent.status}
                    {s.data.agent.at && " · " + dateStamp(s.data.agent.at)}
                  </small>
                )}
                <SourceNote source={s} />
              </div>
            ))}
          </div>
        )}
        <ProjectLinks projects={projects} rows={records} />
        <ResourceDetails rows={records} detail={"agent:" + name} />
        {links.some((s) => s.data?.countersPartial) && (
          <small>A connected source has incomplete usage coverage. Only reported records contribute to totals.</small>
        )}
        {links.some((s) => s.config.source === "openclaw") && records.some((r) => r.jobId) && (
          <small>OpenClaw groups runs by each schedule’s current agent. Reassigning a job can change how past usage is grouped.</small>
        )}
        {!records.length && (
          <small>
            No usage recorded with this name. Log it by hand under AI Usage or connect a reporting tool.
          </small>
        )}
        {jobs.length > 0 && (
          <div>
            <h3>{counted(jobs.length, "linked automation")}</h3>
            {jobs.slice(0, limit).map((j) => (
              <button className="st-row" key={j.id} onClick={() => go("automations", j.id)}>
                <div className="grow">
                  <strong>{j.name}</strong>
                  <small className="st-agent-state">
                    {[j.source, j.schedule].filter(Boolean).join(" · ")}
                  </small>
                </div>
                <span className={actionable(j) ? "st-warn" : ""}>
                  {j.unavailable
                    ? "Last known"
                    : j.completed
                      ? "Completed"
                      : j.enabled === false
                        ? "Paused"
                        : j.notice
                          ? notices[j.notice]
                          : outcomes[j.status]}
                </span>
              </button>
            ))}
            {jobs.length > limit && (
              <button className="st-link" onClick={() => more(limit + 15)}>
                More automations
              </button>
            )}
          </div>
        )}
        {!!recent.length && (
          <div>
            <h3>Recent activity</h3>
            {recent.slice(0, history).map((row, i) => (
              <button className="st-row" key={i} onClick={row.click}>
                <span className="grow">
                  {row.title}
                  <small className="st-agent-state">{dateStamp(row.at)}</small>
                </span>
                <strong>{row.sub}</strong>
              </button>
            ))}
            {recent.length > history && (
              <button className="st-link" onClick={() => expand(history + 12)}>
                Show older activity
              </button>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
