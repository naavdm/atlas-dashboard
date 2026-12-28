import { calendarClock } from "../lib/zoned";
import { useMemo, useState, type ReactNode } from "react";
import type { Range, QuietHours } from "@shared/usage-period";
import { observationSpan, overnightSpan, selectIntervals } from "@shared/interval-breakdown";
import { changesPerInterval, intervalDetailLimit } from "@shared/token-intervals";
import { IntervalDetails, type IntervalMatches } from "./IntervalDetails";
import { Activity, RefreshCw } from "lucide-react";
import type { Connection } from "@shared/connections";
import { counted } from "@shared/wording";
import { dateStamp, fmt, go, useStudio } from "./state";
import { Panel, Fold, ErrorLine } from "./ui";
import { Trend } from "./Charts";
import { SourceNote, useConnectionAction } from "./connections";
import { download } from "./analytics";
import { dateKey } from "./metrics";

type Scope = { range?: Range; quiet?: QuietHours | null } & IntervalMatches;
function History({
  source: s,
  picker,
  range,
  quiet,
  rows,
  assignments,
}: { source: Connection; picker: ReactNode } & Scope) {
  const { now } = useStudio();
  const [extra, more] = useState(0);
  const a = useConnectionAction();
  const history = s.intervals;
  const [byDate, dates] = useState(false);
  const [byHours, hours] = useState(false);
  const [selected, inspect] = useState<number>();
  const [mode, choose] = useState("all");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const latest = history?.windows.at(-1);
  const overnightNow = mode === "overnight" ? Math.max(now, history?.checked ?? 0) : 0;
  const unavailable = mode === "all" && ((byDate && !range) || (byHours && !quiet));
  const bounds = useMemo(() => {
    if (mode === "latest") return latest ? { start: latest.since, end: latest.at } : null;
    if (mode === "overnight") return overnightSpan(calendarClock, overnightNow, quiet);
    if (mode === "custom") return observationSpan(calendarClock, from, to);
    return undefined;
  }, [mode, from, to, overnightNow, quiet, calendarClock.zone, latest]);
  const { points, crossing, excluded } = useMemo(
    () =>
      selectIntervals(
        history?.windows ?? [],
        calendarClock,
        unavailable ? null : bounds,
        mode === "all" && byDate ? range : undefined,
        mode === "all" && byHours && quiet ? quiet : undefined,
      ),
    [
      history,
      bounds,
      range?.first,
      range?.last,
      byDate,
      quiet?.from,
      quiet?.to,
      byHours,
      mode,
      unavailable,
      calendarClock.zone,
    ],
  );
  const recent = points.slice(-30);
  const current = points.find((p) => p.at === selected);
  const saved = history?.windows.length ?? 0;
  const tokens = points.reduce((n, r) => n + BigInt(r.tokens), 0n);
  const scope = useMemo(() => (current ? [current] : points), [current, points]);
  const hasDetails = !!s.config.intervalDetails && scope.some((r) => r.increases?.length);
  const limit = (hasDetails ? 3 : 8) + extra;
  const partial = scope.filter((p) => p.partial || p.lower || p.initial).length;
  function reset() {
    inspect(undefined);
    more(0);
  }
  const clock = (n: number) => calendarClock.time.format(n);
  const seconds = useMemo(
    () => calendarClock.fmt({ hour: "2-digit", minute: "2-digit", second: "2-digit" }),
    [calendarClock.zone],
  );
  function span(since: number, at: number) {
    if (dateKey(at) !== dateKey(since)) return dateStamp(since) + " → " + dateStamp(at);
    const detailed = at - since < 60000;
    return (
      (detailed ? seconds.format(since) : clock(since)) +
      " → " +
      (detailed ? seconds.format(at) : clock(at)) +
      " · " +
      dateKey(at)
    );
  }
  function duration(ms: number) {
    return ms < 60000 ? fmt(ms / 1000) + " s" : fmt(ms / 60000) + " min";
  }
  function exportFile() {
    const values = points.map((r) =>
      [
        new Date(r.since).toISOString(),
        new Date(r.at).toISOString(),
        r.tokens,
        r.changed,
        r.initial,
        r.lower,
      ].join(","),
    );
    download(
      "atlas-intervals.csv",
      ["startUTC,endUTC,tokenIncrease,changedSessions,newBaselines,lowerCounters", ...values].join("\r\n"),
      "text/csv",
    );
  }
  return (
    <div className="st-stack">
      <div className="interval-top">
        {picker}
        <SourceNote source={s} />
        <div className="st-tools">
          <button
            type="button"
            className="st-link"
            onClick={() => go("integrations", "manage:" + s.config.id)}
          >
            Counter settings
          </button>
          {!!points.length && (
            <button className="st-btn" onClick={exportFile}>
              Export intervals
            </button>
          )}
          <button
            className="st-btn"
            disabled={a.busy}
            onClick={() =>
              void a.send({
                action: "refresh",
                force: true,
                id: s.config.id,
                expectedRevision: s.configRevision,
              })
            }
          >
            <RefreshCw size={15} />
            {a.busy ? "Checking…" : "Check counters"}
          </button>
        </div>
      </div>
      <ErrorLine error={a.error} />
      {!!history && (
        <small>
          Baseline {dateStamp(history.started)} · Last check {dateStamp(history.checked)}
          {history.partial && " · Incomplete counters"} · Separate from dated session totals and project
          filters.
        </small>
      )}
      {s.config.intervalDetails && saved > 0 && !s.data?.countersRead && (
        <small>
          Check counters to refresh automatic project matches. Manual session assignments still apply.
        </small>
      )}
      {!!saved && (
        <div className="interval-scope">
          <label>
            Observation window
            <select
              value={mode}
              onChange={(e) => {
                if (e.target.value === "custom" && !from && !to) {
                  const ref = Math.max(Date.now(), history?.checked ?? 0);
                  setFrom(calendarClock.input(ref - 8 * 3600000));
                  setTo(calendarClock.input(Math.ceil(ref / 60000) * 60000));
                }
                choose(e.target.value);
                reset();
              }}
            >
              <option value="all">Saved intervals</option>
              <option value="latest">Latest recorded interval</option>
              <option value="overnight">Last night</option>
              <option value="custom">Custom time</option>
            </select>
          </label>
          {mode === "all" && (range || quiet || unavailable) && (
            <div className="st-tools">
              {(range || byDate) && (
                <label className="usage-clock-check">
                  <input
                    type="checkbox"
                    checked={byDate}
                    onChange={(e) => {
                      dates(e.target.checked);
                      reset();
                    }}
                  />
                  Selected dates · {range ? range.first + " – " + range.last : "Choose dates above"}
                </label>
              )}
              {(quiet || byHours) && (
                <label className="usage-clock-check">
                  <input
                    type="checkbox"
                    checked={byHours}
                    onChange={(e) => {
                      hours(e.target.checked);
                      reset();
                    }}
                  />
                  Quiet hours · {quiet ? quiet.from + " – " + quiet.to : "Save quiet hours under Filters"}
                </label>
              )}
            </div>
          )}
          {mode === "custom" && (
            <>
              <label>
                Observe from
                <input
                  type="datetime-local"
                  value={from}
                  onChange={(e) => {
                    setFrom(e.target.value);
                    reset();
                  }}
                />
              </label>
              <label>
                Observe until
                <input
                  type="datetime-local"
                  value={to}
                  onChange={(e) => {
                    setTo(e.target.value);
                    reset();
                  }}
                />
              </label>
            </>
          )}
          {mode === "latest" && bounds && (
            <small>
              {span(bounds.start, bounds.end)} · {duration(bounds.end - bounds.start)} between checks
            </small>
          )}
          {mode === "overnight" && bounds && (
            <small>
              {span(bounds.start, bounds.end)} · {calendarClock.zone}
              {(!quiet || quiet.from <= quiet.to) && " · Default hours 22:00–06:00"}
            </small>
          )}
        </div>
      )}
      {bounds === null && (
        <small className="st-warn" role="alert">
          Choose a valid period in {calendarClock.zone}. Check the dates and local time changes.
        </small>
      )}
      {bounds && (
        <small>
          Only whole intervals inside this window in {calendarClock.zone}. {excluded} excluded
          {crossing ? " · " + crossing + " crossed a boundary" : ""}. Export uses this window.
          {!!crossing && !points.length && " Choose Saved intervals to review the full gaps between checks."}
        </small>
      )}
      {!!saved && mode === "all" && !unavailable && ((range && byDate) || (quiet && byHours)) && (
        <small>
          Only whole intervals within these hours or dates. {saved - points.length} excluded. Export uses this
          selection.
        </small>
      )}
      {points.length ? (
        <>
          <div className="st-split interval-view">
            <div className="st-stack">
              <strong>
                {tokens.toLocaleString()} tokens across {counted(points.length, "recorded interval")}
              </strong>
              <Trend
                title="Observed token increases"
                mode="bar"
                drill={(i) => inspect(recent[i].at)}
                drillLabel="Inspect interval"
                data={recent.map((r) => ({
                  value: r.tokens,
                  label: clock(r.at),
                  name: dateStamp(r.at),
                  hint: counted(r.changed, "session"),
                }))}
              />
              <small>{counted(recent.length, "interval")} shown. The time between checks can vary.</small>
              {current && (
                <div className="usage-reference" role="status">
                  <strong>{span(current.since, current.at)}</strong>
                  <span>
                    +{fmt(current.tokens)} tokens in {counted(current.changed, "session")}
                  </span>
                  <small>
                    {duration(current.at - current.since)} between checks ·{" "}
                    {counted(current.initial, "new baseline")} · {counted(current.lower, "lower counter")}
                  </small>
                  <button type="button" className="st-link" onClick={() => inspect(undefined)}>
                    Close interval
                  </button>
                </div>
              )}
            </div>
            {hasDetails && (
              <IntervalDetails
                key={current?.at ?? "selection"}
                source={s.config.source}
                origin={s.config.id}
                rows={rows}
                assignments={assignments}
                points={scope}
                selected={!!current}
              />
            )}
            <div>
              {points
                .slice(-limit)
                .reverse()
                .map((r) => (
                  <button
                    key={r.at}
                    type="button"
                    className="st-row interval-point"
                    aria-pressed={current === r}
                    onClick={() => inspect(current === r ? undefined : r.at)}
                  >
                    <div className="grow">
                      <span>{span(r.since, r.at)}</span>
                      <br />
                      <small>
                        {[
                          counted(r.changed, "increase"),
                          r.initial ? counted(r.initial, "new baseline") : "",
                          r.lower ? counted(r.lower, "lower counter") : "",
                          r.partial ? "Partial check" : "",
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </small>
                    </div>
                    <strong>+{fmt(r.tokens)}</strong>
                  </button>
                ))}
              {points.length > limit && (
                <button className="st-link" onClick={() => more(extra + 20)}>
                  Show earlier intervals
                </button>
              )}
            </div>
          </div>
          {!!partial && (
            <small className="st-warn">
              {counted(partial, "interval")} with a missing, new or lower counter. Only verifiable increases
              are shown.
            </small>
          )}
          {!s.config.intervalDetails && (
            <small>
              To see which projects and sessions grew, enable “Keep session breakdowns” in Counter settings.
            </small>
          )}
          {s.config.intervalDetails && !hasDetails && scope.some((p) => p.tokens) && (
            <small>
              Only totals remain for this selection. Session details start after the first opted-in check.
            </small>
          )}
        </>
      ) : (
        <p>
          {saved
            ? "No complete interval matches this selection."
            : history
              ? "Baseline saved. New increases appear after the counters change."
              : "No baseline yet. Check the source to begin."}
        </p>
      )}
    </div>
  );
}
export function Intervals({ sources, range, quiet, rows, assignments }: { sources: Connection[] } & Scope) {
  const [id, pick] = useState("");
  const enabled = sources.filter((s) => s.config.intervals);
  const selected = enabled.find((s) => s.config.id === id) ?? enabled[0];
  if (!sources.length) return null;
  if (!selected)
    return (
      <Panel title="Observed token changes" icon={Activity}>
        <p>
          Want to see changes within a long coding session? Enable “Measure token changes between checks” in
          your Codex or Hermes connection.
        </p>
        <button className="st-link" onClick={() => go("integrations")}>
          Manage connections
        </button>
      </Panel>
    );
  return (
    <Panel title="Observed token changes" icon={Activity}>
      <History
        key={selected.config.id}
        source={selected}
        picker={
          <label>
            Counter source
            <select value={selected.config.id} onChange={(e) => pick(e.target.value)}>
              {enabled.map((s) => (
                <option key={s.config.id} value={s.config.id}>
                  {s.config.label}
                </option>
              ))}
            </select>
          </label>
        }
        range={range}
        quiet={quiet}
        rows={rows}
        assignments={assignments}
      />
      <Fold title="How changes are counted">
        <p>
          Atlas compares counters on successful checks. The first reading sets a baseline. A new session
          counts in full only when its start is known to be after the previous check. Lower readings do not
          reduce prior totals. After a pause, Atlas takes a new baseline.
        </p>
        <p>
          Up to 500 intervals with changes are saved. Gaps may include time when Atlas was closed. There is no
          estimate of what happened inside the gap. A shared thread can appear on two sources, so avoid adding
          their totals together.
        </p>
        <p>
          Set quiet hours under Filters to change the overnight window. Session breakdowns are optional. Atlas
          keeps up to {intervalDetailLimit.toLocaleString()} positive changes per source and the largest{" "}
          {changesPerInterval} per check. Older totals remain when details expire. Export includes interval
          totals only. Local times in a repeated hour use its first occurrence.
        </p>
      </Fold>
    </Panel>
  );
}
