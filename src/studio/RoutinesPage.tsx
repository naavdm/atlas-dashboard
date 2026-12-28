import { usePlannerDraft } from "./DraftGuard";
import "./routines.css";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Ellipsis,
  ArrowUpRight,
  Focus,
  Footprints,
  NotebookPen,
  ChartNoAxesCombined,
  Moon,
  Droplet,
  BookOpen,
  Dumbbell,
  Sun,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Flame,
  Pencil,
  Plus,
  Repeat2,
  SkipForward,
} from "lucide-react";
import { dayNames, repeatLabel, scheduled, weekday } from "@shared/recurrence";
import { routineWindow } from "@shared/routine-plan";
import type { Planner, Routine } from "@shared/planner";
import { TaskRepeat } from "../components/home/TaskRepeat";
import { go, dayLabel, shift, usePlanner, useStudio } from "./state";
import {
  SaveForm,
  ColorPicker,
  Empty,
  ErrorLine,
  FormActions,
  Load,
  Modal,
  Panel,
  Segments,
  Title,
  palette,
} from "./ui";
import { routineStats, routineTime } from "./metrics";
import type { RouteProps } from "./Navigation";

function RoutineSymbol({ title }: { title: string }) {
  const Icon = /walk|run|outside|steps|cycle/i.test(title)
    ? Footprints
    : /journal|writ|note/i.test(title)
      ? NotebookPen
      : /sleep|bed|night/i.test(title)
        ? Moon
        : /drink|water|hydrat/i.test(title)
          ? Droplet
          : /book|read|study/i.test(title)
            ? BookOpen
            : /exercise|gym|train|workout/i.test(title)
              ? Dumbbell
              : /morning|wake|sun/i.test(title)
                ? Sun
                : /focus|work|meditat/i.test(title)
                  ? Focus
                  : Repeat2;
  return (
    <span className="routine-symbol" aria-hidden="true">
      <Icon size={24} strokeWidth={1.75} />
    </span>
  );
}

