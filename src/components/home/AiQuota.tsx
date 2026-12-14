import { useEffect, useId, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Activity, RefreshCw } from "lucide-react";
import { workspaceRequest } from "../../api/workspace";
import type { QuotaResult, QuotaWindow } from "../../quota";
import { useChoices } from "./widget-options";
import "./quota.css";

const week = 7 * 86400_000;
type Point = { at: number; used: number; minutes: number };
function saved(key: string, now: number): Point[] {
  try {
    const rows = JSON.parse(localStorage.getItem(key) ?? "[]");
    return rows.filter((p: Point) => p && Number.isSafeInteger(p.at) && p.at <= now && p.at >= now - week
      && Number.isFinite(p.used) && p.used >= 0 && p.used <= 100 && Number.isSafeInteger(p.minutes));
  } catch { return []; }
}
function period(minutes: number) {
  if (minutes === 10080) return "Weekly";
  if (minutes === 1440) return "Daily";
  return minutes % 60 ? minutes + " min" : minutes / 60 + "h";
}
const date = (time: number) => new Date(time).toLocaleString(undefined,
  { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

function Trend({ rows, used }: { rows: Point[]; used: boolean }) {
  const gradient = useId();
  const [index, select] = useState<number | null>(null);
  const end = rows.length - 1;
  const point = rows[index ?? end] ?? rows[end];
  const value = (p: Point) => +(used ? p.used : 100 - p.used).toFixed(1);
  const span = Math.max(rows[end].at - rows[0].at, 1);
  const x = (p: Point) => 4 + 292 * (p.at - rows[0].at) / span;
  const y = (p: Point) => 68 - value(p) * .64;
  const line = rows.map(p => x(p).toFixed(2) + "," + y(p).toFixed(2)).join(" ");
  return <div className="aq-trend">
    <svg viewBox="0 0 300 72" tabIndex={0} role="slider" aria-label="Recorded quota. Use arrow keys to inspect readings."
      aria-valuemin={0} aria-valuemax={end} aria-valuenow={rows.indexOf(point)}
      aria-valuetext={date(point.at) + " · " + value(point) + (used ? "% used" : "% remaining")}
      onPointerMove={e => {
        const rect = e.currentTarget.getBoundingClientRect();
        const pos = (e.clientX - rect.left) * 300 / rect.width;
        select(rows.reduce((best,p,i) => Math.abs(x(p)-pos) < Math.abs(x(rows[best])-pos) ? i : best, 0));
      }} onPointerLeave={() => select(null)} onBlur={() => select(null)}
      onKeyDown={e => {
        const i = index ?? end;
        const next = ({ArrowLeft:i-1, ArrowRight:i+1, Home:0, End:end} as Record<string,number>)[e.key];
        if (typeof next === "number") { e.preventDefault(); select(Math.min(end, Math.max(0,next))); }
      }}>
      <defs><linearGradient id={gradient} x1="0" x2="0" y1="0" y2="1">
        <stop stopColor="#0bd9ff" stopOpacity=".33"/><stop offset="1" stopColor="#0bd9ff" stopOpacity=".02"/>
      </linearGradient></defs>
      <path d="M4 4H296M4 36H296M4 68H296" stroke="#113949"/>
      <polygon points={"4,68 " + line + " 296,68"} fill={"url(#"+gradient+")"}/>
      <polyline points={line} stroke="#25dff6" strokeWidth="1.8" strokeLinejoin="round" fill="none"/>
      <circle cx={x(point)} cy={y(point)} r="3" fill="#6ff5ff"/>
    </svg>
    <small>{index === null ? date(rows[0].at) + " – " + date(rows[end].at)
      : date(point.at) + " · " + value(point) + (used ? "% used" : "% remaining")}</small>
  </div>;
}

function Reading({ w, used, rows, now }: { w: QuotaWindow; used: boolean; rows: Point[]; now: number }) {
  const value = used ? w.used : 100 - w.used;
  if (w.reset <= now) return <p>Window ended. Waiting for the next reading.</p>;
  return <>
    <div className="aq-value"><strong>{+value.toFixed(1)}%</strong> {used ? "used" : "remaining"}</div>
    <div className="aq-meter"><span style={{width:value+"%"}}/></div>
    {rows.length > 1 && <Trend rows={rows} used={used}/>}
    <span>Resets {date(w.reset)}</span>
  </>;
}

type Sources = { codex: boolean; claude: boolean };
type Provider = keyof Sources;
const names = { codex: "Codex", claude: "Claude Code" };
type Props = { companyId: string; now: number };

export function AiQuota({ companyId, now, sources }: Props & { sources: Sources }) {
  const available = (Object.keys(names) as Provider[]).filter(id => sources[id]);
  const preference = "atlas.quota.provider:" + companyId;
  const [picked, pick] = useState<Provider | undefined>(() => {
    try {
      const prior = localStorage.getItem(preference);
      if (prior === "codex" || prior === "claude") return prior;
    } catch { /* The widget also works without storage. */ }
  });
  function selectProvider(id: Provider) {
    pick(id);
    try { localStorage.setItem(preference, id); } catch { /* Use this selection for the current page. */ }
  }
  const provider = picked && sources[picked] ? picked : available[0];
  return <section className="home-panel aq" aria-label="AI quota">
    <header className="home-panel-heading"><h2><Activity size={17}/> AI quota</h2>
      {available.length === 2 ? <select aria-label="Quota provider" value={provider}
        onChange={event => selectProvider(event.target.value as Provider)}>
        {available.map(id => <option key={id} value={id}>{names[id]}</option>)}
      </select> : <span>{names[provider]}</span>}
    </header>
    {provider ? <ProviderQuota key={provider + companyId} provider={provider} companyId={companyId} now={now}/> :
      <div className="aq-connect"><strong>Connect your coding tools</strong>
        {location.hostname === "atlas.invalid" ? <>
          <p>Open the Atlas menu in the title bar to connect Codex or Claude Code.</p>
          <small>Optional · Your dashboard works offline.</small>
        </> : <>
        <p>Restart Atlas with the options you use.</p>
        <code>./atlas --codex</code>
        <code>./atlas --claude</code>
        <small>For Claude Code, run ./atlas --claude-setup first. You can enable both providers together.</small></>}
      </div>}
  </section>;
}

function ProviderQuota({ companyId, now, provider }: Props & { provider: Provider }) {
  const claude = provider === "claude";
  const key = (claude ? "atlas.claude.v1:" : "atlas.quota.v1:") + companyId;
  const used = useChoices("quota")[0] === "used";
  const [choice, choose] = useState<number>();
  const [history, update] = useState<Point[]>([]);
  const [memoryOnly, setMemoryOnly] = useState(false);
  const [clearFailed, setClearFailed] = useState(false);
  const query = useQuery({
    queryKey: ["atlas-home", "quota", companyId, provider],
    queryFn: () => workspaceRequest<QuotaResult>((claude ? "/atlas/owner/claude-quota/" : "/atlas/owner/quota/") + encodeURIComponent(companyId)),
    refetchInterval: ({state}) => {
      const current = state.data;
      if (current?.status === "off") return false;
      if (claude) return 30_000;
      if (current?.status !== "ready" || state.error) return 300_000;
      const reset = Math.min(...current.windows.map(w => w.reset));
      return Math.max(1000, Math.min(300_000, reset - Date.now() + 500));
    },
    refetchOnWindowFocus: false, staleTime: 30_000, retry: false,
  });
  const result = query.data;
  useEffect(() => {
    if (result?.status !== "ready") return;
    const points = result.windows.map(({minutes, used}) => ({ minutes, used, at: result.at }));
    const past = saved(key, Date.now());
    if ((past.at(-1)?.at ?? 0) > result.at) return;
    // Keep at most one observation per five-minute interval and window.
    const since = Math.floor(result.at / 300_000) * 300_000;
    const rows = [...past.filter(p => p.at < since || !points.some(n => n.minutes === p.minutes)), ...points].slice(-4100);
    update(rows);
    try { localStorage.setItem(key, JSON.stringify(rows)); }
    catch { setMemoryOnly(true); }
  }, [key, result]);
  const windows = result?.status === "ready" ? result.windows : [];
  const selected = windows.find(w => w.minutes === choice) ?? windows[0];
  const rows = history.filter(p => p.minutes === selected?.minutes && p.at >= now - week);
  return <>
    {query.isPending ? <p>Checking {names[provider]}…</p> : <>
      {selected && result?.status === "ready" ? <>
        <div className="aq-tabs">{windows.map(w =>
          <button key={w.minutes} aria-pressed={selected === w} onClick={() => choose(w.minutes)}>{period(w.minutes)}</button>
        )}</div>
        <Reading w={selected} used={used} rows={rows} now={now}/>
        <small>{query.error || now - result.at > 600_000 ? "Last known" : claude ? "Reported" : "Updated"} {date(result.at)}</small>
        {memoryOnly && <small>Browser storage unavailable. History is temporary.</small>}
      </> : <p role="status">{claude ?
        result?.status === "waiting"
          ? "Waiting for a reading. Configure the Atlas status line and use Claude Code."
          : "Couldn’t read the Claude Code snapshot. Check your status line setup."
        : result?.status === "unsupported" ? "Codex returned no active quota window for this account." :
        "Couldn’t read quota. Check your connection and Codex CLI sign-in, then retry."}</p>}
      <footer>
        <button disabled={query.isFetching} onClick={() => void query.refetch()}><RefreshCw size={13}/>
          {query.isFetching ? "Checking…" : "Refresh"}</button>
        {history.length > 0 && <button onClick={() => {
          try { localStorage.removeItem(key); update([]); setClearFailed(false); } catch { setClearFailed(true); }
        }}>Clear history</button>}
      </footer>
      {clearFailed && <small role="alert">Couldn’t clear saved history. Check browser storage permissions.</small>}
    </>}
  </>;
}
