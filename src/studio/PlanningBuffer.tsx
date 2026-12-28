import { useId, useRef, useLayoutEffect } from "react";
import { ShieldCheck } from "lucide-react";
import { type bufferHistory, minimumBufferDays } from "../lib/planning-buffer";
import { dayLabel } from "./state";
import { logged } from "./TimeSummary";

type History = ReturnType<typeof bufferHistory>;

function Coverage({ history }: { history: History }) {
  const peak = Math.max(1, ...history.days.map((row) => row.outside ?? 0));
  return (
    <details className="df-history">
      <summary>{history.count} of 14 days with plans and linked time</summary>
      <div className="df-history-bars" role="list" aria-label="Daily time outside the plan">
        {history.days.map(({ day, outside }) => {
          const label =
            dayLabel(day, true) +
            " · " +
            (outside === null ? "Insufficient history" : logged(outside / 60000));
          return (
            <div key={day} role="listitem" aria-label={label} title={label}>
              <small>{outside === null ? "—" : Math.round(outside / 60000)}</small>
              <span>
                <i style={{ height: (100 * (outside ?? 0)) / peak + "%" }} />
              </span>
              <small>{day.slice(-2)}</small>
            </div>
          );
        })}
      </div>
      <small>
        {dayLabel(history.days[0].day)} – {dayLabel(history.days[13].day)} · Minutes outside the plan. Dashes
        mark missing data. Suggestions use the median rounded to five minutes.
      </small>
    </details>
  );
}

export function PlanningBuffer({
  history,
  capacity,
  total,
  choice,
  choose,
  input,
  change,
}: {
  history: History;
  capacity: number | null;
  total: number;
  choice: number | null;
  choose: (n: number | null) => void;
  input: string | undefined;
  change: (value: string | undefined) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const errorId = useId();
  const editing = input !== undefined;
  const applied = choice !== null && choice > 0;
  const { suggested } = history;
  const value = Number(input);
  const valid = editing && /^\d{1,4}$/.test(input) && value >= 1 && capacity !== null && value <= capacity;
  const restore = useRef(false);
  useLayoutEffect(() => {
    if (!restore.current) return;
    restore.current = false;
    ref.current?.querySelector<HTMLElement>(editing ? "input" : "[data-buffer-control]")?.focus();
  }, [editing, choice]);
  function set(amount: number | null) {
    restore.current = true;
    choose(amount);
    change(undefined);
  }
  function adjust() {
    restore.current = true;
    change(String(choice || suggested || ""));
  }
  if (!applied && !editing && (!capacity || choice === 0)) {
    if (!capacity) return null;
    return (
      <div className="df-buffer" ref={ref}>
        <button type="button" className="st-link" data-buffer-control onClick={() => set(null)}>
          Show planning buffer
        </button>
      </div>
    );
  }
  const tooLarge = !!suggested && capacity !== null && suggested > capacity;
  return (
    <div className="df-buffer" ref={ref}>
      <div className="dp-between">
        <div className="df-buffer-label">
          <ShieldCheck size={18} aria-hidden />
          <div>
            <strong>{applied ? logged(choice) + " buffer" : "Planning buffer"}</strong>
            <small role="status">
              {applied
                ? capacity === null || choice > capacity
                  ? "This buffer no longer fits. Adjust or remove it."
                  : logged(capacity - total) + " left open across the day"
                : suggested === null
                  ? "Suggestions start after " + minimumBufferDays + " days with linked time and plans."
                  : suggested === 0
                    ? "Typical time outside your plan rounds to zero."
                    : "Typically " + logged(suggested) + " outside your daily plan."}
            </small>
          </div>
        </div>
        {editing ? (
          <form
            className="df-edit"
            onSubmit={(e) => {
              e.preventDefault();
              if (valid) set(value);
            }}
          >
            <label>
              Minutes
              <input
                aria-label="Buffer in minutes"
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={input}
                onChange={(e) => change(e.target.value)}
                aria-invalid={!valid}
                aria-describedby={valid ? undefined : errorId}
              />
            </label>
            <button className="st-btn" disabled={!valid} type="submit">
              Apply buffer
            </button>
            <button className="st-link" type="button" onClick={() => set(choice)}>
              Cancel
            </button>
          </form>
        ) : (
          <div className="st-tools">
            {!applied && !!suggested && !tooLarge && capacity !== null && (
              <button type="button" className="st-btn" data-buffer-control onClick={() => set(suggested)}>
                Keep {logged(suggested)} open
              </button>
            )}
            {!!capacity && (
              <button type="button" className="st-link" data-buffer-control onClick={adjust}>
                {applied || suggested ? "Adjust" : "Set buffer"}
              </button>
            )}
            <button
              type="button"
              className="st-link"
              data-buffer-control
              onClick={() => set(applied ? null : 0)}
            >
              {applied ? "Remove buffer" : "Dismiss"}
            </button>
          </div>
        )}
      </div>
      {editing && !valid && (
        <small role="alert" id={errorId}>
          {capacity ? "Enter 1 to " + capacity + " whole minutes." : "No time available for a buffer."}
        </small>
      )}
      {!editing && !applied && tooLarge && (
        <small>Only {logged(capacity)} available. Adjust the suggestion to fit.</small>
      )}
      <Coverage history={history} />
      {(editing || applied) && (
        <small>Applies to new blocks in this preview only. Gaps can be split across the day.</small>
      )}
    </div>
  );
}
