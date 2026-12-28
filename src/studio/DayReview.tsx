import { useMemo, useState, type ReactNode } from "react";
import { CalendarDays, Check, CircleCheck, Repeat2, Moon, Sunset } from "lucide-react";
import { carryPlan, planChanges, reviewRoutines, reviewTasks } from "../lib/day-review";
import { nextDay } from "../lib/task-list";
import { calendarClock } from "../lib/zoned";
import { agendaFor, agendaTime } from "./agenda";
import { calendarCoverage } from "./calendar-coverage";
import { useSources } from "./connections";
import {
  dayLabel,
  useCalendars,
  useDeadlines,
  usePlannerData,
  usePlanner,
  useStudio,
  useTasks,
  useTodoData,
} from "./state";
import type { Item } from "@shared/planner";
import { logged } from "./TimeSummary";
import { EditTime } from "./EditTime";
import { ReviewTime } from "./ReviewTime";
import { Modal } from "./ui";
import "./day-plan.css";

export function DayReviewButton({ disabled = false }: { disabled?: boolean }) {
  const [open, show] = useState(false);
  return (
    <>
      <button
        type="button"
        className="st-link dr-launch"
        aria-haspopup="dialog"
        disabled={disabled}
        onClick={() => show(true)}
      >
        <Sunset size={16} aria-hidden /> Review today
      </button>
      {open && <DayReview close={() => show(false)} />}
    </>
  );
}

function Rows<T>({ items, render, name }: { items: T[]; render: (item: T) => ReactNode; name: string }) {
  const [limit, more] = useState(8);
  return (
    <div>
      {items.slice(0, limit).map(render)}
      {items.length > limit && (
        <button className="st-link" type="button" onClick={() => more(limit + 20)}>
          More {name} · {limit} of {items.length}
        </button>
      )}
    </div>
  );
}

function Tomorrow({ day }: { day: string }) {
  const { prefs, now, timeZone } = useStudio();
  const events = prefs.agenda.includes("events");
  const connected = events || prefs.agenda.includes("connected");
  const deadlines = prefs.agenda.includes("deadlines");
  const calendars = useCalendars(events);
  const sources = useSources(connected);
  const dates = useDeadlines(deadlines);
  const planner = usePlannerData();
  const tasks = useTodoData();
  const rows = useMemo(
    () =>
      agendaFor(
        day,
        prefs.agenda,
        calendars.data ?? [],
        tasks.data,
        dates.data?.items,
        planner.data,
        undefined,
        sources.data,
      ),
    [day, timeZone, prefs.agenda, calendars.data, tasks.data, dates.data, planner.data, sources.data],
  );
  const gaps = events
    ? calendarCoverage(day, calendars.data ?? [], sources.data?.sources ?? [], now, prefs.refresh)
    : [];
  const queries = [
    tasks,
    planner,
    ...(events ? [calendars] : []),
    ...(connected ? [sources] : []),
    ...(deadlines ? [dates] : []),
  ];
  const failed = queries.filter((q) => q.isError);
  const loading = queries.some((q) => q.isPending);
  return (
    <section className="dp-tasks dr-agenda" aria-label="Tomorrow’s agenda">
      <div className="dp-between">
        <strong>
          <CalendarDays size={16} aria-hidden />{" "}
          {day === nextDay(calendarClock.day(now)) ? "Tomorrow" : "Agenda"}
        </strong>
        <small>{dayLabel(day)}</small>
      </div>
      {loading && <small role="status">Loading tomorrow’s agenda…</small>}
      {!!failed.length && (
        <small role="alert">
          Some agenda items couldn’t load.{" "}
          <button type="button" className="st-link" onClick={() => failed.forEach((q) => void q.refetch())}>
            Retry agenda
          </button>
        </small>
      )}
      {!!gaps.length && (
        <small className="st-warn">Calendar may be incomplete · {gaps.map((g) => g.name).join(", ")}</small>
      )}
      {!events && <small>Events are hidden in your calendar settings.</small>}
      {!loading && !failed.length && !gaps.length && !rows.length && (
        <small>No items on your visible calendars.</small>
      )}
      <Rows
        items={rows}
        name="agenda items"
        render={(r) => (
          <div key={r.kind + ":" + r.id + (r.scheduled ? r.time : "")} className="dp-item dr-event">
            <small>
              {agendaTime(r)}
              {r.end && "–" + r.end}
            </small>
            <div className="dp-label">
              {r.title}
              <small>{[r.label, r.location].filter(Boolean).join(" · ")}</small>
            </div>
          </div>
        )}
      />
    </section>
  );
}

