import { useMemo, useState } from "react";
import { ArrowUpRight, BarChart3, Clock3, ReceiptText, ScanSearch } from "lucide-react";
import {
  currencyMetric,
  dimensions,
  metrics,
  type Metric,
  type Reading,
  type summarize,
} from "@shared/analytics";
import { counted } from "@shared/wording";
import {
  evidenceSummary,
  recordedWork,
  statementFields,
  usageStatement,
  type StatementField,
} from "@shared/usage-statement";
import type { Window, Range } from "@shared/usage-period";
import { missingKey, identified } from "@shared/usage-groups";
import { priceSource } from "@shared/usage-prices";
import type { Planner } from "@shared/planner";
import { calendarClock } from "../lib/zoned";
import { useMoney } from "./analytics";
import { blockedChange } from "./UsageScope";
import { dayLabel, fmt, useStudio } from "./state";
import { logged } from "./TimeSummary";
import { Modal } from "./ui";
import "./usage-statement.css";

type Props = {
  rows: Reading[];
  previous: Reading[];
  names: ReadonlyMap<string, string>;
  sum: ReturnType<typeof summarize>;
  limited: ReadonlySet<string>;
  unavailable: boolean;
  range: Window;
  initial: Metric;
  project?: string;
  cell?: number;
  through: string;
  hasFilters: boolean;
  plan?: Planner;
  close: () => void;
  prices: () => void;
  drill: (field: StatementField, key: string, metric: Metric) => void;
};
const dates = (r: Range) =>
  !r.first
    ? "All recorded dates"
    : r.first === r.last
      ? dayLabel(r.first, true)
      : dayLabel(r.first, r.first.slice(0, 4) !== r.last.slice(0, 4)) + " – " + dayLabel(r.last, true);
function share(ratio: number) {
  return ratio > 0 && ratio < 0.001 ? "<0.1%" : fmt(Math.round(ratio * 1000) / 10) + "%";
}

