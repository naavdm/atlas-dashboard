import { AssistantUsage } from "../assistant/Usage";
import { legacyOrigin, originCaption, originNames, usageOrigin } from "@shared/usage-origin";
import { groupCaption, identified } from "@shared/usage-groups";
import { linkedGroup, linkedUsage } from "@shared/usage-link";
import { limitedUsageSources } from "@shared/usage-evidence";
import { ManualLimit } from "./ManualLimit";
import { Intervals } from "./Intervals";
import { CopilotReport } from "./CopilotReport";
import { CostReports } from "./CostReports";
import { CompanyLedger } from "./Company";
import { contextStatus } from "@shared/context";
import { useReaderMark } from "./quota-access";
import { useResource } from "./state";
import { counted } from "@shared/wording";
import { useMemo, useState, useRef, useEffect, type ReactNode } from "react";
import {
  Activity,
  ArrowDownToLine,
  Bot,
  ChevronRight,
  ChevronDown,
  Coins,
  Cpu,
  Database,
  Gauge,
  PieChart,
  PlugZap,
  Plus,
  ReceiptText,
  Search,
  Settings2,
  Upload,
} from "lucide-react";
import {
  budgetOptions,
  type BudgetBasis,
  costLabels,
  currencyMetric,
  csv,
  dimensions,
  dimension,
  fields,
  groupBy,
  legacyGroup,
  usageCaptions,
  metrics,
  metricValue,
  monthStats,
  summarize,
  type Field,
  type Dimension,
  type Reading,
  type Metric,
} from "@shared/analytics";
import { AiQuota, QuotaPeek, type QuotaFocus } from "../components/home/AiQuota";
import { percent } from "../lib/insight-data";
import { useStudio, go, dateStamp, dayLabel, fmt, shift } from "./state";
import { useMoney, compact, useUsage, download } from "./analytics";
import { active, SourceNote, useConnectionAction } from "./connections";
import { Title, Panel, Load, Empty, Meter, Stat, Segments, Modal, Fold, ErrorLine } from "./ui";
import { hourCell } from "@shared/analytics";
import { missingSessionLinks, SessionLinks } from "./SessionLinks";
import { ProjectRules } from "./ProjectRules";
import { ModelRates } from "./ModelRates";
import { UsageSessions } from "./UsageSessions";
import { UsageHeat, hourLabel } from "./UsageHeat";
import { indexSearchLabels, searchLabel } from "./usage-search";
import { UsageStatement } from "./UsageStatement";
import { UsageChart, UsageFilters, UsageRanges, UsageValues } from "./UsageScope";
import { calendarClock } from "../lib/zoned";
import { usageWindow, quietReading, inPeriod, type UsagePeriod, type Bucket } from "@shared/usage-period";
import { UsageDetail, UsageEdit, UsageImport } from "./UsageEdit";
import type { RouteProps } from "./Navigation";
import { usePressedRow } from "./usePressedRow";

