import { useMemo, useState } from "react";
import { CalendarClock, CalendarDays, Check, ChevronRight, Clock3, Search } from "lucide-react";
import { taskBlock, taskMeta, type TaskBlock, type Todo } from "@shared/todos";
import { day as validDay } from "@shared/planner";
import { useCalendars, useTasks, useStudio, usePlannerData, shift, dayLabel } from "./state";
import { useSources } from "./connections";
import { Modal, ErrorLine, Load } from "./ui";
import { calendarCoverage } from "./calendar-coverage";
import { agendaFor } from "./agenda";
import { bookedSlots, findSlots, fits, overlaps, minuteNumber, wallTime } from "./time-slots";
import "./schedule.css";

type Initial = {
  id: string;
  title: string;
  day: string;
  minutes: number;
  block?: TaskBlock | null;
  more?: TaskBlock[];
  due?: string | null;
};
type Props = {
  initial: Initial;
  close: () => void;
  apply: (value: TaskBlock | null) => void;
  commit?: boolean;
  busy?: boolean;
  error?: string;
};
export function TaskSchedule({ initial, close, apply, commit = false, busy = false, error = "" }: Props) {
  const { today, now, prefs, timeZone } = useStudio();
  const calendars = useCalendars(),
    planner = usePlannerData(),
    connections = useSources(),
    tasks = useTasks();
  const [day, pick] = useState(initial.block?.day ?? initial.day);
  const [length, duration] = useState(
    initial.block
      ? minuteNumber(initial.block.until) - minuteNumber(initial.block.from)
      : initial.minutes > 0 && initial.minutes <= 720
        ? initial.minutes
        : 30,
  );
  const [from, start] = useState(initial.block?.from ?? "");
  const [consent, agree] = useState("");
  const valid = validDay.safeParse(day).success;
  const rows = useMemo(
    () =>
      valid
        ? agendaFor(
            day,
            ["events", "tasks"],
            calendars.data ?? [],
            tasks.data,
            [],
            planner.data,
            undefined,
            connections.data,
          )
        : [],
    [day, valid, calendars.data, tasks.data, planner.data, connections.data],
  );
  const blocks = useMemo(() => bookedSlots(rows, initial.id), [rows, initial.id]);
  const allDay = rows.filter((r) => r.kind === "events" && !r.time);
  const dataReady = !!(tasks.query.data && planner.data && connections.data && calendars.data);
  const loading = !dataReady && [tasks.query, planner, connections, calendars].some((q) => q.isPending);
  const warnings = valid
    ? calendarCoverage(day, calendars.data ?? [], connections.data?.sources ?? [], now, prefs.refresh)
    : [];
  const failed =
    !dataReady || calendars.isError || planner.isError || tasks.query.isError || connections.isError;
  const delayed = failed || warnings.length > 0;
  const busyAllDay = allDay.filter((r) => r.event && !r.event.free);
  const slots = valid && !delayed ? findSlots(day, blocks, length, prefs.startHour, prefs.endHour, now) : [];
  const actualStart = from || slots[0]?.from || "";
  const first = minuteNumber(actualStart),
    last = first + length;
  const block = {
    day,
    from: actualStart,
    until: Number.isInteger(last) && last < 1440 ? wallTime(last) : "",
  };
  const okay = taskBlock.safeParse(block).success && fits(block);
  const overlapsNow = okay
    ? Array.from(new Map(overlaps(blocks, first, last).map((b) => [b.id, b])).values())
    : [];
  const needsConsent = delayed || !!busyAllDay.length || !!overlapsNow.length;
  const signature = JSON.stringify([
    block,
    overlapsNow,
    failed,
    warnings,
    busyAllDay.map((r) => [r.id, r.title, r.label]),
  ]);
  function setDay(v: string) {
    pick(v);
    start("");
    agree("");
  }
  return (
    <Modal title="Schedule work" close={close} busy={busy} wide>
      <div className="st-stack ts-pick">
        <div className="ts-heading">
          <CalendarClock size={20} />
          <span>
            <strong>{initial.title || "New task"}</strong>
            <small>
              Local time block · {timeZone}
              {initial.due ? " · Due " + dayLabel(initial.due, true) : ""}
            </small>
          </span>
        </div>
        <div className="st-fields">
          <label>
            Work date
            <input
              type="date"
              min="2000-01-01"
              max="2199-12-31"
              value={day}
              onChange={(e) => setDay(e.target.value)}
            />
          </label>
          <label>
            Duration in minutes
            <input
              type="number"
              min="1"
              max="1439"
              step="1"
              value={length || ""}
              onChange={(e) => duration(Number(e.target.value))}
            />
          </label>
        </div>
        <div className="st-between">
          <div className="st-tools" role="group" aria-label="Set work date">
            {[today, shift(today, 1)].map((s, i) => (
              <button
                type="button"
                className="st-btn"
                key={s}
                onClick={() => setDay(s)}
                aria-pressed={day === s}
              >
                {i ? "Tomorrow" : "Today"}
              </button>
            ))}
          </div>
          <div className="st-tools" role="group" aria-label="Set duration">
            {[15, 30, 45, 60, 90].map((n) => (
              <button
                type="button"
                className="st-btn"
                key={n}
                onClick={() => duration(n)}
                aria-pressed={n === length}
              >
                {n}m
              </button>
            ))}
          </div>
        </div>
        {loading ? (
          <p role="status">Checking your calendar…</p>
        ) : (
          <>
            <div className="ts-times">
              {valid && !!blocks.length && (
                <div className="ts-lane" aria-label="Time reserved on this date" role="img">
                  {blocks.map((b, i) => (
                    <i
                      key={i}
                      style={{ left: b.start / 14.4 + "%", width: (b.end - b.start) / 14.4 + "%" }}
                    />
                  ))}
                  {okay && (
                    <b
                      data-warn={!!overlapsNow.length}
                      style={{ left: first / 14.4 + "%", width: length / 14.4 + "%" }}
                    />
                  )}
                </div>
              )}
              <div className="st-between">
                <strong>{delayed ? "Check availability" : "Suggested times"}</strong>
                <small>
                  Workday · {wallTime(prefs.startHour * 60)}–{wallTime(prefs.endHour * 60)}
                </small>
              </div>
              {slots.length ? (
                <div className="st-tools">
                  {slots.map((s) => (
                    <button
                      type="button"
                      key={s.from}
                      className="st-btn"
                      aria-pressed={s.from === actualStart}
                      onClick={() => start(s.from)}
                    >
                      {s.from}–{s.until}
                    </button>
                  ))}
                </div>
              ) : (
                <small>
                  {!valid
                    ? "Choose a valid date."
                    : delayed
                      ? "Some calendars couldn’t be checked. Enter a time manually after checking your schedule."
                      : "No matching gap during work hours. Try another date or choose a start below."}
                </small>
              )}
              {!delayed && (
                <small>
                  Visible calendars and tasks · Free events stay open. Start-only events reserve 15 minutes.
                </small>
              )}
              {!!allDay.length && (
                <small>
                  All day ·{" "}
                  {allDay
                    .map(
                      (e) => e.title + (e.event?.free ? " (free)" : e.event?.tentative ? " (tentative)" : ""),
                    )
                    .slice(0, 3)
                    .join(", ")}
                  {allDay.length > 3 ? " +" + (allDay.length - 3) : ""}
                </small>
              )}
              {warnings.length > 0 && (
                <p className="st-warn" role="status">
                  {warnings
                    .slice(0, 3)
                    .map((w) => w.name + " · " + w.why)
                    .join(" / ")}
                  {warnings.length > 3 ? " +" + (warnings.length - 3) : ""}
                </p>
              )}
            </div>
            <div className="st-fields ts-range">
              <label>
                Start time
                <input type="time" value={actualStart} onChange={(e) => start(e.target.value)} />
              </label>
              <div className="ts-end">
                <Clock3 size={15} />
                {okay ? actualStart + "–" + block.until : "Choose a start and end on the same day"}
              </div>
            </div>
            {valid && !!from && !okay && (
              <small className="st-warn">Choose a same-day time outside any skipped or repeated hour.</small>
            )}

            {initial.due && day > initial.due && (
              <small className="st-warn">This is after the due date. The due date will stay the same.</small>
            )}
            {initial.more?.length ? <div className="st-warn">
              <strong>Changing or removing this time replaces all {1 + initial.more.length} sessions for this task.</strong>
              <details><summary>Other project sessions</summary>
              {initial.more.map(b => <p key={b.day + b.from}>{dayLabel(b.day, true)} · {b.from}–{b.until}</p>)}</details>
            </div> : <small>Only the time block changes. No invitations are sent.</small>}
          </>
        )}
        <ErrorLine error={error} />
        <footer className="st-actions">
          {needsConsent && okay && (
            <div className="ts-conflict" role="status">
              {!!busyAllDay.length && (
                <strong>Check the all-day event{busyAllDay.length !== 1 ? "s" : ""} before booking.</strong>
              )}
              {!!overlapsNow.length && (
                <strong>
                  Overlaps{" "}
                  {overlapsNow
                    .slice(0, 3)
                    .map((b) => b.title)
                    .join(", ")}
                  {overlapsNow.length > 3 ? " and " + (overlapsNow.length - 3) + " more" : ""}
                </strong>
              )}
              <label className="st-check">
                <input
                  type="checkbox"
                  checked={consent === signature}
                  onChange={(e) => agree(e.target.checked ? signature : "")}
                />{" "}
                {delayed || busyAllDay.length
                  ? overlapsNow.length
                    ? "I checked availability and accept this overlap"
                    : "I checked availability for this time"
                  : "Allow this overlap"}
              </label>
            </div>
          )}
          {initial.block && (
            <button type="button" className="st-link danger" disabled={busy} onClick={() => apply(null)}>
              {initial.more?.length ? "Remove all sessions" : "Remove block"}
            </button>
          )}
          <button type="button" className="st-btn" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button
            type="button"
            className="st-btn primary"
            disabled={loading || busy || !okay || (needsConsent && consent !== signature)}
            onClick={() => apply(block)}
          >
            <Check size={16} /> {commit ? "Schedule task" : "Use time"}
          </button>
        </footer>
      </div>
    </Modal>
  );
}

