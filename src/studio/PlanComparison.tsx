import { useState } from "react";
import { ChartNoAxesColumn } from "lucide-react";
import type { reviewPlan } from "../lib/review-time";
import { logged } from "./TimeSummary";

const duration = (ms: number) => logged(ms / 60000);
type Plan = ReturnType<typeof reviewPlan>;

function EstimateRow({ row }: { row: Plan["rows"][number] }) {
  const { title, ms, estimate, done, project } = row;
  const delta = ms - estimate;
  const status = !ms
    ? "No time logged"
    : delta > 0
      ? duration(delta) + " over"
      : delta === 0
        ? "At estimate"
        : duration(-delta) + (done ? " under" : " left");
  return (
    <li>
      <div className="dp-between">
        <span>{title}</span>
        <span className={delta > 0 ? "st-warn" : ""}>{status}</span>
      </div>
      <div className="dr-estimate-bar" aria-hidden="true">
        <div style={{ width: (100 * Math.min(ms, estimate)) / Math.max(ms, estimate) + "%" }} />
        {delta > 0 && <div className="dr-over" />}
      </div>
      <div className="dp-between">
        <small>
          {project || "Task only"}
          {done && " · Completed"}
        </small>
        <small>
          {duration(estimate)} planned · {duration(ms)} tracked
        </small>
      </div>
    </li>
  );
}

export function PlanComparison({ plan, basis }: { plan: Plan; basis?: "original" | "current" }) {
  const [limit, show] = useState(5);
  const [unestimatedLimit, showUnestimated] = useState(5);
  const { planned, tracked, outside, unestimated, missing, withoutEstimate, unlinked, rows } = plan;
  if (!basis && !planned && !outside && !unestimated && !(missing && unlinked)) return null;
  const over = rows.filter((row) => row.ms > row.estimate).length;
  return (
    <details className="dr-comparison" open={!!basis}>
      <summary>
        <ChartNoAxesColumn size={18} aria-hidden />
        <span>
          Planned vs tracked
          <small>
            {planned
              ? duration(planned) + " planned · " + duration(tracked) + " on estimated tasks"
              : basis === "original"
                ? "No original estimates"
                : "No estimates in My Day"}
          </small>
        </span>
        {!!over && (
          <span className="st-warn">
            {over} {over === 1 ? "task" : "tasks"} over
          </span>
        )}
      </summary>
      <div className="dr-breakdown">
        {!!planned && (
          <>
            <ul aria-label="Estimated tasks">
              {rows.slice(0, limit).map((row) => (
                <EstimateRow key={row.id} row={row} />
              ))}
            </ul>
            {rows.length > limit && (
              <button type="button" className="st-link" onClick={() => show(limit + 15)}>
                More estimates · {limit} of {rows.length}
              </button>
            )}
          </>
        )}
        {!!missing && (
          <details className="dr-missing">
            <summary>
              <span>
                {missing} {missing === 1 ? "task without an estimate" : "tasks without estimates"}
              </span>
              <span>{duration(unestimated)}</span>
            </summary>
            <ul aria-label="Tasks without estimates">
              {withoutEstimate.slice(0, unestimatedLimit).map((row) => (
                <li className="dp-between" key={row.id}>
                  <span>{row.title}</span>
                  <small>{row.ms ? duration(row.ms) : "No time logged"}</small>
                </li>
              ))}
            </ul>
            {missing > unestimatedLimit && (
              <button
                type="button"
                className="st-link"
                onClick={() => showUnestimated(unestimatedLimit + 15)}
              >
                More tasks · {unestimatedLimit} of {missing}
              </button>
            )}
          </details>
        )}
        {!!outside && (
          <div className="dp-between">
            <span>{basis === "original" ? "Outside original plan" : "Outside My Day"}</span>
            <span>{duration(outside)}</span>
          </div>
        )}
        {!!unlinked && (
          <div className="dp-between">
            <span>No linked task</span>
            <span>{duration(unlinked)}</span>
          </div>
        )}
        <small>
          {basis === "original"
            ? "Uses the first saved estimates and today’s linked time."
            : "Only time linked to today’s estimated tasks is compared."}
        </small>
      </div>
    </details>
  );
}
