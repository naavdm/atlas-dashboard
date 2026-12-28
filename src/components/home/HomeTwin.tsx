import { calendarClock } from "../../lib/zoned";
import { useAmbientMotion } from "./useAmbientMotion";
import { HomePageLink } from "./HomePageLink";
import { go, useStudio } from "../../studio/state";
import { useState, useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  CircleHelp,
  Footprints,
  Heart,
  HeartPulse,
  Info,
  Moon,
  Pause,
  PersonStanding,
  Play,
  Plus,
  Settings2,
  Watch,
  X,
  Zap,
} from "lucide-react";
import {
  defaults,
  displayValue,
  metricIds,
  metrics,
  acceptReadingUpdate,
  phoneReadingNote,
  readHealthFile,
  sources,
  type Metric,
} from "@shared/wearables";
import { HomeTwinFigure, TWIN_POSES } from "./HomeTwinFigure";
import { useChoices, useWidgetPreview } from "./widget-options";
import { initial, store, type State, type TwinData } from "./twin-store";
import "./twin.css";
import { WearableSetup, desktopReading } from "./WearableSetup";

const pages = ["Source", "Customize", "All readings"] as const;
type Page = (typeof pages)[number];
const time = (x: number | string) =>
  new Date(x).toLocaleString(undefined, {
    timeZone: calendarClock.zone,
    dateStyle: "medium",
    timeStyle: "short",
  });
