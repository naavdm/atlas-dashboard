import { useState } from "react";
import { Bot, Coins } from "lucide-react";
import { counted } from "@shared/wording";
import type { Connection } from "@shared/connections";
import { currentReading } from "@shared/connection-health";
import { compact, useMoney } from "./analytics";
import { SourceNote } from "./connections";
import { dateStamp, go, useStudio } from "./state";
import { Panel } from "./ui";

export function CompanyDirectory({ source: s }: { source: Connection }) {
  const { now, prefs } = useStudio();
  const current = currentReading(s, now, prefs.refresh);
  const [text, search] = useState("");
  const [filter, pick] = useState("");
  const [limit, more] = useState(40);
  const company = s.data?.company;
  const members = company?.members ?? [];
  const byId = new Map(members.map((m) => [m.id, m.name]));
  const states = [...new Set(members.map((m) => m.state))].sort();
  const matches = members.filter(
    (m) =>
      (!filter || filter === m.state) &&
      [m.name, m.role, byId.get(m.parent)].join(" ").toLowerCase().includes(text.toLowerCase().trim()),
  );
  return (
    <Panel
      title={s.config.label + " · Directory"}
      icon={Bot}
      tools={
        <button className="st-link" onClick={() => go("integrations")}>
          Connections
        </button>
      }
    >
      <SourceNote source={s} />
      {s.data && <p>{!current && "Last recorded · "}{s.data.summary}</p>}
      {!!members.length && (
        <>
          <div className="st-fields">
            <label>
              Find a team member
              <input
                type="search"
                value={text}
                onChange={(e) => {
                  search(e.target.value);
                  more(40);
                }}
              />
            </label>
            <label>
              Reported status
              <select
                value={filter}
                onChange={(e) => {
                  pick(e.target.value);
                  more(40);
                }}
              >
                <option value="">All statuses</option>
                {states.map((k) => (
                  <option key={k} value={k}>
                    {k.replaceAll("_", " ")}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {!matches.length && <p>No matching agents.</p>}
          <div>
            {matches.slice(0, limit).map((m) => (
              <div key={m.id} className="st-row">
                <div className="grow" style={{ paddingInlineStart: Math.min(5, m.level) * 10 }}>
                  <strong>{m.name}</strong>
                  <small>
                    {[m.role, m.parent ? "Reports to " + byId.get(m.parent) : ""].filter(Boolean).join(" · ")}
                  </small>
                </div>
                <span className={!current ? "" : m.state === "error" ? "st-warn" : m.state === "running" ? "st-good" : ""}>
                  {!current && "Last known · "}{m.state.replaceAll("_", " ")}
                </span>
              </div>
            ))}
          </div>
          {matches.length > limit && (
            <button className="st-link" onClick={() => more(limit + 40)}>
              More team members
            </button>
          )}
        </>
      )}
      {company?.costs && (
        <button className="st-btn" onClick={() => go("usage")}>
          View company costs
        </button>
      )}
    </Panel>
  );
}

export function CompanyLedger({ source: s }: { source: Connection }) {
  const money = useMoney();
  const [term, filter] = useState("");
  const [limit, more] = useState(20);
  const costs = s.data?.company?.costs;
  const entries = (costs?.rows ?? [])
    .filter((r) =>
      [r.model, r.name, r.provider, r.biller].join(" ").toLowerCase().includes(term.toLowerCase()),
    )
    .sort((a, b) => b.cents - a.cents);
  return (
    <Panel
      title={s.config.label + " · Company costs"}
      icon={Coins}
      tools={
        <button className="st-link" onClick={() => go("agents")}>
          Directory
        </button>
      }
    >
      <SourceNote source={s} />
      {costs && (
        <>
          <small>
            {dateStamp(costs.from)} – {dateStamp(costs.to)} · A separate Paperclip total. Excluded from local
            budgets, charts and session exports.
          </small>
          <input
            type="search"
            aria-label="Filter company costs"
            placeholder="Agent, provider, model or biller…"
            value={term}
            onChange={(e) => {
              filter(e.target.value);
              more(20);
            }}
          />
          <strong>
            {money(entries.reduce((n, r) => n + r.cents, 0) / 100)} ·{" "}
            {counted(entries.length, "matching group")}
          </strong>
          <div>
            {entries.slice(0, limit).map((r, i) => (
              <div className="st-row" key={r.id + i}>
                <div className="grow">
                  <strong>
                    {r.name || "Unnamed agent"} · {r.model || "Unspecified model"}
                  </strong>
                  <small>{[r.provider, r.biller, r.kind].filter(Boolean).join(" · ")}</small>
                  <small>
                    {compact(r.input)} input · {compact(r.cached)} cached · {compact(r.output)} output
                  </small>
                </div>
                <span>{money(r.cents / 100)}</span>
              </div>
            ))}
          </div>
          {entries.length > limit && (
            <button className="st-link" onClick={() => more(limit + 20)}>
              More company costs
            </button>
          )}
        </>
      )}
    </Panel>
  );
}
