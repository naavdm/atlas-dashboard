import { budgetOptions } from "@shared/analytics";
import { groupLink } from "@shared/usage-link";
import { HostCard, NetworkCard, UptimeCard, BackupCard, WeatherCard, DockerCard } from "./Infrastructure";
import { HealthCard } from "./PersonalPage";
import { WeekSummary, DistributionCard, CommitCard, FocusStats, Stopwatch } from "./ProductivityCards";
import { Designed } from "./Builder";
import { CloudStorage } from "./CloudCapacity";
import { ServerMonitor } from "./MonitoringCards";
import { useMemo, type ReactElement } from "react";
import { groupBy, monthStats, usageCaptions, type Dimension } from "@shared/analytics";
import type { CardId } from "@shared/cards";
import { useChoices, useRowLimit } from "../components/home/widget-options";
import { useUsage, compact, useMoney } from "./analytics";
import { incoming, isWork, useSources } from "./connections";
import { useStudio, shift, go } from "./state";
import { Card, Jump, Row } from "./Card";
import { Meter, OutLink } from "./ui";
import {
  GoalDial,
  Trajectory,
  Milestones,
  NextTasks,
  Habits,
  WeekTime,
  Bookmarks,
  Counters,
  Notebook,
  Briefing,
  World,
} from "./WorkCards";
import { Agents, Fact, Jobs, JobsDial, Services, StatusCard, Stream } from "./SystemCards";

function Usage() {
  const { data, planner, sources } = useUsage(),
    { today } = useStudio();
  const choices = useChoices("usage");
  const mode = choices[0] as Dimension;
  const limit = useRowLimit("usage", 5);
  const days = choices.includes("range:7")
    ? 7
    : choices.includes("range:30")
      ? 30
      : ["model", "project"].includes(mode)
        ? 7
        : 30;
  const first = shift(today, 1 - days);
  const { count, by, tokens, partial } = useMemo(() => {
    const items = data.filter(
      (r) =>
        r.tokenState !== "missing" &&
        r.day >= first &&
        r.day <= today &&
        (mode !== "job" || !!r.jobId || r.activity === "automation"),
    );
    return {
      count: items.length,
      by: groupBy(items, mode, "total", mode === "job" || mode === "repository" ? usageCaptions(data, mode) : undefined),
      tokens: items.reduce((total,row) => total + row.total, 0),
      partial: items.some(row => row.tokenState === "partial"),
    };
  },[data, first, today, mode]);
  return (
    <Card
      id="usage"
      page="usage"
      queries={[planner, sources]}
      tools={<small>{days} days</small>}
      hint={count ? "Sessions dated by latest activity" : undefined}
    >
      {count ? (
        <>
          <div className="ac-highlight">
            <b>
              {partial ? "≥ " : ""}
              {compact(tokens)}
            </b>{" "}
            tokens
          </div>
          {by.slice(0, limit).map((g) => (
            <Row key={g.key} title={g.label} click={() => go("usage", groupLink(days, mode, g.key))}>
              {g.partial ? "≥ " : ""}{compact(g.value)}
            </Row>
          ))}
        </>
      ) : (
        <Jump page="usage">
          {mode === "job" ? "Review automation links" : "Connect a source or log usage"}
        </Jump>
      )}
    </Card>
  );
}
function Spending() {
  const money = useMoney();
  const { data, planner, sources } = useUsage(),
    { today, prefs } = useStudio();
  const mode = useChoices("budget")[0];
  const basis = mode === "billed" ? "billed" : prefs.budgetBasis;
  const target = basis === prefs.budgetBasis ? prefs.budget : 0;
  const { total, count, known, used } = useMemo(
    () => monthStats(data, today, target, basis),
    [data, today, target, basis],
  );
  return (
    <Card id="budget" page="usage" queries={[planner, sources]} tools={<small>This month</small>}>
      {known ? (
        <div className="ac-inner">
          <div className="ac-highlight">
            <b>{money(total)}</b>
            {!!target && <small>of {money(target)}</small>}
          </div>
          {used !== null && <Meter value={used} label="Budget used" />}
          <small>
            {budgetOptions[basis]} · {known} of {count} priced
          </small>
          {!prefs.budget && <Jump page="usage">Set a monthly budget</Jump>}
        </div>
      ) : (
        <Jump page="usage">No matching costs · AI Usage</Jump>
      )}
    </Card>
  );
}
function WorkFeed({ id }: { id: "builds" | "reviews" }) {
  const mode = useChoices(id)[0];
  const limit = useRowLimit(id, 25);
  const query = useSources();
  const list = incoming(query.data).filter(({ item: t }) =>
    id === "reviews"
      ? isWork(t) && (mode === "all" || mode === t.kind)
      : mode === "failed"
        ? t.kind === "build" && t.state === "failed"
        : t.kind === "release" || (mode === "all" && t.kind === "build"),
  );
  return (
    <Card id={id} page="integrations" queries={[query]} tools={<small>{list.length} in view</small>}>
      {list.length ? (
        list.slice(0, limit).map(({ source: s, item: t }) => (
          <div key={s.config.id + t.key} className="ac-row">
            <div className="ac-row-text">
              {t.url ? <OutLink url={t.url}>{t.title}</OutLink> : <span>{t.title}</span>}
              <small>
                {[s.config.label, t.project, t.detail, s.error ? "Refresh delayed" : ""]
                  .filter(Boolean)
                  .join(" · ")}
              </small>
            </div>
            <span className="ac-value" data-alert={t.state === "failed"}>
              {t.state === "open" ? t.kind : t.state}
            </span>
          </div>
        ))
      ) : (
        <Jump page="integrations">No matching items · Integrations</Jump>
      )}
    </Card>
  );
}
export const additions: Record<CardId, ReactElement> = {
  serverMonitor: <ServerMonitor />,
  cloudStorage: <CloudStorage />,
  customA: <Designed slot="customA" />,
  customB: <Designed slot="customB" />,
  customC: <Designed slot="customC" />,
  customD: <Designed slot="customD" />,
  output: <WeekSummary />,
  distribution: <DistributionCard />,
  commits: <CommitCard />,
  focusStats: <FocusStats />,
  stopwatch: <Stopwatch widget />,
  health: <HealthCard />,
  sleep: <HealthCard sleep />,
  resources: <HostCard />,
  network: <NetworkCard />,
  uptime: <UptimeCard />,
  docker: <DockerCard />,
  backups: <BackupCard />,
  weather: <WeatherCard />,
  storage: <HostCard storage />,
  status: <StatusCard />,
  activity: <Stream />,
  insight: <Fact />,
  automationGauge: <JobsDial />,
  goalGauge: <GoalDial />,
  trajectory: <Trajectory />,
  agents: <Agents />,
  usage: <Usage />,
  budget: <Spending />,
  builds: <WorkFeed id="builds" />,
  reviews: <WorkFeed id="reviews" />,
  services: <Services />,
  habits: <Habits />,
  week: <WeekTime />,
  bookmarks: <Bookmarks />,
  counters: <Counters />,
  notes: <Notebook />,
  briefing: <Briefing />,
  jobs: <Jobs />,
  zones: <World />,
  milestones: <Milestones />,
  focusQueue: <NextTasks />,
};
