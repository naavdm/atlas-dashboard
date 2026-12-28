import { inMyDay, todaySlot, visibleBlock } from "../lib/task-list";
import { calendarClock } from "../lib/zoned";
import { jobSources } from "@shared/connections";
import { useMemo, useState } from "react";
import { ArrowUpRight, Sunrise } from "lucide-react";
import { counted } from "@shared/wording";
import { summarize as projectSummary } from "@shared/portfolio";
import { useQuotaReading, useReportedClock, period, quotaPercent } from "../components/home/AiQuota";
import { compact, useUsage } from "./analytics";
import { agendaFor,agendaTime } from "./agenda";
import { actionable, getJobs, observedRuns } from "./operations";
import { active } from "./connections";
import { goalMetrics } from "./metrics";
import { Modal, Load, Fold } from "./ui";
import { dayLabel, dateStamp, useStudio, useCalendars, useDeadlines, useTodoData, shift, go } from "./state";

const topics = {
  agenda: "Schedule",
  priorities: "Priority tasks",
  targets: "Projects and targets",
  agents: "Agents and automations",
  quota: "AI quota",
};
const priority = { urgent: 3, high: 2, normal: 1, low: 0 };
type Jump = { title: string; note: string; page: string; detail?: string; warning?: boolean };

function BriefGroup({
  title,
  entries,
  select,
}: {
  title: string;
  entries: Jump[];
  select: (row: Jump) => void;
}) {
  const [limit, more] = useState(5);
  if (!entries.length) return null;
  return (
    <section className="st-brief-section">
      <h3>
        {title} <small> · {entries.length}</small>
      </h3>
      {entries.slice(0, limit).map((row, i) => (
        <button type="button" className="st-row" key={i} onClick={() => select(row)}>
          <div className="grow">
            <strong className={row.warning ? "st-warn" : ""}>{row.title}</strong>
            <br />
            <small>{row.note}</small>
          </div>
          <ArrowUpRight size={14} />
        </button>
      ))}
      {entries.length > limit && (
        <button className="st-link" onClick={() => more(limit + 15)}>
          Show {Math.min(entries.length - limit, 15)} more
        </button>
      )}
    </section>
  );
}

export function BriefingButton({ compact = false }: { compact?: boolean }) {
  const [open, show] = useState(false);
  return (
    <>
      <button
        className={compact ? "ac-gear" : "st-btn"}
        title="Daily briefing"
        aria-label="Daily briefing"
        onClick={() => show(true)}
      >
        <Sunrise size={16} />
        {!compact && "Daily briefing"}
      </button>
      {open && <Briefing close={() => show(false)} />}
    </>
  );
}

