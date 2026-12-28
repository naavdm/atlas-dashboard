import { calendarClock } from "../../lib/zoned";
import { quotaForecast, type QuotaPoint } from "@shared/quota-pace";
import { latestDrop, nearbyReadings, quotaChange } from "@shared/quota-activity";
import { QuotaActivity } from "../../studio/QuotaActivity";
import { nearestQuota, quotaLines, quotaWeek } from "@shared/quota-history";
import { useReaderMark } from "../../studio/quota-access";
import { observeReader, readerMark } from "../../studio/quota-boundary";
import { useQuotaHistory } from "./useQuotaHistory";
import { HomePageLink } from "./HomePageLink";
import { allowanceSeries, allowancePeriods, type Allowance } from "@shared/allowance";
import { ManualLimit, type ManualDraft } from "../../studio/ManualLimit";
import { SetupProjection, useStudio, usePlannerData, go } from "../../studio/state";
import { useContext, useEffect, useId, useState, useMemo, type PointerEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, RefreshCw } from "lucide-react";
import { workspaceRequest } from "../../api/workspace";
import type { QuotaResult } from "../../quota";
import { useChoices, useWidgetPreview } from "./widget-options";
import "./quota.css";

type Point = QuotaPoint;
export function quotaPercent(value: number, digits = 1) {
  const rounded = +value.toFixed(digits);
  const step = 10 ** -digits;
  if (value > 0 && rounded === 0) return "<" + step + "%";
  if (value < 100 && rounded === 100) return ">" + (100 - step) + "%";
  return rounded + "%";
}

export function period(minutes: number) {
  if (minutes === 10080) return "Weekly";
  if (minutes === 1440) return "Daily";
  return minutes % 60 ? minutes + " min" : minutes / 60 + "h";
}
const date = (time: number, seconds = false) =>
  new Date(time).toLocaleString(undefined, {
    timeZone: calendarClock.zone,
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    ...(seconds && { second: "2-digit" }),
  });

