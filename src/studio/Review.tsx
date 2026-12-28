import { dailyTime } from "@shared/time-ledger";
import { calendarClock } from "../lib/zoned";
import { summarize as projectSummary } from "@shared/portfolio";
import { counted } from "@shared/wording";
import { useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, Download } from "lucide-react";
import { summarize, groupBy } from "@shared/analytics";
import { weekday } from "@shared/recurrence";
import { useUsage, useMoney, download } from "./analytics";
import { useCalendars, useDeadlines, useStudio, useTodoData, shift, dayLabel, fmt } from "./state";
import { dateKey, goalMetrics } from "./metrics";
import { actionable, observedRuns, getJobs } from "./operations";
import { agendaFor } from "./agenda";
import { Load, Modal, Segments } from "./ui";
import { active } from "./connections";
import { groupCaption, missingKey } from "@shared/usage-groups";

type Section = { title: string; items: string[] };
// Escape titles and text from tasks/connected services. No remote links or markup.
export function markdown(heading: string, groups: Section[]) {
  const plain = (s: string) => s.replace(/[\x00-\x1f\x7f]/g, " ").replace(/([\\`*_{}\[\]<>#!|])/g, "\\$1");
  return (
    [
      "# " + plain(heading),
      ...groups.map((g) => "## " + plain(g.title) + "\n\n" + g.items.map((v) => "- " + plain(v)).join("\n")),
    ].join("\n\n") + "\n"
  );
}
export function Review({ close }: { close: () => void }) {
  const money = useMoney();
  const [mode, pick] = useState<"week" | "day">("week");
  const [offset, set] = useState(0);
  const { today, prefs, now } = useStudio();
  const { planner, data, sources } = useUsage(),
    tasks = useTodoData(),
    dates = useDeadlines(),
    cal = useCalendars();
  const first =
    mode === "week"
      ? shift(today, -((weekday(today) + (prefs.firstDay === "sun" ? 1 : 0)) % 7) - 7 * offset)
      : shift(today, -offset);
  const end = mode === "week" ? [today, shift(first, 6)].sort()[0] : first;
  const heading =
    (mode === "week" ? "Weekly review" : "Daily review") +
    " · " +
    dayLabel(first, true) +
    (end !== first ? " – " + dayLabel(end, true) : "");
  const groups = useMemo(() => {
    const plan = planner.data,
      todos = tasks.data;
    const sections: Section[] = [];
    const add = (title: string, items: string[]) => {
      if (items.length) sections.push({ title, items });
    };
    if (!plan || !todos) return sections;
    const within = (d: string) => d >= first && d <= end;
    const done = todos.items.filter((t) => t.completedAt && within(dateKey(t.completedAt)));
    const times = dailyTime(plan.time, calendarClock).filter((t) => within(dateKey(t.at)));
    const checks = plan.checks.filter((t) => t.result === "done" && within(t.day));
    const costs = data.filter((r) => within(r.day));
    const usage = summarize(costs);
    const runs = [...observedRuns(sources.data), ...plan.jobs.flatMap((r) => r.data.history)].filter((r) =>
      within(dateKey(r.at)),
    );
    const known = runs.filter((r) => r.result === "success" || r.result === "failed");
    const failed = known.filter((r) => r.result === "failed").length;
    add("Recorded work", [
      counted(done.length, "task") + " completed",
      fmt(times.reduce((n, t) => n + t.creditedMs, 0) / 60000) + " minutes logged",
      counted(checks.length, "routine check-in"),
      ...(known.length ? [known.length - failed + " of " + known.length + " observed runs succeeded"] : []),
    ]);
    add(
      "Completed tasks",
      done.map((t) => [t.title, t.project].filter(Boolean).join(" · ")),
    );
    const projects = new Map<string, number>();
    for (const t of times) projects.set(t.project, t.creditedMs / 60000 + (projects.get(t.project) ?? 0));
    add(
      "Where time went",
      [...projects.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([p, n]) => groupCaption("project", p || missingKey) + " · " + fmt(n) + " minutes"),
    );
    const changes: string[] = [];
    for (const { data: g } of plan.goals) {
      if (g.source === "milestones" || g.source === "subgoals") continue;
      const stats = goalMetrics(g, plan, todos, end, true);
      if (!stats.available) continue;
      if (!stats.series.some((p) => within(p.day))) continue;
      const earlier = stats.series.filter((p) => p.day < first).at(-1)?.value;
      const delta = stats.value - (earlier ?? 0);
      changes.push(
        g.title +
          " · " +
          fmt(stats.value) +
          " / " +
          fmt(g.target) +
          " " +
          g.unit +
          (earlier === undefined && (g.source === "manual" || g.source === "project")
            ? " · First reading"
            : " · " + (delta > 0 ? "+" : "") + fmt(delta)),
      );
    }
    add("Goal changes", changes);
    if (costs.length)
      add("AI activity", [
        (usage.tokenCount ? (usage.partialCount ? "At least " : "") + fmt(usage.tokens) + " recorded tokens" : "Tokens unavailable") +
          " · " +
          counted(costs.length, "record"),
        ...(usage.partialCount || usage.tokenCount < costs.length
          ? ["Some records lack complete token counters."]
          : []),
        ...(usage.billedCount ? ["Reported charges · " + money(usage.billed)] : []),
        ...(usage.subscriptionCount ? ["Subscription entries · " + money(usage.subscription)] : []),
        ...(usage.estimateCount ? ["Estimates · " + money(usage.estimate)] : []),
        ...(usage.valued
          ? ["Reference value · " + money(usage.equivalent) + " on " + counted(usage.valued, "record")]
          : []),
        ...(!usage.known && !usage.valued ? ["No cost records"] : []),
        ...groupBy(costs, "project", "total")
          .filter((k) => k.reported > 0)
          .slice(0, 8)
          .map((k) => k.label + " · " + (k.partial ? "At least " : "") + fmt(k.value) + " tokens"),
        "Estimates and reference values are separate from charges. Session totals follow the latest activity date.",
      ]);
    if (end === today) {
      const agenda = agendaFor(
        today,
        prefs.agenda,
        cal.data ?? [],
        todos,
        dates.data?.items,
        plan,
        undefined,
        sources.data,
      );
      add(
        "Today’s agenda",
        agenda.map((e) => [e.time, e.title, e.label].filter(Boolean).join(" · ")),
      );
      add(
        "Overdue tasks",
        todos.items
          .filter((t) => t.dueDate && t.dueDate < today && !t.completedAt)
          .map((t) => t.dueDate + " · " + t.title),
      );
      add(
        "Open project targets",
        Array.from(projectSummary(todos.projects ?? [], todos).values())
          .filter(({ p, finished }) => p.target && !finished)
          .map(({ p }) => p.target + " · " + p.name),
      );
      add(
        "Automations to check",
        getJobs(plan, sources.data, now, prefs.refresh)
          .filter((j) => actionable(j) && j.status === "failed")
          .map((j) => j.name + " · Latest run failed"),
      );
    }
    add("Coverage", [
      "Calculated locally from currently available records. Changes, deletions and disconnected sources can affect totals.",
      ...active(sources.data)
        .filter((r) => r.error || !r.data)
        .map((r) => r.config.label + " · " + (r.data ? "last known readings" : "unavailable")),
    ]);
    return sections;
  }, [
    money,
    mode,
    first,
    end,
    planner.data,
    tasks.data,
    cal.data,
    dates.data,
    data,
    sources.data,
    prefs.agenda,
    prefs.refresh,
    now,
    today,
  ]);
  const queries = [planner, tasks, sources, dates, cal];
  return (
    <Modal title={heading} close={close} wide>
      <div className="st-stack">
        <div className="st-between">
          <Segments
            values={{ day: "Day", week: "Week" }}
            label="Review range"
            value={mode}
            select={(k) => {
              pick(k);
              set(0);
            }}
          />
          <div className="st-tools">
            <button
              className="st-icon"
              aria-label="Previous review"
              disabled={offset >= 365}
              onClick={() => set(offset + 1)}
            >
              <ArrowLeft size={16} />
            </button>
            <button className="st-link" disabled={!offset} onClick={() => set(0)}>
              Current
            </button>
            <button
              className="st-icon"
              aria-label="Next review"
              disabled={!offset}
              onClick={() => set(offset - 1)}
            >
              <ArrowRight size={16} />
            </button>
          </div>
        </div>
        {queries.map((q, i) => (
          <Load key={i} query={q} />
        ))}
        <button
          className="st-btn primary"
          disabled={!groups.length || queries.some((q) => q.isPending || q.isError)}
          onClick={() =>
            download(
              "atlas-review-" + first + "-" + end + ".md",
              markdown(heading, groups),
              "text/markdown;charset=utf-8",
            )
          }
        >
          <Download size={15} />
          Export Markdown
        </button>
        <small>Contains the titles shown below. Save this unencrypted file somewhere private.</small>
        {groups.map((g) => (
          <section key={g.title}>
            <h3>{g.title}</h3>
            {g.items.map((row, i) => (
              <div key={i} className="st-row">
                {row}
              </div>
            ))}
          </section>
        ))}
      </div>
    </Modal>
  );
}
