import { taskBlocks } from "../lib/task-list";
import { budgetOptions } from "@shared/analytics";
import { counted } from "@shared/wording";
import { calendarClock } from "../lib/zoned";
import { useQuotaReading, useReportedClock, period, quotaPercent } from "../components/home/AiQuota";
import { summarize as projectSummary } from "@shared/portfolio";
import { dateKey, goalMetrics } from "./metrics";
import { useEffect, useMemo, useState } from "react";
import { Bell, BellOff, Check, X } from "lucide-react";
import { z } from "zod";
import { monthStats, usageSpike, warningLevel } from "@shared/analytics";
import { useUsage } from "./analytics";
import { limitedUsageSources } from "@shared/usage-evidence";
import { active } from "./connections";
import { agendaFor } from "./agenda";
import { actionable, getJobs, notices } from "./operations";
import { currentReading } from "@shared/connection-health";
import { type Preferences, useStudio, useTodoData, useDeadlines, useCalendars, go } from "./state";
import { Modal, ErrorLine } from "./ui";

export const topics = {
  tasks: "Tasks",
  events: "Calendar",
  deadlines: "Deadlines and releases",
  jobs: "Failed jobs",
  budget: "AI budget",
  connections: "Integration issues",
  habits: "Routines",
  goals: "Goal targets",
  quota: "Low AI quota",
  builds: "Build failures",
};
type Topic = keyof typeof topics;
type Notice = { id: string; title: string; kind: Topic; page: string; detail?: string };
const state = z
  .object({
    day: z.string(),
    dismissed: z.array(z.string().max(512)).max(5000),
    until: z.number(),
    shown: z.array(z.string().max(512)).max(5000),
  })
  .strict();