export function Trend({
  rows,
  used,
  details,
  inspect,
  inspectedAt,
  digits = 1,
}: {
  rows: Point[];
  used: boolean;
  details: boolean;
  inspect?: (index: number) => void;
  inspectedAt?: number;
  digits?: number;
}) {
  const clipId = useId();
  const gradient = useId();
  const [picked, select] = useState<number | null>(null);
  // Opening the activity dialog moves focus off the chart. Remember the
  // reviewed endpoint (including arrow navigation) when focus returns.
  useEffect(() => {
    if (inspectedAt !== undefined) select(inspectedAt);
  }, [inspectedAt]);
  const end = rows.length - 1;
  const graph = useMemo(() => quotaLines(rows, used), [rows, used]);
  const { x, y, line, span, resets, gaps } = graph;
  const index = picked === null ? end : nearestQuota(rows, picked);
  const point = rows[index];
  const value = quotaPercent(used ? point.used : 100 - point.used, digits);
  const reset = resets.find((v) => v.index === index);
  const stamp = date(point.at, span < 60_000);
  const text = stamp + " · " + value + (used ? " used" : " remaining");
  const hint = reset
    ? "First reading after the reset" + (reset.at === point.at ? "" : " due " + date(reset.at, span < 60_000))
    : gaps.includes(index)
      ? "First reading after a gap"
      : graph.changes.includes(index)
        ? "Changed reading · reset unconfirmed"
        : "";
  const full = text + (hint ? " · " + hint : "");
  const shortHint = reset ? "After reset" : gaps.includes(index) ? "After gap" : "Changed";
  const labels = useMemo(() => {
    const length =
      span >= 4 * 86400000 ? 5 : span >= 2 * 86400000 || (span > 3600000 && span < 86400000) ? 3 : 2;
    const label = new Intl.DateTimeFormat(undefined, {
      timeZone: calendarClock.zone,
      ...(span >= 86400000
        ? { month: "short", day: "numeric" }
        : { hour: "2-digit", minute: "2-digit", ...(span < 60000 && { second: "2-digit" }) }),
    });
    return Array.from({ length }, (_, i) => {
      const ms = rows[0].at + Math.round((span * i) / (length - 1));
      return { ms, label: label.format(ms) };
    });
  }, [rows, span, calendarClock.zone]);
  function instant(e: { currentTarget: SVGSVGElement; clientX: number }) {
    const matrix = e.currentTarget.getScreenCTM();
    if (!matrix?.a) return;
    const pos = (e.clientX - matrix.e) / matrix.a;
    return rows[0].at + (span * (pos - 4)) / 292;
  }
  function selectedPoint(e: PointerEvent<SVGSVGElement>) {
    const at = instant(e);
    if (at !== undefined) select(rows[nearestQuota(rows, at)].at);
  }
  return (
    <div className="aq-trend" data-explain={details && !!graph.segments}>
      <svg
        viewBox="0 0 300 72"
        tabIndex={0}
        role="slider"
        aria-label={
          "Recorded quota. " +
          (point.minutes ? period(point.minutes) + ". " : "") +
          "Use arrow keys to inspect readings." +
          (inspect ? " Select a segment or press Enter for quota activity." : "")
        }
        aria-valuemin={0}
        aria-valuemax={end}
        aria-valuenow={index}
        aria-valuetext={full}
        onClick={(event) => {
          if (!inspect) return;
          const at = instant(event);
          if (at === undefined || at <= rows[0].at) return;
          const near = nearestQuota(rows, at);
          // A click anywhere along a segment belongs to its right endpoint.
          const right = near < end && rows[near].at < at ? near + 1 : near;
          event.currentTarget.focus({ preventScroll: true });
          inspect(right);
        }}
        onPointerDown={selectedPoint}
        onPointerMove={selectedPoint}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse" && inspectedAt === undefined) select(null);
        }}
        onPointerCancel={() => select(null)}
        onBlur={() => { if (inspectedAt === undefined) select(null); }}
        onKeyDown={(e) => {
          if (inspect && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            inspect(Math.max(1, index));
            return;
          }
          const next = (
            {
              ArrowLeft: index - 1,
              ArrowDown: index - 1,
              ArrowRight: index + 1,
              ArrowUp: index + 1,
              Home: 0,
              End: end,
              PageUp: index + 12,
              PageDown: index - 12,
            } as Record<string, number>
          )[e.key];
          if (typeof next === "number") {
            e.preventDefault();
            select(rows[Math.min(end, Math.max(0, next))].at);
          }
        }}
      >
        <defs>
          {graph.segments && (
            <clipPath id={clipId}>
              <path d={graph.clip || "M0 0Z"} />
            </clipPath>
          )}
          <linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
            <stop stopColor="#0bd9ff" stopOpacity=".33" />
            <stop offset="1" stopColor="#0bd9ff" stopOpacity=".02" />
          </linearGradient>
        </defs>
        <path d="M4 4H296M4 36H296M4 68H296" stroke="#113949" />
        <g clipPath={graph.segments ? "url(#" + clipId + ")" : undefined}>
          <polygon points={"4,68 " + line + " 296,68"} fill={"url(#" + gradient + ")"} />
          <polyline points={line} stroke="#25dff6" strokeWidth="1.8" strokeLinejoin="round" fill="none" />
        </g>
        {graph.segments && (
          <>
            <path
              d={graph.segments}
              stroke="var(--wash, #25dff6)"
              opacity=".8"
              fill="none"
              strokeDasharray="1.5 2"
              strokeWidth="1.5"
            />
            <path d={graph.ends} fill="none" stroke="#6ff5ff" strokeLinecap="round" strokeWidth="3" />
          </>
        )}
        {resets.map((r) => (
          <g key={r.index} className="aq-reset">
            <line
              x1={x(r.at)}
              x2={x(r.at)}
              y1="3"
              y2="69"
              stroke="#98dbff"
              opacity=".58"
              strokeDasharray="2 2"
            />
            <circle cx={x(rows[r.index].at)} cy={y(rows[r.index])} r="2.1" fill="#042131" stroke="#a8f4ff" />
          </g>
        ))}
        {picked !== null && <line x1={x(point.at)} x2={x(point.at)} y1="3" y2="69" stroke="#9cdcf0" />}
        <circle cx={x(point.at)} cy={y(point)} r="3" fill="#6ff5ff" />
      </svg>
      {picked === null ? (
        <small className="aq-ticks">
          {labels.map(({ ms, label }) => (
            <time key={ms} dateTime={new Date(ms).toISOString()} title={date(ms)}>
              {label}
            </time>
          ))}
        </small>
      ) : (
        <small className="aq-value-detail" title={full}>
          {details ? text : stamp + " · " + value + (used ? " used" : " left")}
          {hint && <span> · {details ? hint : shortHint}</span>}
        </small>
      )}
      {details && !!graph.segments && (
        <small className="aq-reset-info">
          {resets.length
            ? resets.length + (resets.length === 1 ? " reset boundary" : " reset boundaries") + " · "
            : ""}
          Dotted links span gaps, resets or corrections. Usage in between is unknown.
        </small>
      )}
    </div>
  );
}
type Sources = { codex: boolean; claude: boolean };
type Provider = keyof Sources;
const names = { codex: "Codex", claude: "Claude Code" };
type Props = { companyId: string; now: number };
export type QuotaFocus = { provider: string; minutes?: number };

