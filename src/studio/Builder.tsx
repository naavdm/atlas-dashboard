import { dailyTime } from "@shared/time-ledger";
import { calendarClock } from "../lib/zoned";
import { metricValue } from "@shared/analytics";
import { counted } from "@shared/wording";
import { metricDays, metricSource } from "@shared/metric";
import { MetricChoice } from "./MetricChoice";
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { PanelsTopLeft, Plus, Pencil, Upload, Download } from "lucide-react";
import {
  aggregate,
  charts,
  combine,
  checklistFilters,
  isAction,
  readDesign,
  shareDesign,
  designerSchema,
  needsTarget,
  readSeries,
  signals,
  slots,
  summaries,
  units,
  type Design,
  type Series,
  type Slot,
} from "@shared/designer";
import { cards } from "@shared/cards";
import { useChoices } from "../components/home/widget-options";
import { useDraftProject, usePlannerDraft } from "./DraftGuard";
import { Checklist, Countdown, CountdownFields } from "./ActionWidget";
import { Card, Jump, Row } from "./Card";
import { usePlanner, useStudio, useTodoData, dateStamp, fmt, dayLabel, shift, go } from "./state";
import { useUsage, download, useMoney, compact } from "./analytics";
import { dateKey } from "./metrics";
import { Trend } from "./Charts";
import {
  SaveForm,
  Title,
  Panel,
  Load,
  ColorPicker,
  Modal,
  ProjectField,
  FormActions,
  Fold,
  Segments,
  palette,
} from "./ui";

// Coverage belongs to a calculated point, never to the saved widget design.
type MeasuredSeries = Array<Series[number] & { partial?: boolean }>;
function useSeries(w: Design) {
  const { today } = useStudio();
  const ai = [
    "tokens",
    "cost",
    "billed",
    "subscription",
    "estimate",
    "equivalent",
    "automated",
    "reasoning",
    "cacheRead",
    "cacheWrite",
    "calls",
    "tools",
  ].includes(w.source);
  const { data, planner, sources } = useUsage(ai),
    todos = useTodoData();
  const first = shift(today, 1 - Number(w.days));
  const source =
    w.source === "metric"
      ? sources.data?.sources.find((s) => s.config.id === w.metricId && metricSource(s.config.source))
      : undefined;
  const samples = useMemo(() => {
    if (!source) return [];
    const prior = source.samples ?? [];
    return source.data?.metric === undefined || !source.updated || source.updated === prior.at(-1)?.at
      ? prior
      : [...prior, { at: source.updated, value: source.data.metric }];
  }, [source]);
  const rows = useMemo<MeasuredSeries>(() => {
    if (w.source === "metric") return metricDays(samples, first, today, dateKey);
    const sums = new Map<string, number>();
    const partial = new Set<string>();
    function add(day: string, value: number, project?: string, lowerBound = false) {
      if ((project !== undefined && w.project && w.project !== project) || day < first || day > today) return;
      sums.set(day, (sums.get(day) ?? 0) + value);
      if (lowerBound) partial.add(day);
    }
    const p = planner.data;
    switch (w.source) {
      case "manual":
        for (const r of w.values) add(r.day, r.value);
        break;
      case "tasks":
        for (const t of todos.data?.items ?? []) if (t.completedAt) add(dateKey(t.completedAt), 1, t.project);
        break;
      case "time":
      case "focus":
        for (const r of dailyTime(p?.time ?? [], calendarClock))
          if (w.source === "time" || r.kind === "focus") add(dateKey(r.at), r.creditedMs / 60000, r.project);
        break;
      case "routines":
        for (const c of p?.checks ?? []) if (c.result === "done") add(c.day, 1);
        break;
      case "tokens":
      case "cost":
      case "billed":
      case "subscription":
      case "estimate":
      case "equivalent":
      case "automated":
      case "reasoning":
      case "cacheRead":
      case "cacheWrite":
      case "calls":
      case "tools":
        for (const r of data) {
          if (w.source === "automated" && !r.jobId && r.activity !== "automation") continue;
          const n = metricValue(
            r,
            w.source === "tokens" || w.source === "automated"
              ? "total"
              : w.source === "cost"
                ? "expenses"
                : w.source,
          );
          if (n !== null)
            add(r.day, n, r.project,
              (w.source === "tokens" || w.source === "automated") && r.tokenState === "partial");
        }
        break;
    }
    return [...sums].sort(([a], [b]) => a.localeCompare(b))
      .map(([day, value]) => ({ day, value, partial: partial.has(day) }));
  }, [w, first, today, data, planner.data, todos.data, samples]);
  return {
    rows,
    first,
    queries: [
      planner,
      ...(w.source === "tasks" ? [todos] : []),
      ...(ai || w.source === "metric" ? [sources] : []),
    ],
    source,
    last: samples.at(-1)?.at,
    delayed: ai && sources.data?.sources.some((s) => s.config.enabled && s.error && s.data?.usage.length),
  };
}

