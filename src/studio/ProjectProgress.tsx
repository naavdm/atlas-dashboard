import {
  comparableProgress,
  matchesReading,
  componentPercent,
  displayedProgress,
  progressMean,
  type ProgressCalculation,
  type ProgressPart,
  type ProgressPoint,
} from "@shared/progress-history";
import { strategies, type progress, type Report } from "@shared/tracking";
import { counted } from "@shared/wording";
import { calendarClock } from "../lib/zoned";
import { dayLabel, fmt } from "./state";
import { Modal } from "./ui";

type Breakdown = Pick<ProgressCalculation, "method" | "parts">;
export type ProgressReview = { point: ProgressPoint; previous?: ProgressPoint };

export function progressDate(at: string) {
  return dayLabel(calendarClock.day(at), true) + " · " + calendarClock.minute(at);
}

function asPercent(n: number | null) {
  if (n === null) return "Unavailable";
  if (n > 0 && n < 0.01) return "<0.01%";
  if (n < 100 && n > 99.99) return ">99.99%";
  return fmt(n) + "%";
}

function methodName(item: Breakdown) {
  const first = item.parts[0];
  return item.method === "auto"
    ? "Automatic · " + (first.source === "milestones" ? "milestones" : "tasks")
    : strategies[item.method];
}

function explanation(input: ProgressPart, recorded = false) {
  if (input.source === "manual") return "The percentage you entered.";
  if (input.source === "agent") {
    const report = input.report;
    return report
      ? report.proposed +
          "% proposed · " +
          report.approved +
          "% approved · observed " +
          progressDate(report.observedAt)
      : recorded
        ? "No approved report."
        : "Approve a report to include this source.";
  }
  if (input.source === "github") {
    const title =
      (input.provider === "gitlab" ? "GitLab" : "GitHub") + (input.number ? " #" + input.number : "");
    if (input.paused) return title + " · Waiting for a verified issue count.";
    if (!input.total) return title + " · No open or closed items recorded.";
    return (
      title +
      " · " +
      input.done +
      " of " +
      counted(input.total, input.provider === "gitlab" ? "visible issue" : "item") +
      " closed"
    );
  }
  if (input.source === "tasks" && input.excluded) {
    const rest = input.total ? input.done + " of " + input.total + " independent tasks done. " : "";
    return rest + counted(input.excluded, "linked task") + " counted through milestones only.";
  }
  if (!input.total) {
    if (recorded) return input.source === "tasks" ? "No assigned tasks." : "No recorded milestones.";
    return input.source === "tasks" ? "Add a project task." : "Add a milestone.";
  }
  return (
    input.done +
    " of " +
    counted(
      input.total,
      input.source === "tasks" ? "task" : input.source === "weighted" ? "point" : "milestone",
    ) +
    " completed"
  );
}

export function changeLabel(point: ProgressPoint, previous?: ProgressPoint) {
  const next = point.calculation,
    old = previous?.calculation;
  if (point.reconciled) return "Saved evidence rechecked";
  if (!next) return point.basis;
  if (!previous)
    return next.method === "hybrid" || next.method === "auto"
      ? methodName(next) + " · " + point.basis
      : point.basis;
  if (old && methodName(old) !== methodName(next)) return methodName(old) + " → " + methodName(next);
  if (point.percent === null || previous.percent === null)
    return point.percent === null ? point.basis : "Evidence available · " + point.basis;
  if (old) {
    if (
      old.parts.length !== next.parts.length ||
      old.parts.some((v) => !next.parts.some((t) => v.source === t.source))
    )
      return "Hybrid sources changed";
    for (const input of next.parts) {
      const prior = old.parts.find((t) => t.source === input.source)!;
      if ((componentPercent(prior) === null) !== (componentPercent(input) === null))
        return strategies[input.source] + (componentPercent(input) === null ? " excluded" : " now included");
      if ("total" in input && "total" in prior && input.total !== prior.total) {
        const label =
          input.source === "tasks"
            ? "Task count"
            : input.source === "milestones"
              ? "Milestone count"
              : input.source === "weighted"
                ? "Total weight"
                : "Repository item count";
        return label + " · " + prior.total + " → " + input.total;
      }
    }
    if (old.scope !== next.scope) {
      if (next.parts.length > 1) return "Tracked work or weights changed";
      const source = next.parts[0].source;
      if (source === "github") return "Repository milestone changed";
      return source === "tasks"
        ? "Tracked tasks changed"
        : source === "weighted"
          ? "Milestones or weights changed"
          : "Tracked milestones changed";
    }
    const changed = next.parts.filter((input) => {
      const prior = old.parts.find((t) => t.source === input.source)!;
      return (
        componentPercent(input) !== componentPercent(prior) ||
        (input.source === "agent" && prior.source === "agent" && input.report?.id !== prior.report?.id)
      );
    });
    if (changed.length === 1) {
      const input = changed[0];
      if (input.source === "agent" && input.report)
        return "New approved report · " + input.report.approved + "%";
      if (input.source === "manual") {
        const value = old.parts.find((v) => v.source === "manual")?.value;
        return "Manual estimate · " + value + "% → " + input.value + "%";
      }
      const prior = old.parts.find((v) => v.source === input.source);
      if ("done" in input && prior && "done" in prior) {
        const label =
          input.source === "github"
            ? "Closed items"
            : input.source === "weighted"
              ? "Completed points"
              : input.source === "tasks"
                ? "Completed tasks"
                : "Completed milestones";
        return label + " · " + prior.done + " → " + input.done + " of " + input.total;
      }
      return explanation(input);
    }
    if (changed.length > 1) return "Updated · " + changed.map((input) => strategies[input.source]).join(", ");
  }
  return methodName(next) + " · " + point.basis;
}