// This inactive observer only displays an already approved reading from the
// shared cache. An unselected source is never polled by this shortcut.
export function QuotaPeek({
  companyId,
  provider,
  now,
  jump,
}: Props & { provider: Provider; jump: (focus: QuotaFocus) => void }) {
  const { data, error } = useQuotaReading(companyId, provider, false);
  const { clock } = useReportedClock(now, data);
  const recent = !error && data?.status === "ready" && data.at <= clock && clock - data.at <= 600_000;
  const limited = recent
    ? data.windows.filter((w) => w.reset > clock).sort((a, b) => b.used - a.used || a.reset - b.reset)[0]
    : undefined;
  const remaining = limited ? quotaPercent(100 - limited.used) + " left" : "";
  const title = limited ? period(limited.minutes) + " · Resets " + date(limited.reset) : "Open quota details";
  return (
    <button
      type="button"
      className="st-btn usage-quota-jump"
      title={title}
      onClick={() => jump({ provider, minutes: limited?.minutes })}
    >
      <Activity size={14} aria-hidden="true" />
      {names[provider]}{" "}
      {limited ? (
        <>
          {period(limited.minutes)} <strong>{remaining}</strong>
        </>
      ) : (
        "quota"
      )}
    </button>
  );
}

export const quotaPreference = (id: string) => "atlas.quota.provider:" + id;

