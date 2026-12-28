import { dailyTime } from "@shared/time-ledger";
import { calendarClock } from "../lib/zoned";
import { routineDue } from "@shared/routine-plan";
import { useState } from "react";
import { Check, Minus, Plus, Settings2, X } from "lucide-react";
import { progress } from "@shared/tracking";
import { pinnedProject } from "@shared/projects";
import { weekday } from "@shared/recurrence";
import { useChoices, useRowLimit } from "../components/home/widget-options";
import { Card, Dial, Jump, Row } from "./Card";
import { Modal, ErrorLine, Meter, OutLink } from "./ui";
import {
  useStudio,
  usePlanner,
  usePlannerData,
  useTodoData,
  useCalendars,
  useDeadlines,
  fmt,
  percent,
  go,
  dayLabel,
  shift,
} from "./state";
import { dateKey, goalMetrics, goalNumber, goalPair } from "./metrics";
import { useSources } from "./connections";
import { BriefingButton } from "./Briefing";
import { agendaFor } from "./agenda";

export function GoalDial() {
  const { today, prefs } = useStudio();
  const plan = usePlannerData(),
    tasks = useTodoData();
  const goals =
    plan.data?.goals
      .map((r) => r.data)
      .filter((g) => !g.archived)
      .sort((a, b) => (a.due ?? "z").localeCompare(b.due ?? "z")) ?? [];
  const g = goals.find((g) => g.id === prefs.pinGoal) ?? goals[0];
  const m = g && plan.data ? goalMetrics(g, plan.data, tasks.data, today) : null;
  const ratio =
    m &&
    (g.source === "linkedTime" || g.source === "focus"
      ? goalPair(g, m.value)
      : goalNumber(m.value) + " / " + goalNumber(g.target));
  const detail =
    m && !m.available
      ? g.title +
        " · " +
        (g.source === "manual"
          ? "Add a measurement"
          : g.source === "subgoals"
            ? "Awaiting subgoal progress"
            : g.source === "project"
              ? "No current project reading"
              : "Waiting for saved work")
      : m
        ? g.title + " · " + goalPair(g, m.value)
        : "Choose a goal";
  const caption =
    m && !m.available
      ? "No reading"
      : m?.reached
        ? "Reached"
        : m?.late
          ? "Late"
          : m
            ? ratio && ratio.length <= 10
              ? ratio
              : "In progress"
            : plan.isError || tasks.isError
              ? "Retry"
              : "Pick goal";
  return (
    <button
      className="home-gauge-button"
      onClick={() => go("goals", g?.id)}
      aria-label={"Open " + (g?.title ?? "Goals")}
      aria-description={detail}
    >
      <Dial
        widget="goalGauge"
        detail={detail}
        value={m?.available ? Math.min(m.percent, 100) + "%" : "—"}
        percent={m?.available ? m.percent : undefined}
        caption={caption}
      />
    </button>
  );
}
export function Trajectory() {
  const { prefs } = useStudio(),
    q = useTodoData();
  const mode = useChoices("trajectory")[0];
  const limit = useRowLimit("trajectory", 5);
  const list = q.data?.projects?.filter((p) => !p.archived);
  const pinned = !!(prefs.pinProjectId || prefs.pinProject);
  const p = pinned ? list?.find((p) => pinnedProject(prefs, p)) : list?.[0];
  const m = p
    ? progress(
        p,
        q.data!.items.filter((t) => t.project === p.name),
        q.data?.reports,
      )
    : null;
  const steps = p?.milestones.filter((m) => !m.done) ?? [];
  return (
    <Card id="trajectory" page="projects" detail={p?.name} queries={[q]}>
      {p && m ? (
        <div className="ac-inner">
          <button className="ac-highlight" onClick={() => go("projects", p.name)}>
            <strong>{p.name}</strong>
            <b>{m.value === null ? "—" : m.value + "%"}</b>
          </button>
          {m.value !== null && <Meter value={m.value} label="Project progress" />}
          <small>{m.basis}</small>
          {mode === "steps" ? (
            steps.length ? (
              steps.slice(0, limit).map((s, i) => (
                <Row key={i} title={s.title}>
                  {s.date && dayLabel(s.date)}
                </Row>
              ))
            ) : (
              <small>No open milestones.</small>
            )
          ) : (
            <>
              {p.target && <Row title={p.release || "Target"}>{dayLabel(p.target, true)}</Row>}
              {p.tracking?.blockers && <span className="ac-warning">{p.tracking.blockers}</span>}
            </>
          )}
        </div>
      ) : (
        <Jump page="projects">{pinned ? "Pinned project unavailable · Choose another" : "Track a project"}</Jump>
      )}
    </Card>
  );
}
export function Milestones() {
  const { today } = useStudio(),
    q = useTodoData(),
    mode = useChoices("milestones")[0];
  const limit = useRowLimit("milestones", 12);
  const list = (q.data?.projects ?? [])
    .filter((p) => !p.archived)
    .flatMap((p) =>
      p.milestones
        .filter((s) => !s.done && (mode === "all" || (s.date && (mode === "dated" || s.date < today))))
        .map((s) => ({ ...s, project: p.name })),
    )
    .sort((a, b) => (a.date ?? "z").localeCompare(b.date ?? "z"));
  return (
    <Card id="milestones" page="projects" queries={[q]}>
      {list.length ? (
        list.slice(0, limit).map((s, i) => (
          <Row
            key={i}
            title={s.title}
            meta={s.project}
            click={() => go("projects", s.project)}
            alert={!!s.date && s.date < today}
          >
            {s.date ? dayLabel(s.date) : "—"}
          </Row>
        ))
      ) : (
        <Jump page="projects">No matching milestones · Projects</Jump>
      )}
    </Card>
  );
}
export function NextTasks() {
  const { today } = useStudio(),
    q = useTodoData(),
    mode = useChoices("focusQueue")[0];
  const limit = useRowLimit("focusQueue", 10);
  const open = q.data?.items.filter((t) => !t.completedAt) ?? [];
  const ids = new Set(open.map((t) => t.id)),
    rank = { urgent: 1, high: 2, normal: 3, low: 4 };
  const rows = open
    .filter((t) => {
      const blocked = t.meta?.stage === "waiting" || t.meta?.depends.some((id) => ids.has(id));
      return mode === "blocked"
        ? blocked
        : !blocked && (mode !== "short" || (!!t.meta?.minutes && t.meta.minutes < 20));
    })
    .sort(
      (a, b) =>
        rank[a.meta?.priority ?? "normal"] - rank[b.meta?.priority ?? "normal"] ||
        (a.dueDate ?? "z").localeCompare(b.dueDate ?? "z"),
    );
  return (
    <Card id="focusQueue" page="tasks" queries={[q]}>
      {rows.length ? (
        rows.slice(0, limit).map((t) => (
          <Row
            key={t.id}
            title={t.title}
            meta={[t.project, t.meta?.minutes ? t.meta.minutes + " min" : ""].filter(Boolean).join(" · ")}
            click={() => go("tasks", t.id)}
            alert={!!t.dueDate && t.dueDate < today}
          >
            {t.dueDate ? dayLabel(t.dueDate) : t.meta?.priority}
          </Row>
        ))
      ) : (
        <Jump page="tasks">No matching tasks · Open Tasks</Jump>
      )}
    </Card>
  );
}
export function Habits() {
  const { today } = useStudio(),
    { query, data, error, save, busy } = usePlanner(),
    mode = useChoices("habits")[0];
  const limit = useRowLimit("habits", Infinity);
  const checks = new Map(data.checks.filter((row) => row.day === today).map((row) => [row.id, row.result]));
  const due = data.routines.map((r) => r.data).filter((r) => routineDue(r, data.checks, today));
  const rows = due.filter((r) => mode !== "pending" || !checks.has(r.id));
  const done = due.filter((r) => checks.get(r.id) === "done").length;
  return (
    <Card
      id="habits"
      page="routines"
      queries={[query]}
      tools={
        !!due.length && (
          <small>
            {done} / {due.length}
          </small>
        )
      }
    >
      <ErrorLine error={error} />
      {rows.length ? (
        rows.slice(0, limit).map((r) => {
          const checked = checks.get(r.id) === "done";
          return (
            <button
              className="ac-row"
              key={r.id}
              role="checkbox"
              aria-checked={checked}
              disabled={busy}
              onClick={() =>
                void save({ action: "check", day: today, id: r.id, result: checked ? null : "done" })
              }
            >
              <span className="ac-check">{checked && <Check size={14} />}</span>
              <span className="ac-row-text">{r.title}</span>
              <small>{checks.get(r.id) === "skip" ? "Skipped" : r.time}</small>
            </button>
          );
        })
      ) : (
        <Jump page="routines">{due.length ? "All checked in" : "Plan a routine"}</Jump>
      )}
    </Card>
  );
}
export function WeekTime() {
  const { today, prefs } = useStudio(),
    q = usePlannerData(),
    mode = useChoices("week")[0];
  const minutes = useChoices("week").includes("duration:minutes");
  const first = shift(today, -((weekday(today) + (prefs.firstDay === "mon" ? 0 : 1)) % 7));
  const rows = dailyTime(q.data?.time ?? [], calendarClock).filter(
    (r) => dateKey(r.at) >= (mode === "week" ? first : today) && dateKey(r.at) <= today,
  );
  const mins = Math.round(rows.reduce((n, r) => n + r.creditedMs, 0) / 60000);
  const entries = new Set(rows.map((r) => r.id)).size;
  return (
    <Card
      id="week"
      page="time"
      queries={[q]}
      tools={<small>{mode === "week" ? "This week" : "Today"}</small>}
    >
      <div className="ac-inner">
        <div className="ac-highlight">
          <b>{minutes ? mins + " min" : Math.floor(mins / 60) + "h " + (mins % 60) + "m"}</b>
          {mode === "week" && <small>Target · {prefs.weekGoal}h</small>}
        </div>
        {mode === "week" && <Meter value={percent(mins, prefs.weekGoal * 60)} label="Weekly time goal" />}
        <Jump page="time">
          {entries ? entries + (entries === 1 ? " time entry" : " time entries") : "Start tracking time"}
        </Jump>
      </div>
    </Card>
  );
}
export function Bookmarks() {
  const q = usePlannerData(),
    mode = useChoices("bookmarks")[0];
  const limit = useRowLimit("bookmarks", Infinity);
  const list = [...(q.data?.links ?? [])].sort((a, b) =>
    mode === "name" ? a.data.title.localeCompare(b.data.title) : b.modified.localeCompare(a.modified),
  );
  return (
    <Card id="bookmarks" page="notes" detail="links" queries={[q]}>
      {list.length ? (
        <div className="ac-chips">
          {list.slice(0, limit).map(({ data: v }) => (
            <OutLink key={v.id} url={v.url}>
              {v.title}
            </OutLink>
          ))}
        </div>
      ) : (
        <Jump page="notes" detail="links">
          Add a bookmark
        </Jump>
      )}
    </Card>
  );
}
export function Counters() {
  const { query, data, error, save, busy } = usePlanner(),
    mode = useChoices("counters")[0];
  const limit = useRowLimit("counters", Infinity);
  const list = data.counters.map((v) => v.data).filter((c) => mode === "all" || c.target !== null);
  return (
    <Card id="counters" page="notes" detail="counters" queries={[query]}>
      <ErrorLine error={error} />
      {list.length ? (
        list.slice(0, limit).map((c) => (
          <div key={c.id} className="ac-row">
            <div className="ac-row-text">
              <span>{c.title}</span>
              <small>
                {fmt(c.value)}
                {c.target !== null ? " / " + fmt(c.target) : ""} {c.unit}
              </small>
            </div>
            <div className="ac-arrows">
              {[-1, 1].map((n) => (
                <button
                  key={n}
                  disabled={busy || (n < 0 && !c.value)}
                  aria-label={(n > 0 ? "Increase " : "Decrease ") + c.title}
                  onClick={() =>
                    void save({ action: "counters", data: { ...c, value: Math.max(c.value + n, 0) } })
                  }
                >
                  {n > 0 ? <Plus size={14} /> : <Minus size={14} />}
                </button>
              ))}
            </div>
          </div>
        ))
      ) : (
        <Jump page="notes" detail="counters">
          Track a number
        </Jump>
      )}
    </Card>
  );
}
export function Notebook() {
  const q = usePlannerData(),
    mode = useChoices("notes")[0];
  const limit = useRowLimit("notes", 10);
  const titlesOnly = useChoices("notes").includes("lines:off");
  const rows =
    q.data?.notes
      .filter((r) => mode === "recent" || r.data.pinned)
      .sort((a, b) => b.modified.localeCompare(a.modified)) ?? [];
  return (
    <Card id="notes" page="notes" queries={[q]}>
      {rows.length ? (
        rows
          .slice(0, limit)
          .map(({ data: r }) => (
            <Row
              key={r.id}
              title={r.title}
              meta={titlesOnly ? undefined : r.body.slice(0, 100)}
              click={() => go("notes", r.id)}
            />
          ))
      ) : (
        <Jump page="notes">{mode === "pinned" ? "Pin a note" : "Write a note"}</Jump>
      )}
    </Card>
  );
}
export function Briefing() {
  const { today, now, prefs } = useStudio(),
    plan = usePlannerData(),
    tasks = useTodoData(),
    cal = useCalendars(),
    deadlines = useDeadlines();
  const mode = useChoices("briefing")[0];
  const limit = useRowLimit("briefing", Infinity);
  const day = mode === "tomorrow" ? shift(today, 1) : today;
  const external = prefs.agenda.includes("connected") || prefs.agenda.includes("events");
  const sources = useSources(external);
  const list = agendaFor(
    day,
    prefs.agenda,
    cal.data ?? [],
    tasks.data,
    deadlines.data?.items,
    plan.data,
    now,
    sources.data,
  );
  const late = tasks.data?.items.filter((t) => !t.completedAt && t.dueDate && t.dueDate < today) ?? [];
  return (
    <Card
      id="briefing"
      page="calendar"
      detail={day}
      queries={mode === "late" ? [tasks] : [plan, tasks, cal, deadlines, ...(external ? [sources] : [])]}
      tools={
        <div className="ac-arrows">
          <small>{mode === "late" ? "Overdue" : dayLabel(day)}</small>
          <BriefingButton compact />
        </div>
      }
    >
      {mode === "late" ? (
        late.length ? (
          late.slice(0, limit).map((t) => (
            <Row key={t.id} title={t.title} alert click={() => go("tasks", t.id)}>
              {dayLabel(t.dueDate!)}
            </Row>
          ))
        ) : (
          <small>No overdue tasks.</small>
        )
      ) : list.length ? (
        list.slice(0, limit).map((r, i) => (
          <Row
            key={i}
            title={r.title}
            meta={r.label}
            click={() => (r.task ? go("tasks", r.task.id) : go("calendar", day))}
          >
            {r.time}
          </Row>
        ))
      ) : (
        <Jump page="calendar" detail={day}>
          Nothing scheduled · Calendar
        </Jump>
      )}
    </Card>
  );
}
export function ClockSettings({ close }: { close: () => void }) {
  const { prefs, configure } = useStudio();
  const [zones, set] = useState(prefs.zones);
  const [term, search] = useState("");
  const names = Intl.supportedValuesOf("timeZone");
  const results = names
    .filter(
      (z) =>
        !zones.includes(z) &&
        z.replaceAll("_", " ").toLowerCase().includes(term.trim().replaceAll("_", " ").toLowerCase()),
    )
    .slice(0, 30);
  return (
    <Modal title="World clocks" close={close}>
      <div className="st-stack">
        <div>
          {zones.map((name) => (
            <div key={name} className="st-row">
              <span>{name.replaceAll("_", " ")}</span>
              <button
                className="st-icon"
                aria-label={"Remove " + name}
                onClick={() => set(zones.filter((z) => z !== name))}
              >
                <X size={15} />
              </button>
            </div>
          ))}
        </div>
        {zones.length < 12 && (
          <>
            <input
              type="search"
              data-focus
              aria-label="Find time zone"
              value={term}
              onChange={(e) => search(e.target.value)}
              placeholder="Find a time zone…"
            />
            <div className="ac-zone-options">
              {results.map((z) => (
                <button
                  className="st-row"
                  key={z}
                  onClick={() => {
                    set([...zones, z]);
                    search("");
                  }}
                >
                  {z.replaceAll("_", " ")}
                  <Plus size={14} />
                </button>
              ))}
            </div>
          </>
        )}
        <button
          className="st-btn primary"
          onClick={() => {
            configure({ zones });
            close();
          }}
        >
          Save clocks
        </button>
      </div>
    </Modal>
  );
}
export function World() {
  const { prefs, now } = useStudio(),
    mode = useChoices("zones")[0];
  const hideDate = useChoices("zones").includes("cityDate:off");
  const [open, show] = useState(false);
  return (
    <Card
      id="zones"
      page="settings"
      tools={
        <button className="ac-gear" aria-label="Manage world clocks" onClick={() => show(true)}>
          <Settings2 size={15} />
        </button>
      }
    >
      {prefs.zones.length ? (
        prefs.zones.map((z) => {
          const format = (options: Intl.DateTimeFormatOptions) =>
            new Date(now).toLocaleString(undefined, { ...options, timeZone: z });
          return (
            <Row
              key={z}
              title={z.split("/").at(-1)!.replaceAll("_", " ")}
              meta={hideDate ? undefined : format({ weekday: "short", day: "numeric", month: "short" })}
            >
              {format({
                hour: "2-digit",
                minute: "2-digit",
                hourCycle: mode === "24" ? "h23" : mode === "12" ? "h12" : undefined,
              })}
            </Row>
          );
        })
      ) : (
        <button className="ac-empty" onClick={() => show(true)}>
          Add a city
        </button>
      )}
      {open && <ClockSettings close={() => show(false)} />}
    </Card>
  );
}