function stamp(data: TwinData | undefined, id: Metric) {
  const row = data?.rows[id];
  return row?.at ? time(row.at) : (row?.day ?? "—");
}
function icon(id: Metric) {
  if (/sleep/i.test(id)) return Moon;
  if (/battery/i.test(id)) return Zap;
  if (/step|distance/i.test(id)) return Footprints;
  if (id === "stress") return Heart;
  return /heart|hrv/i.test(id) ? HeartPulse : Activity;
}
const stars = Array.from({ length: 36 }, (_, i) => ({
  left: ((i * 61) % 97) + 1 + "%",
  top: ((i * 73) % 97) + 2 + "%",
  animationDelay: -((i * 11) % 21) + "s",
  animationDuration: 13 + (i % 11) + "s",
  "--drift": (i % 2 ? -1 : 1) * (9 + (i % 20)) + "px",
}));
function Figure({
  pose,
  running: enabled,
  balanced,
}: Pick<State, "pose"> & { running: boolean; balanced: boolean }) {
  const { prefs } = useStudio();
  const mode = balanced ? "balanced" : prefs.motion === "full" ? "native" : "synced";
  const restWhenIdle = prefs.theme === "aurora" && prefs.motion === "system" && prefs.restTwin;
  const { stage, running } = useAmbientMotion(enabled, mode, restWhenIdle);
  return (
    <div className="tw-stage" data-motion={running} data-ambient={mode} ref={stage}>
      <div className="tw-stars" aria-hidden>
        {stars.map((style, i) => (
          <i key={i} style={style} />
        ))}
      </div>
      <div className="tw-orbits" aria-hidden>
        <i />
        <i />
      </div>
      <HomeTwinFigure running={running && !balanced} pose={pose} />
    </div>
  );
}
export function MetricRow({ id, state }: { id: Metric; state: State }) {
  const Icon = icon(id),
    value = state.data?.rows[id]?.value;
  const score = value != null && metrics[id][1] === "/ 100";
  const max =
    metrics[id][2] === 100 && id !== "oxygen"
      ? 100
      : id === "steps"
        ? state.data?.rows.stepGoal?.value
        : undefined;
  return (
    <span className="tw-measure" title={stamp(state.data, id)}>
      <Icon size={22} aria-hidden />
      <span>
        {metrics[id][0]}
        <strong>
          {score ? (
            <>
              {value.toLocaleString(undefined, { maximumFractionDigits: 1 })} <small>/ 100</small>
            </>
          ) : (
            displayValue(id, value, state.imperial)
          )}
        </strong>
        {max != null && max > 0 && value != null && (
          <i>
            <i style={{ width: Math.min(100, (value / max) * 100) + "%" }} />
          </i>
        )}
      </span>
    </span>
  );
}
function Pins({ state, change }: { state: State; change: (patch: Partial<State>) => void }) {
  const { pins, data } = state;
  const swap = (i: number, j: number) => {
    const next = [...pins];
    [next[i], next[j]] = [next[j], next[i]];
    change({ pins: next });
  };
  return (
    <>
      <div className="tw-between">
        <b>Personal status · {pins.length} / 6</b>
        <button onClick={() => change({ pins: state.trackerMetrics??defaults(data?.source ?? "garmin") })}>Reset metrics</button>
      </div>
      <div className="tw-pinned">
        {pins.map((id, i) => {
          const label = metrics[id][0];
          return (
            <div key={id}>
              <span>{label}</span>
              <button aria-label={"Move " + label + " up"} disabled={!i} onClick={() => swap(i, i - 1)}>
                <ArrowUp size={16} />
              </button>
              <button
                aria-label={"Move " + label + " down"}
                disabled={i === pins.length - 1}
                onClick={() => swap(i, i + 1)}
              >
                <ArrowDown size={16} />
              </button>
              <button
                aria-label={"Remove " + label}
                disabled={pins.length === 1}
                onClick={() => change({ pins: pins.filter((k) => k !== id) })}
              >
                <X size={16} />
              </button>
            </div>
          );
        })}
      </div>
      <label className="tw-label">
        Add a reading
        <select
          value=""
          disabled={pins.length >= 6}
          onChange={(e) => change({ pins: [...pins, e.target.value as Metric] })}
        >
          <option value="" disabled>
            {pins.length < 6 ? "Choose a metric" : "Remove a reading to add another"}
          </option>
          {[true, false].map((available) => (
            <optgroup key={String(available)} label={available ? "In this source" : "Other metrics"}>
              {metricIds
                .filter((id) => (!state.trackerMetrics||state.trackerMetrics.includes(id)) && !pins.includes(id) && Boolean(data?.rows[id]) === available)
                .map((id) => (
                  <option key={id} value={id}>
                    {metrics[id][0]}
                  </option>
                ))}
            </optgroup>
          ))}
        </select>
      </label>
      {state.trackerMetrics&&<small>Only selected metrics are stored. Reopen Source to choose a different set.</small>}
      <div className="tw-options">
        <label className="tw-label">
          Figure pose
          <select value={state.pose} onChange={(e) => change({ pose: e.target.value as State["pose"] })}>
            {TWIN_POSES.map((p) => (
              <option key={p.id} value={p.id}>
                {p.label}
              </option>
            ))}
          </select>
        </label>
        <label className="tw-label">
          Distance
          <select
            value={state.imperial ? "mi" : "km"}
            onChange={(e) => change({ imperial: e.target.value === "mi" })}
          >
            <option value="km">Kilometers</option>
            <option value="mi">Miles</option>
          </select>
        </label>
      </div>
      <p>Unavailable readings show a dash. Your choices save on this device.</p>
    </>
  );
}
export function HomeTwin({
  companyId,
  canAnimate = true,
  balanced = false,
  launcher = false,
  initialSource,
}: {
  companyId: string;
  canAnimate?: boolean;
  balanced?: boolean;
  launcher?: boolean;
  initialSource?:keyof typeof sources;
}) {
  const { prefs, masked } = useStudio();
  const [view] = useChoices("twin");
  const previewing = useWidgetPreview();
  const [state, set] = useState(initial);
  const [ready, setReady] = useState(false),
    [busy, setBusy] = useState(false),
    [error, fail] = useState("");
  const [page, show] = useState<Page>("Source");
  const [dialogOpen, toggleDialog] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null),
    card = useRef<HTMLElement>(null);
  const [visible, see] = useState(false);
  const [foreground, front] = useState(!document.hidden);
  const lock = useRef(false);
  const { data, pins, pose, paused } = state;
  const title = data?.manual
    ? "Manual readings"
    : data?.sample
      ? "Sample data"
      : data
        ? sources[data.source][0]
        : "";
  const running = canAnimate && ready && visible && foreground && !paused && !dialogOpen;
  const open = (tab: Page) => {
    show(tab);
    toggleDialog(true);
    dialog.current?.showModal();
    dialog.current?.scrollTo(0, 0);
  };
  useEffect(() => {
    let live = true;
    const load = () =>
      store(companyId)
        .then((s) => {
          if (live) {
            set(s);
            setReady(true);
          }
        })
        .catch(() => {
          if (live) fail("Enable local storage to save your Digital Twin.");
        });
    void load();
    const observer = new IntersectionObserver(([entry]) => see(entry.isIntersecting));
    if (!launcher) observer.observe(card.current!);
    const updates = new BroadcastChannel("atlas-twin-" + companyId);
    updates.onmessage = () => void load();
    const onVisible = () => {
      front(!document.hidden);
      if (!document.hidden && !lock.current) void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      live = false;
      updates.close();
      observer.disconnect();
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [companyId]);
  async function save(patch: Partial<State>) {
    const saved = await store(companyId, { ...state, ...patch });
    set(saved);
    const updates = new BroadcastChannel("atlas-twin-" + companyId);
    updates.postMessage("reload");
    updates.close();
  }
  async function run(action: () => Promise<void>) {
    if (lock.current || !ready) return;
    lock.current = true;
    setBusy(true);
    fail("");
    try {
      await action();
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError"))
        fail(
          e instanceof DOMException
            ? "File access paused. Link the file again or use Import."
            : e instanceof Error
              ? e.message
              : "Could not read the file.",
        );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const change = (patch: Partial<State>) => void run(() => save(patch));
  function refresh(manual: boolean) {
    if (data?.local)
      return void run(async () => {
        const next = await desktopReading(data.source, data.local);
        if(state.trackerMetrics && !state.trackerMetrics.some(id=>next.rows[id]))throw Error("No saved metrics found in this update. Check your source or choose new metrics.");
        if (manual || next.modified !== data.modified) await save({ data: next });
      });
    if (!data?.handle) return;
    const handle = data.handle;
    void run(async () => {
      if (manual && "requestPermission" in handle && typeof handle.requestPermission === "function") {
        if ((await handle.requestPermission({ mode: "read" })) !== "granted")
          throw Error("Read access denied. Link the file again.");
      }
      const f = await handle.getFile();
      if (!data.capture && !manual && f.lastModified === data.modified) return;
      // Some sync providers preserve modification times. Only tiny, stamped
      // companion files need a content check even when that time is unchanged.
      if (data.capture && f.size > 8192) throw Error("The linked file changed format. Review it in Source.");
      const next = await readHealthFile(f, data.source);
      if (!acceptReadingUpdate(data, next, state.trackerMetrics)) return;
      await save({ data: { ...data, ...next, modified: f.lastModified, updated: Date.now() } });
    });
  }
  const lastCheck=useRef<{at:number;key:string}|undefined>(undefined);
  const refreshLatest = useRef(refresh);
  refreshLatest.current = refresh;
  useEffect(() => {
    if (masked || previewing || state.trackerManual || prefs.refresh === "manual" || !(data?.handle || data?.local) || !visible || !foreground || dialogOpen)
      return;
    const every=prefs.refresh==="slow"?1500000:300000;
    const key=[companyId,data.source,data.local??"file"].join("/");
    let timer:number;
    const check=()=>{
      const now=Date.now();
      const last=lastCheck.current?.key===key?lastCheck.current.at:0;
      const elapsed=now-Math.max(last,data.updated);
      const due=elapsed<0||elapsed>=every;
      if(due&&!document.hidden&&!dialog.current?.open&&!lock.current){
        lastCheck.current={at:now,key};
        refreshLatest.current(false);
      }
      timer=window.setTimeout(check,due?every:every-elapsed);
    };
    check();
    return ()=>window.clearTimeout(timer);
  }, [
    companyId,masked,previewing,state.trackerManual,data?.updated,
    prefs.refresh,
    visible,
    foreground,
    dialogOpen,
    data?.modified,
    data?.source,
    data?.local,
    !!data?.handle,
  ]);
  const poseIndex = TWIN_POSES.findIndex((p) => p.id === pose);
  const note = data?.manual
    ? "Personal log"
    : data?.sample
      ? "Illustrative readings only"
      : data?.handle || data?.local
        ? state.trackerManual||prefs.refresh === "manual"
          ? "Linked file · manual refresh"
          : "Linked file · checked every " + (prefs.refresh === "slow" ? 25 : 5) + " minutes while visible"
        : "Imported snapshot";
  const phone = data?.capture ? phoneReadingNote(data, !!data.handle) : "";
  const info = data
    ? [note, phone, "Saved to Atlas · "+time(data.updated), ...pins.map((id) => metrics[id][0] + " · " + stamp(data, id))].filter(Boolean).join("\n")
    : "";
  return (
    <section ref={card} className={launcher ? "st-stack" : "home-panel tw"} aria-label="Digital Twin">
      {launcher ? (
        <>
          {!initialSource && <p>{title || "Bring in readings from your tracker."}</p>}
          {data && (
            <small>
              {note} · Saved {time(data.updated)}
            </small>
          )}
          <button className="st-btn" onClick={() => open("Source")}>
            {initialSource?"Set up "+sources[initialSource][0]:"Manage wearables"}
          </button>
        </>
      ) : (
        <>
          <div className="tw-top">
            <h2>
              <HomePageLink to="personal">Your Digital Twin</HomePageLink>
            </h2>
            {view !== "metrics" && (
              <>
                <button
                  aria-label="Change pose"
                  title={"Change pose · " + TWIN_POSES[poseIndex].label}
                  onClick={() => change({ pose: TWIN_POSES[(poseIndex + 1) % TWIN_POSES.length].id })}
                >
                  <PersonStanding size={17} />
                </button>
                <button
                  disabled={!canAnimate}
                  aria-label={
                    !canAnimate ? "Motion off in display settings" : paused ? "Play motion" : "Pause motion"
                  }
                  title={paused ? "Play motion" : "Pause motion"}
                  onClick={() => change({ paused: !paused })}
                >
                  {paused ? <Play size={15} /> : <Pause size={15} />}
                </button>
              </>
            )}
            <button
              aria-label="Digital Twin settings"
              title="Digital Twin settings"
              onClick={() => open(data && !data.sample ? "Customize" : "Source")}
            >
              <Settings2 size={16} />
            </button>
          </div>
          <div className="tw-grid" data-view={view}>
            {view !== "metrics" && <Figure pose={pose} running={running} balanced={balanced} />}
            {view !== "figure" && (
              <div className="tw-status">
                <h3>Personal status</h3>
                {data ? (
                  <>
                    <div className="tw-rows">
                      {pins.map((id) => (
                        <button key={id} onClick={() => open("All readings")}>
                          <MetricRow state={state} id={id} />
                        </button>
                      ))}
                    </div>
                    <div className="tw-bottom">
                      <button onClick={() => open("Source")}>
                        {data.sample ? "Sample data · Connect" : title}
                      </button>
                      <button aria-label="Reading times" title={info} onClick={() => open("All readings")}>
                        <Info size={15} />
                      </button>
                    </div>
                  </>
                ) : (
                  <div className="tw-empty">
                    <Watch size={29} />
                    <strong>Bring in your readings</strong>
                    <p>Choose your sleep, energy and activity metrics.</p>
                    <button className="tw-primary" onClick={() => open("Source")}>
                      <Plus size={16} />
                      Add wearable
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        </>
      )}
      {error && (
        <button className="tw-error" onClick={() => open("Source")}>
          {error}
        </button>
      )}
      {!previewing &&
        createPortal(
          <dialog
            className="tw-dialog"
            aria-label="Digital Twin settings"
            ref={dialog}
            onClose={() => toggleDialog(false)}
          >
            <div className="tw-between">
              <h2>
                <Activity size={21} /> Digital Twin
              </h2>
              <button onClick={() => dialog.current?.close()} aria-label="Close settings">
                <X size={20} />
              </button>
            </div>
            <div className="tw-tabs">
              {pages.map((tab) => (
                <button
                  disabled={busy}
                  key={tab}
                  aria-pressed={tab === page}
                  onClick={() => {
                    fail("");
                    show(tab);
                  }}
                >
                  {tab}
                </button>
              ))}
            </div>
            <fieldset disabled={busy || !ready}>
              {page === "Source" && dialogOpen && (
                <WearableSetup initialSource={initialSource}
                  state={state}
                  save={save}
                  run={run}
                  refresh={() => refresh(true)}
                  clearError={() => fail("")}
                  done={() => dialog.current?.close()}
                />
              )}
              {page === "Customize" && <Pins state={state} change={change} />}
              {page === "All readings" &&
                (data ? (
                  <>
                    <div className="tw-between">
                      <b>{title}</b>
                      <button onClick={() => show("Customize")}>
                        Edit metrics <ChevronRight size={15} />
                      </button>
                    </div>
                    <p>
                      {note} · Saved {time(data.updated)}. {phone || "Dates below are measurement times or daily summaries from the source."}
                    </p>
                    <button
                      onClick={() => {
                        dialog.current?.close();
                        go("personal");
                      }}
                    >
                      Trends and manual log <ChevronRight size={14} />
                    </button>
                    {metricIds
                      .filter((id) => data.rows[id])
                      .map((id) => (
                        <div key={id} className="tw-line">
                          <div>
                            {metrics[id][0]}
                            <small>{stamp(data, id)}</small>
                          </div>
                          <b>{displayValue(id, data.rows[id]?.value, state.imperial)}</b>
                          <button
                            disabled={
                              (!pins.includes(id) && pins.length >= 6) ||
                              (pins.includes(id) && pins.length === 1)
                            }
                            aria-pressed={pins.includes(id)}
                            aria-label={"Show " + metrics[id][0]}
                            onClick={() =>
                              change({
                                pins: pins.includes(id) ? pins.filter((k) => k !== id) : [...pins, id],
                              })
                            }
                          >
                            {pins.includes(id) ? <Check size={16} /> : <Plus size={16} />}
                          </button>
                        </div>
                      ))}
                  </>
                ) : (
                  <button onClick={() => show("Source")}>
                    <CircleHelp size={17} /> Choose a source to see readings
                  </button>
                ))}
            </fieldset>
            {busy && <p role="status">Updating…</p>}
            {error && (
              <p role="alert" className="tw-error">
                {error}
              </p>
            )}
          </dialog>,
          document.body,
        )}
    </section>
  );
}
