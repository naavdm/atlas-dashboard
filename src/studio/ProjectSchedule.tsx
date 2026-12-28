import { useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  CalendarCheck,
  CalendarDays,
  Check,
  Clock3,
  LockKeyhole,
  RotateCcw,
  TriangleAlert,
} from "lucide-react";
import type { Todo } from "@shared/todos";
import { counted } from "@shared/wording";
import { taskBlocks } from "../lib/task-list";
import { minuteNumber, wallTime } from "../lib/time-slots";
import {
  lengthOf,
  reservationDraft,
  resolveSelection,
  scheduleOptions,
  slotKey,
} from "../lib/project-schedule";
import type { ForecastInput, Scenario } from "../lib/project-forecast";
import { dateStamp, dayLabel, go, useStudio, useTasks } from "./state";
import { logged } from "./TimeSummary";
import { Modal, ErrorLine } from "./ui";
import "./project-schedule.css";

type Props = {
  input: ForecastInput;
  scenario: Scenario;
  history: boolean;
  back: () => void;
  close: () => void;
  epoch: number;
  reload: (milestone: number | null, buffer: number) => Promise<boolean>;
};

function Plans({
  project,
  notice,
  setNotice,
  close,
  tasks,
}: {
  project: string;
  notice: string;
  setNotice: (s: string) => void;
  close: () => void;
  tasks: ReturnType<typeof useTasks>;
}) {
  const { data, save, busy } = tasks;
  const [confirm, ask] = useState<{ id: string; revision: number }>();
  const groups = new Map<string, Todo[]>();
  for (const t of data.items) {
    if (!t.booking || t.completedAt || t.project !== project) continue;
    const k = t.booking.plan;
    const list = groups.get(k) ?? [];
    list.push(t);
    groups.set(k, list);
  }
  async function undo() {
    if (!confirm || busy) return;
    if (await save({ action: "undoForecast", plan: confirm.id, project }, confirm.revision)) {
      ask(undefined);
      setNotice("Schedule undone. Your tasks, deadlines and time logs are unchanged.");
    } else ask(undefined);
  }
  return (
    <div className="pf-plans">
      <h3>
        <CalendarCheck size={18} /> Saved schedules <small>{counted(groups.size, "plan")}</small>
      </h3>
      <p role="status">{notice}</p>
      {!groups.size && !notice && <p>No open tasks with reservations from a forecast.</p>}
      {[...groups]
        .sort((a, b) => b[1][0].booking!.at.localeCompare(a[1][0].booking!.at))
        .map(([id, rows], i) => {
          const blocks = rows
            .flatMap((t) => taskBlocks(t).map((block) => ({ title: t.title, block })))
            .sort(
              (a, b) => a.block.day.localeCompare(b.block.day) || a.block.from.localeCompare(b.block.from),
            );
          return (
            <section key={id} className="pf-plan">
              <h3>
                {dateStamp(rows[0].booking!.at)}
                <small>
                  {counted(rows.length, "task")} · {logged(blocks.reduce((n, b) => n + lengthOf(b.block), 0))}
                </small>
              </h3>
              <details open={i === 0}>
                <summary>
                  {counted(blocks.length, "session")} · {dayLabel(blocks[0].block.day)} –{" "}
                  {dayLabel(blocks.at(-1)!.block.day)}
                </summary>
                <div className="pf-plan-list" tabIndex={0} role="region" aria-label="Reservation details">
                  {blocks.map(({ title, block: b }) => (
                    <div key={b.day + b.from}>
                      <span>{dayLabel(b.day)}</span>
                      <span>
                        {b.from}–{b.until}
                      </span>
                      <b>{title}</b>
                    </div>
                  ))}
                </div>
              </details>
              {confirm?.id === id ? (
                <div className="st-tools">
                  <span>
                    Remove these reservations from open tasks? Manual changes and completed tasks stay.
                  </span>
                  <button type="button" className="st-btn" disabled={busy} onClick={() => ask(undefined)}>
                    Cancel
                  </button>
                  <button type="button" className="st-btn danger" disabled={busy} onClick={undo}>
                    Remove reservations
                  </button>
                </div>
              ) : (
                <div className="st-between">
                  <button
                    className="st-link"
                    disabled={busy}
                    onClick={() => {
                      close();
                      go("calendar", blocks[0].block.day);
                    }}
                  >
                    Open Calendar <ArrowUpRight size={15} />
                  </button>
                  <button
                    className="st-link"
                    disabled={busy}
                    onClick={() => ask({ id, revision: data.revision })}
                  >
                    <RotateCcw size={14} /> Undo schedule
                  </button>
                </div>
              )}
            </section>
          );
        })}
    </div>
  );
}

