import { useState } from "react";
import { dimension, summarize, type Reading } from "@shared/analytics";
import { counted } from "@shared/wording";
import { groupCaption, providerModels, reviewPrefix } from "@shared/usage-groups";
import { groupLink } from "@shared/usage-link";
import { compact, useMoney } from "./analytics";
import { projectNames } from "./ui";
import { dateStamp, go, useTasks } from "./state";
import { duration, notices, outcomes, runStats, type TrackedJob } from "./operations";
import "./runs.css";

// Separate amounts by basis so an API comparison never looks like an invoice.
export function ResourceDetails({ rows, detail }: { rows: Reading[]; detail: string }) {
  const money = useMoney();
  if (!rows.length) return null;
  const sum = summarize(rows);
  const top = providerModels(rows);
  return (
    <div>
      <button type="button" className="st-row" onClick={() => go("usage", detail)}>
        <span className="st-accent">Inspect usage ↗</span>
        <strong>{sum.tokenCount ? (sum.partialCount || sum.tokenCount < rows.length ? "≥ " : "") + compact(sum.tokens) + " tokens" : "Tokens unreported"}</strong>
      </button>
      {sum.tokenCount > 0 && (sum.tokenCount < rows.length || sum.partialCount > 0) && (
        <small>
          Partial coverage · {sum.tokenCount} of {counted(rows.length, "record")} have token counts, including{" "}
          {sum.partialCount} incomplete.
        </small>
      )}
      {sum.sessions > 0 && (
        <div className="st-row">
          <span>Sessions</span>
          <strong>{sum.sessions}</strong>
        </div>
      )}
      {(["calls", "tools"] as const).map((field) => {
        const c = sum.counts.get(field);
        return (
          c && (
            <div className="st-row" key={field}>
              <span>{field === "calls" ? "API calls" : "Tool calls"}</span>
              <strong>{compact(c.total)}</strong>
            </div>
          )
        );
      })}
      <div className="st-row">
        <span>Recorded spend</span>
        <strong>{sum.expenseCount ? money(sum.expenses) : "Unreported"}</strong>
      </div>
      {sum.estimateCount > 0 && (
        <div className="st-row">
          <span>Estimates</span>
          <strong>{money(sum.estimate)}</strong>
        </div>
      )}
      {sum.valued > 0 && (
        <div className="st-row">
          <span>API equivalent</span>
          <strong>{money(sum.equivalent)}</strong>
        </div>
      )}
      <small>
        Spend covers {sum.expenseCount} of {counted(rows.length, "record")}. Estimates and API equivalents are
        separate.
      </small>
      {top.length > 0 && (
        <details className="st-source-health">
          <summary>Providers and models · {top.length}</summary>
          {top.slice(0, 20).map(({ key, label, value, partial }) => (
            <div key={key} className="st-row">
              <span>{label}</span>
              <strong>{partial ? "≥ " : ""}{compact(value)} tokens</strong>
            </div>
          ))}
          {top.length > 20 && <small>Top 20 by tokens. Inspect usage for the full list.</small>}
        </details>
      )}
    </div>
  );
}

export function RunTimeline({ job }: { job: TrackedJob }) {
  const { history, total, passed, rate, measured, average, lastSuccess, lastFailure, failed } = runStats(job);
  const [failures, onlyFailed] = useState(false);
  const [limit, more] = useState(12);
  const rows = failures ? history.filter((h) => h.result === "failed") : history;
  const recent = history.slice(0, 32).reverse();
  const failureTime = lastFailure && (
    <div className="st-row">
      <span>Last failure</span>
      <strong>{dateStamp(lastFailure)}</strong>
    </div>
  );
  if (!history.length) return job.lastFailureAt && job.status !== "failed" ? failureTime : null;
  return (
    <section className="st-stack st-run-timeline" aria-label="Observed execution history">
      <div className="st-between">
        <strong>
          {job.record ? "Recorded results" : job.ledger ? "Execution history" : "Observed results"}
        </strong>
        <small>{counted(history.length, "result")}</small>
      </div>
      <div>
        <div className="st-run-strip" aria-hidden>
          {recent.map((row, i) => (
            <span key={i} data-result={row.result} title={dateStamp(row.at) + " · " + outcomes[row.result]} />
          ))}
        </div>
        <small>
          {recent.length > 1
            ? "Most recent " + recent.length + " · Newest on the right"
            : "One observed result"}
        </small>
      </div>
      <div>
        {total > 0 && (
          <div className="st-row">
            <span>Successful executions</span>
            <strong>
              {passed} of {total} · {rate}%
            </strong>
          </div>
        )}
        {lastSuccess && (
          <div className="st-row">
            <span>Last success</span>
            <strong>{dateStamp(lastSuccess)}</strong>
          </div>
        )}
        {failureTime}
        {average !== undefined && (
          <div className="st-row">
            <span>Mean duration · {counted(measured, "run")}</span>
            <strong>{duration(average)}</strong>
          </div>
        )}
        <small>
          Reliability uses recorded successes and failures only. Skips, unknown outcomes and delivery problems
          are separate. {job.lastFailureAt && !history.some((r) => r.result === "failed" && r.at === lastFailure)
            ? "The latest failure time comes from the source and does not add a run to history." : ""}
        </small>
      </div>
      {failed > 0 && (
        <button
          className="st-btn"
          type="button"
          aria-pressed={failures}
          onClick={() => onlyFailed(!failures)}
        >
          Failures only · {failed}
        </button>
      )}
      <div>
        {rows.slice(0, limit).map((h, i) => (
          <div className="st-row" key={h.at + i}>
            <div className="grow">
              <strong className={h.result === "failed" ? "st-late" : h.result === "success" ? "st-good" : ""}>
                {outcomes[h.result]}
              </strong>
              {h.notice && <p className="st-warn">{notices[h.notice]}</p>}
              {h.note && <p>{h.note}</p>}
            </div>
            <small>
              {h.durationMs !== undefined && <>{duration(h.durationMs)} · </>}
              {dateStamp(h.at)}
            </small>
          </div>
        ))}
      </div>
      {rows.length > limit && (
        <button className="st-link" type="button" onClick={() => more(limit + 30)}>
          Show older results · {rows.length - limit}
        </button>
      )}
    </section>
  );
}

export function ProjectLinks({ projects, rows }: { projects: string[]; rows: Reading[] }) {
  const { data } = useTasks();
  const names = new Set(projectNames(data));
  const usage = new Set(rows.map((r) => dimension(r, "project")));
  const [limit, more] = useState(10);
  if (!projects.length) return null;
  return (
    <div className="st-agent-projects">
      {projects.slice(0, limit).map((project) =>
        names.has(project) ? (
          <button key={project} className="st-link" onClick={() => go("projects", project)}>
            Project · {project}
          </button>
        ) : usage.has(project) ? (
          <button key={project} className="st-link" onClick={() => go("usage", "project:" + project)}>
            Usage · {project}
          </button>
        ) : usage.has(reviewPrefix + project) ? (
          <button key={project} className="st-link" onClick={() => go("usage", groupLink("all", "project", reviewPrefix + project))}>
            Usage · {groupCaption("project", reviewPrefix + project)}
          </button>
        ) : (
          <small key={project}>Project label · {project}</small>
        ),
      )}
      {projects.length > limit && (
        <button className="st-link" onClick={() => more(limit + 20)}>
          More projects
        </button>
      )}
    </div>
  );
}