export function UsageStatement({
  rows,
  previous,
  names,
  sum,
  limited,
  range,
  initial,
  project,
  cell,
  through,
  hasFilters,
  plan,
  close,
  prices,
  drill,
  unavailable,
}: Props) {
  const { prefs } = useStudio();
  const money = useMoney();
  const [field, group] = useState<StatementField>(project ? "model" : "project");
  const [metric, measure] = useState(initial);
  const [changes, order] = useState(false);
  const [page, show] = useState(0);
  const evidence = useMemo(() => evidenceSummary(rows, limited), [rows, limited]);
  const { lines, trend, reason } = useMemo(
    () => usageStatement(rows, previous, field, metric, range, limited, names, cell, unavailable),
    [rows, previous, field, metric, range, limited, names, cell, unavailable],
  );
  const work = useMemo(
    () => (plan ? recordedWork(plan.time, calendarClock, range, project) : new Map<string, number>()),
    [plan?.time, range, project],
  );
  const recorded = [...work.values()].reduce((sum, time) => sum + time, 0);
  const available = !reason && !!range.previous;
  const sortByChange = changes && available;
  const sorted = useMemo(
    () =>
      sortByChange
        ? [...lines].sort(
            (a, b) =>
              Math.abs(b.delta ?? 0) - Math.abs(a.delta ?? 0) ||
              Number(a.delta === null) - Number(b.delta === null),
          )
        : lines,
    [sortByChange, lines],
  );
  const unit = currencyMetric(metric) ? money : fmt;
  const delta = (d: number) => (d > 0 ? "+" : d < 0 ? "−" : "") + unit(Math.abs(d));
  const top = trend.now,
    prior = trend.prior;
  const total = top.reported ? (top.partial ? "≥ " : "") + unit(top.value) : "—";
  const issue = reason && (blockedChange[reason] || "No matching readings in both periods.");
  const batch = 8;
  const current = Math.min(page, Math.max(0, Math.ceil(lines.length / batch) - 1));
  const start = current * batch;
  const choices = sorted.slice(start, start + batch);
  const rates = plan?.rates.filter((r) => evidence.rates.has(r.data.id)) ?? [];
  function switchMeasure(next: Metric) {
    measure(next);
    show(0);
    order(false);
  }
  return (
    <Modal title="Explain totals" wide close={close}>
      <div className="us-report">
        <div className="us-controls">
          <label>
            Measure
            <select value={metric} onChange={(e) => switchMeasure(e.target.value as Metric)}>
              {Object.entries(metrics).map(([v, n]) => (
                <option value={v} key={v}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <label>
            Break down by
            <select
              value={field}
              onChange={(e) => {
                group(e.target.value as StatementField);
                show(0);
              }}
            >
              {statementFields.map((f) => (
                <option key={f} value={f}>
                  {dimensions[f]}
                </option>
              ))}
            </select>
          </label>
          {available && (
            <label className="st-check">
              <input
                type="checkbox"
                checked={changes}
                onChange={(e) => {
                  order(e.target.checked);
                  show(0);
                }}
              />
              Largest changes first
            </label>
          )}
        </div>
        <section className="us-band" aria-label="Period comparison">
          <div>
            <small>{dates(range)}</small>
            <strong>{total}</strong>
            <span>
              {metrics[metric]}
              {hasFilters ? " · Filtered" : ""}
            </span>
          </div>
          {range.previous && (
            <div>
              <small>{dates(range.previous)}</small>
              <strong>{prior.reported ? (prior.partial ? "≥ " : "") + unit(prior.value) : "—"}</strong>
              <span>{range.align ? "Through " + through + " on each last day" : "Previous period"}</span>
            </div>
          )}
          {available && trend.difference !== null && (
            <div>
              <small>Change</small>
              <strong>{delta(trend.difference)}</strong>
              <span>
                {trend.percent === null
                  ? "No percentage baseline"
                  : (trend.percent > 0 ? "+" : "") + fmt(trend.percent) + "%"}
              </span>
            </div>
          )}
          <div>
            <small>Measured records</small>
            <strong>
              {fmt(top.reported)} / {fmt(rows.length)}
            </strong>
            <span>
              {counted(top.days, "day")}
              {top.expected ? " of " + top.expected : ""} · {counted(evidence.sources, "source")}
            </span>
          </div>
        </section>
        {range.previous && issue && (
          <p role="status" className="us-flag">
            Change unavailable. {issue}
          </p>
        )}
        <div className="us-layout">
          <section>
            <h3>
              <BarChart3 size={17} />
              {dimensions[field]} contribution<small>{counted(lines.length, "group")}</small>
            </h3>
            <div className="us-ledger">
              {choices.map((line) => {
                const { key, label, current: c, prior: p } = line;
                const subtitle = [
                  counted(c.count, "record"),
                  field === "project" && work.has(key) && logged(work.get(key)! / 60000) + " work logged",
                  p.reported > 0 && "Previous " + (p.partial ? "≥ " : "") + unit(p.value),
                ].filter(Boolean);
                const content = (
                  <>
                    <span className="us-name">{label}</span>
                    <strong>{c.reported ? (c.partial ? "≥ " : "") + unit(c.value) : "—"}</strong>
                    {c.count > 0 && <ArrowUpRight size={14} aria-hidden />}
                    <span className="us-track" aria-hidden>
                      <i style={{ width: Math.min(100, (line.share ?? 0) * 100) + "%" }} />
                    </span>
                    <small>{subtitle.join(" · ")}</small>
                    <small>
                      {line.share !== null ? share(line.share) : "—"}
                      {line.delta !== null && <span className="us-change"> · {delta(line.delta)}</span>}
                    </small>
                  </>
                );
                return c.count ? (
                  <button
                    key={key}
                    type="button"
                    className="us-line"
                    aria-label={"Show records for " + label}
                    onClick={() => drill(field, key, metric)}
                  >
                    {content}
                  </button>
                ) : (
                  <div key={key} className="us-line">
                    {content}
                  </div>
                );
              })}
            </div>
            {lines.length > batch && (
              <div className="st-between">
                <button
                  type="button"
                  className="st-link"
                  disabled={!current}
                  onClick={() => show(current - 1)}
                >
                  Previous groups
                </button>
                <small>
                  {start + 1}–{start + choices.length} of {fmt(lines.length)}
                </small>
                <button
                  type="button"
                  className="st-link"
                  disabled={start + choices.length >= lines.length}
                  onClick={() => show(current + 1)}
                >
                  Next groups
                </button>
              </div>
            )}
            <small>
              Shares use observed values. Select a current group to see its records. A dash means no reading.
              Changes need measurements on both sides.
            </small>
          </section>
          <section className="us-proof">
            <h3>
              <ReceiptText size={17} /> Cost basis
            </h3>
            {(
              [
                ["billed", sum.billedCount, sum.billed],
                ["subscription", sum.subscriptionCount, sum.subscription],
                ["estimate", sum.estimateCount, sum.estimate],
                ["equivalent", sum.valued, sum.equivalent],
              ] as const
            ).map(([key, n, value]) => (
              <button
                className="us-basis"
                key={key}
                aria-pressed={metric === key}
                onClick={() => switchMeasure(key)}
              >
                <span>{metrics[key]}</span>
                <b>{n ? money(value) : "—"}</b>
              </button>
            ))}
            <small>
              Spend includes charges and subscriptions. Estimates and API equivalents can describe the same
              work. Neither adds to spend. Quota is a separate allowance.
            </small>
            {prefs.displayRate && (
              <small>
                Display conversion · {prefs.displayRate.perUsd} {prefs.displayRate.currency} per USD
              </small>
            )}
            <details>
              <summary>Price sources · {rates.length}</summary>
              {rates.map(({ data: r }) => (
                <p key={r.id}>
                  <b>
                    {r.provider} · {r.model}
                  </b>
                  <br />
                  {priceSource(r)} · from {dayLabel(r.from, true)}
                  <br />
                  USD per million · input {r.input} · output {r.output} · cache read {r.cacheRead ?? "—"} ·
                  cache write {r.cacheWrite ?? "—"}
                  {r.cacheWrite1h != null ? " · one-hour write " + r.cacheWrite1h : ""}
                </p>
              ))}
              {sum.estimateCount > evidence.estimatesFromRates && (
                <p>
                  {counted(sum.estimateCount - evidence.estimatesFromRates, "estimate")} supplied without a
                  saved model price.
                </p>
              )}
              {plan && (
                <button className="st-link" onClick={prices}>
                  Review model prices
                </button>
              )}
            </details>
            <h3>
              <ScanSearch size={17} /> Evidence
            </h3>
            <p>
              {counted(sum.copies, "duplicate")} removed · {counted(evidence.corrected, "assignment")} applied
            </p>
            {!!evidence.unknownProject && (
              <p>{counted(evidence.unknownProject, "record")} without a confirmed project.</p>
            )}
            {!!evidence.ambiguous && (
              <p className="us-flag">{counted(evidence.ambiguous, "attribution")} to review.</p>
            )}
            {!!evidence.unpriced && (
              <p>{counted(evidence.unpriced, "token record")} without a usable API price or breakdown.</p>
            )}
            {!!evidence.missing && <p>{counted(evidence.missing, "record")} without token counts.</p>}
            {!!evidence.spanning && <p>Some cumulative counters use the last activity date.</p>}
            {!!evidence.conflicts && (
              <p className="us-flag">{counted(evidence.conflicts, "conflicting record")} in the selection.</p>
            )}
            {(unavailable || evidence.limited > 0) && (
              <p className="us-flag">Some sources need attention. Check Integrations.</p>
            )}
            <small>
              Only matching response IDs can be reconciled across readers. Manual entries can overlap imported
              records.
            </small>
            <h3>
              <Clock3 size={17} /> Time logged
            </h3>
            <p>
              {project && project !== missingKey && !identified(project) ? (
                "Project attribution needs review"
              ) : (
                <>
                  {recorded ? logged(recorded / 60000) : "No logged work"} ·{" "}
                  {project === missingKey ? "Unassigned" : project ? "Selected project" : "All projects"}
                </>
              )}
            </p>
            <small>
              Time uses dates and project only. Overlapping intervals count once. AI session spans can include
              idle time and are excluded.
            </small>
          </section>
        </div>
        <div className="st-actions">
          <button className="st-btn primary" onClick={close}>
            Done
          </button>
        </div>
      </div>
    </Modal>
  );
}