function UsageTools({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (box.current && !box.current.contains(event.target as Node)) box.current.open = false;
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, []);
  function close() {
    if (!box.current) return;
    box.current.open = false;
    box.current.querySelector("summary")?.focus({ preventScroll: true });
  }
  return (
    <details
      ref={box}
      className="usage-tools"
      onBlur={(e) => {
        if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && box.current?.open) {
          e.preventDefault();
          close();
        }
      }}
    >
      <summary className="st-btn">
        <Settings2 size={16} />
        Tools
        <ChevronDown size={14} />
      </summary>
      <div
        className="usage-actions"
        onClick={(e) => {
          if ((e.target as Element).closest("button:enabled")) close();
        }}
      >
        {children}
      </div>
    </details>
  );
}
function Budget({ rows, limited }: { rows: Reading[]; limited: ReadonlySet<string> }) {
  const money = useMoney();
  const { today, prefs, configure } = useStudio();
  const [{ edit, amount }, change] = useState({ edit: false, amount: prefs.budget });
  const [basis, setBasis] = useState<BudgetBasis>(prefs.budgetBasis);
  const { total, known, count, projection, pricedDays, used } = useMemo(
    () => monthStats(rows, today, prefs.budget, prefs.budgetBasis, limited),
    [rows, today, prefs.budget, prefs.budgetBasis, limited],
  );
  const close = () => change({ edit: false, amount: prefs.budget });
  return (
    <Panel
      className="usage-budget"
      title="Monthly budget"
      icon={Gauge}
      tools={
        <button
          className={prefs.budget ? "st-icon" : "st-link"}
          title="Set budget"
          aria-label="Set budget"
          onClick={() => {
            setBasis(prefs.budgetBasis);
            change({ edit: true, amount: prefs.budget });
          }}
        >
          {prefs.budget ? <Settings2 size={16} /> : "Set budget"}
        </button>
      }
    >
      <div className="usage-budget-sum">
        <div className="st-between">
          <strong className={used !== null && used >= 100 ? "st-late" : ""}>
            {known ? money(total) : "—"}
            {prefs.budget ? " / " + money(prefs.budget) : ""}
          </strong>
          {used !== null && (
            <small>
              {used > 0 && used < 0.01 ? "<" + fmt(0.01)
                : used > 99.99 && used < 100 ? ">" + fmt(99.99) : fmt(used)}% used
            </small>
          )}
        </div>
        {used !== null && <Meter value={used} label={budgetOptions[prefs.budgetBasis]} />}
      </div>
      <div className="usage-budget-caption">
        <small>
          {budgetOptions[prefs.budgetBasis]} · {fmt(known)} of {counted(count, "record")}
        </small>

        {projection !== null && <small>Month-end estimate · {money(projection)}</small>}
      </div>
      <Fold title="How the budget works">
        <p>
          All sources this calendar month. Recorded spend includes reported charges and subscription fees.
          Estimates and API equivalents have separate targets. Targets never stop requests.
        </p>
        <small>
          {projection !== null
            ? "Linear projection from " +
              pricedDays +
              " priced days and the elapsed calendar days. Subscription fees count once per entry."
            : "Month-end forecasts need reliable amounts on at least 3 days and 70% of elapsed dates, including today or yesterday. Fees alone do not establish a pace."}
        </small>
      </Fold>
      {edit && (
        <Modal title="Monthly budget" close={close}>
          <form
            className="st-stack"
            onSubmit={(e) => {
              e.preventDefault();
              configure({ budget: amount, budgetBasis: basis });
              change({ edit: false, amount });
            }}
          >
            <label>
              Target in USD
              <input
                type="number"
                step=".01"
                min="0"
                max="10000000"
                value={amount || ""}
                placeholder="No target"
                onChange={(e) => change({ edit: true, amount: +e.target.value })}
              />
            </label>
            <label>
              Track against
              <select value={basis} onChange={(e) => setBasis(e.target.value as BudgetBasis)}>
                {Object.entries(budgetOptions).map(([v, label]) => (
                  <option key={v} value={v}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <small>
              {basis === "expenses"
                ? "Charges plus subscription fees."
                : basis === "billed"
                  ? "Charges only, excluding subscription fees."
                  : basis === "equivalent"
                    ? "Comparable usage valued at saved model prices."
                    : "Usage estimates only, including estimates supplied by sources."}{" "}
              Missing prices remain unknown.
            </small>
            <small>
              Alert thresholds are 50%, 75%, 90% and 100%. Clear the target to turn off budget reminders.
            </small>
            <button className="st-btn primary">Save target</button>
          </form>
        </Modal>
      )}
    </Panel>
  );
}
function Distribution({
  names,
  all,
  rows,
  metric,
  drill,
}: {
  names: ReadonlyMap<string, string>;
  all: Reading[];
  rows: Reading[];
  metric: Metric;
  drill: (d: Dimension, k: string) => void;
}) {
  const money = useMoney();
  const anchor = usePressedRow();
  const [dimension, group] = useState<Dimension>("project");
  const [limit, more] = useState(7);
  // Removing a sibling from the current date range must not renumber the
  // remaining entries or make the selected chip disagree with its bar.
  const aliases = useMemo(
    () => dimension === "job" || dimension === "repository" || dimension === "session"
      ? usageCaptions(all, dimension) : undefined,
    [all, dimension],
  );
  const data = useMemo(() => groupBy(rows, dimension, metric, aliases), [rows, dimension, metric, aliases]);
  const total = data.reduce((n, r) => n + r.value, 0);
  const partial = data.some((r) => r.partial);
  return (
    <Panel
      title="Breakdown"
      icon={PieChart}
      tools={
        <select
          className="st-auto"
          aria-label="Group by"
          value={dimension}
          onChange={(e) => {
            group(e.target.value as Dimension);
            more(7);
          }}
        >
          {Object.entries(dimensions).map(([v, label]) => (
            <option key={v} value={v}>
              {label}
            </option>
          ))}
        </select>
      }
    >
      <div>
        {data.slice(0, limit).map((row) => (
          <button key={row.key} onPointerDown={anchor} className="st-row st-rank" onClick={() => drill(dimension, row.key)}>
            <span className="grow">
              <span className="st-between">
                <strong>
                  {dimension === "label" ? originCaption(names, row.key) : row.label}
                </strong>
                <span>
                  {row.partial ? "≥ " : ""}
                  {row.reported ? (currencyMetric(metric) ? money(row.value) : compact(row.value)) : "—"}
                </span>
              </span>
              {row.reported > 0 && total > 0 && (
                <span className="st-bar">
                  <span style={{ width: (row.value * 100) / total + "%" }} />
                </span>
              )}
              {row.reported < row.count && (
                <small>
                  {fmt(row.reported)} of {fmt(row.count)} reported
                </small>
              )}
            </span>
            {row.reported > 0 && total > 0 && !partial && (
              <small className="usage-share">{percent(row.value, total)}</small>
            )}
            <ChevronRight size={14} />
          </button>
        ))}
      </div>
      {data.length > limit && (
        <button className="st-link" onClick={() => more(limit + 20)}>
          Show more · {data.length - limit} remaining
        </button>
      )}
    </Panel>
  );
}
function ClaudeContext() {
  const q = useResource("claude-context", contextStatus, true, 30000);
  const reader = useReaderMark("claude");
  const c = q.data;
  if (c?.status === "off" || reader < 0) return null;
  if (c?.status === "ready" && c.at <= reader)
    return <Panel title="Claude context window"><small>Waiting for a new helper reading.</small></Panel>;
  return (
    <Panel title="Claude context window">
      <Load query={q} />
      {c?.status === "ready" ? (
        <>
          <div className="st-between">
            <strong>{fmt(c.used)}% used</strong>
            <small>{fmt(c.capacity)} token window</small>
          </div>
          <Meter value={c.used} label="Claude context used" />
          <small>
            Last helper reading · {dateStamp(c.at)}. This describes the last session to report. It does not
            measure account quota or charges.
          </small>
        </>
      ) : c?.status === "unavailable" ? (
        <p className="st-warn">Check the local context file and its permissions.</p>
      ) : (
        c?.status === "waiting" && (
          <small>
            To share context size and percentage, add <code>--context</code> to the local Claude status line
            helper. No session text is saved.
          </small>
        )
      )}
    </Panel>
  );
}

export function UsagePage({ detail }: RouteProps) {
  const money = useMoney();
  const { today, workspace, now, prefs } = useStudio();
  const { data, planner, sources } = useUsage();
  const names = useMemo(() => originNames(sources.data?.sources), [sources.data]);
  const limited = useMemo(() => limitedUsageSources(sources.data), [sources.data]);
  const needsReview = useMemo(
    () => missingSessionLinks(planner.data, sources.data),
    [planner.data?.assignments, sources.data],
  );
  const refresh = useConnectionAction();
  const report = useMemo(() => linkedUsage(detail, today), [detail, today]);
  const grouped = useMemo(() => linkedGroup(detail), [detail]);
  const source = /^(?:(7|30):)?(agent|provider|model|project|label|activity|job|repository):(.+)$/.exec(
    detail,
  );
  const [period, choose] = useState<UsagePeriod>(
    report ? "custom" : grouped?.period ?? (source?.[1] === "7" ? "7" : source?.[1] === "30" ? "30" : detail ? "all" : "30"),
  );
  const [from, start] = useState(report?.first ?? shift(today, -6)),
    [to, end] = useState(report?.last ?? today);
  const [metric, pick] = useState<Metric>(report?.metric ?? "total");
  const [cell, focusHour] = useState<number>();
  // The 168-cell grid is below a closed disclosure. Keep its selection
  // after first use without building it for a user who never opens it.
  const [openedAnalysis, markAnalysis] = useState(false);
  const [quiet, setQuiet] = useState(false);
  const [bucket, focusDate] = useState<Bucket>();
  const records = useRef<HTMLDivElement>(null);
  const quota = useRef<HTMLDivElement>(null);
  const [quotaFocus, focusQuota] = useState<QuotaFocus>();
  const chart = useRef<HTMLSelectElement>(null);
  function showMetric(metric: Metric) {
    pick(metric);
    requestAnimationFrame(() => {
      chart.current?.focus({ preventScroll: true });
      chart.current?.scrollIntoView({ block: "center" });
    });
  }
  function showQuota(focus: QuotaFocus) {
    focusQuota(focus);
    requestAnimationFrame(() => {
      quota.current?.focus({ preventScroll: true });
      quota.current?.scrollIntoView({ block: "start" });
    });
  }
  // Resolve old relative links only on arrival. Subsequent interactions
  // always pass exact keys, including direct job:<id> and project:<name>.
  const [selection, setFilters] = useState<Partial<Record<Dimension, string>> | undefined>(() => {
    if (report) return report.filters;
    if (grouped) return grouped.filters;
    if (detail.startsWith("connection:")) return { label: detail };
    if (source) return source[1] ? undefined : { [source[2]]: source[3] };
    return detail ? { project: detail } : {};
  });
  const oldField = source?.[2] as Dimension | undefined;
  const oldCaption = source?.[3];
  const filters = useMemo<Partial<Record<Dimension, string>>>(() => {
    if (!selection && oldField && oldCaption)
      return {
        [oldField]: oldField === "label"
          ? legacyOrigin(names, oldCaption)
          : legacyGroup(data, oldField, oldCaption),
      };
    const key = selection?.label;
    if (!key || key.startsWith("connection:")) return selection ?? {};
    return { ...selection, label: legacyOrigin(names, key) };
  }, [selection, oldField, oldCaption, names, data]);
  const chips = useMemo(
    () =>
      Object.entries(filters).map(([field, key]) => {
        const d = field as Dimension;
        const label =
          d === "label"
            ? originCaption(names, key)
            : d === "job" || d === "repository" || d === "session"
              ? usageCaptions(data, d).get(key) ?? groupCaption(d, key)
              : groupCaption(d, key);
        return { d, label };
      }),
    [filters, names, data],
  );
  const [term, search] = useState("");
  const [limit, more] = useState(15);
  const anchor = usePressedRow();
  const [mode, setMode] = useState<"records" | "sessions">("records");
  const [draft, setDraft] = useState<
    "new" | "import" | "rates" | "rules" | "links" | "allowance" | "costs" | "statement" | Reading
  >();
  const range = useMemo(
    () => usageWindow(period, today, prefs.firstDay, { first: from, last: to }),
    [period, today, prefs.firstDay, from, to],
  );
  const through = calendarClock.minute(now);
  const cutoff = range.align ? Number(through.slice(0, 2)) * 60 + Number(through.slice(3)) : undefined;
  const query = term.trim().toLowerCase();
  const searching = !!query;
  // Drop the index on clear, navigation or any source/assignment change.
  const labelAt = useMemo(() => (searching ? indexSearchLabels(data, searchLabel) : null), [data, searching]);
  const scoped = useMemo(() => {
    const pairs = Object.entries(filters) as [Dimension, string][];
    if (!pairs.length && !labelAt && !quiet) return data;
    const matches = data.filter(
      (r, index) =>
        (!quiet || !prefs.usageQuiet || quietReading(r, prefs.usageQuiet)) &&
        (!pairs.length || pairs.every(([d, k]) => dimension(r, d) === k)) &&
        (!labelAt || labelAt(index).includes(query)),
    );
    // Broad prefixes often include every record. Keep the existing totals
    // and chart calculations in that case, without deferring any results.
    return matches.length === data.length ? data : matches;
  }, [query, labelAt, filters, quiet, prefs.usageQuiet, data]);
  const base = useMemo(() => (range.valid ? scoped.filter((r) => inPeriod(r, range)) : []), [range, scoped]);
  const rows = useMemo(
    () =>
      cell === undefined && !bucket
        ? base
        : base.filter(
            (r) => (cell === undefined || hourCell(r) === cell) && (!bucket || r.day.startsWith(bucket.key)),
          ),
    [base, cell, bucket],
  );
  function selectedMeasurement(r: Reading) {
    const value = metricValue(r, metric);
    return (
      metrics[metric] + " · " + (value === null ? "—" : currencyMetric(metric) ? money(value) : fmt(value))
    );
  }
  const previous = useMemo(
    () =>
      range.previous && !bucket
        ? scoped.filter(
            (r) => inPeriod(r, range.previous!, cutoff) && (cell === undefined || hourCell(r) === cell),
          )
        : [],
    [range, scoped, cutoff, cell, bucket],
  );
  const clear = () => {
    setFilters({});
    focusHour(undefined);
    focusDate(undefined);
    setQuiet(false);
    search("");
    more(15);
  };
  const sum = useMemo(() => summarize(rows), [rows]);
  function drill(day: Bucket) {
    focusDate(day);
    setMode("records");
    more(15);
    requestAnimationFrame(() => {
      records.current?.focus({ preventScroll: true });
      records.current?.scrollIntoView({ block: "start" });
    });
  }
  const connected = active(sources.data).filter((s) =>
    [
      "openclaw",
      "hermes",
      "codex",
      "claude",
      "openrouter",
      "openrouterFile",
      "agentFeed",
      "openai",
      "anthropic",
      "gemini",
      "cursor",
      "copilot",
    ].includes(s.config.source),
  );
  const keyTotalsOnly = !data.length && connected.some(
    (s) => s.config.source === "openrouter" && !s.error && s.auth !== "needed" && s.data?.items.length,
  );
  const sourcePanel = useRef<HTMLDetailsElement>(null);
  const pending = connected.filter((s) => !s.checked && !s.error && s.auth !== "needed");
  const automatic = pending.filter((s) => prefs.refresh !== "manual" && s.config.minutes > 0);
  const attention = connected.some(
    (s) =>
      s.auth === "needed" ||
      s.error ||
      (!s.updated && !automatic.includes(s)) ||
      s.data?.countersPartial ||
      s.data?.coverage?.partial ||
      s.data?.coverage?.conflicts ||
      s.data?.coverage?.skipped,
  );
  useEffect(() => {
    // Surface new warnings but do not collapse the panel on recovery.
    // The reader can inspect the new counters and retry without reopening it.
    if (attention && sourcePanel.current) sourcePanel.current.open = true;
  }, [attention]);
  const close = () => setDraft(undefined);
  const cost = sum.expenseCount ? money(sum.expenses) : "—";
  return (
    <>
      <Title
        icon={Activity}
        title="AI Usage"
        tools={
          <>
            {(["codex", "claude"] as const).map(
              (provider) =>
                workspace.quotaSources[provider] && (
                  <QuotaPeek
                    key={provider}
                    provider={provider}
                    companyId={workspace.id}
                    now={now}
                    jump={showQuota}
                  />
                ),
            )}
            {!!rows.length && <button className="st-btn" onClick={()=>setDraft("statement")} aria-haspopup="dialog">
              <ReceiptText size={15}/> Explain totals
            </button>}
            <UsageTools>
              <button className="st-btn" onClick={() => go("integrations")}>
                <PlugZap size={15} />
                Connect
              </button>
              <button className="st-btn" disabled={!planner.data} onClick={() => setDraft("allowance")}>
                <Gauge size={15} />
                Manual allowance
              </button>
              <button className="st-btn" disabled={!planner.data} onClick={() => setDraft("rules")}>
                <Settings2 size={15} />
                Project rules
              </button>
              <button className="st-btn" disabled={!planner.data} onClick={() => setDraft("rates")}>
                <Coins size={15} />
                Model prices
              </button>
              <button className="st-btn" onClick={() => setDraft("import")}>
                <Upload size={15} />
                Import
              </button>
              <button className="st-btn" onClick={() => setDraft("costs")}>
                <ReceiptText size={15} />
                Cost reports
              </button>
              <button
                className="st-btn"
                disabled={!rows.length}
                onClick={() => download("atlas-usage-" + today + ".csv", csv(rows), "text/csv")}
              >
                <ArrowDownToLine size={15} />
                Export CSV
              </button>
            </UsageTools>
            <button className="st-btn primary" disabled={!planner.data} onClick={() => setDraft("new")}>
              <Plus size={16} />
              Log usage
            </button>
          </>
        }
      >
        {period === "all" && filters.project
          ? (identified(filters.project) ? "Project lifetime · available records for " : "All time · ") +
            groupCaption("project", filters.project)
          : "Track tokens, charges and API equivalents."}
      </Title>
      <AssistantUsage key={workspace.id} workspace={workspace.id} />
      <Load query={planner} />
      <Load query={sources} />
      {needsReview > 0 && (
        <div className="st-tools">
          <button className="st-link" onClick={() => setDraft("links")}>
            Review {needsReview} inactive session {needsReview === 1 ? "link" : "links"}
          </button>
        </div>
      )}
      {!!connected.length && (
        <details ref={sourcePanel} className="st-fold usage-sources">
          <summary>
            {counted(connected.length, "usage source")}
            {pending.length > 0 && <small role="status"> · {pending.length} awaiting refresh</small>}
            {connected.some((s) => s.data?.warnings.length) && <small> · Source notes</small>}
            <ChevronDown size={16} />
          </summary>
          <div className="st-tools">
            {connected.map((s) => (
              <div key={s.config.id} className="st-source-line">
                <div className="st-between">
                  <strong>{originCaption(names, usageOrigin(s.config.id))}</strong>
                  {s.auth === "needed" ? (
                    <button
                      type="button"
                      className="st-link"
                      onClick={() => go("integrations", "connect:" + s.config.source)}
                    >
                      Reconnect
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="st-link"
                      disabled={refresh.busy}
                      aria-label={"Refresh " + s.config.label}
                      onClick={() =>
                        void refresh.send({
                          action: "refresh",
                          force: true,
                          id: s.config.id,
                          expectedRevision: s.configRevision,
                        })
                      }
                    >
                      Refresh
                    </button>
                  )}
                </div>
                <SourceNote source={s} />
                {s.data?.countersPartial && (
                  <small>Only part of this source’s history has usable counts.</small>
                )}
                {s.data?.coverage && (
                  <small>
                    {s.data.coverage.reused} of {counted(s.data.coverage.files, "file")} reused ·{" "}
                    {s.data.coverage.duplicates} duplicates · {s.data.coverage.skipped} skipped
                  </small>
                )}
              </div>
            ))}
          </div>
          <ErrorLine error={refresh.error} />
        </details>
      )}
      <div className="st-between usage-controls">
        <UsageRanges
          value={period}
          choose={(value) => {
            choose(value);
            focusDate(undefined);
            more(15);
          }}
        />
        <UsageFilters
          names={names}
          rows={data}
          filters={filters}
          quiet={quiet}
          apply={(values, q) => {
            setFilters(values);
            setQuiet(q);
            more(15);
          }}
        />
        <div className="st-search">
          <Search size={16} />
          <input
            className="grow"
            type="search"
            aria-label="Find usage"
            placeholder="Search usage…"
            autoComplete="off"
            spellCheck={false}
            value={term}
            onChange={(e) => search(e.target.value)}
          />
        </div>
      </div>
      {period === "custom" && (
        <div className="st-fields">
          <label>
            From
            <input
              type="date"
              value={from}
              max={to}
              onChange={(e) => {
                start(e.target.value);
                focusDate(undefined);
              }}
            />
          </label>
          <label>
            Through
            <input
              type="date"
              value={to}
              min={from}
              max={today}
              onChange={(e) => {
                end(e.target.value);
                focusDate(undefined);
              }}
            />
          </label>
        </div>
      )}
      {!range.valid && (
        <p role="alert" className="st-alert">
          Choose a valid date range ending today or earlier.
        </p>
      )}
      {(!!Object.keys(filters).length || cell !== undefined || quiet || bucket || term) && (
        <div className="st-tools">
          {bucket && (
            <button className="st-btn" onClick={() => focusDate(undefined)}>
              {bucket.key.length === 10 ? dayLabel(bucket.key, true) : bucket.key} ×
            </button>
          )}
          {quiet && prefs.usageQuiet && (
            <button className="st-btn" onClick={() => setQuiet(false)}>
              Quiet hours · {prefs.usageQuiet.from} – {prefs.usageQuiet.to} ×
            </button>
          )}
          {cell !== undefined && (
            <button className="st-btn" onClick={() => focusHour(undefined)}>
              {hourLabel(cell)} ×
            </button>
          )}
          {chips.map(({ d, label }) => (
            <button
              key={d}
              className="st-btn"
              onClick={() => {
                const next = { ...filters };
                delete next[d];
                setFilters(next);
              }}
            >
              {dimensions[d]} · {label} ×
            </button>
          ))}
          <button className="st-link" onClick={clear}>
            Clear filters
          </button>
        </div>
      )}
      {!!rows.length ? (
        <>
          <div className="st-metrics overview-band">
            <Stat
              icon={Cpu}
              name="Recorded tokens"
              value={sum.tokenCount ? (sum.partialCount ? "≥ " : "") + compact(sum.tokens) : "—"}
              detail={
                sum.partialCount
                  ? counted(sum.partialCount, "partial record")
                  : sum.tokenCount === rows.length
                    ? fmt(sum.tokens) + " total"
                    : fmt(sum.tokenCount) + " with counters"
              }
            />
            <Stat
              icon={Database}
              name="Sessions"
              value={sum.sessions ? fmt(sum.sessions) : "—"}
              detail={counted(rows.length, "record")}
            />
            <Stat
              icon={Coins}
              name="Recorded spend"
              value={cost}
              detail={
                sum.expenseCount
                  ? sum.billedCount && sum.subscriptionCount
                    ? "Charges + subscriptions"
                    : sum.billedCount
                      ? "Reported charges"
                      : "Subscription fees"
                  : "No charges reported"
              }
            />
            <Stat
              icon={Bot}
              name="Tool calls"
              value={sum.counts.has("tools") ? fmt(sum.counts.get("tools")!.total) : "—"}
              detail={counted(sum.counts.get("tools")?.n ?? 0, "record") + " reported"}
            />
          </div>
          <div className="st-split asym usage-charts">
            <Panel
              title="Consumption"
              icon={Activity}
              tools={
                <select
                  className="st-auto"
                  ref={chart}
                  aria-label="Usage metric"
                  value={metric === "expenses" ? "cost" : metric}
                  onChange={(e) => pick(e.target.value === "cost" ? "expenses" : (e.target.value as Metric))}
                >
                  {Object.entries(metrics).map(([v, label]) => (
                    <option key={v} value={v === "expenses" ? "cost" : v}>
                      {label}
                    </option>
                  ))}
                </select>
              }
            >
              <UsageChart
                rows={rows}
                previous={previous}
                cell={cell}
                limited={limited}
                metric={metric}
                drill={drill}
                range={bucket ? { ...range, previous: undefined } : range}
                through={through}
              />
              {rows.some((r) => r.source === "codex" || r.source === "hermes") && (
                <small>Codex and Hermes session totals use their last recorded activity.</small>
              )}
            </Panel>
            <Distribution
              names={names}
              all={data}
              rows={rows}
              metric={metric}
              drill={(d, k) => setFilters({ ...filters, [d]: k })}
            />
          </div>
          <Budget rows={data} limited={limited} />
          <UsageValues
            sum={sum}
            showMetric={showMetric}
            price={() => setDraft("rates")}
            active={filters.activity === "Automation"}
            automations={() => {
              const next = { ...filters };
              if (next.activity === "Automation") delete next.activity;
              else next.activity = "Automation";
              setFilters(next);
              showMetric("total");
            }}
          />
          <details
            className="st-fold usage-analysis"
            onToggle={(e) => {
              if (e.currentTarget.open) markAnalysis(true);
            }}
          >
            <summary>
              Hourly activity, counters &amp; cost breakdown <ChevronDown size={16} />
            </summary>
            <div className="st-stack">
              {openedAnalysis && <UsageHeat rows={base} metric={metric} drill={focusHour} />}
              <div className="st-split">
                <Panel title="Counters" icon={Cpu}>
                  <div>
                    {(Object.keys(fields) as Field[]).map((field) => {
                      const v = sum.counts.get(field);
                      return (
                        <div key={field} className="st-row">
                          <span>
                            {fields[field]}
                            {v && v.n < rows.length && <small> · {v.n} reported</small>}
                          </span>
                          <strong>{v ? fmt(v.total) : "—"}</strong>
                        </div>
                      );
                    })}
                  </div>
                  <small>Reasoning is shown separately and never added twice.</small>
                </Panel>
                <Panel title="Cost basis" icon={Coins}>
                  <div>
                    {(["billed", "estimate", "subscription"] as const).map((kind) => (
                      <div key={kind} className="st-row">
                        <span>{costLabels[kind]}</span>
                        <strong>{sum[`${kind}Count`] ? money(sum[kind]) : "—"}</strong>
                      </div>
                    ))}
                  </div>
                  <small>
                    {rows.some((r) => r.rateId)
                      ? counted(rows.filter((r) => r.rateId).length, "record") +
                        " estimated from your model prices. "
                      : ""}
                    Unpriced activity stays unknown.{" "}
                    {prefs.displayRate
                      ? "Approximate " +
                        prefs.displayRate.currency +
                        " at " +
                        prefs.displayRate.perUsd +
                        " per USD. Entries and exports use USD."
                      : "Costs are in USD."}
                  </small>
                </Panel>
              </div>
            </div>
          </details>
          <div className="usage-record-controls" ref={records} tabIndex={-1}>
            <Segments
              label="Usage detail"
              values={{ records: "Records", sessions: "Sessions" }}
              value={mode}
              select={setMode}
            />
            {bucket && (
              <button type="button" className="st-link" onClick={() => focusDate(undefined)}>
                {bucket.key.length === 10 ? dayLabel(bucket.key, true) : bucket.key} · Clear date
              </button>
            )}
            {!!sum.copies && <small>{counted(sum.copies, "duplicate")} removed</small>}
          </div>
          {mode === "sessions" ? (
            <UsageSessions
              rows={rows}
              choose={(key) => {
                setFilters({ ...filters, session: key });
                setMode("records");
                more(15);
              }}
            />
          ) : (
            <Panel title="Records">
              <div>
                {rows.slice(0, limit).map((r) => (
                  <button
                    key={r.id}
                    onPointerDown={anchor}
                    className="st-row st-ledger"
                    onClick={() => setDraft(r)}
                  >
                    <div className="grow">
                      <strong>{r.model || r.provider}</strong>
                      <div>
                        <small>
                          {[
                            r.label,
                            r.agent,
                            r.job,
                            groupCaption("project", dimension(r, "project")),
                            r.rule ? "Rule" : r.assigned ? "Assigned" : "",
                            dateStamp(r.at),
                          ]
                            .filter(Boolean)
                            .join(" · ")}
                        </small>
                      </div>
                      {metric !== "total" && <small>{selectedMeasurement(r)}</small>}
                    </div>
                    <span>
                      {r.tokenState === "missing"
                        ? "No token count"
                        : (r.tokenState === "partial" ? "≥ " : "") +
                          compact(r.total) +
                          (r.total === 1 ? " token" : " tokens")}
                    </span>
                    <strong>
                      {r.cost === null ? "—" : money(r.cost)}
                      {r.kind === "estimate" && <small> · Est.</small>}
                      {r.kind === "subscription" && <small> · Fee</small>}
                    </strong>
                    <ChevronRight size={15} />
                  </button>
                ))}
              </div>
              {rows.length > limit && (
                <button className="st-link" onClick={() => more(limit + 30)}>
                  Show more · {rows.length - limit} remaining
                </button>
              )}
            </Panel>
          )}
        </>
      ) : (
        planner.data &&
        sources.data && (
          <div className="st-split">
            <Panel>
              {!data.length && pending.length > 0 ? (
                <Empty
                  icon={Cpu}
                  title="Waiting for usage readings"
                  action={
                    <button
                      className="st-btn"
                      onClick={() => {
                        const box = sourcePanel.current;
                        if (box) {
                          box.open = true;
                          box.querySelector("summary")?.focus();
                        }
                      }}
                    >
                      Review sources
                    </button>
                  }
                >
                  {automatic.length
                    ? "Atlas checks enabled sources while this page is visible."
                    : "Refresh the sources you want to check."}
                </Empty>
              ) : (
                <Empty
                  icon={Cpu}
                  title={
                    data.length
                      ? "No matching usage"
                      : keyTotalsOnly
                        ? "OpenRouter key totals"
                        : "Start tracking AI usage"
                  }
                  action={
                    data.length ? (
                      <button
                        className="st-btn"
                        onClick={() => {
                          choose("all");
                          search("");
                          clear();
                        }}
                      >
                        View all entries
                      </button>
                    ) : keyTotalsOnly ? (
                      <button className="st-btn" onClick={() => go("integrations", "connect:openrouterFile")}>
                        OpenRouter usage file
                      </button>
                    ) : (
                      <button className="st-btn" onClick={() => go("integrations")}>
                        Connect a source
                      </button>
                    )
                  }
                >
                  {data.length
                    ? "Try a wider date range or clear your filters."
                    : keyTotalsOnly
                      ? "Your key totals appear below. To track tokens by model or project, add saved generation records."
                      : "Read session counters locally or add your own entries."}
                </Empty>
              )}
            </Panel>
            <Budget rows={data} limited={limited} />
          </div>
        )
      )}
      {active(sources.data)
        .filter((s) => s.config.source === "copilot")
        .map((s) => (
          <CopilotReport key={s.config.id} source={s} />
        ))}
      <Intervals
        rows={data}
        assignments={planner.data?.assignments ?? []}
        range={range.valid && range.first ? range : undefined}
        quiet={prefs.usageQuiet}
        sources={active(sources.data).filter(
          (s) => s.config.source === "hermes" || s.config.source === "codex",
        )}
      />
      {active(sources.data)
        .filter((s) => s.config.source === "paperclip" && s.config.paperclipCost)
        .map((s) => (
          <CompanyLedger key={s.config.id} source={s} />
        ))}
      <div
        className="st-split usage-quota-detail"
        tabIndex={-1}
        ref={quota}
        role="region"
        aria-label="Quota and account reports"
      >
        <AiQuota companyId={workspace.id} now={now} sources={workspace.quotaSources} focus={quotaFocus} />
        <div className="st-stack">
          {workspace.quotaSources.claude && <ClaudeContext />}
          {connected
            .filter((s) => s.config.source === "openrouter" && s.data)
            .map((s) => (
              <Panel key={s.config.id} title={s.config.label}>
                <div>
                  {s.data!.items.map((t) => (
                    <div key={t.key} className="st-row">
                      <span>{t.title}</span>
                      <strong>{t.detail}</strong>
                    </div>
                  ))}
                </div>
                <small>
                  Key totals stay separate from session costs, monthly budgets and subscription allowances.
                </small>
              </Panel>
            ))}
          <Fold title="How to read this page">
            <p>
              Recorded spend includes charges and subscription fees. Estimates are separate. API equivalent
              values the same activity at saved token prices and never adds another charge. A dash means no
              amount was reported.
            </p>
            <p>
              Click a breakdown row to filter by that group. Switch dimensions to see which agent, model or
              project accounts for the most usage. Select a record for details and assignments.
            </p>
            <Fold title="Sources and coverage">
              <p>
                Codex supplies thread totals. Hermes provides available session counters. OpenClaw reports a
                token total on some automation runs. No costs are inferred from those totals. Claude Code
                usage is per recorded response. The same Codex thread in two locations counts once. API files
                use recorded response IDs. OpenAI and Gemini prompt counts can include cached tokens.
                Anthropic cache counts are additional. Details can overlap, so use the total for comparisons.
                Other sources and manual records may overlap. Quota is a separate allowance.
              </p>
            </Fold>
          </Fold>
        </div>
      </div>
      {draft === "statement" ? (
        <UsageStatement rows={rows} previous={previous} names={names} sum={sum} initial={metric}
          limited={limited} unavailable={sources.isError||planner.isError}
          range={bucket ? {first:bucket.first,last:bucket.last,valid:true}:range}
          cell={cell} through={through}
          project={filters.project} hasFilters={!!(chips.length||query||quiet||cell!==undefined||bucket)}
          plan={planner.data} close={close} prices={()=>setDraft("rates")}
          drill={(d,key,measurement)=>{
            close(); setFilters({...filters,[d]:key});pick(measurement);
            setMode("records");more(15);
            requestAnimationFrame(()=>{records.current?.focus({preventScroll:true});records.current?.scrollIntoView({block:"start"});});
          }}/>
      ) : draft === "allowance" ? (
        <ManualLimit
          draft={{}}
          close={close}
          saved={(id) => {
            close();
            showQuota({ provider: "manual:" + id });
          }}
        />
      ) : draft === "links" ? (
        <Modal title="Saved session links" close={close}>
          <SessionLinks rows={data} connections={sources.data} standalone />
        </Modal>
      ) : draft === "rules" ? (
        <ProjectRules close={close} rows={data} connections={sources.data} />
      ) : draft === "rates" ? (
        <ModelRates close={close} rows={data} />
      ) : draft === "new" ? (
        <UsageEdit close={close} />
      ) : draft === "import" ? (
        <UsageImport close={close} />
      ) : draft === "costs" ? (
        <CostReports key={workspace.id} close={close} />
      ) : draft ? (
        draft.source === "local" ? (
          <UsageEdit close={close} row={planner.data?.usage.find((v) => v.data.id === draft.id)?.data} />
        ) : (
          <UsageDetail
            row={draft}
            close={close}
            counters={
              draft.source === "codex" && mode === "records" && planner.data && !sources.isError &&
              !planner.isError && rows.slice(0, limit).includes(draft) ? sources.data : undefined
            }
          />
        )
      ) : null}
    </>
  );
}
