import { useMemo, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import { groupBy, sessionGroups, summarize, type Reading } from "@shared/analytics";
import { counted } from "@shared/wording";
import { calendarClock } from "../lib/zoned";
import { dailyTime } from "@shared/time-ledger";
import type { Planner } from "@shared/planner";
import type { Todo } from "@shared/todos";
import { compact, useMoney, useUsage } from "./analytics";
import { logged } from "./TimeSummary";
import { dateStamp, go, shift, useStudio } from "./state";
import { Fold, Meter } from "./ui";
import { UsageDetail, UsageEdit } from "./UsageEdit";

// The section picker, mobile shortcut and detailed ledger must agree on
// which sessions are attributed. Ambiguous matches remain in review.
export function useProjectUsage(project: string) {
  const usage = useUsage();
  const rows = useMemo(
    () => usage.data.filter((r) => r.project === project && !r.projectCandidates),
    [usage.data, project],
  );
  const sums = useMemo(() => summarize(rows), [rows]);
  return { ...usage, rows, sums };
}
export type ProjectUsageData = ReturnType<typeof useProjectUsage>;

export function ProjectUsage({
  rows,
  sums,
  project,
  budget,
  planner,
}: {
  rows: Reading[];
  sums: ProjectUsageData["sums"];
  project: string;
  budget?: number;
  planner?: Planner;
}) {
  const money = useMoney();
  const sessions = sessionGroups(rows);
  const references = new Map<string, Reading>();
  for (const row of rows)
    if (row.sessionKey && !references.has(row.sessionKey)) references.set(row.sessionKey, row);
  const [picked, select] = useState<Reading>();
  const [limit, more] = useState(5);
  const manual = picked?.source === "local" && planner?.usage.find((r) => r.data.id === picked.id)?.data;
  const models = groupBy(
    rows.filter((r) => !!r.model && r.tokenState !== "missing"),
    "model",
    "total",
  );
  const agents = groupBy(
    rows.filter((r) => !!r.agent && r.tokenState !== "missing"),
    "agent",
    "total",
  );
  return (
    <>
      <div className="st-source-note">
        <div className="st-between">
          <button className="st-link" onClick={() => go("usage", "project:" + project)}>
            AI usage <ArrowUpRight size={14} />
          </button>
          <strong>
            {sums.tokenCount
              ? (sums.partialCount ? "≥ " : "") + compact(sums.tokens) + " tokens"
              : rows.length ? "Tokens unavailable" : "—"}
          </strong>
        </div>
        {rows.length ? (
          <>
            <small>
              {counted(sums.sessions, "session")} · {counted(rows.length, "record")} · all time
            </small>
            {sums.partialCount > 0 && (
              <small>{counted(sums.partialCount, "record")} with incomplete counters</small>
            )}
            {(sums.expenseCount > 0 || budget !== undefined) && (
              <>
                <div className="st-between">
                  <span>Recorded spend</span>
                  <strong className={budget !== undefined && sums.expenses > budget ? "st-late" : ""}>
                    {sums.expenseCount ? money(sums.expenses) : "—"}
                    {budget !== undefined ? " / " + money(budget) : ""}
                  </strong>
                </div>
                {!!budget && !!sums.expenseCount && (
                  <Meter label="Project AI budget used" value={(100 * sums.expenses) / budget} />
                )}
                <small>
                  {[
                    sums.billedCount > 0 && money(sums.billed) + " charges",
                    sums.subscriptionCount > 0 && money(sums.subscription) + " subscriptions",
                  ]
                    .filter(Boolean)
                    .join(" · ") || "No recorded charges or subscription fees."}
                </small>
              </>
            )}
            {sums.estimateCount > 0 && (
              <div className="st-between">
                <small>Estimated cost · {counted(sums.estimateCount, "record")}</small>
                <strong>{money(sums.estimate)}</strong>
              </div>
            )}
            {sums.valued > 0 && (
              <div className="st-between">
                <small>API equivalent · {counted(sums.valued, "record")}</small>
                <strong>{money(sums.equivalent)}</strong>
              </div>
            )}
            {sums.estimateCount > 0 && sums.valued > 0 && (
              <small>These estimates can overlap. Neither counts toward spend.</small>
            )}
            {sums.known < rows.length && (
              <small>{counted(rows.length - sums.known, "record")} without a price</small>
            )}
          </>
        ) : (
          <small>
            Assign a session or log usage in AI Usage.{budget !== undefined ? " Budget · " + money(budget) : ""}
          </small>
        )}
      </div>
      {rows.length > 0 && (
        <Fold title="Models, agents and sessions">
          {!!models.length && (
            <div>
              <small>Models by tokens</small>
              {models.slice(0, 5).map((m) => (
                <div key={m.key} className="st-row">
                  <span className="grow">{m.label}</span>
                  <strong>{m.partial ? "≥ " : ""}{compact(m.value)}</strong>
                </div>
              ))}
            </div>
          )}
          {!!agents.length && (
            <div>
              <small>Agents by tokens</small>
              {agents.slice(0, 5).map((a) => (
                <div key={a.key} className="st-row">
                  <span className="grow">{a.label}</span>
                  <strong>{a.partial ? "≥ " : ""}{compact(a.value)}</strong>
                </div>
              ))}
            </div>
          )}
          {sums.backgroundRows > 0 && (
            <small>{sums.backgroundPartial ? "≥ " : ""}{compact(sums.background)} automation tokens</small>
          )}
          {!!sessions.length && (
            <div>
              <small>Latest sessions · select to inspect the most recent record</small>
              {sessions.slice(0, limit).map((s) => {
                const row = references.get(s.key)!;
                return (
                  <button className="st-row" key={s.key} onClick={() => select(row)}>
                    <span className="st-source-note grow">
                      <strong>
                        {s.source} · {s.tokenCount
                          ? (s.partialCount ? "≥ " : "") + compact(s.total) + " tokens"
                          : "Tokens unavailable"}
                      </strong>
                      <small>
                        {dateStamp(s.latest)}
                        {s.duration !== undefined
                          ? " · " + logged(s.duration / 60) + ("runs" in s && s.runs ? " longest run" : " span")
                          : ""}
                      </small>
                      <small>{row.attribution}</small>
                    </span>
                    <ArrowUpRight size={14} />
                  </button>
                );
              })}
              {sessions.length > limit && (
                <button className="st-link" onClick={() => more((n) => n + 20)}>
                  Show more · {sessions.length - limit} left
                </button>
              )}
              <small>
                Session spans may include idle time and background work. They never add to human work hours.
              </small>
            </div>
          )}
          {picked &&
            (manual ? (
              <UsageEdit row={manual} close={() => select(undefined)} />
            ) : (
              <UsageDetail row={picked} close={() => select(undefined)} />
            ))}
        </Fold>
      )}
    </>
  );
}

export function RecentWork({
  project,
  tasks,
  rows,
  planner,
}: {
  project: string;
  tasks: Todo[];
  rows: Reading[];
  planner: Planner;
}) {
  const { today } = useStudio();
  const start = shift(today, -6),
    previous = shift(today, -13);
  const periods = [
    { tasks: 0, mins: 0, tokens: 0, measured: 0, partial: 0 },
    { tasks: 0, mins: 0, tokens: 0, measured: 0, partial: 0 },
  ];
  function add(day: string, key: keyof (typeof periods)[number], n: number) {
    if (day >= previous && day <= today) periods[day >= start ? 0 : 1][key] += n;
  }
  for (const task of tasks) if (task.completedAt) add(calendarClock.day(task.completedAt), "tasks", 1);
  for (const row of rows)
    if (row.tokenState !== "missing") {
      add(row.day, "tokens", row.total);
      add(row.day, "measured", 1);
      if (row.tokenState === "partial") add(row.day, "partial", 1);
    }
  for (const t of dailyTime(planner.time, calendarClock))
    if (t.project === project) add(calendarClock.day(t.at), "mins", t.creditedMs / 60000);
  if (!periods.some((p) => p.tasks || p.mins || p.measured)) return null;
  return (
    <div className="st-source-note">
      <small>Recorded work</small>
      {periods.map((p, i) => (
        <div className="st-between" key={i}>
          <small>{i ? "Prior 7 days" : "Last 7 days"}</small>
          <span>
            {counted(p.tasks, "task")} done · {logged(p.mins)}
            {p.measured ? " · " + (p.partial ? "≥ " : "") + compact(p.tokens) + " tokens" : ""}
          </span>
        </div>
      ))}
    </div>
  );
}