function Heat({
  rows,
  days,
  first,
  title,
  format,
}: {
  rows: MeasuredSeries;
  days: number;
  first: string;
  title: string;
  format: (v: number) => string;
}) {
  const [picked, set] = useState<number>();
  const ix = Math.min(picked ?? days - 1, days - 1);
  const values = new Map(rows.map((r) => [r.day, r]));
  const peak = Math.max(1, ...rows.map((r) => r.value));
  const shown = shift(first, ix);
  function amount(day: string) {
    const row = values.get(day);
    return row ? (row.partial ? "At least " : "") + format(row.value) : "No record";
  }
  return (
    <div>
      <div
        role="slider"
        aria-label={title + " by day"}
        aria-valuemin={1}
        aria-valuemax={days}
        aria-valuenow={ix + 1}
        tabIndex={0}
        aria-valuetext={dayLabel(shown, true) + " · " + amount(shown)}
        className="st-design-heat"
        onKeyDown={(e) => {
          const next = (
            {
              ArrowLeft: ix - 1,
              ArrowRight: ix + 1,
              ArrowUp: ix - 7,
              ArrowDown: ix + 7,
              Home: 0,
              End: days - 1,
            } as Record<string, number>
          )[e.key];
          if (typeof next === "number") {
            e.preventDefault();
            set(Math.max(0, Math.min(next, days - 1)));
          }
        }}
      >
        {Array.from({ length: days }, (_, i) => {
          const date = shift(first, i);
          const value = values.get(date)?.value;
          return (
            <i
              key={i}
              style={{ opacity: value === undefined ? 0.07 : 0.23 + (0.77 * value) / peak }}
              data-selected={i === ix}
              title={date + " · " + amount(date)}
              onClick={() => set(i)}
              onPointerEnter={() => set(i)}
            />
          );
        })}
      </div>
      <small>
        {dayLabel(shown, true)} · {amount(shown)}
      </small>
    </div>
  );
}
function Visualization(props: { w: Design; simple?: boolean; preview?: boolean }) {
  if (props.w.awaitingProject) {
    return <small>This widget is paused. Edit it to choose another project.</small>;
  }
  if (props.w.source === "checklist") return <Checklist {...props} />;
  if (props.w.source === "countdown") return <Countdown {...props} />;
  return <SeriesWidget {...props} />;
}
function SeriesWidget({ w, simple = false }: { w: Design; simple?: boolean }) {
  const money = useMoney();
  const { rows, first, queries, delayed, source, last } = useSeries(w);
  const n = aggregate(rows, w.summary);
  const partial = w.summary === "latest" ? rows.at(-1)?.partial : rows.some((r) => r.partial);
  const prefix = partial ? "At least " : "";
  const display = (n: number, short = false) =>
    n > 0 && n < 0.01
      ? n.toLocaleString(undefined, {
          maximumSignificantDigits: 4,
          notation: n < 1e-6 ? "scientific" : "standard",
        })
      : short
        ? compact(n)
        : fmt(n);
  const currency = units[w.source] === "USD";
  const format = (v: number) => (currency ? money(v) : display(v) + (w.unit ? " " + w.unit : ""));
  const ratio = n !== null && w.target ? (n * 100) / w.target : null;
  const percent = ratio === null ? 0 : Math.min(100, ratio);
  const caption = n === null ? "" : currency ? money(n) : display(n, true);
  const error = queries.find((q) => q.isError);
  if (error)
    return (
      <button className="st-link" type="button" onClick={() => void error.refetch()}>
        Data unavailable · Retry
      </button>
    );
  if (queries.some((q) => q.isPending)) return <small>Loading data…</small>;
  if (w.source === "metric" && !source)
    return (
      <small>
        {w.metricId
          ? "Metric disconnected. Edit the widget to select another source."
          : "Choose a connected metric."}
      </small>
    );
  if (source && !source.config.enabled) return <small>Metric paused. Resume it in Integrations.</small>;
  if (source && n === null && source.error) return <small className="ac-warning">{source.error}</small>;
  if (source && !last) return <small>Refresh this metric in Integrations to get the first reading.</small>;
  if (needsTarget(w.chart) && !w.target) return <small>Set a positive target for this view.</small>;
  if (n === null)
    return (
      <small>
        No recorded values in the last {w.days} {w.days === "1" ? "day" : "days"}.
      </small>
    );
  return (
    <div className="st-design" style={{ "--design-color": palette[w.color] } as CSSProperties}>
      {source && last && (
        <small className={source.error ? "ac-warning" : undefined}>
          {source.error ? "Refresh delayed · " : !source.updated ? "Saved · " : "Checked · "}
          {dateStamp(last)}
        </small>
      )}
      {w.chart === "ring" && ratio !== null ? (
        <div className="st-design-ring">
          <svg viewBox="0 0 120 120" aria-label={prefix + fmt(ratio) + "%"} role="img">
            <circle cx="60" cy="60" r="52" stroke="#173c4c" strokeWidth="6" fill="none" />
            <circle
              cx="60"
              cy="60"
              r="52"
              stroke="currentColor"
              strokeLinecap="round"
              strokeWidth="6"
              fill="none"
              pathLength="100"
              strokeDasharray={percent + " 100"}
              transform="rotate(-90 60 60)"
            />
          </svg>
          <b>
            {partial && ratio < 1
              ? "Partial"
              : (partial ? "≥" : "") + (ratio > 999 ? "999+" : ratio > 0 && ratio < 1 ? "<1%" : fmt(Math.floor(ratio)) + "%")}
          </b>
        </div>
      ) : null}
      <div className="st-design-total" title={prefix + format(n)}>
        <b>{partial ? "≥ " : ""}{caption}</b> {!currency && w.unit}
        {needsTarget(w.chart) && w.target && <small> / {format(w.target)}</small>}
      </div>
      {w.chart === "meter" && (
        <progress className="st-meter" value={percent} max={100} aria-label={w.title + " progress"}
          aria-valuetext={partial ? "At least " + fmt(percent) + "%" : undefined} />
      )}
      {w.chart === "signal" && ratio !== null && (
        <strong className={ratio >= 100 ? "st-good" : "st-warn"}>
          {ratio >= 100 ? "Target reached" : partial ? "Partial count" : "Below target"}
        </strong>
      )}
      {(w.chart === "bar" || w.chart === "line") && (
        <Trend
          title={w.title + " by date"}
          height={96}
          data={rows.map((r) => ({ ...r, label: dayLabel(r.day), name: dayLabel(r.day, true) }))}
          format={format}
          mode={w.chart}
        />
      )}
      {w.chart === "table" && (
        <div className="st-history">
          {rows
            .slice()
            .reverse()
            .map((r) => (
              <Row title={dayLabel(r.day, true)} key={r.day}>
                {r.partial ? "≥ " : ""}{format(r.value)}
              </Row>
            ))}
        </div>
      )}
      {w.chart === "heat" && (
        <Heat rows={rows} days={+w.days} first={first} title={w.title} format={format} />
      )}
      {!simple && (
        <small>
          {summaries[w.summary]} · {rows.length} of {w.days} days recorded{w.project ? " · " + w.project : ""}
          {currency ? " · " + signals[w.source] : ""}
        </small>
      )}
      {simple && currency && <small>{signals[w.source]}</small>}
      {delayed && <small className="ac-warning">Includes last known values</small>}
    </div>
  );
}