export function Briefing({ close }: { close: () => void }) {
  const { workspace, prefs, today, now, configure } = useStudio();
  const chosen = prefs.briefingTopics;
  const { planner, data, sources } = useUsage(chosen.includes("agents")),
    tasks = useTodoData(),
    dates = useDeadlines(),
    cal = useCalendars();
  const quota = chosen.includes("quota");
  const codex = useQuotaReading(workspace.id, "codex", quota && workspace.quotaSources.codex);
  const claude = useQuotaReading(workspace.id, "claude", quota && workspace.quotaSources.claude);
  const { clock: quotaNow } = useReportedClock(now, quota && codex.data, quota && claude.data);
  const week = shift(today, 6);
  const next = agendaFor(
    today,
    prefs.agenda.filter((k) => k !== "tasks" && k !== "projects" && k !== "deadlines" && k !== "goals"),
    cal.data ?? [],
    tasks.data,
    dates.data?.items,
    planner.data,
    now,
    sources.data,
  );
  const entries: Record<keyof typeof topics, Jump[]> = {
    agenda: [],
    priorities: [],
    targets: [],
    agents: [],
    quota: [],
  };
  const clock = calendarClock.minute(now);
  for (const item of next) {
    if (item.time && item.time < clock && !item.end) continue;
    entries.agenda.push({
      title: item.title,
      note: [agendaTime(item), item.label, item.location].filter(Boolean).join(" · "),
      page: item.kind === "routines" ? "routines" : "calendar",
      detail: item.kind === "routines" ? item.id : today,
    });
  }
  if (cal.data?.some((c) => c.visible && c.failed))
    entries.agenda.unshift({
      title: "Calendar refresh delayed",
      note: "Last known events included",
      page: "calendar",
      warning: true,
    });
  if (tasks.data) {
    const open = tasks.data.items.filter((t) => !t.completedAt);
    const pending = new Set(open.map((t) => t.id));
    const top = open
      .filter(
        (t) =>
          inMyDay(t, today) || (t.dueDate && t.dueDate < today) || (t.meta && priority[t.meta.priority] >= 2),
      )
      .sort(
        (a, b) =>
          priority[b.meta?.priority ?? "normal"] - priority[a.meta?.priority ?? "normal"] ||
          todaySlot(a, today).localeCompare(todaySlot(b, today)) ||
          (a.dueDate ?? "z").localeCompare(b.dueDate ?? "z") ||
          (a.meta?.time ?? "z").localeCompare(b.meta?.time ?? "z"),
      );
    for (const t of top) {
      const late =
        !!t.dueDate && (t.dueDate < today || (t.dueDate === today && !!t.meta?.time && t.meta.time < clock));
      const waiting = t.meta?.stage === "waiting" || t.meta?.depends.some((id) => pending.has(id));
      const due = t.dueDate
        ? (late ? "Late · " : t.dueDate === today ? "Today · " : "Due · ") +
          dayLabel(t.dueDate) +
          (t.meta?.time ? " " + t.meta.time : "")
        : "";
      const next = visibleBlock(t, today, clock);
      const block = next?.day === today ? next : null;
      const rank = t.meta?.priority;
      entries.priorities.push({
        title: t.title,
        note: [
          waiting ? "Waiting" : "",
          rank === "urgent" ? "Urgent" : rank === "high" ? "High" : "",
          t.project,
          block ? block.from + "–" + block.until : "",
          due || (!block && t.meta?.planned === today ? "My Day" : ""),
        ]
          .filter(Boolean)
          .join(" · "),
        warning: late,
        page: "tasks",
        detail: t.id,
      });
    }
    const projects = tasks.data.projects ?? [];
    for (const { p, pending, finished } of projectSummary(projects, tasks.data).values()) {
      if (p.archived) continue;
      const released = p.tracking?.status === "released";
      const blocked = !released && (p.tracking?.status === "blocked" || !!p.tracking?.blockers);
      const due = p.target && p.target <= week && !finished ? p.target : null;
      const dueSteps = released ? [] : p.milestones.filter((m) => m.date && m.date <= week && !m.done);
      const note = [
        pending ? counted(pending, "report") + " to review" : "",
        blocked ? "Blockers recorded" : "",
        due ? (due < today ? "Late · " : "Due · ") + dayLabel(due) : "",
        dueSteps.length ? counted(dueSteps.length, "milestone") + " due or late" : "",
      ].filter(Boolean);
      if (note.length)
        entries.targets.push({
          title: p.name,
          note: note.join(" · "),
          page: "projects",
          detail: p.name,
          warning: !!blocked || (!!due && due < today),
        });
    }
    if (planner.data)
      for (const { data: g } of planner.data.goals) {
        if (g.archived || !g.due || g.due > week || goalMetrics(g, planner.data, tasks.data, today).reached)
          continue;
        entries.targets.push({
          title: g.title,
          note: "Goal · " + dayLabel(g.due),
          page: "goals",
          detail: g.id,
          warning: g.due < today,
        });
      }
  }
  for (const d of dates.data?.items ?? [])
    if (d.dueDate <= week)
      entries.targets.push({
        title: d.title,
        note: "Deadline · " + dayLabel(d.dueDate),
        page: "calendar",
        detail: d.dueDate,
        warning: d.dueDate < today,
      });
  const since = now - 12 * 3600_000;
  const recent = (at: string) => Date.parse(at) >= since && Date.parse(at) <= now;
  const runs = observedRuns(sources.data).filter((r) => recent(r.at));
  const jobs = getJobs(planner.data, sources.data, now, prefs.refresh);
  const manual = jobs.flatMap((j) => j.record?.history.filter((r) => recent(r.at)) ?? []);
  const recentJobs = [...manual, ...runs];
  const failed = recentJobs.filter((j) => j.result === "failed");
  if (recentJobs.length)
    entries.agents.push({
      title: counted(recentJobs.length, "recorded run") + " in the last 12 hours",
      note: counted(failed.length, "failure") + " in retained results",
      page: "automations",
      warning: failed.length > 0,
    });
  for (const j of jobs)
    if (actionable(j) && j.status === "failed")
      entries.agents.push({
        title: j.name,
        note: "Last run failed · " + j.source + (j.last ? " · " + dateStamp(j.last) : ""),
        page: "automations",
        warning: true,
      });
  const agents = useMemo(() => {
    const totals = new Map<string, { tokens: number, measured: number, partial: boolean }>();
    const first = new Date(since).toISOString(), last = new Date(now).toISOString();
    // Readings are normalized to UTC and returned newest first.
    for (const r of data) {
      if (r.at < first) break;
      if (!r.agent || r.at > last) continue;
      const stats = totals.get(r.agent) ?? {tokens:0, measured:0, partial:false};
      if (r.tokenState !== "missing") {
        stats.tokens += r.total;
        stats.measured++;
      }
      stats.partial ||= !!r.tokenState;
      totals.set(r.agent,stats);
    }
    return [...totals].sort((a,b) => b[1].tokens - a[1].tokens);
  },[data, since, now]);
  for (const [name, n] of agents)
    entries.agents.push({
      title: name,
      note: n.measured
        ? (n.partial ? "≥ " : "") + compact(n.tokens) + " tokens on records active in the last 12 h · session totals"
        : "Token counts unavailable on records active in the last 12 h",
      page: "usage",
      detail: "agent:" + name,
    });
  for (const s of active(sources.data))
    if ((s.error || s.auth === "needed") && jobSources.includes(s.config.source))
      entries.agents.unshift({
        title: s.config.label,
        note: "Check connection · retained readings may be old",
        page: "integrations",
        warning: true,
      });
  for (const [key, name, q] of [
    ["codex", "Codex", codex],
    ["claude", "Claude Code", claude],
  ] as const) {
    if (!quota || !workspace.quotaSources[key] || q.isPending) continue;
    const value = q.data;
    const windows = value?.status === "ready" ? value.windows.filter((w) => w.reset > quotaNow) : [];
    if (!windows.length) entries.quota.push({ title: name, note: "No current quota reading", page: "usage" });
    for (const w of windows) {
      const stale = q.isError || !value || value.status !== "ready" || quotaNow - value.at > 600_000;
      entries.quota.push({
        title: name + " · " + period(w.minutes),
        note:
          (stale ? "Last known · " : "") +
          quotaPercent(100 - w.used) +
          " left · resets " +
          dateStamp(w.reset),
        page: "usage",
        warning: !stale && 100 - w.used <= prefs.quotaThreshold,
      });
    }
  }
  const queries = [planner, tasks, sources, dates, cal];
  const select = (row: Jump) => {
    close();
    go(row.page, row.detail);
  };
  return (
    <Modal title="Daily briefing" close={close} wide>
      <div className="st-stack">
        <div className="st-between">
          <strong>{dayLabel(today, true)}</strong>
          <button
            className="st-link"
            onClick={() => select({ page: "calendar", detail: today, title: "", note: "" })}
          >
            Open calendar <ArrowUpRight size={14} />
          </button>
        </div>
        <Fold title="Briefing topics">
          <div className="st-fields">
            {(Object.keys(topics) as (keyof typeof topics)[]).map((k) => (
              <label className="st-check" key={k}>
                <input
                  type="checkbox"
                  checked={chosen.includes(k)}
                  disabled={chosen.includes(k) && chosen.length === 1}
                  onChange={(e) =>
                    configure({
                      briefingTopics: e.target.checked ? [...chosen, k] : chosen.filter((i) => i !== k),
                    })
                  }
                />
                {topics[k]}
              </label>
            ))}
          </div>
          <small>
            Schedule follows the event, routine and connected-task layers in Calendar. Targets include overdue
            work and the next seven days. Only enabled quota sources are checked.
          </small>
        </Fold>
        {queries.map((q, i) => (
          <Load key={i} query={q} />
        ))}
        {quota &&
          ((workspace.quotaSources.codex && codex.isPending) ||
            (workspace.quotaSources.claude && claude.isPending)) && <small>Checking quota…</small>}
        {chosen.map((k) => (
          <BriefGroup key={k} title={topics[k]} entries={entries[k]} select={select} />
        ))}
        {chosen.every((k) => !entries[k].length) && queries.every((q) => q.isSuccess) && (
          <p>No current items for these topics.</p>
        )}
      </div>
    </Modal>
  );
}
