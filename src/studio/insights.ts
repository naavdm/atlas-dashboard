import { useMemo } from "react";
import { personalFacts } from "@shared/personal-facts";
import { limitedUsageSources } from "@shared/usage-evidence";
import { usePersonal, displayData } from "./personal-data";
import { useUsage, useMoney } from "./analytics";
import { shift, useStudio, useTodoData, useCalendars, usePlannerData } from "./state";
import { periods, type Insight, type Area } from "../lib/insight-data";
import { combineInvestment, usageFacts } from "../lib/insight-usage";
import { capacityInsight } from "../lib/insight-capacity";
import { calendarFacts } from "../lib/insight-calendar";
import { firstDayFacts, workFacts } from "../lib/insight-work";
import { goalFacts, nearTerm, projectFacts, runFacts } from "./insight-progress";
export type { Insight } from "../lib/insight-data";

// The small weekly totals chart needs today's work, but never a personal
// reader, an AI archive, or a pipeline of comparisons.
export function useWeekSummary() {
  const { today } = useStudio();
  const planner = usePlannerData(),
    tasks = useTodoData();
  const summary = useMemo(
    () => (!tasks.data || !planner.data ? undefined : periods(today, 7, tasks.data, planner.data, [])),
    [today, tasks.data, planner.data],
  );
  return { summary, planner, tasks };
}

// Give each topic a turn before repeating an area. Change the opening
// subject once a day, without an animation timer or random reordering.
export function interleave(rows: Insight[], last: string) {
  const groups = new Map<Area, Insight[]>();
  for (const fact of rows) {
    const group = groups.get(fact.area) ?? [];
    group.push(fact);
    groups.set(fact.area, group);
  }
  const round = [...groups.values()];
  if (!round.length) return [];
  const order = Math.abs(Math.floor(Date.parse(last) / 86400000));
  const result: Insight[] = [];
  for (let i = 0; i < rows.length; i++) {
    for (let n = 0; n < round.length; n++) {
      const group = round[(n + order) % round.length];
      if (i < group.length)
        result.push(group[(i + (group[0].area === "personal" ? 0 : order)) % group.length]);
    }
    if (result.length === rows.length) break;
  }
  return result;
}
export function useInsights(days: number, mode: "home" | "page", through?: string) {
  const { today, prefs, masked, inDisplay, configure, now } = useStudio();
  const {
    insightTopics: topics,
    hiddenInsights: hidden,
    personalInsights,
    startHour,
    endHour,
    refresh,
  } = prefs;
  const yesterday = shift(today, -1),
    last = through && through < yesterday ? through : yesterday;
  const latest = last === yesterday;
  const permitted = personalInsights && !masked && !inDisplay;
  const personal = usePersonal(permitted);
  const privateFacts = useMemo(() => {
    if (!permitted || !personal.value) return [];
    const { log, name } = displayData(personal.value);
    return personalFacts(log, shift(last, 1), days, name, personal.value.imperial).filter((f) => f.changed);
  }, [last, days, permitted, personal.value]);
  const usageEnabled = mode === "page" || topics.includes("usage");
  const { data: usage, planner, sources } = useUsage(usageEnabled);
  const tasks = useTodoData();
  const money = useMoney();
  const showCalendar = latest && topics.includes("calendar");
  const feeds = useCalendars(showCalendar);
  const summary = useMemo(() => {
    if (!tasks.data || !planner.data) return;
    return periods(last, days, tasks.data, planner.data, usage);
  }, [last, days, tasks.data, planner.data, usage]);
  const reports = useMemo(() => {
    if (!summary || !tasks.data || !planner.data) return [];
    const rows: Insight[] = [];
    const visible = (topic: Area) => topics.some((t) => t === topic);
    if (visible("tasks") || visible("time") || visible("routines"))
      rows.push(...workFacts(summary, planner.data, tasks.data));
    if (visible("usage") && !sources.isError && !planner.isError)
      rows.push(...usageFacts(summary, money, limitedUsageSources(sources.data)));
    if (visible("projects")) rows.push(...projectFacts(summary, tasks.data));
    if (visible("automations")) rows.push(...runFacts(summary, planner.data, sources.data));
    if (latest) {
      if (visible("goals")) rows.push(...goalFacts(today, planner.data, tasks.data));
      if (visible("tasks") || visible("calendar")) rows.push(...nearTerm(today, tasks.data));
    }
    const reports = combineInvestment(rows.filter((r) => visible(r.area)));
    if (latest && reports.length < 2)
      reports.push(...firstDayFacts(summary, tasks.data).filter((r) => visible(r.area)));
    return reports;
  }, [
    summary,
    planner.data,
    tasks.data,
    sources.data,
    sources.isError,
    planner.isError,
    money,
    latest,
    today,
    topics,
  ]);
  const minute = Math.floor(now / 60000);
  const bookings = useMemo(() => {
    if (!showCalendar || !planner.data || !feeds.data || !sources.data || feeds.isError || sources.isError)
      return [];
    if (planner.isError || masked) return [];
    const time = Date.now(),
      hours = { startHour, endHour, refresh };
    const agenda = calendarFacts(today, planner.data, feeds.data, sources.data, hours, time);
    if (!tasks.data || tasks.isError || inDisplay || !topics.includes("projects") || !topics.includes("time"))
      return agenda;
    return [
      ...capacityInsight(today, tasks.data, planner.data, feeds.data, sources.data, hours, time),
      ...agenda,
    ];
  }, [
    today,
    showCalendar,
    tasks.data,
    tasks.isError,
    topics,
    masked,
    inDisplay,
    planner.isError,
    planner.data,
    feeds.data,
    sources.data,
    feeds.isError,
    sources.isError,
    startHour,
    endHour,
    refresh,
    minute,
  ]);
  const all = useMemo(
    () => (summary ? interleave([...reports, ...bookings, ...privateFacts], last) : []),
    [summary, reports, bookings, privateFacts, last],
  );
  // One key per topic rule and edition. Device backups omit dismissal choices.
  const key = (f: Insight) => last + ":" + (f.current ? 7 : days) + ":" + f.id;
  const facts = all.filter((f) => !hidden.includes(key(f)));
  const dismissed = all.filter((f) => hidden.includes(key(f)));
  return {
    summary,
    facts,
    dismissed,
    planner,
    tasks,
    sources,
    feeds,
    showCalendar,
    latest,
    last,
    personalCount: privateFacts.length,
    personalError: personal.error,
    dismiss: (f: Insight) =>
      configure({ hiddenInsights: [key(f), ...hidden.filter((v) => v !== key(f))].slice(0, 120) }),
    restore: (f: Insight) => configure({ hiddenInsights: hidden.filter((v) => v !== key(f)) }),
  };
}
