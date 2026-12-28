import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, CalendarClock, Check, Clock3, Plus, RotateCw, X } from "lucide-react";
import { dayAvailability, fitDay, type DayAvailability, type FitTask } from "../lib/day-fit";
import type { DaySchedule, TaskBlock } from "@shared/todos";
import { dateStamp, dayLabel, useCalendars, usePlannerData, useStudio, useTodoData } from "./state";
import { useSources } from "./connections";
import { Modal, Segments } from "./ui";
import { minuteNumber, wallTime } from "./time-slots";
import { PlanningBuffer } from "./PlanningBuffer";
import { bufferHistory } from "../lib/planning-buffer";
import "./plan-review.css";

export type Approval = {
  calendar: Omit<DaySchedule, "rows">;
  placements: Map<string, TaskBlock>;
};
type Props = {
  day: string;
  tasks: FitTask[];
  busy: boolean;
  invalid: boolean;
  canSave: boolean;
  error: string;
  clearError: () => void;
  close: () => void;
  save: (value?: Approval) => Promise<boolean | undefined>;
};
type Draft = NonNullable<ReturnType<typeof fitDay>>;
type Placement = Draft["rows"][number];

export function duration(minutes: number) {
  return minutes < 60
    ? minutes + "m"
    : Math.floor(minutes / 60) + "h" + (minutes % 60 ? " " + (minutes % 60) + "m" : "");
}
function occupied(day: DayAvailability, limit: number) {
  return day.busy
    .slice(0, limit)
    .map(({ start, end, title }) => wallTime(start) + "–" + wallTime(end) + " · " + title);
}
function Timeline({
  draft,
  availability,
  start,
  end,
}: {
  draft: Draft;
  availability: DayAvailability;
  start: number;
  end: number;
}) {
  const size = end - start;
  function style(a: number, b: number) {
    const x = Math.max(start, a),
      y = Math.min(end, b);
    return { left: ((x - start) * 100) / size + "%", width: (Math.max(0, y - x) * 100) / size + "%" };
  }
  return (
    <div className="df-overview">
      <div className="dp-between" role="status">
        <strong>
          {duration(draft.total)} · {draft.slots.length} proposed{" "}
          {draft.slots.length === 1 ? "block" : "blocks"}
        </strong>
        <small>
          {draft.capacity === null
            ? "Clock change · exact slots only"
            : duration(draft.capacity) + " open before booking"}
        </small>
      </div>
      <div className="df-lane" aria-hidden="true">
        {availability.occupied.map(([a, b]) => (
          <i style={style(a, b)} key={a} />
        ))}
        {draft.slots.map(({ task, block }) => (
          <b style={style(minuteNumber(block.from), minuteNumber(block.until))} key={task.id} />
        ))}
        <span style={style(start, draft.from)} />
      </div>
      <div className="dp-between">
        <small>{wallTime(start)}</small>
        <small className="df-key">
          <i /> Reserved <b /> Proposed
        </small>
        <small>{wallTime(end)}</small>
      </div>
    </div>
  );
}
function Evidence({ data }: { data: DayAvailability }) {
  const [limit, more] = useState(8);
  const count = data.allDay.length + data.busy.length;
  const items = [
    ...data.allDay
      .slice(0, limit)
      .map((r) => (r.event ? "All day" : "Reminder") + " · " + r.title + (r.event?.free ? " (free)" : "")),
    ...occupied(data, Math.max(0, limit - data.allDay.length)),
  ];
  const label = [
    data.count
      ? data.count + " visible " + (data.count === 1 ? "calendar" : "calendars")
      : "Local events and tasks only",
    data.oldest ? "oldest snapshot " + dateStamp(data.oldest) : "",
    data.hidden ? data.hidden + " hidden and excluded" : "",
  ]
    .filter(Boolean)
    .join(" · ");
  if (!items.length) return <small>{label}</small>;
  return (
    <details className="df-evidence">
      <summary>
        {label} · {count} {count === 1 ? "entry" : "entries"}
      </summary>
      {items.map((text, index) => (
        <small key={index}>{text}</small>
      ))}
      {count > limit && (
        <button className="st-link" type="button" onClick={() => more(limit + 20)}>
          More calendar entries
        </button>
      )}
    </details>
  );
}
function reason({ task, state, minutes }: Placement) {
  const prior = task.block;
  if (state === "scheduled")
    return prior ? "Moves " + dayLabel(prior.day) + " " + prior.from + "–" + prior.until : "";
  if (state === "reserved" && prior) return "Already reserved " + dayLabel(prior.day) + " at " + prior.from;
  if (state === "past" && prior) return "Missed " + dayLabel(prior.day) + " at " + prior.from;
  if (state === "blocked") return "Waiting on other work";
  if (state === "omitted") return "Left unscheduled";
  if (state === "estimate") return minutes ? "Choose a shorter block" : "Choose a duration";
  if (state === "buffer") return "Kept open for your buffer";
  if (state === "budget") return "Over your limit";
  if (state === "deadline") return "No opening before " + task.dueTime;
  return "No matching gap";
}
function toggle(values: ReadonlySet<string>, id: string) {
  const next = new Set(values);
  if (!next.delete(id)) next.add(id);
  return next;
}
export function PlanReview({ day, tasks, close, busy, invalid, canSave, error, clearError, save }: Props) {
  const { prefs, now: tick, today, timeZone } = useStudio();
  const [checked, asOf] = useState(Date.now);
  const now = Math.max(tick, checked);
  const { startHour, endHour, refresh } = prefs;
  const todos = useTodoData(),
    planner = usePlannerData(),
    calendars = useCalendars(),
    sources = useSources();
  const [loading, setLoading] = useState(true);
  const [accepted, accept] = useState<string>();
  const [order, sort] = useState<"priority" | "short">("priority");
  const [budget, cap] = useState("");
  const [buffer, chooseBuffer] = useState<number | null>(null);
  const [bufferInput, editBuffer] = useState<string>();
  const failed = [todos, planner, calendars, sources].some((q) => q.isError || !q.data);
  const history = useMemo(
    () =>
      todos.data && planner.data && !loading && !failed
        ? bufferHistory(todos.data, planner.data.time, today)
        : null,
    [todos.data, planner.data?.time, today, timeZone, loading, failed],
  );
  const [minutes, change] = useState(new Map<string, number>());
  const [skipped, skip] = useState(new Set<string>());
  const [replace, move] = useState(new Set<string>());
  const [editing, edit] = useState<string>();
  const [visible, more] = useState(8);
  const [search, find] = useState("");
  const length = useRef<HTMLInputElement>(null);
  const availability = useMemo(
    () =>
      todos.data && planner.data && calendars.data && sources.data && !failed
        ? dayAvailability(day, todos.data, planner.data, calendars.data, sources.data, now, refresh)
        : null,
    [day, todos.data, planner.data, calendars.data, sources.data, now, refresh, failed],
  );
  const limit = budget === "" ? undefined : Number(budget);
  const invalidLimit = limit !== undefined && (!/^\d{1,4}$/.test(budget) || limit < 1 || limit > 1440);
  const draft = useMemo(
    () =>
      availability
        ? fitDay(tasks, availability, {
            day,
            now,
            startHour,
            endHour,
            order,
            limit,
            buffer: buffer ?? 0,
            minutes,
            skipped,
            replace,
          })
        : null,
    [tasks, availability, day, now, startHour, endHour, order, limit, buffer, minutes, skipped, replace],
  );
  const key =
    draft && availability
      ? JSON.stringify([
          day,
          todos.data?.revision,
          availability.occupied,
          availability.hidden,
          availability.count,
          timeZone,
          draft.from,
          startHour,
          endHour,
        ])
      : "";
  const changed = !!key && !!accepted && key !== accepted;
  const current = useRef(0);
  async function check() {
    // All four endpoints return local snapshots. Never trigger a provider refresh here.
    const queued = ++current.current;
    setLoading(true);
    await Promise.all([todos.refetch(), planner.refetch(), calendars.refetch(), sources.refetch()]);
    if (queued === current.current) {
      asOf(Date.now());
      setLoading(false);
    }
  }
  useEffect(() => {
    void check();
    return () => {
      current.current++;
    };
  }, [day]);
  useEffect(() => {
    if (key && !loading && !accepted) accept(key);
  }, [key, loading, accepted]);
  useEffect(() => {
    if (editing) length.current?.focus();
  }, [editing]);
  useEffect(() => {
    // A changed sort or filter can move an edited item outside the window.
    // Never leave the save button locked behind an invisible editor.
    if (editing && !length.current) edit(undefined);
  });
  const count = draft?.slots.length ?? 0;
  const inactive =
    busy ||
    loading ||
    invalid ||
    changed ||
    invalidLimit ||
    !!editing ||
    (!!draft && (draft.invalidBuffer || bufferInput !== undefined));
  async function confirm() {
    if (inactive) return;
    if (!count) {
      if (canSave) await save();
      return;
    }
    if (!availability || !draft || key !== accepted) return;
    const ok = await save({
      placements: new Map(draft.slots.map((r) => [r.task.id, r.block])),
      calendar: { zone: timeZone, refresh, startHour, endHour, occupied: availability.occupied },
    });
    if (ok === false) await check();
  }
  function reviewRow(row: Placement) {
    const { task, block, state } = row;
    const { id, title, priority } = task;
    const fixed = state === "blocked" || state === "reserved";
    const details = [
      reason(row),
      task.project,
      priority === "urgent" ? "Urgent" : priority === "high" ? "High" : "",
      task.dueDate && "Due " + dayLabel(task.dueDate) + (task.dueTime ? " " + task.dueTime : ""),
    ]
      .filter(Boolean)
      .join(" · ");
    return (
      <li className="df-row" key={id}>
        {block && (
          <b className="df-clock">
            {block.from}–{block.until}
          </b>
        )}
        <span className="grow">
          <strong>{title}</strong>
          {!!details && <small>{details}</small>}
        </span>
        {!fixed && (
          <div className="st-tools">
            {state === "past" ? (
              <button
                type="button"
                className="st-link"
                aria-label={"Move missed block for " + title}
                onClick={() => move(toggle(replace, id))}
              >
                Move block
              </button>
            ) : state === "omitted" ? (
              <button
                type="button"
                className="st-link"
                aria-label={"Include " + title}
                onClick={() => skip(toggle(skipped, id))}
              >
                Include
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="st-link"
                  aria-label={"Set block length for " + title}
                  aria-expanded={editing === id}
                  onClick={() => edit(editing === id ? undefined : id)}
                >
                  {row.minutes ? (
                    duration(row.minutes)
                  ) : (
                    <>
                      <Plus size={14} /> Minutes
                    </>
                  )}
                </button>
                {task.block && replace.has(id) && (
                  <button
                    type="button"
                    className="st-link"
                    aria-label={"Keep previous block for " + title}
                    onClick={() => move(toggle(replace, id))}
                  >
                    Keep original
                  </button>
                )}
                {block && (
                  <button
                    className="st-icon"
                    type="button"
                    aria-label={"Leave " + title + " unscheduled"}
                    title="Leave unscheduled"
                    onClick={() => skip(toggle(skipped, id))}
                  >
                    <X size={15} />
                  </button>
                )}
              </>
            )}
          </div>
        )}
        {editing === id && (
          <form
            className="df-edit"
            onSubmit={(e) => {
              e.preventDefault();
              if (!length.current) return;
              change(new Map(minutes).set(id, Number(length.current.value)));
              edit(undefined);
            }}
          >
            <label>
              Block minutes
              <input
                ref={length}
                type="number"
                min={1}
                max={1439}
                step={1}
                inputMode="numeric"
                defaultValue={row.minutes || ""}
                required
              />
            </label>
            <button type="submit" className="st-btn">
              Apply
            </button>
            <button type="button" className="st-link" onClick={() => edit(undefined)}>
              Cancel
            </button>
          </form>
        )}
      </li>
    );
  }
  const waiting = draft?.rows.filter((r) => !r.block) ?? [];
  const unestimated = waiting.filter((r) => r.state === "estimate" && !r.minutes);
  const query = search.trim().toLowerCase();
  const matches = query
    ? waiting.filter((r) => (r.task.title + " " + r.task.project).toLowerCase().includes(query))
    : waiting;
  const unavailable = !!(availability?.warnings.length || availability?.holds.length);
  return (
    <Modal title="Find time" wide close={close} busy={busy}>
      <div className="dp-stack dp-plan df-review">
        <div className="dp-body dp-stack" inert={busy}>
          <div className="dp-between df-date">
            <strong>
              <CalendarClock size={17} aria-hidden /> {dayLabel(day)} · {timeZone}
            </strong>
            <button
              type="button"
              className="st-link"
              disabled={busy || loading}
              aria-label="Check again"
              title="Check local snapshots again"
              onClick={() => void check()}
            >
              <RotateCw size={15} aria-hidden /> <span>Check again</span>
            </button>
          </div>
          {loading ? (
            <p role="status">Checking your saved calendars…</p>
          ) : !availability ? (
            <p className="st-warn" role="alert">
              Couldn’t check your calendar. You can still plan without blocks.
            </p>
          ) : (
            <div className="dp-columns df-columns" data-split={!!draft}>
              <div className="dp-stack">
                {unavailable ? (
                  <div role="status" className="df-warning">
                    <strong>Suggestions paused</strong>
                    {availability.holds.length > 0 && (
                      <small>
                        All-day hold ·{" "}
                        {availability.holds
                          .slice(0, 3)
                          .map((e) => e.title)
                          .join(", ")}
                      </small>
                    )}
                    {availability.warnings.slice(0, 3).map((w) => (
                      <small key={w.id}>
                        {w.name} · {w.why}
                      </small>
                    ))}
                    <small>Check your calendars or save without blocks.</small>
                  </div>
                ) : draft ? (
                  <>
                    <Timeline
                      draft={draft}
                      availability={availability}
                      start={startHour * 60}
                      end={endHour * 60}
                    />
                    {history && (
                      <PlanningBuffer
                        history={history}
                        capacity={draft.capacity}
                        total={draft.total}
                        choice={buffer}
                        choose={chooseBuffer}
                        input={bufferInput}
                        change={editBuffer}
                      />
                    )}
                  </>
                ) : (
                  <small className="st-warn">
                    {day < today ? "This day has passed." : "Check the work hours in Settings."}
                  </small>
                )}
                <Evidence data={availability} />
                {draft && (
                  <>
                    <div className="df-settings">
                      <Segments<"priority" | "short">
                        label="Schedule order"
                        values={{ priority: "Due first", short: "Short first" }}
                        value={order}
                        select={sort}
                      />
                      <label>
                        <span>New blocks · max minutes</span>
                        <input
                          type="text"
                          inputMode="numeric"
                          autoComplete="off"
                          aria-invalid={invalidLimit}
                          placeholder="Limit (m)"
                          title="Limit new blocks in minutes"
                          aria-label="Limit in minutes"
                          value={budget}
                          onChange={(e) => cap(e.target.value)}
                        />
                      </label>
                    </div>
                    {invalidLimit && <small role="alert">Enter a limit between 1 and 1,440 minutes.</small>}
                    {draft.from >= draft.until && (
                      <small>Work hours are over. Go back to plan another day.</small>
                    )}
                  </>
                )}
              </div>
              {draft && (
                <div className="dp-stack df-proposals">
                  {count > 0 && <strong>Proposed schedule</strong>}
                  {count > 0 && (
                    <ul className="df-list" aria-label="Proposed time blocks">
                      {draft.slots.map(reviewRow)}
                    </ul>
                  )}
                  {!!waiting.length && (
                    <div className="dp-between">
                      <strong>No new block · {waiting.length}</strong>
                      {!!unestimated.length && (
                        <button
                          type="button"
                          className="st-link"
                          onClick={() => {
                            const next = new Map(minutes);
                            for (const r of unestimated) next.set(r.task.id, 30);
                            change(next);
                            edit(undefined);
                          }}
                        >
                          Try 30m for {unestimated.length} without estimates
                        </button>
                      )}
                    </div>
                  )}
                  {(waiting.length > 8 || search) && (
                    <input
                      type="search"
                      aria-label="Filter unscheduled tasks"
                      placeholder="Find an unscheduled task or project"
                      value={search}
                      onChange={(e) => {
                        find(e.target.value);
                        more(8);
                        edit(undefined);
                      }}
                    />
                  )}
                  {!!matches.length && (
                    <ul className="df-list" aria-label="Unscheduled tasks">
                      {matches.slice(0, visible).map(reviewRow)}
                    </ul>
                  )}
                  {matches.length > visible && (
                    <button type="button" className="st-link" onClick={() => more(visible + 20)}>
                      More unscheduled tasks
                    </button>
                  )}
                  {query && !matches.length && <small>No matches</small>}
                </div>
              )}
            </div>
          )}
        </div>
        <footer className="df-footer">
          {error && !changed && !invalid && <small role="alert">{error}</small>}
          {invalid && !busy ? (
            <small role="alert">The plan changed. Go back to check your selections.</small>
          ) : changed ? (
            <div className="dp-between df-warning" role="status">
              <span>{error || "Availability changed. Check the updated times."}</span>
              <button
                type="button"
                className="st-link"
                onClick={() => {
                  accept(key);
                  clearError();
                }}
              >
                Reviewed changes
              </button>
            </div>
          ) : (
            <small>
              <Clock3 size={13} aria-hidden /> {canSave ? "Includes picks and tasks without blocks. " : ""}
              Local only. Deadlines stay in place.
            </small>
          )}
          <div className="dp-between st-actions">
            <button type="button" className="st-link" disabled={busy} onClick={close}>
              <ArrowLeft size={15} /> Back
            </button>
            {!!(count || canSave || busy) && !loading && (
              <button
                type="button"
                className="st-btn primary"
                disabled={inactive || (count ? key !== accepted : !canSave)}
                onClick={() => void confirm()}
              >
                <Check size={15} aria-hidden />
                {busy
                  ? "Saving…"
                  : count
                    ? "Save plan + " + count + (count === 1 ? " block" : " blocks")
                    : "Save without blocks"}
              </button>
            )}
          </div>
        </footer>
      </div>
    </Modal>
  );
}
