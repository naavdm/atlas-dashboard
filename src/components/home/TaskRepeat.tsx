import { useState } from "react";
import { Repeat2 } from "lucide-react";
import { dayNames, nextOccurrence, repeatLabel, weekday, type Repeat } from "@shared/recurrence";

type Props = {
  today: string;
  dueDate: string | null;
  repeat: Repeat | null;
  disabled: boolean;
  routine?: boolean;
  onChange: (repeat: Repeat | null) => void;
};

function preset(rule: Repeat | null, due: string) {
  if (!rule) return "none";
  if (rule.every !== 1) return "custom";
  if (rule.unit !== "week") return rule.unit;
  if (rule.weekdays.join() === "0,1,2,3,4") return "weekdays";
  return rule.weekdays.join() === String(weekday(due)) ? "week" : "custom";
}

export function TaskRepeat({ today, dueDate, repeat, disabled, onChange, routine }: Props) {
  const date = dueDate || today;
  const [custom, setCustom] = useState(false);
  const mode = custom ? "custom" : preset(repeat, date);
  const next = repeat && dueDate ? nextOccurrence(dueDate, today, repeat) : null;
  function choose(unit: string, every = 1) {
    if (unit === "day") onChange({ unit, every });
    else if (unit === "week") onChange({ unit, every, weekdays: [weekday(date)] });
    else if (unit === "weekdays") onChange({ unit: "week", every, weekdays: [0, 1, 2, 3, 4] });
    else if (unit === "month") onChange({ unit, every, day: Number(date.slice(-2)) });
    else onChange(null);
  }
  return (
    <fieldset className="task-repeat" disabled={disabled}>
      <label className="task-frequency">
        <span>
          <Repeat2 size={16} aria-hidden /> Repeat
        </span>
        <select
          value={mode}
          onChange={(e) => {
            const value = e.target.value;
            setCustom(value === "custom");
            if (value === "custom") onChange(repeat ?? { unit: "week", every: 1, weekdays: [weekday(date)] });
            else choose(value);
          }}
        >
          {!routine && <option value="none">Doesn’t repeat</option>}
          <option value="day">Daily</option>
          <option value="week">Weekly</option>
          <option value="weekdays">Weekdays</option>
          <option value="month">Monthly</option>
          <option value="custom">Custom</option>
        </select>
      </label>
      {repeat && mode === "custom" && (
        <>
          <div className="task-interval">
            <label>
              Every{" "}
              <input
                type="number"
                min={1}
                max={99}
                required
                value={repeat.every || ""}
                onChange={(e) => onChange({ ...repeat, every: Number(e.target.value) })}
              />
            </label>
            <select
              aria-label="Repeat interval"
              value={repeat.unit}
              onChange={(e) => choose(e.target.value, repeat.every)}
            >
              <option value="day">Days</option>
              <option value="week">Weeks</option>
              <option value="month">Months</option>
            </select>
          </div>
          {repeat.unit === "week" && (
            <div className="task-week" role="group" aria-label="Repeat on">
              {dayNames.map((day, i) => {
                const on = repeat.weekdays.includes(i);
                return (
                  <button
                    type="button"
                    key={day}
                    aria-pressed={on}
                    disabled={on && repeat.weekdays.length === 1}
                    onClick={() =>
                      onChange({
                        ...repeat,
                        weekdays: on
                          ? repeat.weekdays.filter((d) => d !== i)
                          : [...repeat.weekdays, i].sort(),
                      })
                    }
                  >
                    {day}
                  </button>
                );
              })}
            </div>
          )}
        </>
      )}
      {repeat && (
        <small aria-live="polite">
          {next ? (
            <>
              {routine ? "Next scheduled date" : "If completed today, next due"}{" "}
              <time dateTime={next}>
                {new Date(next + "T12:00:00").toLocaleDateString(undefined, {
                  weekday: "short",
                  day: "numeric",
                  month: "short",
                  year: "numeric",
                })}
              </time>
              .
            </>
          ) : (
            "Check the due date and interval."
          )}
        </small>
      )}
    </fieldset>
  );
}

export function TaskRepeatLabel({ rule }: { rule: Repeat }) {
  return (
    <span className="task-repeat-label">
      <Repeat2 size={14} aria-hidden />
      {repeatLabel(rule)}
    </span>
  );
}
