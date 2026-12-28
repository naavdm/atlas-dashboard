import { useDraftProject, usePlannerDraft } from "./DraftGuard";
import { calendarCoverage } from "./calendar-coverage";
import { counted } from "@shared/wording";
import { useEffect, useRef, useState } from "react";
import { ScheduleExisting } from "./TaskSchedule";
import { CalendarExport } from "./CalendarExport";
import { Download, CalendarClock, CalendarDays, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { HomeDeadlines } from "../components/home/HomeDeadlines";
import { AgendaList, useCalendarControl, useSchedule } from "../components/home/HomeCalendar";
import { TaskRepeat } from "../components/home/TaskRepeat";
import { dayNames, weekday, scheduled } from "@shared/recurrence";
import type { Item, Occurrence } from "@shared/planner";
import type { Todo } from "@shared/todos";
import { dayLabel, go, shift, usePlanner, useStudio, useTodoData } from "./state";
import type { RouteProps } from "./Navigation";
import { agendaLabels, type Layer } from "./agenda";
import { SaveForm, ErrorLine, FormActions, Modal, Panel, ProjectField, Segments, Title, ColorPicker } from "./ui";
import { TaskEdit } from "./TaskEdit";

type Event = Item<"events">;
function EditEvent({
  event,
  date,
  close,
  on,
}: {
  event?: Event;
  date: string;
  close: () => void;
  on?: string;
}) {
  const { today } = useStudio();
  const { data, save, error, busy, setError } = usePlanner();
  const todos = useTodoData();
  const { revision, conflict } = usePlannerDraft(data, "events", event, close, () => setError(""));
  const selectedProject = useDraftProject(event?.project ?? "", todos.data);
  const [series, setSeries] = useState<Event>(
    () =>
      event ?? {
        title: "",
        day: date,
        id: crypto.randomUUID(),
        project: "",
        location: "",
        from: null,
        until: null,
        color: "ocean",
        repeat: null,
        ends: null,
      },
  );
  const single = !!(
    event?.repeat &&
    on &&
    scheduled(event.day, on, event.repeat) &&
    (!event.ends || on <= event.ends)
  );
  const [mode, scope] = useState<"one" | "all">(single ? "one" : "all");
  const changed = event?.exceptions?.find((x) => x.on === on);
  const [occurrence, changeOne] = useState<Event>(() => ({ ...series, day: on ?? date, ...changed?.value }));
  const one = single && mode === "one";
  const e = one ? occurrence : series;
  const patch = (change: Partial<Event>) => (one ? changeOne : setSeries)({ ...e, ...change });
  async function updateOne(value: Occurrence | null | "reset") {
    if (!event || !on || conflict || busy || selectedProject.blocked) return;
    const exceptions = event.exceptions?.filter((x) => x.on !== on) ?? [];
    if (value !== "reset") exceptions.push({ on, value });
    if (exceptions.length > 366)
      return setError("This series has reached 366 exceptions. Restore an earlier date first.");
    if (
      await save(
        {
          action: "events",
          data: { ...event, exceptions, project: selectedProject.name },
          projectId: selectedProject.id,
        },
        revision,
      )
    )
      close();
  }
  return (
    <Modal title={event ? "Edit local event" : "New local event"} close={close} busy={busy}>
      <SaveForm busy={busy}
        className="st-stack"
        onSubmit={async (ev) => {
          ev.preventDefault();
          if (conflict || busy || selectedProject.blocked) return;
          if (e.until && (!e.from || e.until <= e.from))
            return setError("Enter a start time before the end time.");
          if (one) {
            const { title, day, from, until, location } = e;
            return updateOne({ title, day, from, until, location });
          }
          if (
            e.exceptions?.some(
              (x) => !e.repeat || (e.ends && e.ends < x.on) || !scheduled(e.day, x.on, e.repeat),
            )
          )
            return setError(
              "The new schedule excludes a changed date. Restore that date first or keep the current schedule.",
            );
          if (e.ends && e.ends < e.day) return setError("Choose a later end date.");
          if (
            await save(
              {
                action: "events",
                data: { ...e, project: selectedProject.name },
                projectId: selectedProject.id,
              },
              revision,
            )
          )
            close();
        }}
      >
        {single && (
          <Segments
            label="Edit scope"
            value={mode}
            select={(v) => {
              scope(v);
              setError("");
            }}
            values={{ one: "This occurrence", all: "Entire series" }}
          />
        )}
        {one && on && (
          <small>Scheduled for {dayLabel(on, true)}. Other dates keep their original schedule.</small>
        )}
        <label>
          Event title
          <input
            data-focus
            required
            value={e.title}
            maxLength={100}
            onChange={(ev) => patch({ title: ev.target.value })}
          />
        </label>
        <label>
          Date
          <input
            type="date"
            min="2000-01-01"
            max="2199-12-31"
            required
            value={e.day}
            onChange={(ev) => {
              const day = ev.target.value;
              patch({
                day,
                repeat: day && e.repeat?.unit === "month" ? { ...e.repeat, day: +day.slice(-2) } : e.repeat,
              });
            }}
          />
        </label>
        <div className="st-fields">
          <label>
            From
            <input
              type="time"
              value={e.from ?? ""}
              onChange={(ev) => patch({ from: ev.target.value || null })}
            />
          </label>
          <label>
            Until
            <input
              type="time"
              value={e.until ?? ""}
              onChange={(ev) => patch({ until: ev.target.value || null })}
            />
          </label>
        </div>
        <small>Leave both times empty for an all-day event. Times follow your Atlas time zone.</small>
        <label>
          Location
          <input value={e.location} maxLength={180} onChange={(ev) => patch({ location: ev.target.value })} />
        </label>
        {one ? (
          <div className="st-tools">
            <button type="button" className="st-btn" disabled={busy} onClick={() => void updateOne(null)}>
              Skip this occurrence
            </button>
            {changed && (
              <button
                type="button"
                className="st-btn"
                disabled={busy}
                onClick={() => void updateOne("reset")}
              >
                Restore original
              </button>
            )}
          </div>
        ) : (
          <>
            <ProjectField
              data={todos.data ?? { items: [], revision: 0 }}
              value={selectedProject.name}
              change={selectedProject.select}
            />
            <TaskRepeat
              today={today}
              dueDate={e.day || today}
              repeat={e.repeat}
              onChange={(repeat) => patch({ repeat, ends: repeat ? e.ends : null })}
              disabled={busy}
            />
            {e.repeat && (
              <label>
                Repeat through
                <input
                  type="date"
                  min={e.day}
                  max="2199-12-31"
                  value={e.ends ?? ""}
                  onChange={(ev) => patch({ ends: ev.target.value || null })}
                />
              </label>
            )}
            <ColorPicker value={e.color} change={(color) => patch({ color })} />
            {!!e.exceptions?.length && (
              <div className="st-stack">
                <small>
                  Changes to individual dates are preserved. Restore a date here and save the series to undo
                  its change.
                </small>
                {e.exceptions.map((x) => (
                  <div key={x.on} className="st-between">
                    <small>
                      {dayLabel(x.on, true)} ·{" "}
                      {x.value ? "Changed to " + dayLabel(x.value.day, true) : "Skipped"}
                    </small>
                    <button
                      type="button"
                      className="st-link"
                      aria-label={"Restore " + x.on}
                      onClick={() => patch({ exceptions: e.exceptions?.filter((v) => v.on !== x.on) })}
                    >
                      Restore
                    </button>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
        {selectedProject.notice}
        {conflict ?? (
          <FormActions
            disabled={selectedProject.blocked}
            key={mode}
            busy={busy}
            error={error}
            save={one ? "Save occurrence" : event ? "Save event" : "Add event"}
            message={event?.repeat ? "Delete this event series?" : "Delete event?"}
            remove={
              event && !one
                ? async () => {
                    if (await save({ action: "remove", collection: "events", id: e.id }, revision)) close();
                  }
                : undefined
            }
          />
        )}
      </SaveForm>
    </Modal>
  );
}
function monthStart(day: string, n: number) {
  return new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 10);
}
export function CalendarPage({ detail }: RouteProps) {
  const { workspace, prefs, configure, today, now } = useStudio();
  const { items, tools, dialog, status, delayed, setSettings, cloud, linked } = useCalendarControl();
  const schedule = useSchedule(items);
  const { data, query } = usePlanner();
  const [scheduling, scheduleTime] = useState(false);
  const [exporting, showExport] = useState(false);
  const [selected, pick] = useState(today);
  const [view, setView] = useState<"month" | "week">("month");
  const [task, editTask] = useState<{ task?: Todo } | null>(null);
  const [event, editEvent] = useState<{ event?: Event; on?: string } | null>(null);
  const [handled, setHandled] = useState("");
  const deadlineButton = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!detail) {
      setHandled("");
      return;
    }
    if (detail === handled || !query.data) return;
    const [day, id, on] = detail.split("~");
    if (detail === "new") editEvent({});
    else if (
      /^(20|21)\d\d-\d\d-\d\d$/.test(day) &&
      Number.isFinite(Date.parse(day)) &&
      new Date(day).toISOString().slice(0, 10) === day
    ) {
      pick(day);
      if (id) {
        const current = data.events.find((r) => r.data.id === id);
        if (current)
          editEvent({
            event: current.data,
            on: on && /^\d{4}-\d\d-\d\d$/.test(on) && Number.isFinite(Date.parse(on)) ? on : undefined,
          });
      }
    }
    setHandled(detail);
  }, [detail, query.data, handled]);
  const selectDay = (d: string) => {
    const day = d < "2000-01-01" ? "2000-01-01" : d > "2199-12-31" ? "2199-12-31" : d;
    pick(day);
    if (detail !== day) go("calendar", day);
  };
  const clear = () => {
    editTask(null);
    editEvent(null);
    if (detail && detail !== selected) go("calendar", selected);
  };
  const firstDay = prefs.firstDay === "mon" ? 0 : 6;
  const start = view === "week" ? selected : monthStart(selected, 0);
  const first = shift(start, -((weekday(start) - firstDay + 7) % 7));
  const size =
    view === "week" ? 7 : Math.ceil((Date.parse(monthStart(start, 1)) - Date.parse(first)) / 604800000) * 7;
  const days = Array.from({ length: size }, (_, i) => shift(first, i));
  const rows = schedule.rows(selected);
  const gaps = prefs.agenda.includes("events")
    ? calendarCoverage(selected, items, cloud, now, prefs.refresh)
    : [];
  const change = (n: number) =>
    selectDay(view === "month" ? monthStart(selected, n) : shift(selected, 7 * n));
  const longDay = new Date(selected + "T12:00:00").toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
  });
  return (
    <>
      <Title
        icon={CalendarDays}
        title="Calendar"
        tools={
          <>
            <button className="st-btn" onClick={() => showExport(true)}>
              <Download size={15} />
              Export calendar
            </button>
            <button
              type="button"
              className="st-btn"
              onClick={() => scheduleTime(true)}
              disabled={!schedule.tasks.query.data}
            >
              <CalendarClock size={16} /> Schedule task
            </button>
            <button className="st-btn" onClick={() => editTask({})} disabled={!schedule.tasks.query.data}>
              <Plus size={16} />
              Task
            </button>
            <button className="st-btn primary" onClick={() => editEvent({})} disabled={!query.data}>
              <Plus size={16} />
              New event
            </button>
          </>
        }
      >
        {longDay} · {counted(rows.length, "item")}
      </Title>
      <div className="st-split asym st-calendar">
        <Panel
          title={new Date(selected + "T12:00:00").toLocaleDateString(undefined, {
            month: "long",
            year: "numeric",
          })}
          tools={
            <div className="st-tools">
              <button
                className="st-icon"
                aria-label="Previous period"
                disabled={view === "month" ? selected < "2000-02-01" : selected === "2000-01-01"}
                onClick={() => change(-1)}
              >
                <ChevronLeft size={16} />
              </button>
              <button className="st-btn" onClick={() => selectDay(today)}>
                Today
              </button>
              <button
                className="st-icon"
                aria-label="Next period"
                disabled={view === "month" ? selected >= "2199-12-01" : selected === "2199-12-31"}
                onClick={() => change(1)}
              >
                <ChevronRight size={16} />
              </button>
              <Segments
                label="Calendar range"
                values={{ month: "Month", week: "Week" }}
                value={view}
                select={setView}
              />
            </div>
          }
        >
          <div className="st-days" data-mode={view}>
            {dayNames.map((_, i) => (
              <small key={i}>{dayNames[(i + firstDay) % 7]}</small>
            ))}
            {days.map((date) => {
              const entries = schedule.rows(date);
              const max = view === "week" ? 12 : 3;
              return (
                <button
                  key={date}
                  data-outside={date.slice(0, 7) !== selected.slice(0, 7)}
                  aria-current={date === today ? "date" : undefined}
                  aria-pressed={selected === date}
                  aria-label={dayLabel(date, true) + " · " + counted(entries.length, "item")}
                  disabled={date < "2000-01-01" || date > "2199-12-31"}
                  onClick={() => selectDay(date)}
                >
                  <b>{Number(date.slice(-2))}</b>
                  <span>
                    {entries.slice(0, max).map((e, i) => (
                      <span key={i} data-color={e.color} title={e.title}>
                        {e.title}
                      </span>
                    ))}
                  </span>
                  {entries.length > max && <small>+{entries.length - max}</small>}
                </button>
              );
            })}
          </div>
          <div className="st-tools" role="group" aria-label="Agenda layers">
            {(Object.keys(agendaLabels) as Layer[]).map((k) => (
              <button
                className="st-btn"
                key={k}
                aria-pressed={prefs.agenda.includes(k)}
                onClick={() =>
                  configure({
                    agenda: prefs.agenda.includes(k)
                      ? prefs.agenda.filter((x) => x !== k)
                      : [...prefs.agenda, k],
                  })
                }
              >
                {agendaLabels[k]}
              </button>
            ))}
          </div>
          <small>
            These filters also apply to Home. Connected tasks show due dates for uncopied items. Connected
            calendars show up to 35 days ahead and keep a short recent history.
          </small>
        </Panel>
        <div className="st-stack">
          <Panel className="cal-panel" title={longDay} tools={tools}>
            <div className="cal-agenda">
              <AgendaList
                rows={rows}
                day={selected}
                schedule={schedule}
                onOpen={(row) => {
                  if (row.task) editTask({ task: row.task });
                  else if (row.kind === "events")
                    editEvent({ event: data.events.find((r) => r.data.id === row.series)?.data, on: row.on });
                  else if (row.kind === "deadlines") deadlineButton.current?.querySelector("button")?.click();
                  else go(row.kind, row.project ?? row.id);
                }}
              />
            </div>
            {!!gaps.length && (
              <small role="status" className="st-warn">
                Limited calendar data ·{" "}
                {gaps
                  .slice(0, 3)
                  .map((g) => g.name + " (" + g.why + ")")
                  .join(", ")}
                {gaps.length > 3 ? " +" + (gaps.length - 3) : ""}
              </small>
            )}
            {!rows.length && (
              <p>
                {gaps.length
                  ? "No saved items for this date. Check the original calendar."
                  : "No items for this date with the selected filters."}
              </p>
            )}
            <ErrorLine error={schedule.tasks.error} />
            {schedule.delayed && <p role="alert">Couldn’t refresh local items.</p>}
            <small className="cal-status" data-delayed={delayed}>
              {status}
              <button onClick={() => setSettings(true)}>
                {items.length || linked.length
                  ? "Calendars · " + (items.length + linked.length)
                  : "Add calendar"}
              </button>
            </small>
            {cloud.length > 0 && (
              <div className="st-stack">
                {cloud.map((s) => (
                  <div className="st-between" key={s.config.id}>
                    <small>
                      {s.config.label} ·{" "}
                      {s.auth === "needed"
                        ? "Reconnect"
                        : s.error
                          ? "Refresh delayed"
                          : (s.data?.summary ?? "Refresh to load")}
                    </small>
                    <button onClick={() => go("integrations", "manage:" + s.config.id)}>Manage</button>
                  </div>
                ))}
              </div>
            )}
            {dialog}
          </Panel>
          <div ref={deadlineButton} className="st-deadline-control">
            <HomeDeadlines
              companyId={workspace.id}
              now={now}
              renderGauge={(p) => (
                <span className="st-between">
                  Manage deadlines{" "}
                  <strong>
                    {p.value} · {p.detail}
                  </strong>
                </span>
              )}
            />
          </div>
        </div>
      </div>
      {scheduling && (
        <ScheduleExisting
          day={selected}
          close={(next) => {
            scheduleTime(false);
            if (next) pick(next);
          }}
        />
      )}
      {exporting && <CalendarExport first={selected} close={() => showExport(false)} />}
      {event && <EditEvent event={event.event} on={event.on} date={selected} close={clear} />}
      {task && <TaskEdit task={task.task} date={selected} close={clear} />}
    </>
  );
}