export function AiQuota({
  companyId,
  now,
  sources,
  onHome = false,
  focus,
  initialProvider,
}: Props & { sources: Sources; onHome?: boolean; focus?: QuotaFocus; initialProvider?: string }) {
  const preview = useStudio().workspace.preview;
  const planner = usePlannerData();
  const manual = planner.data?.allowances ?? [];
  const previewing = useWidgetPreview();
  const [draft, setDraft] = useState<ManualDraft>();
  const available: string[] = preview ? [] : (Object.keys(names) as Provider[]).filter((id) => sources[id]);
  available.push(...manual.map((r) => "manual:" + r.data.id));
  const subtitle = (id: string) =>
    id === "codex" || id === "claude"
      ? names[id]
      : manual.find((r) => "manual:" + r.data.id === id)?.data.title;
  const canWrite = !previewing && !!planner.data;
  const add = canWrite && (
    <button className="st-link" onClick={() => setDraft({})}>
      Add manual allowance
    </button>
  );
  const preference = quotaPreference(companyId);
  const [picked, pick] = useState<string | undefined>(() => {
    try {
      const prior = localStorage.getItem(preference);
      if (prior === "codex" || prior === "claude" || prior?.startsWith("manual:")) return prior;
    } catch {
      /* The widget also works without storage. */
    }
  });
  function selectProvider(id: string) {
    if (previewing) return;
    pick(id);
    try {
      localStorage.setItem(preference, id);
    } catch {
      /* Use this selection for the current page. */
    }
  }
  useEffect(() => {
    // This is a deliberate navigation request on the Usage page. Keep
    // the user's default Home source unchanged.
    if (focus) pick(focus.provider);
  }, [focus]);
  const provider = picked && available.includes(picked) ? picked :
    initialProvider && available.includes(initialProvider) ? initialProvider : available[0];
  const loadingPlan = picked?.startsWith("manual:") && !planner.data;
  const saved = manual.find((r) => "manual:" + r.data.id === provider)?.data;
  return (
    <section className="home-panel aq" aria-label="AI quota">
      <header className="home-panel-heading">
        <h2>
          <HomePageLink to="usage" enabled={onHome}>
            <Activity size={17} /> AI quota
          </HomePageLink>
        </h2>
        {available.length > 1 ? (
          <select
            aria-label="Quota provider"
            value={provider}
            onChange={(event) => selectProvider(event.target.value)}
          >
            {available.map((id) => (
              <option key={id} value={id}>
                {id.startsWith("manual:") ? "Manual · " : ""}
                {subtitle(id)}
              </option>
            ))}
          </select>
        ) : (
          <span>{subtitle(provider)}</span>
        )}
      </header>
      {loadingPlan ? (
        <p>{planner.isError ? "Your saved allowance could not be loaded." : "Loading your allowance…"}</p>
      ) : saved ? (
        <ManualCard
          key={provider}
          item={saved}
          now={now}
          details={!onHome}
          edit={canWrite ? setDraft : undefined}
        />
      ) : provider === "codex" || provider === "claude" ? (
        <ProviderQuota
          key={provider + companyId}
          provider={provider}
          companyId={companyId}
          now={now}
          details={!onHome}
          focus={provider === focus?.provider ? focus : undefined}
        />
      ) : preview ? (
        <div className="aq-connect">
          <strong>Automatic quota stays on your device</strong>
          <p>
            Install Atlas for live Codex or Claude Code readings. Manual limits are stored in this preview
            workspace.
          </p>
          {onHome && (
            <button className="st-link" onClick={() => go("usage")}>
              Open AI Usage
            </button>
          )}
        </div>
      ) : (
        <div className="aq-connect">
          <strong>Connect your coding tools</strong>
          {location.hostname === "atlas.invalid" ? (
            <>
              <button className="st-link" onClick={() => go("integrations", "quota")}>
                Set up quota tracking
              </button>
              <p>Or use the Atlas menu in the title bar to connect Codex or Claude Code.</p>
              <small>Optional · Your dashboard works offline.</small>
            </>
          ) : (
            <>
              <button className="st-link" onClick={() => go("integrations", "quota")}>
                Set up quota tracking
              </button>
              <p>Or restart Atlas with the options you use.</p>
              <code>./atlas --codex</code>
              <code>./atlas --claude</code>
              <small>
                For Claude Code, run ./atlas --claude-setup first. You can enable both providers together.
              </small>
            </>
          )}
        </div>
      )}
      {(!provider || !onHome) && add}
      {planner.isError && !previewing && (
        <button type="button" className="st-link" onClick={() => void planner.refetch()}>
          Manual readings unavailable · Retry
        </button>
      )}
      {draft && (
        <ManualLimit
          draft={draft}
          close={() => setDraft(undefined)}
          saved={(id) => {
            setDraft(undefined);
            selectProvider("manual:" + id);
          }}
        />
      )}
    </section>
  );
}

