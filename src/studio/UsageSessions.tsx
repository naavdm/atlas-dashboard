import { useMemo, useState } from "react";
import { ChevronRight } from "lucide-react";
import { sessionGroups, type Reading } from "@shared/analytics";
import { counted } from "@shared/wording";
import { compact, useMoney } from "./analytics";
import { dateStamp, fmt } from "./state";
import { Panel } from "./ui";
import { usePressedRow } from "./usePressedRow";

function list(values: Set<string>) {
  return [...values].slice(0, 3).join(", ") + (values.size > 3 ? " +" + (values.size - 3) : "");
}
export function UsageSessions({ rows, choose }: { rows: Reading[]; choose: (key: string) => void }) {
  const anchor = usePressedRow();
  const money = useMoney();
  const [sort, order] = useState("latest");
  const [limit, more] = useState(15);
  const groups = useMemo(
    () =>
      sessionGroups(rows).sort(
        (a, b) =>
          (sort === "total"
            ? b.total - a.total
            : sort === "cost"
              ? (b.expenseCount ? b.expenses : -1) - (a.expenseCount ? a.expenses : -1)
              : sort === "equivalent"
                ? (b.valued ? b.equivalent : -1) - (a.valued ? a.equivalent : -1)
                : sort === "elapsed"
                  ? (b.duration ?? -1) - (a.duration ?? -1)
                  : 0) ||
          b.latest.localeCompare(a.latest) ||
          a.key.localeCompare(b.key),
      ),
    [rows, sort],
  );
  const missing = rows.length - groups.reduce((n, g) => n + g.count, 0);
  return (
    <Panel
      title="Session explorer"
      tools={
        <select
          className="st-auto"
          aria-label="Order sessions by"
          value={sort}
          onChange={(e) => {
            order(e.target.value);
            more(15);
          }}
        >
          <option value="latest">Last activity</option>
          <option value="total">Tokens</option>
          <option value="cost">Recorded spend</option>
          <option value="equivalent">API equivalent</option>
          <option value="elapsed">Reported span</option>
        </select>
      }
    >
      <small>
        Only the filtered records are included. Reported spans may include idle time. Select a session to
        inspect its records.
      </small>
      {missing > 0 && <small>{counted(missing, "record")} without a session ID excluded.</small>}
      {groups.slice(0, limit).map((g) => (
        <button key={g.key} type="button" onPointerDown={anchor} className="st-row st-ledger" onClick={() => choose(g.key)}>
          <span className="grow">
            <strong>
              {g.source} · {g.session}
            </strong>
            <br />
            <small>
              {[list(g.projects), list(g.models), list(g.agents), list(g.jobs)].filter(Boolean).join(" · ") ||
                "No project or model reported"}
            </small>
            <br />
            <small>
              {g.earliest !== g.latest ? dateStamp(g.earliest) + " – " : ""}
              {dateStamp(g.latest)}
              {g.duration !== undefined
                ? " · " + (g.duration < 60 ? g.duration + " s" : fmt(g.duration / 60) + " min") +
                  (g.runs ? " longest run" : " span")
                : ""}
              {" · " + counted(g.count, g.runs ? "run" : "record")}
            </small>
          </span>
          <span title={g.tokenCount ? (g.partialCount ? "At least " : "") + fmt(g.total) + (g.total === 1 ? " token" : " tokens") : undefined}>
            {g.tokenCount ? (g.partialCount ? "≥ " : "") + compact(g.total) + (g.total === 1 ? " token" : " tokens") : "No token count"}
          </span>
          <strong>
            {g.expenseCount ? (
              money(g.expenses)
            ) : g.estimateCount ? (
              <>
                {money(g.estimate)} <small>Est.</small>
              </>
            ) : (
              "—"
            )}
            {!!g.valued && <small style={{ display: "block" }}>{money(g.equivalent)} equivalent</small>}
            {!!g.expenseCount && !!g.estimateCount && (
              <small style={{ display: "block" }}>{money(g.estimate)} est.</small>
            )}
            {g.known > 0 && g.known < g.count && (
              <small>
                {" "}
                · {g.known}/{g.count} priced
              </small>
            )}
          </strong>
          <ChevronRight size={15} />
        </button>
      ))}
      {groups.length > limit && (
        <button className="st-link" onClick={() => more(limit + 25)}>
          Show more · {counted(groups.length - limit, "session")} left
        </button>
      )}
    </Panel>
  );
}