function RecordValue({ w, close }: { w: Design; close: () => void }) {
  const { today } = useStudio(),
    a = usePlanner();
  const { revision: rev, conflict } = usePlannerDraft(a.data, "widgets", w, close, () => a.setError(""));
  const [day, pick] = useState(today);
  const [v, set] = useState(String(w.values.find((r) => r.day === today)?.value ?? ""));
  const [error, warn] = useState("");
  const exists = w.values.some((r) => r.day === day);
  async function submit(remove = false) {
    if (conflict) return;
    try {
      const values = remove
        ? w.values.filter((r) => r.day !== day)
        : combine(w.values, [{ day, value: Number(v) }]);
      if (await a.save({ action: "widgets", data: { ...w, values } }, rev)) close();
    } catch {
      warn("Could not save this point. Check the date limit.");
    }
  }
  return (
    <Modal title={w.title} busy={a.busy} close={close}>
      <SaveForm busy={a.busy}
        className="st-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label>
          Date
          <input
            type="date"
            min="2000-01-01"
            max={today}
            value={day}
            required
            onChange={(e) => {
              pick(e.target.value);
              set(String(w.values.find((r) => r.day === e.target.value)?.value ?? ""));
            }}
          />
        </label>
        <label>
          Amount {w.unit && "· " + w.unit}
          <input
            data-focus
            type="number"
            step="any"
            min={0}
            max={1e16}
            required
            value={v}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        {conflict}
        <FormActions
          busy={a.busy}
          disabled={!!conflict}
          error={error || a.error}
          save={exists ? "Replace value" : "Save value"}
          remove={exists && !conflict ? () => void submit(true) : undefined}
          message="Remove this value?"
        />
      </SaveForm>
    </Modal>
  );
}
export function Designed({ slot }: { slot: Slot }) {
  const p = usePlanner();
  const w = p.data.widgets.find((r) => r.data.slot === slot)?.data;
  const choices = useChoices(slot);
  const simple = choices[0] === "simple";
  const [adding, add] = useState<Design>();
  return (
    <Card
      id={slot}
      caption={choices.includes("alias:slot") ? undefined : w?.title}
      page="widgets"
      detail={slot}
      queries={[p.query]}
      tools={
        w?.source === "manual" && (
          <button className="st-link" aria-label={"Log " + w.title} onClick={() => add(w)}>
            <Plus size={17} />
          </button>
        )
      }
    >
      {w ? (
        <Visualization w={w} simple={simple} />
      ) : (
        <Jump page="widgets" detail={slot}>
          Build this widget
        </Jump>
      )}
      {adding && <RecordValue w={adding} close={() => add(undefined)} />}
    </Card>
  );
}