export function ProjectSchedule({ input, scenario, history, back, close, reload, epoch }: Props) {
  const tasks = useTasks();
  const { prefs, timeZone, today } = useStudio();
  const [plans, showPlans] = useState(history);
  const [notice, setNotice] = useState("");
  const [buffer, reserve] = useState(scenario.buffer ?? 0);
  const [milestone, choose] = useState<number | null>(scenario.milestone ?? null);
  const [checking, check] = useState(false);
  const options = useMemo(
    () => scheduleOptions(input, scenario, milestone, buffer),
    [input, scenario, milestone, buffer],
  );
  const draft = useMemo(() => reservationDraft(input, options), [input, options]);
  const { forecast, slots } = draft;
  const [omitted, skip] = useState<Set<string>>(() => (epoch ? new Set(draft.keys.keys()) : new Set()));
  const requested = new Set([...draft.keys.keys()].filter((k) => !omitted.has(k)));
  const { picked, unavailable } = resolveSelection(draft, requested);
  const current = new Set(picked.map(slotKey));
  const minutes = picked.reduce((sum, s) => sum + lengthOf(s.block), 0);
  const days = new Map<string, typeof slots>();
  for (const slot of slots) {
    const list = days.get(slot.block.day) ?? [];
    list.push(slot);
    days.set(slot.block.day, list);
  }
  const late = (s: (typeof slots)[number]) => {
    const { task } = s.row;
    return (
      (task.dueDate &&
        (s.block.day > task.dueDate ||
          (task.dueDate === s.block.day && task.meta?.time && s.block.until > task.meta.time))) ||
      (forecast.target && s.block.day > forecast.target) ||
      (scenario.target && s.block.day > scenario.target) ||
      input.milestones.some((m) => m.date && s.block.day > m.date && m.ids.includes(s.id)) ||
      forecast.milestones.some((m) => m.date && s.block.day > m.date && m.ids.includes(s.id))
    );
  };
  const stale =
    tasks.data.revision !== input.revision ||
    timeZone !== options.zone ||
    today !== input.today ||
    prefs.startHour !== options.startHour ||
    prefs.endHour !== options.endHour ||
    prefs.refresh !== options.refresh;
  const busy = tasks.busy || checking;
  const issues = forecast.rows.filter((r) => r.reason || r.blocked || r.left || r.task.meta?.block);
  const lateCount = picked.filter(late).length;
  const held = forecast.rows.filter((r) => r.task.meta?.block).length;
  const required = forecast.rows.reduce((n, r) => n + (r.task.meta?.block ? r.left : r.remaining), 0);
  const needs = Math.max(0, required - minutes);
  const [accepted, approve] = useState("");
  const approval = JSON.stringify(picked.map(slotKey));
  function reset() {
    skip(new Set());
    approve("");
    tasks.setError("");
  }
  async function save() {
    if (busy || !picked.length || stale || (lateCount && accepted !== approval)) return;
    const blocks = picked.map(({ id, block }) => ({ id, block }));
    if (
      await tasks.save({ action: "bookForecast", project: input.project, options, blocks }, input.revision)
    ) {
      showPlans(true);
      setNotice(counted(picked.length, "session") + " saved to Calendar and My Day. No invitations sent.");
    }
  }
  async function refresh() {
    check(true);
    if (!(await reload(milestone, buffer)))
      tasks.setError("Couldn’t refresh the schedule. Check the calendar connections and try again.");
    check(false);
  }
  return (
    <Modal
      title={(plans ? "Project schedules · " : "Review schedule · ") + input.project}
      wide
      close={back}
      busy={busy}
    >
      <div className="pf-forecast pf-book">
        {plans ? (
          <Plans project={input.project} tasks={tasks} close={close} notice={notice} setNotice={setNotice} />
        ) : (
          <>
            <div className="pf-summary" role="status" aria-atomic="true">
              <div>
                <small>Selected work</small>
                <strong>{logged(minutes)}</strong>
                <span>{counted(picked.length, "session")}</span>
              </div>
              <div>
                <small>Starts</small>
                <strong>{picked.length ? dayLabel(picked[0].block.day) : "—"}</strong>
                <span>{picked[0]?.block.from ?? "Nothing selected"}</span>
              </div>
              <div>
                <small>Last session</small>
                <strong>{picked.length ? dayLabel(picked.at(-1)!.block.day) : "—"}</strong>
                <span>{picked.at(-1)?.block.until ?? "—"}</span>
              </div>
              <div>
                <small>Still to place</small>
                <strong className={needs ? "pf-warn" : ""}>{logged(needs)}</strong>
                <span>{forecast.missing ? counted(forecast.missing, "missing estimate") : "Known work"}</span>
              </div>
            </div>
            {epoch > 0 && !picked.length && !!slots.length && (
              <p role="status">Suggestions refreshed. Check the scope and select the sessions to save.</p>
            )}
            <div className="pf-book-grid">
              <section>
                <h3>
                  <CalendarDays size={17} /> Suggested sessions
                  {slots.length > 0 && (
                    <button
                      className="st-link"
                      disabled={busy}
                      onClick={() => {
                        skip(omitted.size ? new Set() : new Set(draft.keys.keys()));
                        approve("");
                      }}
                    >
                      {omitted.size ? "Select all" : "Clear selection"}
                    </button>
                  )}
                </h3>
                {!slots.length && (
                  <p className="pf-empty">
                    {input.hold ||
                      (!forecast.through
                        ? input.cutoff
                        : "No new sessions fit. Review the tasks, start date or hours held back.")}
                  </p>
                )}
                <div className="pf-sessions" role="region" aria-label="Suggested sessions">
                  {[...days].map(([day, daySlots]) => {
                    const selected = daySlots.filter((s) => current.has(slotKey(s)));
                    const start = input.startHour * 60,
                      span = (input.endHour - input.startHour) * 60;
                    const band = (a: number, b: number) => ({
                      left: ((a - start) * 100) / span + "%",
                      width: ((b - a) * 100) / span + "%",
                    });
                    return (
                      <section key={day}>
                        <h3>
                          {dayLabel(day, true)}
                          <small>{logged(selected.reduce((n, s) => n + lengthOf(s.block), 0))}</small>
                        </h3>
                        <div className="pf-band" aria-hidden="true">
                          {input.days
                            .find((d) => d.day === day)
                            ?.slots.filter((s) => !s.owner)
                            .map((s) => (
                              <i key={s.start} style={band(s.start, s.end)} />
                            ))}
                          {selected.map(({ block: b }) => (
                            <b key={b.from} style={band(minuteNumber(b.from), minuteNumber(b.until))} />
                          ))}
                        </div>
                        {daySlots.map((s) => {
                          const k = slotKey(s),
                            unready = unavailable.has(s.id);
                          return (
                            <label className="pf-session" key={k}>
                              <input
                                type="checkbox"
                                checked={current.has(k)}
                                disabled={busy || unready}
                                onChange={(e) => {
                                  const next = new Set(omitted);
                                  if (e.target.checked) next.delete(k);
                                  else next.add(k);
                                  skip(next);
                                  approve("");
                                }}
                              />
                              <span>
                                {s.block.from}–{s.block.until}
                              </span>
                              <span>
                                {s.row.task.title}
                                {unready ? (
                                  <small>Include the prerequisite sessions first</small>
                                ) : late(s) ? (
                                  <small className="pf-warn">After deadline</small>
                                ) : null}
                              </span>
                              <small>{logged(lengthOf(s.block))}</small>
                            </label>
                          );
                        })}
                      </section>
                    );
                  })}
                </div>
              </section>
              <section className="pf-book-settings">
                <h3>
                  <Clock3 size={16} /> Work hours
                </h3>
                <p>
                  {wallTime(input.startHour * 60)}–{wallTime(input.endHour * 60)} · {input.zone}
                  <br />
                  {options.weekends ? "All days" : "Weekdays"} ·{" "}
                  {options.limit === 1440 ? "All open time" : logged(options.limit) + " max per day"}
                </p>
                <label>
                  Scope
                  <select
                    disabled={busy}
                    value={milestone ?? ""}
                    onChange={(e) => {
                      choose(e.target.value === "" ? null : Number(e.target.value));
                      reset();
                    }}
                  >
                    <option value="">Entire project</option>
                    {input.milestones.map((m, i) => (
                      <option key={i} value={i} disabled={!!m.status}>
                        {m.title}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Leave free each day
                  <select
                    disabled={busy}
                    value={buffer}
                    onChange={(e) => {
                      reserve(Number(e.target.value));
                      reset();
                    }}
                  >
                    {[0, 15, 30, 45, 60, 90, 120, 180].map((n) => (
                      <option value={n} key={n}>
                        {n ? logged(n) : "No buffer"}
                      </option>
                    ))}
                  </select>
                </label>
                <small>
                  {milestone != null && "Includes prerequisites. "}Dates and estimates stay unchanged. Only
                  selected sessions are reserved.
                </small>
                {!!input.hidden && (
                  <small className="pf-warn">{counted(input.hidden, "hidden calendar")} excluded</small>
                )}
                {input.cutoff && <small className="pf-warn">Calendar limit · {input.cutoff}</small>}
                {draft.truncated > 0 && (
                  <small className="pf-warn">
                    Showing the first {slots.length} sessions. Narrow the scope or schedule in stages.
                  </small>
                )}
                {issues.length > 0 && (
                  <details open={!slots.length}>
                    <summary>
                      {held ? <LockKeyhole size={15} /> : <TriangleAlert size={15} />}{" "}
                      {counted(issues.length, "task")} to review
                    </summary>
                    <div className="pf-plan-list" tabIndex={0} role="region" aria-label="Tasks to review">
                      {issues.map((r) => (
                        <p key={r.task.id}>
                          <b>{r.task.title}</b>
                          <br />
                          {r.task.meta?.block
                            ? "Existing reservation kept"
                            : r.blocked
                              ? "Waiting for prerequisites"
                              : r.reason || "Outside schedule"}
                          {!!r.left && " · " + logged(r.left) + " left"}
                        </p>
                      ))}
                    </div>
                  </details>
                )}
                {picked.length > 0 &&
                  picked.some(
                    (s) =>
                      s.row.left > 0 ||
                      s.row.slots.some((block) => !current.has(slotKey({ id: s.id, block }))),
                  ) && (
                    <small className="pf-warn">
                      Some tasks are only partly scheduled. Undo this plan before reserving more time for
                      those tasks.
                    </small>
                  )}
                {unavailable.size > 0 && (
                  <small>Dependent work needs all prerequisite sessions selected.</small>
                )}
              </section>
            </div>
          </>
        )}
        {!plans && lateCount > 0 && (
          <label className="st-check pf-warn">
            <input
              type="checkbox"
              checked={accepted === approval}
              disabled={busy}
              onChange={(e) => approve(e.target.checked ? approval : "")}
            />
            Schedule {counted(lateCount, "session")} after deadline
          </label>
        )}
        {!plans && stale && !tasks.error && (
          <p role="alert">Your workspace changed. Review the new schedule before saving.</p>
        )}
        <ErrorLine error={tasks.error} />
        <footer className="st-actions">
          <button className="st-link" disabled={busy} onClick={back}>
            <ArrowLeft size={16} /> Forecast
          </button>
          {plans ? (
            <button className="st-btn primary" disabled={busy} onClick={close}>
              Done
            </button>
          ) : stale || tasks.error ? (
            <button className="st-btn" disabled={busy} onClick={refresh}>
              Refresh suggestions
            </button>
          ) : (
            <button
              className="st-btn primary"
              disabled={busy || !picked.length || (!!lateCount && accepted !== approval)}
              onClick={save}
            >
              <Check size={16} />
              {busy ? "Saving…" : "Save to Calendar"}
            </button>
          )}
        </footer>
      </div>
    </Modal>
  );
}