type Selection = { ids: string[]; revision: number; day: string };
type Plan = NonNullable<ReturnType<typeof carryPlan>>;

function DayReview({ close }: { close: () => void }) {
  const { today, timeZone } = useStudio();
  const { query, data, busy: planning, error, setError, save, hasPending } = useTasks();
  const ledger = usePlanner();
  const planner = ledger.query;
  const busy = planning || ledger.busy;
  const [logging, log] = useState(false);
  const [entry, savedEntry] = useState<Item<"time">>();
  const [picked, pick] = useState<Selection>();
  // Keep the approved batch unchanged if a response is lost after the server commits.
  const [retry, setRetry] = useState<Plan>();
  const [saved, receipt] = useState<Plan>();
  const tasks = useMemo(() => reviewTasks(data.items, today), [data.items, today, timeZone]);
  const routines = useMemo(
    () => (planner.data ? reviewRoutines(planner.data, today) : []),
    [planner.data, today],
  );
  const done = routines.filter((r) => r.result === "done").length;
  const tomorrow = nextDay(today);
  const original = !query.isError && data.originalDays?.find((d) => d.day === today);
  const changes = useMemo(
    () => (original ? planChanges(original, data.items) : []),
    [original, data.items, timeZone],
  );
  const finishedOriginal = useMemo(() => {
    if (!original) return 0;
    const finished = new Set(data.items.filter((t) => t.completedAt).map((t) => t.id));
    return original.tasks.filter((t) => finished.has(t.id)).length;
  }, [original, data.items]);
  const stale = !!picked?.ids.length && (picked.day !== today || picked.revision !== data.revision);
  const selected = picked?.ids ?? [];
  const plan = carryPlan(today, selected, tasks);
  const locked = busy || !!stale || query.isError;
  function reset() {
    pick(undefined);
    setError("");
  }
  async function commit(command: Plan) {
    if (!picked || busy) return;
    if (!retry && (locked || calendarClock.day(Date.now()) !== picked.day)) {
      setError("The day changed. Reopen the review to see the new date.");
      return;
    }
    const ok = await save(command, picked.revision);
    setRetry(!ok && hasPending() ? command : undefined);
    if (ok) {
      reset();
      receipt(command);
    }
  }
  return (
    <Modal title="Review today" close={close} busy={busy}>
      {logging && (
        <EditTime initial={{ title: "", project: "" }} close={() => log(false)} onSaved={savedEntry} />
      )}
      {saved ? (
        <div className="dp-stack dr-review">
          <div className="dp-head" role="status">
            <Check size={20} aria-hidden />
            <div>
              <strong>
                {saved.selected.length} {saved.selected.length === 1 ? "task" : "tasks"} planned for{" "}
                {dayLabel(saved.day)}
              </strong>
              <small>Deadlines and time blocks stayed in place.</small>
            </div>
          </div>
          <Tomorrow day={saved.day} />
          <button className="st-btn primary" type="button" autoFocus onClick={close}>
            Done
          </button>
        </div>
      ) : retry ? (
        <div className="dp-stack">
          <p role="alert">
            Atlas couldn’t confirm the save for {dayLabel(retry.day)}. Check the original request before
            planning again.
          </p>
          <button
            className="st-btn primary"
            type="button"
            autoFocus
            disabled={busy}
            onClick={() => void commit(retry)}
          >
            {busy ? "Checking…" : "Retry original save"}
          </button>
        </div>
      ) : (
        <div className="dp-stack dp-plan dr-review">
          <div className="dp-body dp-stack" key={today}>
            {query.isPending && <small role="status">Loading your tasks…</small>}
            {query.isError && (
              <small role="alert">
                Couldn’t refresh tasks.{" "}
                <button type="button" className="st-link" onClick={() => void query.refetch()}>
                  Retry tasks
                </button>
              </small>
            )}
            {query.data && (
              <div className="dp-head">
                <Moon size={21} aria-hidden />
                <div className="grow">
                  <strong>
                    {dayLabel(today)} · {tasks.completed.length} completed
                  </strong>
                  <small>
                    {tasks.unfinished.length
                      ? tasks.unfinished.length + " unfinished in My Day"
                      : "My Day is clear."}
                  </small>
                </div>
                {original && (
                  <div className="dr-original-meter">
                    <small>Original tasks completed</small>
                    <div className="dp-between">
                      <span className="dr-meter" aria-hidden>
                        <i style={{ width: (100 * finishedOriginal) / original.tasks.length + "%" }} />
                      </span>
                      <strong>
                        {finishedOriginal} of {original.tasks.length}
                      </strong>
                    </div>
                  </div>
                )}
              </div>
            )}
            <div className="dp-columns dr-columns" data-split="true">
              <div className="dp-stack dr-today">
                {planner.data && !planner.isError && (
                  <ReviewTime
                    ledger={ledger}
                    today={today}
                    tasksReady={!!query.data && !query.isError}
                    todos={data}
                    disabled={busy || !query.data || query.isError}
                    saved={entry}
                    add={() => {
                      savedEntry(undefined);
                      log(true);
                    }}
                  />
                )}
                {planner.isPending && <small role="status">Loading time and routines…</small>}
                {planner.isError && (
                  <small role="alert">
                    Couldn’t refresh time and routines.{" "}
                    <button className="st-link" type="button" onClick={() => void planner.refetch()}>
                      Retry time and routines
                    </button>
                  </small>
                )}
              </div>
              <div className="dp-stack dr-next">
                {original && (
                  <section className="dr-original" aria-label="Original plan changes">
                    <div className="dp-between">
                      <strong>Since the first plan</strong>
                      <small>
                        {calendarClock.day(original.savedAt) !== today &&
                          dayLabel(calendarClock.day(original.savedAt)) + " · "}
                        {calendarClock.minute(original.savedAt)}
                      </small>
                    </div>
                    {!changes.length && <small>No changes to tasks or estimates.</small>}
                    <Rows
                      name="changes"
                      items={changes}
                      render={(change) => (
                        <div className="dp-item" key={change.id}>
                          <span className="dp-label">
                            {change.title}
                            {change.previous !== undefined && change.previous !== change.minutes && (
                              <small>
                                {change.previous ? logged(change.previous) : "No estimate"} →{" "}
                                {change.minutes ? logged(change.minutes) : "No estimate"}
                              </small>
                            )}
                          </span>
                          <small>
                            {change.status ?? "Revised"}
                            {change.day && " · " + dayLabel(change.day)}
                          </small>
                        </div>
                      )}
                    />
                  </section>
                )}
                {query.data && !!tasks.completed.length && (
                  <details className="dp-current">
                    <summary>
                      <CircleCheck size={17} aria-hidden /> Completed today
                      <small>{tasks.completed.length}</small>
                    </summary>
                    <Rows
                      items={tasks.completed}
                      name="completed tasks"
                      render={(t) => (
                        <div className="dp-item" key={t.id}>
                          <Check size={15} aria-hidden />
                          <span className="dp-label">{t.title}</span>
                          <small>{calendarClock.minute(t.completedAt!)}</small>
                        </div>
                      )}
                    />
                  </details>
                )}
                {planner.data &&
                  (routines.length ? (
                    <details className="dp-current">
                      <summary>
                        <Repeat2 size={17} aria-hidden /> Routines
                        <span className="dr-meter" aria-hidden>
                          <i style={{ width: (100 * done) / routines.length + "%" }} />
                        </span>
                        <small>
                          {done} of {routines.length} done
                        </small>
                      </summary>
                      <Rows
                        items={routines}
                        name="routines"
                        render={(r) => (
                          <div className="dp-item" key={r.id}>
                            <span className="dp-label">{r.title}</span>
                            <small>
                              {r.result === "done" ? "Done" : r.result === "skip" ? "Skipped" : "Open"}
                            </small>
                          </div>
                        )}
                      />
                    </details>
                  ) : (
                    <small>No routines scheduled today.</small>
                  ))}
                {!!tasks.unfinished.length && (
                  <section className="dp-tasks dr-carry" aria-label="Unfinished in My Day">
                    {tasks.unfinished.length === tasks.reserved.size ? (
                      <strong>Already scheduled</strong>
                    ) : (
                      <>
                        <div className="dp-between">
                          <strong>Plan for tomorrow</strong>
                          <small role="status">{selected.length} selected</small>
                        </div>
                        <small>Choose what to carry forward. Deadlines and time blocks stay fixed.</small>
                      </>
                    )}
                    <Rows
                      items={tasks.unfinished}
                      name="unfinished tasks"
                      render={(t) => {
                        const future = tasks.reserved.get(t.id);
                        const checked = selected.includes(t.id);
                        const detail = [
                          future &&
                            (future === tomorrow
                              ? "Already planned for tomorrow"
                              : "Planned " + dayLabel(future)),
                          t.project,
                          t.dueDate &&
                            "Due " +
                              (t.dueDate === today ? "today" : dayLabel(t.dueDate)) +
                              (t.meta?.time ? " " + t.meta.time : ""),
                          t.external && "Local copy",
                        ]
                          .filter(Boolean)
                          .join(" · ");
                        const title = (
                          <span className="dp-label">
                            {t.title}
                            {detail && <small>{detail}</small>}
                          </span>
                        );
                        return future ? (
                          <div key={t.id} className="dp-item dr-reserved">
                            <CalendarDays size={16} aria-hidden />
                            {title}
                          </div>
                        ) : (
                          <label className="dp-item dr-check" key={t.id}>
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={locked || (!checked && selected.length >= 500)}
                              onChange={() => {
                                pick({
                                  day: today,
                                  revision: data.revision,
                                  ids: checked ? selected.filter((id) => id !== t.id) : [...selected, t.id],
                                });
                                setError("");
                              }}
                            />
                            <span className="dr-box" aria-hidden>
                              <Check size={14} />
                            </span>
                            {title}
                          </label>
                        );
                      }}
                    />
                    {selected.length >= 500 && <small>Save this group before selecting more.</small>}
                  </section>
                )}
                <Tomorrow day={tomorrow} />
              </div>
            </div>
          </div>
          {stale && !busy ? (
            <small role="alert">
              The date or tasks changed.{" "}
              <button className="st-link" type="button" onClick={reset}>
                Review again
              </button>
            </small>
          ) : (
            error && <small role="alert">{error}</small>
          )}
          <div className="dp-between st-actions">
            <button type="button" className="st-link" disabled={busy} onClick={close}>
              {selected.length ? "Cancel" : "Close"}
            </button>
            {tasks.unfinished.length > tasks.reserved.size && (
              <button
                type="button"
                className="st-btn primary"
                disabled={!plan || locked}
                onClick={() => plan && void commit(plan)}
              >
                {busy ? "Saving…" : "Carry forward" + (selected.length ? " · " + selected.length : "")}
              </button>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
