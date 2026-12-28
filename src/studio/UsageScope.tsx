import { sessionChoices } from "@shared/session-link";
import { groupCaption, identified, missingKey } from "@shared/usage-groups";
import { originCaption } from "@shared/usage-origin";
import { memo, useCallback, useId, useMemo, useState } from "react";
import { SlidersHorizontal, ArrowDownRight, ArrowUpRight, Bot, ReceiptText, Sparkles } from "lucide-react";
import {
  dimensions,
  dimension,
  usageCaptions,
  metrics,
  currencyMetric,
  type Reading,
  type Metric,
  type Dimension,
  type summarize,
} from "@shared/analytics";
import { activityTrend, usageSeries, type Bucket, type UsagePeriod, type Window } from "@shared/usage-period";
import { counted } from "@shared/wording";
import { compact, useMoney } from "./analytics";
import { dayLabel, fmt, useStudio } from "./state";
import { Modal, keepFieldVisible } from "./ui";
import { indexSearchLabels } from "./usage-search";
import { Trend } from "./Charts";
import "./usage-scope.css";

export type Filters = Partial<Record<Dimension, string>>;
const fast: [UsagePeriod, string][] = [
  ["today", "Today"],
  ["yesterday", "Yesterday"],
  ["week", "This week"],
  ["lastWeek", "Last week"],
  ["30", "30 days"],
  ["all", "All time"],
];
const extra: [UsagePeriod, string][] = [
  ["7", "7 days"],
  ["90", "90 days"],
  ["month", "This month"],
  ["custom", "Custom dates"],
];
export function UsageRanges({ value, choose }: { value: UsagePeriod; choose: (v: UsagePeriod) => void }) {
  const hasExtra = extra.some(([k]) => k === value);
  return (
    <>
      <select
        className="usage-date-picker"
        aria-label="Usage date range"
        value={value}
        onChange={(e) => choose(e.target.value as UsagePeriod)}
      >
        {[...fast, ...extra].map(([key, title]) => (
          <option key={key} value={key}>
            {title}
          </option>
        ))}
      </select>
      <div role="group" className="st-segments" aria-label="Usage period">
        {fast.map(([k, label]) => (
          <button type="button" key={k} aria-pressed={k === value} onClick={() => choose(k)}>
            {label}
          </button>
        ))}
      </div>
      <select
        className="st-auto usage-extra"
        aria-label="Additional periods"
        data-active={hasExtra}
        value={hasExtra ? value : ""}
        onChange={(e) => choose(e.target.value as UsagePeriod)}
      >
        <option value="" disabled>
          More dates
        </option>
        {extra.map(([key, label]) => (
          <option key={key} value={key}>
            {label}
          </option>
        ))}
      </select>
    </>
  );
}

const filterFields: Dimension[] = [
  "project",
  "provider",
  "model",
  "agent",
  "job",
  "session",
  "label",
  "kind",
  "activity",
  "repository",
];

function filterChoices(rows: Reading[], names: ReadonlyMap<string, string>) {
  return filterFields.map((field) => {
    const labels = field === "job" || field === "repository" ? usageCaptions(rows, field) : null;
    const unique = new Set<string>();
    if (!labels) for (const row of rows) unique.add(dimension(row, field));
    // Readings are newest first. Show recent sessions before older hashes
    // in the long-list picker. Keep ordinary dropdowns alphabetical.
    const options = labels ? [...labels.keys()] : [...unique];
    const sessions = field === "session" ? sessionChoices(options) : null;
    const caption = (key: string) => {
      if (!key) return "";
      if (field === "label") return originCaption(names, key);
      if (sessions && key !== missingKey) return sessions.caption(key);
      return labels?.get(key) ?? groupCaption(field, key);
    };
    if (field === "label" || labels)
      options.sort((a, b) => caption(a).localeCompare(caption(b)));
    else if (!sessions || options.length <= 150) options.sort();
    const lookup = new Map<string, string>();
    if (options.length > 150 && !sessions)
      for (const key of options) {
        const name = caption(key);
        if (name !== key) lookup.set(name, key);
      }
    function resolve(text: string) {
      if (text === "Unassigned" && unique.has(missingKey)) return missingKey;
      return sessions?.key(text) ?? lookup.get(text) ?? text;
    }
    function shown(key: string) {
      // Keep arbitrary input intact, but never render an internal missing or
      // unavailable marker as the editable text of an old bookmark.
      if (options.length > 150 && identified(key) && !(labels?.has(key) || unique.has(key))) return key;
      return caption(key);
    }
    // Search all options, but stop as soon as the existing datalist limit
    // is filled. A long history should not fold every caption on every key.
    const normalized = indexSearchLabels(options, (key) => {
      const text = caption(key);
      // Most session hashes are already lowercase. Keep locale-aware
      // matching for mixed-case labels without paying for it on every ID.
      return text.toLowerCase() === text ? text : text.toLocaleLowerCase();
    });
    function suggestions(text: string) {
      if (!text) return options.slice(0, 100);
      const query = text.toLocaleLowerCase();
      const matches: string[] = [];
      for (let i = 0; i < options.length && matches.length < 100; i++) {
        if (normalized(i).includes(query)) matches.push(options[i]);
      }
      return matches;
    }
    return { field, options, sessions, caption, suggestions, resolve, shown };
  });
}
type Choices = ReturnType<typeof filterChoices>;

