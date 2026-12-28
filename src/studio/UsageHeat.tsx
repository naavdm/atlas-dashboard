import { useMemo, useState } from "react";
import { CalendarRange } from "lucide-react";
import { currencyMetric, hourly, type Metric, metrics, type Reading } from "@shared/analytics";
import { Panel } from "./ui";
import { fmt, useStudio } from "./state";
import { useMoney } from "./analytics";

const days = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
export const hourLabel = (i: number) => days[Math.floor(i / 24)] + " " + hours[i % 24] + ":00";
export function UsageHeat({
  rows,
  metric,
  drill,
}: {
  rows: Reading[];
  metric: Metric;
  drill: (id: number) => void;
}) {
  const money = useMoney();
  const cells = useMemo(() => hourly(rows, metric), [rows, metric]);
  const { timeZone } = useStudio();
  const [selected, select] = useState<number>();
  const peak = Math.max(...cells.map((c) => c.value));
  if (!cells.some((c) => c.reports)) return null;
  const ix = selected ?? cells.findIndex((c) => c.value === peak && c.reports);
  const c = cells[ix];
  const text =
    hourLabel(ix) +
    " · " +
    (c.reports
      ? (c.partial ? "At least " : "") +
        (currencyMetric(metric) ? money(c.value) : fmt(c.value)) +
        " · " + c.reports + (c.records > c.reports ? " of " + c.records : "") + " reported"
      : c.records
        ? "Unknown"
        : "No records");
  return (
    <Panel
      title="By weekday and hour"
      icon={CalendarRange}
      tools={
        <small>
          {metrics[metric]} · {timeZone}
        </small>
      }
    >
      <div
        className="st-usage-grid"
        tabIndex={0}
        role="slider"
        aria-label="Recorded weekday and hour"
        aria-valuenow={ix + 1}
        aria-valuetext={text}
        aria-valuemin={1}
        aria-valuemax={168}
        onKeyDown={(e) => {
          const to = (
            {
              ArrowLeft: ix - 1,
              ArrowRight: ix + 1,
              ArrowUp: ix - 24,
              ArrowDown: ix + 24,
              Home: 0,
              End: 167,
            } as Record<string, number>
          )[e.key];
          if (typeof to === "number") {
            e.preventDefault();
            select(Math.max(0, Math.min(167, to)));
          }
          if (e.key === "Enter" && c.records) {
            e.preventDefault();
            drill(ix);
          }
        }}
      >
        <span />
        {hours.map((h, i) => (
          <span key={h}>{i % 4 ? "" : h}</span>
        ))}
        {days.map((day, d) => (
          <div key={day}>
            <span>{day}</span>
            {hours.map((hour, h) => {
              const id = h + 24 * d,
                cell = cells[id];
              return (
                <i
                  key={hour}
                  data-selected={id === ix}
                  data-basis={cell.reports ? "reported" : cell.records ? "unknown" : "none"}
                  title={hourLabel(id)}
                  style={{
                    background: cell.reports
                      ? "rgba(23,221,247," + (0.2 + (peak ? 0.78 * Math.sqrt(cell.value / peak) : 0)) + ")"
                      : cell.records
                        ? "#254356"
                        : "#0b2637",
                  }}
                  onClick={() => select(id)}
                  onPointerEnter={(e) => {
                    if (e.pointerType === "mouse") select(id);
                  }}
                />
              );
            })}
          </div>
        ))}
      </div>
      <div className="st-hour-select">
        <select
          aria-label="Usage weekday"
          value={Math.floor(ix / 24)}
          onChange={(e) => select(Number(e.target.value) * 24 + (ix % 24))}
        >
          {days.map((day, i) => (
            <option key={day} value={i}>
              {day}
            </option>
          ))}
        </select>
        <select
          aria-label="Usage hour"
          value={ix % 24}
          onChange={(e) => select(Math.floor(ix / 24) * 24 + Number(e.target.value))}
        >
          {hours.map((hour, i) => (
            <option key={hour} value={i}>
              {hour}:00
            </option>
          ))}
        </select>
      </div>
      <div className="st-between">
        <small>{text}</small>
        <button className="st-link" disabled={!c.records} onClick={() => drill(ix)}>
          Inspect hour
        </button>
      </div>
      <small>Session totals use the hour of the latest recorded activity. Dark cells have no record.</small>
    </Panel>
  );
}