// Never bridge missing evidence or turn a mix of scopes into one continuous trend.
export function progressTimeline(rows: ProgressPoint[], result: ReturnType<typeof progress>) {
  const latest = rows[0];
  const visible: ProgressPoint[] = [];
  if (latest && matchesReading(latest, result)) {
    for (const point of rows) {
      if (point.percent === null || point.reconciled || visible.length === 90) break;
      visible.push(point);
    }
  }
  const separate = visible.some((p, i) => i > 0 && !comparableProgress(p, visible[i - 1]));
  return { history: visible.reverse(), separate };
}

export function ProgressBreakdown({
  calculation,
  recorded = false,
}: {
  calculation: Breakdown;
  recorded?: boolean;
}) {
  const { method, parts } = calculation;
  const raw = progressMean(parts);
  const included = parts.filter((p) => componentPercent(p) !== null).length;
  return (
    <>
      {!recorded && method === "auto" && (
        <small>Automatic uses milestones when present, otherwise completed tasks.</small>
      )}
      {method === "hybrid" && (
        <small>
          {included === 1
            ? "One source has evidence. Its percentage determines progress."
            : included
              ? "Atlas averages " +
                counted(included, "available source") +
                " equally, using the full ratios before rounding."
              : "Only sources with evidence count toward the average."}
        </small>
      )}
      {parts.map((input) => {
        const value = componentPercent(input);
        if (recorded && method !== "hybrid")
          return <small key={input.source}>{explanation(input, true)}</small>;
        return (
          <div key={input.source} className="st-between">
            <span className="st-source-note grow">
              <strong>{strategies[input.source]}</strong>
              <small>{explanation(input, recorded)}</small>
            </span>
            <strong>{value === null && method === "hybrid" ? "Excluded" : asPercent(value)}</strong>
          </div>
        );
      })}
      {!recorded && parts.some((p) => p.source === "weighted") && (
        <small>Each completed milestone contributes its assigned points. The default weight is one.</small>
      )}
      {!recorded && parts.some((p) => p.source === "agent" && p.report) && (
        <small>The latest approved observation counts, even if an older report was reviewed later.</small>
      )}
      {raw !== null && (method === "hybrid" || raw !== displayedProgress(raw)) && (
        <small>
          {method === "hybrid" ? "Average" : "Result"} · {asPercent(raw)} → {displayedProgress(raw)}%.
          {raw >= 99.5 && raw < 100 ? " Incomplete work stays below 100%." : ""}
        </small>
      )}
    </>
  );
}

export function ReportNotes({ report: r }: { report: Report }) {
  return (
    <>
      <p>{r.summary}</p>
      <ul className="st-evidence">
        {r.evidence.map((e, i) => (
          <li key={i}>{e}</li>
        ))}
      </ul>
      {!!r.blockers.length && <p className="st-warn">Blockers · {r.blockers.join(" · ")}</p>}
    </>
  );
}

function RecordedBreakdown({ point, reports }: { point: ProgressPoint; reports?: Report[] }) {
  if (!point.calculation)
    return <small>{point.basis} · Earlier records only contain the displayed basis.</small>;
  const proof = point.calculation.parts.find((input) => input.source === "agent")?.report;
  const report =
    proof &&
    reports?.find(
      (row) =>
        row.id === proof.id &&
        row.project === point.name &&
        row.state === "accepted" &&
        row.approved === proof.approved &&
        row.percent === proof.proposed &&
        row.observedAt === proof.observedAt,
    );
  return (
    <>
      <ProgressBreakdown calculation={point.calculation} recorded />
      {report ? (
        <details className="st-fold">
          <summary>Report evidence · {report.agent}</summary>
          <div className="st-stack">
            {report.reviewedAt && <small>Reviewed {progressDate(report.reviewedAt)}</small>}
            <ReportNotes report={report} />
          </div>
        </details>
      ) : (
        proof && <small>The original report is no longer available.</small>
      )}
    </>
  );
}

export function ProgressDialog({
  review: { point, previous },
  reports,
  close,
}: {
  review: ProgressReview;
  reports?: Report[];
  close: () => void;
}) {
  const current = point.calculation;
  return (
    <Modal title={current ? "Progress calculation" : "Progress reading"} close={close}>
      <div className="st-stack">
        <small>
          {point.name} · {progressDate(point.at)}
        </small>
        <div className="st-between">
          <strong>{current ? methodName(current) : point.basis}</strong>
          <strong>{asPercent(point.percent)}</strong>
        </div>
        {point.reconciled ? (
          <small>
            The saved evidence differed from the retained reading. This marks when Atlas noticed the
            difference. The date of the original change is unknown.
          </small>
        ) : (
          current && previous && <small>{changeLabel(point, previous)}</small>
        )}
        {current ? (
          <RecordedBreakdown point={point} reports={reports} />
        ) : (
          <small>This earlier reading only retains the percentage and displayed basis.</small>
        )}
        {previous && (
          <details className="st-fold">
            <summary>Previous reading · {asPercent(previous.percent)}</summary>
            <div className="st-stack">
              <small>{progressDate(previous.at)}</small>
              {previous.calculation && <strong>{methodName(previous.calculation)}</strong>}
              <RecordedBreakdown point={previous} reports={reports} />
            </div>
          </details>
        )}
      </div>
    </Modal>
  );
}