const FilterValue = memo(function FilterValue({
  column,
  value,
  change,
  errorId,
}: {
  errorId?: string;
  column: Choices[number];
  value: string;
  change: (field: Dimension, value: string) => void;
}) {
  const { field, options, caption, sessions, suggestions } = column;
  const text = column.shown(value);
  const props = { name: field, "aria-invalid": errorId ? true : undefined, "aria-describedby": errorId };
  return (
    <label>
      {dimensions[field]}
      {options.length <= 150 ? (
        <select {...props} value={value} onChange={(e) => change(field, e.target.value)}>
          <option value="">All</option>
          {value && !options.includes(value) && (
            <option value={value}>{caption(value)}</option>
          )}
          {options.map((v) => (
            <option key={v} value={v}>
              {caption(v)}
            </option>
          ))}
        </select>
      ) : (
        <>
          <input
            {...props}
            placeholder={sessions ? "Find or paste a session ID" : "Find an exact match"}
            list={"usage-scope-" + field}
            value={text}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            onChange={(e) => change(field, column.resolve(e.target.value))}
          />
          <datalist id={"usage-scope-" + field}>
            {suggestions(text).map((v) => (
              <option key={v} value={caption(v)} />
            ))}
          </datalist>
        </>
      )}
    </label>
  );
});

export function UsageFilters({
  names,
  rows,
  filters,
  quiet,
  apply,
}: {
  names: ReadonlyMap<string, string>;
  rows: Reading[];
  filters: Filters;
  quiet: boolean;
  apply: (v: Filters, quiet: boolean) => void;
}) {
  const [show, open] = useState(false);
  // Only build when opened. Retain up to one reader's worth of choices for
  // repeat visits, tied to this route and this exact immutable snapshot.
  const load = useMemo(() => {
    let cached: Choices | undefined;
    return () => {
      if (rows.length > 10_000) return filterChoices(rows, names);
      return (cached ??= filterChoices(rows, names));
    };
  }, [rows, names]);
  return (
    <>
      <button className="st-btn" onClick={() => open(true)}>
        <SlidersHorizontal size={15} />
        Filters
      </button>
      {show && (
        <FilterForm
          load={load}
          initial={filters}
          quiet={quiet}
          close={() => open(false)}
          apply={(v, q) => {
            apply(v, q);
            open(false);
          }}
        />
      )}
    </>
  );
}