function quiet(p: Preferences, now: number) {
  const h = Number(calendarClock.minute(now).slice(0, 2));
  return p.quietStart < p.quietEnd
    ? h >= p.quietStart && h < p.quietEnd
    : p.quietStart > p.quietEnd && (h >= p.quietStart || h < p.quietEnd);
}
function useNotices(today: string, now: number) {
  const { prefs, workspace } = useStudio();
  const monitor = prefs.reminderItems.includes("quota");
  const codex = useQuotaReading(workspace.id, "codex", monitor && workspace.quotaSources.codex);
  const claude = useQuotaReading(workspace.id, "claude", monitor && workspace.quotaSources.claude);
  const { crossed: quotaNow } = useReportedClock(now, monitor && codex.data, monitor && claude.data);
  const usage = useUsage(prefs.reminderItems.includes("budget")),
    planner = usage.planner.data,
    sources = usage.sources.data;
  const todos = useTodoData().data,
    cal = useCalendars().data,
    dates = useDeadlines().data;
  return useMemo(() => {
    const list: Notice[] = [];
    const current = calendarClock.minute(now);
    function add(kind: Topic, id: string, title: string, page: string, detail?: string) {
      if (prefs.reminderItems.includes(kind)) list.push({ kind, id: kind + ":" + id, title, page, detail });
    }
    function imminent(day: string, time?: string | null) {
      return (
        day < today ||
        (day === today &&
          (!time || calendarClock.instant(day + "T" + time, undefined, false) - now <= prefs.lead * 60000))
      );
    }
    for (const t of todos?.items ?? [])
      if (!t.completedAt && t.dueDate && imminent(t.dueDate, t.meta?.time))
        add(
          "tasks",
          t.id + t.dueDate + (t.meta?.time ?? ""),
          (t.dueDate < today || (t.meta?.time && t.meta.time < current) ? "Overdue" : "Due today") +
            " · " +
            t.title,
          "tasks",
          t.id,
        );
    for(const t of todos?.items??[]){
      for (const b of taskBlocks(t))
      if(!t.completedAt&&b.day===today&&b.until>current&&imminent(today,b.from)&&
        !(t.dueDate===today&&t.meta?.time===b.from))
        add("tasks",t.id+"-block-"+today+b.from,"Scheduled "+b.from+" · "+t.title,"tasks",t.id);
    }
    for (const d of dates?.items ?? [])
      if (d.dueDate === today) add("deadlines", d.id, "Due today · " + d.title, "calendar", today);
    if (todos && prefs.reminderItems.includes("deadlines"))
      for (const { p, finished } of projectSummary(todos.projects ?? [], todos).values()) {
        if (p.archived || p.tracking?.status === "released") continue;
        if (p.target === today && !finished)
          add("deadlines", p.name, "Release target · " + p.name, "projects", p.name);
        for (const m of p.milestones)
          if (!m.done && m.date === today)
            add("deadlines", p.name + m.title, "Milestone · " + m.title, "projects", p.name);
      }
    for (const e of agendaFor(
      today,
      ["events", "routines"],
      cal ?? [],
      todos,
      dates?.items,
      planner,
      now,
      sources && { ...sources, sources: sources.sources.filter((s) => !s.error && s.auth !== "needed") },
    )) {
      if (!imminent(today, e.time)) continue;
      if (e.kind === "routines") add("habits", e.id, "Check in · " + e.title, "routines", e.id);
      else if (!e.time || e.time >= current || (!!e.end && e.end > current))
        add("events", e.id + (e.time ?? ""), (e.time ?? "Today") + " · " + e.title, "calendar", today);
    }
    if (monitor) {
      for (const [name, q] of [
        ["Codex", codex],
        ["Claude Code", claude],
      ] as const) {
        if (!q.isSuccess || q.data.status !== "ready" || quotaNow - q.data.at > 600_000) continue;
        for (const w of q.data.windows)
          if (w.reset > quotaNow && 100 - w.used <= prefs.quotaThreshold) {
            add(
              "quota",
              name + w.minutes + "-" + w.reset,
              name + " · " + period(w.minutes) + " quota · " + quotaPercent(100 - w.used) + " left",
              "usage",
            );
          }
      }
    }
    if (prefs.reminderItems.includes("builds")) {
      for (const source of active(sources))
        if (source.data && currentReading(source, now, prefs.refresh)) {
          for (const row of source.data.items
            .filter((t) => t.kind === "build" && t.state === "failed")
            .slice(0, 5))
            add(
              "builds",
              row.key,
              "Build failed · " + row.title + " · " + source.config.label,
              "integrations",
            );
        }
    }
    if (planner && todos && prefs.reminderItems.includes("goals")) {
      for (const { data: g } of planner.goals)
        if (!g.archived) {
          const m = goalMetrics(g, planner, todos, today);
          if (
            m.reached &&
            g.source !== "milestones" &&
            m.series.at(-1)?.day === today &&
            (m.series.at(-2)?.value ?? 0) < g.target
          )
            add("goals", g.id, "Goal reached · " + g.title, "goals", g.id);
          else if (!m.reached && g.due && g.due <= today)
            add(
              "goals",
              g.id + "due",
              g.title + (g.due < today ? " · Past target date" : " · Target today"),
              "goals",
              g.id,
            );
        }
    }
    for (const j of getJobs(planner, sources, now, prefs.refresh))
      if (actionable(j))
        add("jobs", j.id + (j.last ?? ""), (j.notice ? notices[j.notice] : "Last run failed") + " · " + j.name, "automations", j.id);
    for (const s of active(sources))
      if (s.error || s.auth === "needed")
        add("connections", s.config.id, "Check connection · " + s.config.label, "integrations", "manage:" + s.config.id);
    const stats = monthStats(usage.data, today, prefs.budget,prefs.budgetBasis);
    const level = warningLevel(stats.used);
    if (level && stats.used !== null)
      add(
        "budget",
        "month" + today.slice(0, 7) + prefs.budgetBasis + level,
        Math.floor(stats.used) + "% of monthly AI budget · " + budgetOptions[prefs.budgetBasis],
        "usage",
      );
    const costs = new Map<string, number>();
    for (const r of usage.data)
      if (r.cost !== null && (r.kind === "billed" || r.kind === "subscription") && r.project)
        costs.set(r.project, (costs.get(r.project) ?? 0) + r.cost);
    for (const p of todos?.projects ?? []) {
      if (!p.archived && p.tracking?.budget && (costs.get(p.name) ?? 0) >= p.tracking.budget)
        add("budget", "project" + p.name, "AI budget reached · " + p.name, "projects", p.name);
    }
    const spike = usageSpike(usage.data, today, limitedUsageSources(sources));
    if (spike)
      add(
        "budget",
        "spike",
        "Recorded tokens today are " +
          spike.percent +
          "% above the mean of " +
          spike.days +
          " active days in the past week",
        "usage",
      );
    return list;
  }, [
    prefs,
    now,
    today,
    usage.data,
    planner,
    todos,
    cal,
    dates,
    sources,
    codex.data,
    codex.isSuccess,
    claude.data,
    claude.isSuccess,
    monitor,
    quotaNow,
  ]);
}
export function Alerts({ display }: { display: boolean }) {
  const { workspace, now: appTime, prefs, masked } = useStudio();
  const native = prefs.desktopAlerts && !!window.atlasReminders && !workspace.preview;
  const [wake, setWake] = useState<number | null>(null);
  // Only the notification list needs a clock when minimized. Keep Home and its readers idle.
  useEffect(() => {
    if (!native || display || masked) return;
    const timer = setInterval(() => {
      if (document.hidden) setWake(Date.now());
    }, 60000);
    return () => clearInterval(timer);
  }, [native, display, masked]);
  const now = native && document.hidden && wake !== null ? Math.max(wake, appTime) : appTime;
  const today = dateKey(now);
  const list = useNotices(today, now);
  const key = "atlas.alerts:" + workspace.id;
  const empty = { day: today, dismissed: [] as string[], shown: [] as string[], until: 0 };
  const [stored, set] = useState<z.infer<typeof state>>(() => {
    try {
      return state.parse(JSON.parse(localStorage.getItem(key) ?? "null"));
    } catch {
      return empty;
    }
  });
  const [failure, fail] = useState("");
  const [open, show] = useState(false),
    [toast, tell] = useState(0);
  const local = today === stored.day ? stored : { ...empty, until: stored.until };
  const viewed = new Set(local.shown),
    hidden = new Set(local.dismissed);
  const current = list.filter((n) => !hidden.has(n.id));
  const pending = current.filter((n) => !viewed.has(n.id));
  const snoozed = local.until > now;
  const muted = snoozed || quiet(prefs, now);
  const silent = muted || display || masked;
  function save(update: Partial<typeof stored>) {
    const value = { ...local, ...update };
    set(value);
    try {
      localStorage.setItem(key, JSON.stringify(value));
      fail("");
    } catch {
      fail("Alert choices will last until reload.");
    }
  }
  useEffect(() => {
    if (!pending.length || open || silent || document.querySelector("dialog[open]")) return;
    if (native) {
      // A minimized Electron renderer can still report document.hasFocus().
      // Let the main process decide which surface is actually visible.
      void window
        .atlasReminders!.notify()
        .then((status) => {
          if (status !== "sent" && !document.hidden) tell(pending.length);
          if (status !== "sent" && status !== "foreground" && status !== "busy")
            fail("Desktop delivery was not confirmed. Check the desktop test in Settings.");
        })
        .catch(() => fail("Desktop reminders are unavailable. Check your notification settings."));
    } else if (document.hidden) return;
    else tell(pending.length);
    save({ shown: [...local.shown, ...pending.map((n) => n.id)].slice(-5000) });
  }, [pending.length, open, silent, now, native]);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => tell(0), 8500);
    return () => clearTimeout(t);
  }, [toast]);
  const view = () => {
    show(true);
    tell(0);
    save({ shown: [...new Set([...local.shown, ...current.map((n) => n.id)])].slice(-5000) });
  };
  return (
    <>
      <button
        className="home-icon-button st-bell"
        aria-label="Notifications"
        title="Notifications"
        onClick={view}
      >
        {muted ? <BellOff size={17} /> : <Bell size={17} />}
        {current.length > 0 && (
          <b aria-label={counted(current.length, "alert")}>{Math.min(99, current.length)}</b>
        )}
      </button>
      {!!toast && !silent && (
        <div className="st-toast" role="status">
          <button onClick={view}>
            <Bell size={16} />
            {prefs.privateAlerts || toast > 1
              ? toast + (toast === 1 ? " new reminder" : " new reminders")
              : current[0]?.title}
          </button>
          <button aria-label="Dismiss reminder" onClick={() => tell(0)}>
            <X size={15} />
          </button>
        </div>
      )}
      {open && (
        <Modal title="Notifications" close={() => show(false)}>
          <div className="st-stack">
            <ErrorLine error={failure} />
            <div className="st-between">
              <small>
                {snoozed
                  ? "Snoozed until " + calendarClock.time.format(local.until)
                  : muted
                    ? "Quiet hours"
                    : "Reminders active"}
              </small>
              <button className="st-btn" onClick={() => save({ until: snoozed ? 0 : Date.now() + 3600000 })}>
                {snoozed ? "Resume" : "Snooze 1 hour"}
              </button>
            </div>
            <div>
              {current.slice(0, 100).map((n) => (
                <div key={n.id} className="st-row">
                  <button
                    className="grow st-notice"
                    onClick={() => {
                      show(false);
                      go(n.page, n.detail);
                    }}
                  >
                    <small>{topics[n.kind]}</small>
                    <div>{n.title}</div>
                  </button>
                  <button
                    className="st-icon"
                    aria-label={"Dismiss " + n.title}
                    onClick={() => save({ dismissed: [...local.dismissed, n.id].slice(-5000) })}
                  >
                    <Check size={16} />
                  </button>
                </div>
              ))}
            </div>
            {!current.length && <p>No current reminders.</p>}
            {current.length > 100 && <small>Showing the first 100 reminders.</small>}
            <div className="st-between">
              <button
                className="st-link"
                onClick={() => {
                  show(false);
                  go("settings");
                }}
              >
                Notification settings
              </button>
              {current.length > 0 ? (
                <button
                  className="st-btn"
                  onClick={() =>
                    save({ dismissed: [...local.dismissed, ...current.map((n) => n.id)].slice(-5000) })
                  }
                >
                  Dismiss for today
                </button>
              ) : (
                !!local.dismissed.length && (
                  <button className="st-btn" onClick={() => save({ dismissed: [] })}>
                    Restore dismissed
                  </button>
                )
              )}
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}