function Edit({
  record,
  draft,
  slot,
  close,
}: {
  record?: Design;
  draft?: Design;
  slot: Slot;
  close: () => void;
}) {
  const { today } = useStudio(),
    q = useTodoData(),
    a = usePlanner();
  const { revision, conflict } = usePlannerDraft(a.data, "widgets", record, close, () => a.setError(""));
  const projectChoice = useDraftProject(record?.project ?? draft?.project ?? "", q.data);
  const [draftWidget, set] = useState<Design>(
    () =>
      record ??
      draft ?? {
        id: crypto.randomUUID(),
        title: "",
        slot,
        source: "tasks",
        chart: "bar",
        summary: "sum",
        days: "7",
        target: null,
        values: [],
        unit: "tasks",
        project: "",
        color: "ocean",
      },
  );
  const [notice, describe] = useState("");
  const [error, warn] = useState("");
  const [pending, review] = useState<Series>();
  const w = { ...draftWidget, project: projectChoice.name };
  const patch = (change: Partial<Design>) => {
    if (change.project !== undefined) projectChoice.select(change.project);
    set((prev) => ({
      ...prev,
      ...change,
      ...(change.project !== undefined ? { awaitingProject: undefined } : {}),
    }));
  };
  const target = needsTarget(w.chart);
  const action = isAction(w.source);
  return (
    <Modal title={(record ? "Edit " : "Design ") + cards[slot].title} close={close} busy={a.busy} wide>
      <SaveForm busy={a.busy}
        className="st-stack"
        onSubmit={async (e) => {
          e.preventDefault();
          if (conflict || projectChoice.blocked || w.awaitingProject) return;
          if (pending) return warn("Merge or cancel the import first.");
          const result = designerSchema.safeParse(w);
          if (!result.success) return warn("Check the title, source, target, dates and values.");
          if (await a.save({ action: "widgets", data: result.data, projectId: projectChoice.id }, revision))
            close();
        }}
      >
        <div className="st-split">
          <div className="st-stack">
            <label>
              Widget title
              <input
                data-focus
                required
                maxLength={36}
                value={w.title}
                onChange={(e) => patch({ title: e.target.value })}
              />
            </label>
            <label>
              Data source
              <select
                value={w.source}
                onChange={(e) => {
                  const source = e.target.value as Design["source"];
                  patch({
                    source,
                    unit: units[source],
                    project: "",
                    filter: source === "checklist" ? "open" : undefined,
                    metricId: undefined,
                    ...(source === "metric" ? { summary: "latest" } : {}),
                    countdown: source === "countdown" ? { kind: "date", date: "" } : undefined,
                    ...(isAction(source) ? { chart: "number", target: null } : {}),
                  });
                  review(undefined);
                  describe("");
                  warn("");
                }}
              >
                {Object.entries(signals).map(([v, t]) => (
                  <option key={v} value={v}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
            {w.source === "checklist" && (
              <label>
                Show tasks
                <select
                  value={w.filter}
                  onChange={(e) => patch({ filter: e.target.value as Design["filter"] })}
                >
                  {Object.entries(checklistFilters).map(([v, n]) => (
                    <option key={v} value={v}>
                      {n}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {w.source === "countdown" ? (
              <CountdownFields w={w} patch={patch} />
            ) : w.source === "metric" ? (
              <MetricChoice w={w} patch={patch} />
            ) : w.source === "manual" ? (
              <>
                <label>
                  Unit
                  <input
                    maxLength={18}
                    placeholder="Optional"
                    value={w.unit}
                    onChange={(e) => patch({ unit: e.target.value })}
                  />
                </label>
                <small>
                  Log a value on Home or in the builder after saving. {counted(w.values.length, "date")}{" "}
                  stored. Switching sources keeps this history.
                </small>
              </>
            ) : (
              w.source !== "routines" && (
                <>
                  <ProjectField
                    data={q.data ?? { items: [], revision: 0 }}
                    value={w.project}
                    change={(project) => patch({ project })}
                    all={w.awaitingProject ? "Choose a project" : "All projects"}
                  />
                  {w.awaitingProject && (
                    <button className="st-link" type="button" onClick={() => patch({ project: "" })}>
                      Include all projects
                    </button>
                  )}
                </>
              )
            )}
            {!action && (
              <>
                <label>
                  Period
                  <select value={w.days} onChange={(e) => patch({ days: e.target.value as Design["days"] })}>
                    {["1", "7", "14", "30", "90", "365"].map((n) => (
                      <option key={n} value={n}>
                        {n === "1" ? "Today" : "Last " + n + " days"}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Summary
                  <select
                    value={w.summary}
                    onChange={(e) => patch({ summary: e.target.value as Design["summary"] })}
                  >
                    {Object.entries(summaries).map(([v, t]) => (
                      <option key={v} value={v}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Visualization
                  <select
                    value={w.chart}
                    onChange={(e) => patch({ chart: e.target.value as Design["chart"] })}
                  >
                    {Object.entries(charts).map(([v, t]) => (
                      <option key={v} value={v}>
                        {t}
                      </option>
                    ))}
                  </select>
                </label>
                {target && (
                  <label>
                    Target
                    <input
                      type="number"
                      step="any"
                      min={0.000001}
                      max={1e16}
                      required
                      value={w.target ?? ""}
                      onChange={(e) => patch({ target: e.target.value ? +e.target.value : null })}
                    />
                  </label>
                )}
              </>
            )}
            <ColorPicker value={w.color} change={(color) => patch({ color })} />
          </div>
          <div className="st-stack">
            <Panel title={w.title || "Preview"}>
              {projectChoice.notice}
              {!projectChoice.blocked && <Visualization w={w} preview />}
            </Panel>
            <small>
              {w.source === "checklist"
                ? "Home shows up to four open tasks in due-date order. Select the square to complete or the title to edit. Preview is read-only."
                : w.source === "countdown"
                  ? "Counts calendar days in your workspace time zone. Open the saved widget to visit the linked item or date."
                  : w.source === "metric"
                    ? "Charts show the last observed value per day. A missing day stays empty. Choose Latest day for cumulative counters."
                    : "Only days with recorded data contribute. Charts show each day’s sum. The summary uses the selected calculation."}
            </small>
            {w.source === "manual" && (
              <>
                <label>
                  Import CSV or JSON
                  <input
                    type="file"
                    accept=".csv,.json"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      warn("");
                      describe("");
                      review(undefined);
                      if (file.size > 250000) return warn("Choose a file up to 250 KB.");
                      try {
                        review(readSeries(await file.text(), today));
                      } catch {
                        warn(
                          "Use date,value CSV or a JSON array with day and value. Include up to 1,000 unique dates through today and non-negative numbers.",
                        );
                      }
                    }}
                  />
                </label>
                {pending && (
                  <div className="st-stack">
                    <small>
                      {counted(pending.length, "date")} ·{" "}
                      {counted(
                        pending.filter((t) => w.values.some((r) => r.day === t.day)).length,
                        "matching date",
                      )}{" "}
                      to replace
                    </small>
                    <button
                      type="button"
                      className="st-btn"
                      onClick={() => {
                        try {
                          patch({ values: combine(w.values, pending) });
                          describe("Merged into draft. Save the widget to keep these changes.");
                          review(undefined);
                          warn("");
                        } catch {
                          warn("Combined history would exceed 1,000 dates.");
                        }
                      }}
                    >
                      <Upload size={15} />
                      Merge into draft
                    </button>
                    <button
                      type="button"
                      className="st-link"
                      onClick={() => {
                        review(undefined);
                        warn("");
                      }}
                    >
                      Cancel import
                    </button>
                  </div>
                )}
                {notice && <p role="status">{notice}</p>}
                <Fold title="File format">
                  <p>
                    Use a date,value header in CSV, or a JSON array of records with day and value fields.
                    Dates use YYYY-MM-DD. Maximum 1,000 dates.
                  </p>
                </Fold>
              </>
            )}
          </div>
        </div>
        {conflict}
        <FormActions
          busy={a.busy}
          disabled={!!conflict || projectChoice.blocked || w.awaitingProject}
          save="Save widget"
          error={a.error || error}
          message="Delete this widget definition and its manual readings?"
          remove={
            record && !conflict
              ? async () => {
                  if (await a.save({ action: "remove", collection: "widgets", id: record.id }, revision))
                    close();
                }
              : undefined
          }
        />
      </SaveForm>
    </Modal>
  );
}
const labels = Object.fromEntries(slots.map((s) => [s, cards[s].title])) as Record<Slot, string>;
export function BuilderPage({ detail }: { detail: string }) {
  const { placeCard } = useStudio();
  const { data, query } = usePlanner();
  const [slot, pick] = useState<Slot>(slots.includes(detail as Slot) ? (detail as Slot) : slots[0]);
  const [editing, edit] = useState<{ record?: Design; draft?: Design; slot: Slot }>();
  const [problem, warn] = useState("");
  const [reading, read] = useState(false);
  const [add, log] = useState<Design>();
  useEffect(() => {
    warn("");
    if (slots.includes(detail as Slot)) pick(detail as Slot);
  }, [detail]);
  const record = data.widgets.find((r) => r.data.slot === slot)?.data;
  return (
    <>
      <Title
        icon={PanelsTopLeft}
        title="Widget builder"
        tools={
          <Segments values={labels} value={slot} label="Custom slots" select={(s) => go("widgets", s)} />
        }
      >
        Create up to four Home widgets. Each slot can appear in any screen layout.
      </Title>
      <Load query={query} />
      {query.data && (
        <div className="st-split">
          <Panel title={record?.title || cards[slot].title} tools={<small>{cards[slot].title}</small>}>
            {record ? (
              <>
                <Visualization w={record} />
                <p>
                  {signals[record.source]}
                  {record.project ? " · " + record.project : ""}
                  {!isAction(record.source) && (
                    <>
                      {" "}
                      · {charts[record.chart]} · {record.days === "1" ? "Today" : record.days + " days"}
                    </>
                  )}
                </p>
              </>
            ) : (
              <p>
                Make a task checklist, countdown or chart from your workspace. Log your own measurements or
                import CSV and JSON files.
              </p>
            )}
            <div className="st-tools">
              <button className="st-btn primary" disabled={reading} onClick={() => edit({ record, slot })}>
                <Pencil size={15} />
                {record ? "Edit widget" : "Create widget"}
              </button>
              {record && (
                <button className="st-btn" onClick={() => placeCard(slot)}>
                  Place on Home
                </button>
              )}
              {record?.source === "manual" && (
                <>
                  <button className="st-btn" onClick={() => log(record)}>
                    Log value
                  </button>
                  {!!record.values.length && (
                    <button
                      className="st-btn"
                      onClick={() =>
                        download(
                          "atlas-" + slot + ".csv",
                          ["date,value", ...record.values.map((r) => r.day + "," + r.value)].join("\r\n"),
                          "text/csv",
                        )
                      }
                    >
                      <Download size={15} />
                      Export CSV
                    </button>
                  )}
                </>
              )}
            </div>
            {record && (
              <small>
                Placement opens the current screen’s Home editor. Choose Save to keep changes. Hiding a widget
                keeps its source and values.
              </small>
            )}
            <Fold title="Share a design">
              <p>
                Design files keep the source type, display, color and period. Titles, units, project names,
                dates, readings, targets and connections stay private.
              </p>
              {record ? (
                <button className="st-btn" onClick={() => download("atlas-widget.json", shareDesign(record))}>
                  <Download size={15} />
                  Export design
                </button>
              ) : (
                <label>
                  Import design
                  <input
                    type="file"
                    accept=".json,application/json"
                    disabled={reading}
                    onChange={async (event) => {
                      const file = event.target.files?.[0];
                      event.target.value = "";
                      if (!file) return;
                      read(true);
                      warn("");
                      try {
                        if (file.size > 8192) throw Error();
                        const draft = readDesign(await file.text(), slot);
                        edit({ draft, slot });
                      } catch {
                        warn("Choose a valid Atlas widget design file up to 8 KB. No changes were made.");
                      } finally {
                        read(false);
                      }
                    }}
                  />
                </label>
              )}
              {problem && (
                <p role="alert" className="st-alert">
                  {problem}
                </p>
              )}
              <small>Import into an empty slot. Choose a title and confirm any targets before saving.</small>
            </Fold>
          </Panel>
          <Panel title="Your slots">
            {slots.map((k) => {
              const w = data.widgets.find((r) => r.data.slot === k)?.data;
              return (
                <button key={k} className="st-row" onClick={() => go("widgets", k)} aria-pressed={k === slot}>
                  <strong style={w ? { color: palette[w.color] } : undefined}>{cards[k].title}</strong>
                  <span>{w?.title || "Available"}</span>
                </button>
              );
            })}
            <small>
              Layout templates share placement and display density. Definitions, project filters and manual
              values stay in this workspace and full workspace backups.
            </small>
          </Panel>
        </div>
      )}
      {editing && <Edit {...editing} close={() => edit(undefined)} />}
      {add && <RecordValue w={add} close={() => log(undefined)} />}
    </>
  );
}