function FilterForm({
  load,
  initial,
  quiet,
  apply,
  close,
}: {
  load: () => Choices;
  initial: Filters;
  quiet: boolean;
  apply: (v: Filters, q: boolean) => void;
  close: () => void;
}) {
  const { timeZone, prefs, configure } = useStudio();
  const [draft, set] = useState(initial);
  const [hours, editHours] = useState(prefs.usageQuiet ?? { from: "22:00", to: "07:00" });
  const [enabled, toggle] = useState(quiet);
  const [error, warn] = useState<{ field: Dimension | "quietEnd"; message: string }>();
  const errorId = useId();
  const options = useMemo(load, [load]);
  const change = useCallback((field: Dimension, value: string) => {
    set((previous) => {
      const next = { ...previous };
      if (value) next[field] = value;
      else delete next[field];
      return next;
    });
    warn((e) => (e?.field === field ? undefined : e));
  }, []);
  return (
    <Modal title="Filter usage" close={close} wide>
      <form
        className="st-stack usage-filter-form"
        onSubmit={(e) => {
          e.preventDefault();
          const invalid = (field: Dimension | "quietEnd", message: string) => {
            warn({ field, message });
            const input = e.currentTarget.elements.namedItem(field);
            if (input instanceof HTMLElement) input.focus();
          };
          const resolved = { ...draft };
          for (const { field, options: known, sessions } of options) {
            const value = draft[field];
            if (!value || known.includes(value)) continue;
            const key = sessions?.exactId(value);
            if (key) resolved[field] = key;
            else if (sessions) return invalid(field, "Choose one session from the list or clear it.");
            else
              return invalid(field, "Choose an exact " + dimensions[field].toLowerCase() + " or clear it.");
          }
          if (enabled && hours.from === hours.to)
            return invalid("quietEnd", "Choose different start and end times.");
          if (enabled) configure({ usageQuiet: hours });
          apply(resolved, enabled);
        }}
      >
        <div className="st-stack usage-filter-fields" onFocusCapture={keepFieldVisible}>
          <div className="st-fields">
            {options.map((column) => {
              const { field, options: values } = column;
              if (values.length === 1 && values[0] === missingKey && !draft[field]) return null;
              return (
                <FilterValue
                  key={field}
                  errorId={error?.field === field ? errorId : undefined}
                  column={column}
                  value={draft[field] ?? ""}
                  change={change}
                />
              );
            })}
          </div>
          <label className="usage-clock-check">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => {
                toggle(e.target.checked);
                if (error?.field === "quietEnd") warn(undefined);
              }}
            />
            Only activity in quiet hours
          </label>
          {enabled && (
            <>
              <div className="st-fields">
                <label>
                  Starts
                  <input
                    required
                    type="time"
                    value={hours.from}
                    onChange={(e) => {
                      editHours({ ...hours, from: e.target.value });
                      if (error?.field === "quietEnd") warn(undefined);
                    }}
                  />
                </label>
                <label>
                  Ends
                  <input
                    required
                    type="time"
                    name="quietEnd"
                    aria-invalid={error?.field === "quietEnd" || undefined}
                    aria-describedby={error?.field === "quietEnd" ? errorId : undefined}
                    value={hours.to}
                    onChange={(e) => {
                      editHours({ ...hours, to: e.target.value });
                      if (error?.field === "quietEnd") warn(undefined);
                    }}
                  />
                </label>
              </div>
              <small>
                {timeZone} · This device remembers the hours. Atlas checks the recorded time, including the
                last activity of multi-hour sessions. Presence is unknown.
              </small>
            </>
          )}
        </div>
        {error && (
          <p id={errorId} role="alert" className="st-alert">
            {error.message}
          </p>
        )}
        <div className="st-between">
          <button
            type="button"
            className="st-link"
            onClick={() => {
              set({});
              toggle(false);
              warn(undefined);
            }}
          >
            Reset
          </button>
          <button className="st-btn primary">Apply filters</button>
        </div>
      </form>
    </Modal>
  );
}