function ManualCard({
  item,
  now,
  details,
  edit,
}: {
  item: Allowance;
  now: number;
  details: boolean;
  edit?: (v: ManualDraft) => void;
}) {
  const choices = useChoices("quota");
  const used = choices[0] === "used";
  const { clock: current } = useQuotaClock(now, item.points.slice(-1));
  const { rows, last, expired, history } = allowanceSeries(item, current);
  const value = last ? (used ? 100 - last.remaining : last.remaining) : 0;
  const chart = rows.filter((p) => p.at >= current - quotaWeek);
  return (
    <>
      <small>
        Manual · {allowancePeriods[item.period]}
        {last && " · " + date(last.at)}
      </small>
      {last && !expired ? (
        <>
          <div className="aq-value">
            <strong>{quotaPercent(value, 2)}</strong> {used ? "used" : "remaining"}
          </div>
          <div className="aq-meter">
            <span style={{ width: value + "%" }} />
          </div>
          <small>{last.reset ? "Resets " + date(last.reset) : "Reset unknown"} · Last entry</small>
        </>
      ) : (
        <p>
          {expired
            ? "Window ended. Log a new reading to see what’s left."
            : "Check the clock on this device."}
        </p>
      )}
      {chart.length > 1 && (details || !choices.includes("chart:off")) && (
        <Trend rows={chart} digits={2} used={used} details={details} />
      )}
      {edit && (
        <footer>
          <button className="st-link" type="button" onClick={() => edit({ record: item })}>
            Log reading
          </button>
          <button
            className="st-link"
            type="button"
            onClick={() => edit({ record: item, edit: item.points.at(-1) })}
          >
            Edit
          </button>
        </footer>
      )}
      {details && edit && history.length > 1 && (
        <details>
          <summary>All readings · {history.length}</summary>
          <div className="st-stack" style={{ maxHeight: "20rem", overflowY: "auto", padding: "6px" }}>
            {[...history].reverse().map((point) => (
              <div key={point.at} className="st-row">
                <small className="grow">{date(point.at)}</small>
                <span>{point.remaining}% left</span>
                <button
                  className="st-link"
                  type="button"
                  aria-label={"Correct " + date(point.at)}
                  onClick={() => edit({ record: item, edit: point })}
                >
                  Correct
                </button>
              </div>
            ))}
          </div>
        </details>
      )}
    </>
  );
}
export function useQuotaReading(companyId: string, provider: Provider, enabled = true) {
  const claude = provider === "claude";
  const { prefs, masked, workspace } = useStudio();
  const mark = useReaderMark(provider);
  const allowed = !workspace.preview && workspace.quotaSources[provider] && mark >= 0;
  return useQuery({
    enabled: enabled && !masked && allowed,
    queryKey: ["atlas-home", "quota", companyId, provider],
    queryFn: async (): Promise<QuotaResult> => {
      const before = readerMark(provider);
      if (before < 0 || !allowed) return { status: "off" };
      const response = await workspaceRequest<QuotaResult>(
        (claude ? "/atlas/owner/claude-quota/" : "/atlas/owner/quota/") + encodeURIComponent(companyId),
      );
      // An old response must not cross an explicit disconnect, even if it
      // reaches the browser after the next reader has already been enabled.
      if (before !== readerMark(provider)) return { status: "waiting" };
      // A launcher can restart without its optional flags while this tab
      // remains open. Only an explicit off response revokes the old reader.
      if (response.status === "off") observeReader(companyId, provider, false);
      return response;
    },
    select: (response): QuotaResult =>
      !allowed
        ? { status: "off" }
        : response.status === "ready" && response.at <= mark
          ? { status: "waiting" }
          : response,
    refetchInterval: ({ state }) => {
      const current = state.data;
      if (!allowed || masked || !enabled || prefs.refresh === "manual" || current?.status === "off")
        return false;
      if (prefs.refresh === "slow") return claude ? 150_000 : 1_500_000;
      if (claude) return 30_000;
      if (current?.status !== "ready" || state.error) return 300_000;
      const reset = Math.min(...current.windows.map((w) => w.reset));
      if (reset <= Date.now()) return 300_000;
      return Math.max(1000, Math.min(300_000, reset - Date.now() + 500));
    },
    refetchOnWindowFocus: false,
    staleTime: 30_000,
    retry: false,
  });
}