export function ScheduleExisting({
  day,
  close,
  task,
}: {
  day: string;
  close: (picked?: string) => void;
  task?: Todo;
}) {
  const { query, data, busy, save, error, setError } = useTasks();
  const [search, filter] = useState("");
  const [selected, pick] = useState<{ task: Todo; revision: number } | undefined>(() =>
    task ? { task, revision: data.revision } : undefined,
  );
  const [limit, more] = useState(15);
  if (selected) {
    const t = selected.task;
    const stale = selected.revision !== data.revision;
    return (
      <TaskSchedule
        initial={{
          id: t.id,
          title: t.title,
          day,
          minutes: t.meta?.minutes ?? 0,
          block: t.meta?.block,
          more: t.booking?.more,
          due: t.dueDate,
        }}
        commit
        busy={busy}
        error={stale ? "Your task list changed. Cancel and select the task again." : error}
        close={() => {
          if (task) close();
          else pick(undefined);
          setError("");
        }}
        apply={async (block) => {
          if (
            !stale &&
            (await save(
              {
                action: "edit",
                id: t.id,
                title: t.title,
                project: t.project,
                dueDate: t.dueDate,
                repeat: t.repeat ?? null,
                meta: taskMeta.parse({ ...t.meta, block }),
              },
              selected.revision,
            ))
          )
            close(block?.day ?? day);
        }}
      />
    );
  }
  const matches = data.items.filter(
    (t) => !t.completedAt && (t.title + " " + t.project).toLowerCase().includes(search.trim().toLowerCase()),
  );
  const priority = (t: Todo) => (t.meta?.planned === day ? 0 : t.dueDate === day ? 1 : t.meta?.block ? 3 : 2);
  matches.sort((a, b) => priority(a) - priority(b) || (a.dueDate ?? "z").localeCompare(b.dueDate ?? "z"));
  return (
    <Modal title="Schedule a task" close={() => close()}>
      <div className="st-stack">
        <label className="ts-search">
          <Search size={16} /> Find an open task
          <input
            data-focus
            type="search"
            value={search}
            onChange={(e) => filter(e.target.value)}
            placeholder="Task or project"
          />
        </label>
        <Load query={query} />
        {matches.slice(0, limit).map((t) => (
          <button
            key={t.id}
            type="button"
            className="ts-task"
            onClick={() => pick({ task: t, revision: data.revision })}
          >
            <CalendarDays size={16} />
            <span>
              <strong>{t.title}</strong>
              <small>
                {[
                  t.project,
                  t.meta?.block
                    ? "Scheduled " + dayLabel(t.meta.block.day) + " · " + t.meta.block.from
                    : t.meta?.planned
                      ? "Planned " + dayLabel(t.meta.planned)
                      : "",
                  t.dueDate ? "Due " + dayLabel(t.dueDate) : "",
                ]
                  .filter(Boolean)
                  .join(" · ") || "Inbox"}
              </small>
            </span>
            <ChevronRight size={15} />
          </button>
        ))}
        {!matches.length && query.data && (
          <p>{search ? "No matching tasks." : "Create or import a task first."}</p>
        )}
        {matches.length > limit && (
          <button type="button" className="st-link" onClick={() => more(limit + 25)}>
            Show more tasks
          </button>
        )}
      </div>
    </Modal>
  );
}