function dates(first: string, last: string) {
  return first === last
    ? dayLabel(first, true)
    : dayLabel(first, first.slice(0, 4) !== last.slice(0, 4)) + " – " + dayLabel(last, true);
}
export const blockedChange = {
  empty: "",
  dates: "The periods cover different numbers of weekdays.",
  sparse: "A change needs readings on at least 70% of days in both periods.",
  limited: "A source is incomplete or needs attention.",
  sources: "The reporting sources changed.",
  uneven: "One source has fewer measured days. Filter by source to compare.",
  partial: "Some measurements are missing, partial or conflicting.",
  session: "Session totals can include activity from other periods.",
};
export function UsageChart({
  rows,
  previous,
  range,
  limited,
  cell,
  through,
  metric,
  drill,
}: {
  rows: Reading[];
  previous: Reading[];
  range: Window;
  limited: ReadonlySet<string>;
  cell?: number;
  through: string;
  metric: Metric;
  drill: (bucket: Bucket) => void;
}) {
  const money = useMoney();
  const series = useMemo(
    () =>
      usageSeries(rows, metric).map((g) => ({
        ...g,
        label: g.key.length === 10 ? dayLabel(g.key) : g.key,
        name: dates(g.first, g.last),
        hint:
          g.reported === g.count
            ? counted(g.count, "record")
            : fmt(g.reported) + " of " + counted(g.count, "record") + " reported",
      })),
    [rows, metric],
  );
  const trend = useMemo(
    () => activityTrend(rows, previous, metric, range, limited, cell),
    [rows, previous, metric, range, limited, cell],
  );
  const format = currencyMetric(metric) ? money : fmt;
  const unit = series[0]?.key.length === 4 ? "year" : series[0]?.key.length === 7 ? "month" : "day";
  const delta = trend.percent;
  const total = trend.now;
  const prior = trend.prior;
  const show = range.previous;
  const amount = (part: typeof total) => (part.partial ? "≥ " : "") + format(part.value);
  const reason = trend.reason
    ? blockedChange[trend.reason]
    : prior.value === 0
      ? "The earlier value was zero."
      : "";
  return (
    <>
      <div className="usage-trend-summary">
        <div className="st-between">
          <strong>{total.reported ? amount(total) : "—"}</strong>
          {show && delta !== null && (
            <span className="usage-change" title={"Difference · " + format(Math.abs(trend.difference!))}>
              {delta < 0 ? (
                <ArrowDownRight aria-hidden size={16} />
              ) : delta > 0 ? (
                <ArrowUpRight aria-hidden size={16} />
              ) : null}
              {delta > 0 ? "+" : ""}
              {fmt(delta)}%
            </span>
          )}
        </div>
        <small>
          {show ? (
            <>
              vs {dates(show.first, show.last)}
              {range.align ? " through " + through : ""} ·{" "}
              {prior.reported ? amount(prior) : "No comparison data"}
            </>
          ) : total.days ? (
            counted(total.days, "day") + " with measurements"
          ) : (
            "No measurements"
          )}
        </small>
        {show && !!prior.reported && !!total.reported && (
          <small>
            Days measured · {total.days}/{total.expected} now · {prior.days}/{prior.expected} previously
            {reason && " · " + reason}
          </small>
        )}
      </div>
      <Trend
        data={series}
        title={metrics[metric] + " by recorded " + unit}
        mode="bar"
        format={format}
        drill={(ix) => drill(series[ix])}
      />
      <div className="usage-chart-note">
        {!!series.length && (
          <small>Recorded {unit}s only. Select a bar or press Enter to inspect its records.</small>
        )}
        {(total.reported < total.count || (show && prior.count > 0 && prior.reported < prior.count)) && (
          <small>
            {fmt(total.reported)} of {counted(total.count, "record")} measured
            {show &&
              prior.count > 0 &&
              " · " + fmt(prior.reported) + " of " + fmt(prior.count) + " in the comparison period"}
          </small>
        )}
      </div>
    </>
  );
}

export function UsageValues({
  sum,
  price,
  showMetric,
  automations,
  active,
}: {
  sum: ReturnType<typeof summarize>;
  price: () => void;
  showMetric: (metric: Metric) => void;
  automations: () => void;
  active: boolean;
}) {
  const money = useMoney();
  return (
    <div className="usage-values" aria-label="Cost and automation details" role="group">
      <button type="button" disabled={!sum.billedCount} onClick={() => showMetric("billed")}>
        <small>
          <ReceiptText size={14} />
          Reported charges
        </small>
        <strong>{sum.billedCount ? money(sum.billed) : "—"}</strong>
      </button>
      <button type="button" disabled={!sum.subscriptionCount} onClick={() => showMetric("subscription")}>
        <small>Subscription fees</small>
        <strong>{sum.subscriptionCount ? money(sum.subscription) : "—"}</strong>
      </button>
      <button type="button" disabled={!sum.estimateCount} onClick={() => showMetric("estimate")}>
        <small>Estimated costs</small>
        <strong>{sum.estimateCount ? money(sum.estimate) : "—"}</strong>
      </button>
      <button type="button" onClick={sum.valued ? () => showMetric("equivalent") : price}>
        <small>
          <Sparkles size={14} />
          API equivalent
        </small>
        <strong>{sum.valued ? money(sum.equivalent) : "Set prices"}</strong>
      </button>
      <button
        type="button"
        disabled={!active && !sum.backgroundRows}
        onClick={automations}
        aria-pressed={active}
      >
        <small>
          <Bot size={14} />
          Automation tokens
        </small>
        <strong>
          {sum.backgroundRows ? (sum.backgroundPartial ? "≥ " : "") + compact(sum.background) : "—"}
        </strong>
      </button>
    </div>
  );
}
