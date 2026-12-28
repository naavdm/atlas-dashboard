import { dailyTime } from "@shared/time-ledger";
import { commitsInView, readsCommits } from "@shared/repository-activity";
import { sourceHealth } from "@shared/status-checks";
import { calendarClock } from "../lib/zoned";
import { useChoices, useRowLimit } from "../components/home/widget-options";
import { Card, Row, Jump } from "./Card";
import { Meter, OutLink } from "./ui";
import { Trend } from "./Charts";
import { useWeekSummary } from "./insights";
import { dateKey } from "./metrics";
import { active, useSources } from "./connections";
import { useStudio, useTodoData, usePlannerData, shift, dayLabel, fmt, go } from "./state";
export { Stopwatch } from "./Stopwatch";

export function WeekSummary() {
  const mode = useChoices("output")[0] as "tasks" | "checks" | "minutes";
  const showChart = !useChoices("output").includes("chart:off");
  const { summary: s, planner, tasks } = useWeekSummary();
  const title = { tasks: "Tasks completed", checks: "Check-ins", minutes: "Logged minutes" }[mode];
  const recent = s?.recent.reduce((n, d) => n + d[mode], 0) ?? 0;
  const today = s?.recent.at(-1)?.[mode] ?? 0;
  return (
    <Card id="output" page="insights" queries={[planner, tasks]} tools={<small>Last 7 days</small>}>
      {s && (
        <>
          <div className="ac-highlight">
            <b>{fmt(recent)}</b>
            {title}
          </div>
          {showChart && recent > 0 && (
            <Trend
              title={title}
              height={72}
              data={s.recent.map((d) => ({ label: dayLabel(d.day), value: d[mode] }))}
              mode="bar"
            />
          )}
          <small>Today so far · {fmt(today)}{mode === "minutes" ? " min" : ""}</small>
        </>
      )}
    </Card>
  );
}
function share(items: Map<string, number>, minutes: boolean, page: "time" | "tasks") {
  const sorted = [...items.entries()].sort((a, b) => b[1] - a[1]);
  const total = sorted.reduce((n, entry) => n + entry[1], 0);
  return sorted.map(([key, n]) => (
    <div key={key}>
      <Row
        title={key || (page === "tasks" ? "Inbox" : "No project")}
        click={() => go(page, page === "tasks" ? (key ? "project:" + key : "inbox") : key)}
      >
        {fmt(n)}
        {minutes ? " min" : ""}
      </Row>
      <Meter value={total ? (n * 100) / total : 0} label={(key || "Unassigned") + " share"} />
    </div>
  ));
}
export function FocusStats() {
  const days = Number(useChoices("focusStats")[0]),
    q = usePlannerData(),
    { today } = useStudio();
  const start = shift(today, 1 - days);
  const logs =
    dailyTime(q.data?.time ?? [], calendarClock).filter(
      (t) => t.kind === "focus" && dateKey(t.at) >= start && dateKey(t.at) <= today,
    ) ?? [];
  const items = new Map<string, number>();
  for (const t of logs) items.set(t.project, t.creditedMs / 60000 + (items.get(t.project) ?? 0));
  return (
    <Card id="focusStats" page="time" queries={[q]} tools={<small>{days} days</small>}>
      {logs.length ? (
        <>
          <div className="ac-highlight">
            <b>{fmt(logs.reduce((n, t) => n + t.creditedMs, 0) / 60000)} min</b>
            {new Set(logs.map((t) => t.id)).size} sessions
          </div>
          {share(items, true, "time")}
        </>
      ) : (
        <Jump page="time">Start a focus session</Jump>
      )}
    </Card>
  );
}
export function DistributionCard() {
  const mode = useChoices("distribution")[0],
    q = useTodoData(),
    { today } = useStudio();
  const tally = new Map<string, number>();
  let missing = 0;
  for (const t of q.data?.items ?? []) {
    if (t.completedAt || (mode === "due" && (!t.dueDate || t.dueDate > today))) continue;
    if (mode === "minutes" && !t.meta?.minutes) {
      missing++;
      continue;
    }
    tally.set(t.project, (tally.get(t.project) ?? 0) + (mode === "minutes" ? t.meta!.minutes : 1));
  }
  return (
    <Card
      id="distribution"
      page="tasks"
      queries={[q]}
      hint={missing ? missing + " open tasks without an estimate" : undefined}
    >
      {tally.size ? (
        share(tally, mode === "minutes", "tasks")
      ) : (
        <Jump page="tasks">No matching tasks · Open Tasks</Jump>
      )}
    </Card>
  );
}
export function CommitCard() {
  const mode = useChoices("commits")[0],
    q = useSources(),
    { now, prefs } = useStudio();
  const limit = useRowLimit("commits", Infinity);
  const repos = active(q.data).filter(readsCommits);
  const list = commitsInView(repos, now, mode === "week");
  const incomplete = repos.find((s) => !sourceHealth(s, now, prefs.refresh).current ||
    s.data?.warnings.some((w) => /commit.*unavailable/i.test(w)));
  const limits = [
    repos.some((s) => s.config.source === "github") && "8 GitHub",
    repos.some((s) => s.config.source === "gitlab") && "8 GitLab",
    repos.some((s) => s.config.source === "bitbucket") && "10 Bitbucket",
  ].filter(Boolean).join(" / ");
  return (
    <Card
      id="commits"
      page="integrations"
      queries={[q]}
      hint={list.length ? "Per repository · Up to " + limits + " · UTC" : undefined}
    >
      {list.length ? (
        list.slice(0, limit).map(({ item: t, source: s, day }) => (
          <div className="ac-row" key={s.config.id + t.key}>
            <span className="ac-row-text">
              {t.url ? <OutLink url={t.url}>{t.title}</OutLink> : t.title}
              <small>
                {s.config.label + " · " + s.config.target}
                {!sourceHealth(s, now, prefs.refresh).current ? " · Last known" : ""}
              </small>
            </span>
            <span className="ac-value">{day || "Undated"}</span>
          </div>
        ))
      ) : !repos.length ? (
        <Jump page="integrations">Connect GitHub, GitLab or Bitbucket</Jump>
      ) : !incomplete && <small>No recent commits in the available history.</small>}
      {incomplete && <Jump page="integrations" detail={"manage:" + incomplete.config.id}>
        Review incomplete history · {incomplete.config.label}
      </Jump>}
    </Card>
  );
}