// The studio clock ticks twice a minute. Only schedule an extra local tick
// if a limit expires or a reading ages out before then. Never poll for it.
function useQuotaClock(now: number, windows: readonly { reset?: number }[]) {
  const [, wake] = useState(0);
  const clock = Math.max(now, Date.now());
  let next = Infinity;
  // A stable value for the memoized notification list. The quota predicate
  // only changes at a window boundary or when a report goes stale.
  let crossed = now;
  for (const { reset } of windows) {
    if (!reset) continue;
    if (reset <= clock) crossed = Math.max(crossed, reset);
    else if (reset <= clock + 31_000) next = Math.min(next, reset);
  }
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => wake((t) => t + 1), Math.max(0, next - Date.now()) + 10);
    return () => clearTimeout(timer);
  }, [next]);
  return { clock, crossed };
}

export function useReportedClock(now: number, ...data: (QuotaResult | false | undefined)[]) {
  const deadlines = data.flatMap((r) =>
    r && r.status === "ready" ? [...r.windows, { reset: r.at + 600_001 }] : [],
  );
  return useQuotaClock(now, deadlines);
}

function quotaStatus(
  provider: Provider,
  status: QuotaResult["status"] | undefined,
  behind: boolean,
  ended: boolean,
) {
  if (status === "off") return "Reader disconnected. Reload Atlas to check the latest connection settings.";
  if (status === "ready") {
    if (behind) return "Last known · this report predates your saved reading.";
    return ended
      ? "Window ended. Waiting for the next reading."
      : "This window wasn’t included in the latest report.";
  }
  if (provider === "claude")
    return status === "waiting"
      ? "Waiting for a reading. Configure the Atlas status line and use Claude Code."
      : "Couldn’t read the Claude Code snapshot. Check your status line setup.";
  if (status === "waiting") return "Waiting for new Codex limits. Try again in 30 seconds.";
  if (status === "unsupported") return "Codex returned no usable quota window for this account.";
  return "Couldn’t read quota. Check your connection and Codex CLI sign-in, then retry.";
}