const templates: Pick<Routine, "title" | "color" | "description" | "time" | "schedule" | "weeklyTarget">[] = [
  {
    title: "Plan the day",
    color: "ocean",
    description: "Review today's agenda and pick the most important task.",
    time: "08:30",
    schedule: { unit: "week", every: 1, weekdays: [0, 1, 2, 3, 4] },
  },
  {
    title: "Weekly project review",
    color: "iris",
    description: "Check blockers, confirm milestones and write down the next step for each project.",
    time: "16:00",
    schedule: { unit: "week", every: 1, weekdays: [4] },
  },
  {
    title: "Workout",
    color: "mint",
    description: "",
    time: null,
    schedule: { unit: "week", every: 1, weekdays: [0, 2, 4] },
  },
  {
    title: "Evening reflection",
    color: "sunset",
    description: "Record a win, one lesson and a priority for tomorrow.",
    time: "21:00",
    schedule: { unit: "day", every: 1 },
  },
];
function RoutineEdit({ record, close }: { record?: Routine; close: () => void }) {
  const { today } = useStudio();
  const { save, data, busy, error, setError } = usePlanner();
  const { revision: rev, conflict } = usePlannerDraft(data, "routines", record, close, () => setError(""));
  const [r, set] = useState<Routine>(
    () =>
      record ?? {
        id: crypto.randomUUID(),
        title: "",
        description: "",
        color: "mint",
        start: today,
        archived: false,
        schedule: { unit: "day", every: 1 },
        time: null,
      },
  );
  const patch = (v: Partial<Routine>) => set({ ...r, ...v });
  return (
    <Modal title={record ? "Edit routine" : "New routine"} close={close} busy={busy}>
      <SaveForm busy={busy}
        className="st-stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (!busy && !conflict && (await save({ action: "routines", data: r }, rev))) close();
        }}
      >
        {!record && (
          <label>
            Start with a template
            <select
              value=""
              onChange={(e) => {
                if (e.target.value === "") return;
                const template =
                  templates[+e.target.value] ?? data.routines.find((v) => v.data.id === e.target.value)?.data;
                if (!template) return;
                const { title, description, time, schedule, color } = template;
                patch({ title, description, time, schedule, color, weeklyTarget: template.weeklyTarget });
              }}
            >
              <option value="">Choose a schedule or reuse one</option>
              <optgroup label="Presets">
                {templates.map((t, i) => (
                  <option key={i} value={i}>
                    {t.title}
                  </option>
                ))}
              </optgroup>
              {!!data.routines.length && (
                <optgroup label="From your routines">
                  {data.routines.map(({ data: t }) => (
                    <option key={t.id} value={t.id}>
                      {t.title}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>
        )}
        <label>
          Routine name
          <input
            data-focus
            required
            value={r.title}
            maxLength={100}
            onChange={(e) => patch({ title: e.target.value })}
          />
        </label>
        <label>
          Steps or notes
          <textarea
            maxLength={1500}
            value={r.description}
            onChange={(e) => patch({ description: e.target.value })}
          />
        </label>
        <div className="st-fields">
          <label>
            Start date
            <input
              type="date"
              min="2000-01-01"
              max="2199-12-31"
              required
              value={r.start}
              onChange={(e) => {
                const start = e.target.value,
                  rule = r.schedule;
                patch({
                  start,
                  schedule:
                    start && rule.unit === "month"
                      ? { ...rule, day: +start.slice(-2) }
                      : start &&
                          rule.unit === "week" &&
                          rule.weekdays.length === 1 &&
                          rule.weekdays[0] === weekday(r.start)
                        ? { ...rule, weekdays: [weekday(start)] }
                        : rule,
                });
              }}
            />
          </label>
          <label>
            Time of day
            <input
              type="time"
              value={r.time ?? ""}
              onChange={(e) => patch({ time: e.target.value || null })}
            />
          </label>
        </div>
        <div className="st-stack routine-cadence">
          <Segments
            label="Routine schedule"
            values={{ set: "Specific days", flex: "Flexible week" }}
            value={r.weeklyTarget ? "flex" : "set"}
            select={(v) =>
              patch(
                v === "flex"
                  ? { weeklyTarget: r.weeklyTarget ?? 3, schedule: { unit: "day", every: 1 } }
                  : { weeklyTarget: undefined },
              )
            }
          />
          {r.weeklyTarget ? (
            <>
              <label>
                Days per week
                <select
                  value={r.weeklyTarget}
                  onChange={(e) => patch({ weeklyTarget: Number(e.target.value) })}
                >
                  {[1, 2, 3, 4, 5, 6, 7].map((n) => (
                    <option key={n} value={n}>
                      {n === 7 ? "Every day" : n === 1 ? "Any day" : "Any " + n + " days"}
                    </option>
                  ))}
                </select>
              </label>
              <small>
                Check in at most once per day. Once you reach your target, reminders pause until Monday.
              </small>
            </>
          ) : (
            <TaskRepeat
              today={today}
              dueDate={r.start || today}
              repeat={r.schedule}
              disabled={busy}
              routine
              onChange={(schedule) => {
                if (schedule) patch({ schedule });
              }}
            />
          )}
        </div>
        <ColorPicker value={r.color} change={(color) => patch({ color })} />
        {record && (
          <>
            <small>Changing the schedule recalculates streaks. Previous checks stay recorded.</small>
            <label className="st-check">
              <input
                type="checkbox"
                checked={r.archived}
                onChange={(e) => patch({ archived: e.target.checked })}
              />
              Archive this routine
            </label>
          </>
        )}
        {conflict ?? (
          <FormActions
            busy={busy}
            error={error}
            save="Save routine"
            message="Delete this routine and all its checks?"
            remove={
              record
                ? async () => {
                    if (await save({ action: "remove", collection: "routines", id: r.id }, rev)) close();
                  }
                : undefined
            }
          />
        )}
      </SaveForm>
    </Modal>
  );
}
const filters = { all: "All active", today: "Today", archived: "Archived" };
const resultText: Record<string, string> = {
  done: "Done",
  skip: "Skipped",
  optional: "Optional",
  missed: "Missed",
  today: "Due",
  off: "Rest",
  unrecorded: "No check",
};

function CheckHistory({
  r,
  checks,
  time,
  today,
  review,
}: {
  r: Routine;
  checks: Planner["checks"];
  time: Planner["time"];
  today: string;
  review: (day: string, state: string) => void;
}) {
  const [through, set] = useState<string | null>(null);
  const span = routineWindow(r, checks, today, through ?? today);
  const dateInput = useRef<HTMLInputElement>(null);
  function browse(day: string | null) {
    // At a boundary the navigation button is about to disappear or disable.
    // Leave keyboard focus in history instead of sending it back to the page.
    if (!day || day === today || (day === span.previous && shift(day, -27) <= span.first))
      dateInput.current?.focus();
    set(day === today ? null : day);
  }
  const firstWeekday = weekday(span.start);
  const effort = routineTime(r.id, time, span.start, span.last);
  return (
    <div className="routine-calendar">
      <div className="routine-calendar-head">
        {(span.previous || through !== null) && (
          <div className="routine-calendar-nav">
            <button
              type="button"
              className="st-icon"
              aria-label="Previous 28 days"
              title="Previous 28 days"
              disabled={!span.previous}
              onClick={() => browse(span.previous)}
            >
              <ChevronLeft size={16} />
            </button>
            <input
              ref={dateInput}
              type="date"
              aria-label="History through"
              title="History through"
              value={through ?? today}
              min={span.first}
              max={today}
              aria-invalid={!span.valid}
              onChange={(e) => set(e.target.value)}
            />
            <button
              type="button"
              className="st-icon"
              aria-label="Next 28 days"
              title="Next 28 days"
              disabled={!span.next}
              onClick={() => browse(span.next)}
            >
              <ChevronRight size={16} />
            </button>
          </div>
        )}
        <div className="routine-range">
          <small role="status">
            {!span.valid
              ? "Choose a date from " + dayLabel(span.first, true) + " to today."
              : dayLabel(span.start, span.start.slice(0, 4) !== span.last.slice(0, 4)) +
                " – " +
                dayLabel(span.last, true)}
            {span.valid && (
              <span>
                {span.done +
                  " done · " +
                  span.skipped +
                  " skipped" +
                  (effort ? " · " + effort + " logged" : "")}
              </span>
            )}
          </small>
          {through !== null && (
            <button
              type="button"
              className="st-link"
              aria-label="Show today’s history"
              onClick={() => browse(null)}
            >
              Today
            </button>
          )}
        </div>
      </div>
      <div className="routine-weekdays" aria-hidden="true">
        {dayNames.map((day, i) => (
          <small key={day}>{dayNames[(firstWeekday + i) % 7]}</small>
        ))}
      </div>
      <div className="st-heat" role="group" aria-label={r.title + " history"}>
        {span.slots.map(({ date, state }) => (
          <button
            key={date}
            data-state={state}
            disabled={state === "off" || !span.valid}
            aria-label={r.title + " " + date + " " + resultText[state]}
            title={date + " · " + resultText[state]}
            onClick={() => review(date, state)}
          >
            <span>
              {Number(date.slice(-2))}
              {state === "done" ? " ✓" : state === "skip" ? " –" : ""}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function RoutinesPage({ detail }: RouteProps) {
  const { today, prefs, placeCard } = useStudio();
  const { data, save, query, busy, error } = usePlanner();
  const [draft, setDraft] = useState<{ record?: Routine } | null>(null);
  const [view, setView] = useState<keyof typeof filters>("all");
  const aurora = prefs.theme === "aurora";
  const [expanded, expand] = useState<string | null>(null);
  const [log, setLog] = useState<{ date: string; r: Routine; state: string; rev: number } | null>(null);
  const clearedOutsideSchedule = useRef<string | null>(null);
  useEffect(() => {
    if (!log && clearedOutsideSchedule.current) {
      // The original history cell is now disabled and cannot receive focus.
      document.getElementById("history-" + clearedOutsideSchedule.current)?.focus();
      clearedOutsideSchedule.current = null;
    }
  }, [log]);
  const entries = useMemo(
    () =>
      data.routines.map(({ data: r }) => {
        const stats = routineStats(r, data, today);
        // Saved checks survive schedule edits. Only the streak and adherence
        // rate are recomputed against the new cadence.
        const recorded = stats.slots.filter((slot) => slot.state === "done").length;
        const skipped = stats.slots.filter((slot) => slot.state === "skip").length;
        const offSchedule = recorded + skipped - stats.done - stats.skips;
        return { r, stats, recorded, offSchedule };
      }),
    [data, today],
  );
  const active = entries.filter(({ r }) => !r.archived);
  const recordedTotal = active.reduce((n, x) => n + x.recorded, 0);
  const due = active.filter(({ stats: s }) => s.due);
  const done = due.filter(({ stats }) => stats.today === "done").length;
  const skipped = due.filter(({ stats }) => stats.today === "skip").length;
  const shown = view === "today" ? due : view === "archived" ? entries.filter(({ r }) => r.archived) : active;
  const requested = detail ? data.routines.find((r) => r.data.id === detail)?.data : undefined;
  const targetView = requested && (requested.archived ? "archived" : "all");
  useEffect(() => {
    if (targetView) setView(targetView);
  }, [detail, targetView]);
  useEffect(() => {
    if (targetView === view)
      document.getElementById("routine-" + detail)?.scrollIntoView({ block: "center" });
  }, [detail, targetView, view]);
  const check = (id: string, day: string, result: "done" | "skip" | null, revision?: number) =>
    save({ action: "check", id, day, result }, revision);
  return (
    <>
      <Title
        icon={Repeat2}
        title="Routines"
        tools={
          <>
            {active.length > 0 && (
              <button
                type="button"
                className="st-link"
                onClick={() => placeCard("habits")}
                title="Open Edit Home with the Daily routines widget selected"
              >
                Place on Home <ArrowUpRight size={14} />
              </button>
            )}
            <button className="st-btn primary" disabled={!query.data} onClick={() => setDraft({})}>
              <Plus size={16} />
              New routine
            </button>
          </>
        }
      >
        {due.length ? `${done} of ${due.length} completed today` : "Nothing scheduled today"}
        {skipped ? " · " + skipped + " skipped" : ""}
      </Title>
      <div className="st-between routine-summary">
        <Segments
          values={filters}
          value={view}
          label="Routine views"
          select={(v) => {
            if (detail) go("routines");
            setView(v);
          }}
        />
        {active.length > 0 && (
          <details>
            <summary title="28-day overview" aria-label="28-day overview">
              {aurora && <ChartNoAxesCombined aria-hidden size={17} />}28-day overview
            </summary>
            <div className="routine-totals">
              <span>
                <strong>{active.length}</strong> active
              </span>
              <span>
                <strong>{recordedTotal}</strong> {recordedTotal === 1 ? "check-in" : "check-ins"}
              </span>
              <span>
                <strong>{active.filter(({ stats: s }) => s.met).length}</strong> weekly targets reached
              </span>
            </div>
          </details>
        )}
      </div>
      <Load query={query} />
      <ErrorLine error={error} />
      {!shown.length && query.data && (
        <Panel>
          <Empty
            icon={Repeat2}
            title={
              view === "all"
                ? "Build a routine"
                : view === "today"
                  ? "No routines scheduled today"
                  : "No archived routines"
            }
          >
            {view === "all" ? "Choose a daily, weekly or monthly schedule." : null}
          </Empty>
        </Panel>
      )}
      <div className="routine-list">
        {shown
          .slice()
          .sort((a, b) => (a.r.time || "24:00").localeCompare(b.r.time || "24:00"))
          .map(({ r, stats: s, recorded, offSchedule }) => (
            <article
              className="home-panel st-panel st-habit"
              key={r.id}
              id={"routine-" + r.id}
              data-selected={r.id === detail}
              style={{ "--tone": palette[r.color] } as React.CSSProperties}
            >
              <div className="routine-line">
                {aurora && <RoutineSymbol title={r.title} />}
                <div className="routine-title">
                  <h2>{r.title}</h2>
                  <small>
                    {r.time && r.time + " · "}
                    {r.weeklyTarget
                      ? s.weekly +
                        " of " +
                        r.weeklyTarget +
                        (r.weeklyTarget === 1 ? " day this week" : " days this week")
                      : repeatLabel(r.schedule)}
                  </small>
                </div>
                <div className="routine-week" role="group" aria-label={r.title + " last seven days"}>
                  {s.slots.slice(-7).map(({ date, state }) => (
                    <button
                      type="button"
                      key={date}
                      data-state={state}
                      disabled={state === "off"}
                      aria-label={r.title + " " + date + " " + resultText[state]}
                      title={date + " · " + resultText[state]}
                      onClick={() => setLog({ date, r, state, rev: data.revision })}
                    >
                      <small>
                        {date === today
                          ? "Today"
                          : new Date(date + "T12:00:00Z").toLocaleDateString("en-GB", {
                              weekday: "short",
                              timeZone: "UTC",
                            })}
                      </small>
                      <span>
                        {state === "done" ? (
                          <Check size={15} />
                        ) : state === "skip" ? (
                          "–"
                        ) : state === "missed" ? (
                          "·"
                        ) : (
                          Number(date.slice(-2))
                        )}
                      </span>
                    </button>
                  ))}
                </div>
                <span
                  className="routine-streak"
                  title={
                    r.archived
                      ? "Best streak"
                      : r.weeklyTarget
                        ? "Consecutive weeks at target"
                        : "Consecutive scheduled days"
                  }
                >
                  <Flame size={16} /> {r.archived ? "Best " + s.best : s.streak}{" "}
                  {r.weeklyTarget ? ((r.archived ? s.best : s.streak) === 1 ? "week" : "weeks") : "in a row"}
                </span>
                <div className="st-tools">
                  {s.due && !r.archived ? (
                    <>
                      <button
                        className="st-btn"
                        aria-disabled={busy}
                        aria-pressed={s.today === "done"}
                        aria-label={"Check " + r.title}
                        onClick={() => !busy && void check(r.id, today, s.today === "done" ? null : "done")}
                      >
                        <Check size={16} />
                        {s.today === "done" ? "Completed" : "Done today"}
                      </button>
                      <button
                        className="st-btn"
                        aria-disabled={busy}
                        aria-pressed={s.today === "skip"}
                        onClick={() => !busy && void check(r.id, today, s.today === "skip" ? null : "skip")}
                      >
                        <SkipForward size={15} />
                        {s.today === "skip" ? "Skipped" : "Skip"}
                      </button>
                    </>
                  ) : (
                    <span>
                      {r.archived
                        ? "Archived"
                        : s.met
                          ? "Target reached"
                          : r.start > today
                            ? "Starts " + dayLabel(r.start)
                            : s.next
                              ? "Next · " + dayLabel(s.next)
                              : "No upcoming check"}
                    </span>
                  )}
                </div>
                <div className="st-tools routine-options">
                  {!aurora && (
                    <button
                      className="st-icon"
                      title="Edit routine"
                      aria-label={"Edit " + r.title}
                      onClick={() => setDraft({ record: r })}
                    >
                      <Pencil size={15} />
                    </button>
                  )}
                  <button
                    type="button"
                    className="st-icon"
                    id={"history-" + r.id}
                    title={aurora ? "Edit, notes and check history" : "Notes and check history"}
                    aria-label={"History and notes for " + r.title}
                    aria-description={aurora ? "Expand for editing and previous dates" : undefined}
                    aria-expanded={expanded === r.id}
                    onClick={() => expand(expanded === r.id ? null : r.id)}
                  >
                    {aurora && expanded !== r.id ? <Ellipsis size={23} /> : <ChevronDown size={17} />}
                  </button>
                </div>
              </div>
              {expanded === r.id && (
                <div className="routine-detail">
                  <div className="st-stack">
                    {aurora && (
                      <button
                        className="st-link"
                        style={{ alignSelf: "start" }}
                        onClick={() => setDraft({ record: r })}
                      >
                        <Pencil size={15} /> Edit routine
                      </button>
                    )}
                    <strong>
                      Schedule · Last 28 days ·{" "}
                      {r.weeklyTarget || r.archived
                        ? recorded + (recorded === 1 ? " check-in" : " check-ins")
                        : s.rate === null
                          ? "No scheduled completions"
                          : s.rate + "% completed"}
                    </strong>
                    {offSchedule > 0 && (
                      <small>
                        Saved days outside this schedule · {offSchedule}. Completed days still count toward linked goals.
                      </small>
                    )}
                    {r.archived ? (
                      <small>Reminders are paused. Saved checks still count toward linked goals.</small>
                    ) : r.weeklyTarget ? (
                      <>
                        <div className="routine-weeks" aria-label="Recent weekly targets" role="list">
                          {s.weeks.map((week) => (
                            <div key={week.start} role="listitem" data-met={week.complete}>
                              <small>{week.current ? "This week" : dayLabel(week.start)}</small>
                              <span>
                                {week.count} / {r.weeklyTarget} {week.complete && <Check size={14} />}
                              </span>
                            </div>
                          ))}
                        </div>
                        <small>
                          One check per day. Weeks at target extend your streak on Sunday or as soon as the
                          target is met. Best · {s.best} {s.best === 1 ? "week" : "weeks"}.
                        </small>
                      </>
                    ) : (
                      <small>
                        {s.done} done · {s.skips} skipped · {s.missed} missed · Best streak {s.best}
                      </small>
                    )}
                    <div className="st-tools">
                      <button className="st-link" onClick={() => go("time", "routine:" + r.id)}>
                        Track time
                      </button>
                      {data.goals
                        .filter((x) => x.data.routine === r.id && !x.data.archived)
                        .map(({ data: g }) => (
                          <button className="st-link" key={g.id} onClick={() => go("goals", g.id)}>
                            Goal · {g.title}
                          </button>
                        ))}
                      {!r.archived && (
                        <button className="st-link" onClick={() => go("goals", "routine:" + r.id)}>
                          Create linked goal
                        </button>
                      )}
                    </div>
                    {r.description && <p className="st-preserve">{r.description}</p>}
                    <small>
                      Select a date to change a check. Streaks follow your current schedule.{" "}
                      {r.weeklyTarget ? "Only completed days count." : "Skips preserve your streak."}
                    </small>
                  </div>
                  <CheckHistory
                    r={r}
                    today={today}
                    checks={data.checks}
                    time={data.time}
                    review={(date, state) => setLog({ date, r, state, rev: data.revision })}
                  />
                </div>
              )}
            </article>
          ))}
      </div>
      {draft && <RoutineEdit record={draft.record} close={() => setDraft(null)} />}
      {log && (
        <Modal title={log.r.title + " · " + dayLabel(log.date, true)} busy={busy} close={() => setLog(null)}>
          {log.rev !== data.revision && !busy && (
            <p role="status">Your records changed. Reopen this day to review its latest check.</p>
          )}
          {!scheduled(log.r.start, log.date, log.r.schedule) && (
            <p>
              This check falls outside your current schedule. Clearing it removes it from history and any
              linked goals. You cannot re-add it on this schedule.
            </p>
          )}
          <div className="st-tools">
            {(["done", "skip", "clear"] as const).map((item) => (
              <button
                key={item}
                className="st-btn"
                disabled={
                  busy ||
                  log.rev !== data.revision ||
                  (item === "clear" && log.state !== "done" && log.state !== "skip")
                }
                aria-pressed={item === log.state}
                onClick={async () => {
                  if (await check(log.r.id, log.date, item === "clear" ? null : item, log.rev)) {
                    if (item === "clear" && !scheduled(log.r.start, log.date, log.r.schedule))
                      clearedOutsideSchedule.current = log.r.id;
                    setLog(null);
                  }
                }}
              >
                {item === "clear" ? "Clear check" : item === "done" ? "Completed" : "Skip"}
              </button>
            ))}
          </div>
          <ErrorLine error={error} />
        </Modal>
      )}
    </>
  );
}