function ProviderQuota({
  companyId,
  now,
  provider,
  details,
  focus,
}: Props & { provider: Provider; details: boolean; focus?: QuotaFocus }) {
  const {
    prefs: { keepQuota, quotaArchive }, masked, inDisplay, workspace,
  } = useStudio();
  const claude = provider === "claude";
  const choices = useChoices("quota");
  const used = choices[0] === "used";
  const previewing = useWidgetPreview();
  const [choice, choose] = useState<number>();
  useEffect(() => {
    if (focus) choose(focus.minutes);
  }, [focus]);
  const query = useQuotaReading(companyId, provider, !previewing);
  const result = query.data;
  const windows = result?.status === "ready" ? result.windows : [];
  const { clock } = useReportedClock(now, result);
  const {
    rows: allHistory,
    memoryOnly,
    clearFailed,
    after,
    earlier,
    clear,
    temporary,
    disconnected,
  } = useQuotaHistory(companyId, provider, clock, result, keepQuota, previewing || masked || !!workspace.preview, quotaArchive);
  const [extended, extend] = useState(false);
  const showArchive = details && quotaArchive && keepQuota && extended;
  const history=useMemo(()=>showArchive ? allHistory : allHistory.filter(p=>p.at>=clock-quotaWeek),[allHistory,showArchive,clock]);
  // A partial snapshot or a temporary outage shouldn't switch a person to a
  // different window. Keep saved periods selectable, without treating them as live.
  const lastInWindow = new Map<number, Point>();
  for (const point of history) lastInWindow.set(point.minutes, point);
  const periods = [...new Set([...windows.map((w) => w.minutes), ...lastInWindow.keys()])].sort(
    (a, b) => b - a,
  );
  const minute =
    choice && periods.includes(choice)
      ? choice
      : (windows.find((w) => w.reset > clock) ?? windows[0] ?? history.at(-1))?.minutes;
  const selected = windows.find((w) => w.minutes === minute);
  const rows = useMemo(() => history.filter((p) => p.minutes === minute), [history, minute]);
  const last = rows.at(-1);
  const behind = result?.status === "ready" && last && last.at > result.at;
  const current = !behind && selected && selected.reset > clock ? selected : undefined;
  const pace =
    details && keepQuota && current && result?.status === "ready" && !query.error
      ? quotaForecast(rows, { ...current, at: result.at }, clock)
      : null;
  const chart = (!choices.includes("chart:off") || details) && rows.length > 1;
  const staged = useContext(SetupProjection);
  const interactive = chart && !previewing && !staged && !masked && !inDisplay && !workspace.preview && !disconnected;
  const [interval, pin] = useState<{
    start: number; end: number; minutes: number; expanded?: { start: number; end: number };
  }>();
  function inspect(index: number) {
    const a = rows[index - 1], b = rows[index];
    if (interactive && a && b) pin({ start: a.at, end: b.at, minutes: b.minutes });
  }
  // Pin exact endpoints. A refresh, reset or clear must not silently shift
  // a review to a different pair of observations.
  const index = interactive && interval && interval.minutes === minute
    ? rows.findIndex((r, i) => r.at === interval.end && rows[i - 1]?.at === interval.start) : -1;
  const nearby = nearbyReadings(rows, index);
  const expanded = interval?.expanded;
  const valid = index > 0 && (!expanded || (nearby?.start === expanded.start && nearby.end === expanded.end));
  useEffect(() => {
    if (interval && !valid) pin(undefined);
  }, [interval, valid]);
  const a = expanded ? rows.find((r) => r.at === expanded.start) : rows[index - 1];
  const b = expanded ? rows.find((r) => r.at === expanded.end) : rows[index];
  const delta = a && b ? +(b.used - a.used).toFixed(1) : 0;
  const drop = interactive && details ? latestDrop(rows) : -1;
  return (
    <>
      {query.isPending && !disconnected ? (
        <p>
          {previewing
            ? names[provider] + " readings appear when this widget is on Home."
            : "Checking " + names[provider] + "…"}
        </p>
      ) : (
        <>
          {!!periods.length && (
            <div className="aq-reading">
              {current && (
                <div className="aq-value">
                  <strong>{quotaPercent(used ? current.used : 100 - current.used)}</strong>{" "}
                  {used ? "used" : "remaining"}
                </div>
              )}
              <div className="aq-tabs">
                {periods.map((minutes) => {
                  const active = windows.find((w) => w.minutes === minutes && w.reset > clock);
                  const latest = lastInWindow.get(minutes);
                  const live = active && result?.status === "ready" && (!latest || latest.at <= result.at);
                  const stale = result?.status === "ready" && (query.error || clock - result.at > 600_000);
                  return (
                    <button
                      key={minutes}
                      type="button"
                      aria-pressed={minute === minutes}
                      onClick={() => choose(minutes)}
                    >
                      {period(minutes)}
                      {details && (
                        <small>
                          {live
                            ? (stale ? "Last known · " : "") + quotaPercent(100 - active.used) + " left"
                            : latest
                              ? "Saved"
                              : "Ended"}
                        </small>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {current ? (
            <div className="aq-meter">
              <span style={{ width: (used ? current.used : 100 - current.used) + "%" }} />
            </div>
          ) : (
            <>
              <p role="status">
                {quotaStatus(provider, disconnected ? "off" : result?.status, !!behind, !!selected)}
              </p>
              {last && (
                <small>
                  Last saved · {period(last.minutes)} · {quotaPercent(100 - last.used)} remaining on{" "}
                  {date(last.at)}
                </small>
              )}
            </>
          )}
          {details && keepQuota && quotaArchive && !disconnected && !!allHistory.length && (
            <div className="aq-dates">
              <label>Chart history{" "}
                <select aria-label="Chart history" value={showArchive?"28":"7"} onChange={e=>{pin(undefined);extend(e.target.value==="28")}}>
                  <option value="7">7 days</option><option value="28">28 days</option>
                </select>
              </label>
              <small>{showArchive?"Older than seven days · hourly samples":"Recent readings"} · {rows.length} observed</small>
            </div>
          )}
          {chart && (
            <Trend key={minute + ":" + after + ":" + showArchive} rows={rows} used={used} details={details}
              inspect={interactive ? inspect : undefined} inspectedAt={valid ? interval?.end : undefined} />
          )}
          {interactive && details && (
            <button type="button" className="st-link" onClick={() => inspect(drop > 0 ? drop : rows.length - 1)}>
              {drop > 0 ? "Explore latest drop" : "Explore latest interval"}
            </button>
          )}
          {valid && interval && a && b && (
            <QuotaActivity
              provider={provider}
              label={names[provider] + " · " + period(b.minutes)}
              from={{ label: quotaPercent(100 - a.used), value: 100 - a.used }}
              to={{ label: quotaPercent(100 - b.used), value: 100 - b.used }}
              change={a.used === b.used ? "No recorded change" :
                "Down " + (delta || "<0.1") + (delta === 1 ? " percentage point" : " percentage points")}
              reason={expanded ? undefined : quotaChange(a, b)}
              expanded={!!expanded}
              toggleRange={nearby ? () => pin({ ...interval, expanded: expanded ? undefined : nearby }) : undefined}
              start={a.at}
              end={b.at}
              previous={index > 1 ? () => inspect(index - 1) : undefined}
              next={index < rows.length - 1 ? () => inspect(index + 1) : undefined}
              close={() => pin(undefined)}
            />
          )}
          {pace && (
            <div className="aq-pace">
              <strong>
                {pace.projectedEnd
                  ? "Estimated limit around " + date(pace.projectedEnd)
                  : "Estimated " + quotaPercent(pace.remainingAtReset) + " left at reset"}
              </strong>
              <br />
              <small>
                If usage continues at the average rate of the last {+(pace.span / 3_600_000).toFixed(1)} h ·{" "}
                {pace.points} readings · {+pace.pointsPerHour.toFixed(2)} percentage points per hour.
              </small>
            </div>
          )}
          {current && result?.status === "ready" && (
            <div className="aq-dates">
              <small>Resets {date(current.reset)}</small>
              <small>
                {query.error || clock - result.at > 600_000 ? "Last known" : claude ? "Reported" : "Updated"}{" "}
                {date(result.at)}
              </small>
            </div>
          )}
          {!keepQuota && <small>Quota history is off on this device.</small>}
          {details && earlier && <small>Readings from before the reader changed are hidden.</small>}
          {temporary ? (
            <small role="alert">
              Couldn’t save the reader change. Clear old quota history in Settings before reloading.
            </small>
          ) : (
            keepQuota && memoryOnly && <small>Browser storage unavailable. History is temporary.</small>
          )}
          <footer>
            <button
              disabled={previewing || query.isFetching || disconnected || result?.status === "off"}
              onClick={() => void query.refetch()}
            >
              <RefreshCw size={13} />
              {query.isFetching ? "Checking…" : "Refresh"}
            </button>
            {!previewing && keepQuota && !!(allHistory.length || earlier || clearFailed) && (
              <button onClick={clear}>Clear history</button>
            )}
          </footer>
          {clearFailed && (
            <small role="alert">Couldn’t clear saved history. Check browser storage permissions.</small>
          )}
        </>
      )}
    </>
  );
}
