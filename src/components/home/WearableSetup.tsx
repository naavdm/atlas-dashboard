import { counted } from "@shared/wording";
import { calendarClock } from "../../lib/zoned";
import { useStudio } from "../../studio/state";
import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  Download,
  FileUp,
  FolderSync,
  Link2,
  LockKeyhole,
  RefreshCw,
  Smartphone,
  Trash2,
  Watch,
} from "lucide-react";
import {
  defaults,
  displayValue,
  metricIds,
  metrics,
  phoneReadingNote,
  readHealthFile,
  sources,
  type Metric,
  type Source,
} from "@shared/wearables";
import { suggestPins, type State, type TwinData } from "./twin-store";
import "./wearable-setup.css";

type LocalID = NonNullable<TwinData["local"]>;
type DesktopReader = {
  read: (
    id: "connect" | LocalID,
  ) => Promise<{ id: LocalID; rows: TwinData["rows"]; modified: number } | null>;
};
const local = (window as Window & { atlasWearable?: DesktopReader }).atlasWearable;
const pick = (
  window as Window & { showOpenFilePicker?: (options: object) => Promise<FileSystemFileHandle[]> }
).showOpenFilePicker;
const companion = document.querySelector('meta[name="atlas-android-test"]') !== null;

export async function desktopReading(source: Source, previous?: LocalID): Promise<TwinData> {
  const key = source === "garmin" ? "connect" : source;
  if (key !== "connect" && key !== "oura" && key !== "whoop" && key !== "polar")
    throw Error("Choose a supported local source.");
  const result = await local?.read(previous ?? key);
  if (!result)
    throw Error(
      "No saved " + sources[source][0] + " readings found here. Choose a file or set up your phone below.",
    );
  return { source, rows: result.rows, updated: Date.now(), local: result.id, modified: result.modified };
}

// Original, self-contained device marks. The chooser never contacts vendors or a CDN.
function Mark({ id }: { id: Source }) {
  const marks = {
    garmin: (
      <>
        <path fill="#38c9ff" stroke="none" d="M12 2 22 17h-5l-5-8-5 8H2z" />
        <path d="M7 21h10" />
      </>
    ),
    apple: (
      <>
        <rect x="5.5" y="4.5" width="13" height="15" rx="4" />
        <path d="M9 2h6m-6 20h6m5.5-14v3" />
        <path stroke="#ff718a" d="M9 12h1.5l1-2 1 4 1-2H15" />
      </>
    ),
    samsung: (
      <>
        <circle cx="12" cy="12" r="8" stroke="#799cff" />
        <path d="m8 4 1-2h6l1 2M8 20l1 2h6l1-2M12 8v4l3 2" />
      </>
    ),
    fitbit: (
      <g fill="#4dd5cb" stroke="none">
        {[0, 1, 2, 3, 4].flatMap((x) => {
          const d = Math.min(x, 4 - x);
          return Array.from({ length: 2 * d + 1 }, (_, y) => (
            <circle key={x + "-" + y} cx={3 + x * 4.5} cy={12 + (y - d) * 4.5} r={1 + x * 0.19} />
          ));
        })}
      </g>
    ),
    oura: (
      <>
        <circle r="8.5" cx="12" cy="12" stroke="#e1cfb9" strokeWidth="2.8" />
        <path d="M7.8 15a5 5 0 0 0 8.4 0" stroke="#aa9582" />
      </>
    ),
    whoop: <path stroke="#e2ecef" strokeWidth="2.3" d="m2 6 5 12 3-7M9 6l5 12 3-7m1-5h4l-2 5" />,
    polar: (
      <>
        <path d="M5 19V5h9a5 5 0 0 1 0 10h-4" stroke="#e4ecfa" strokeWidth="2.7" />
        <circle cx="14" cy="10" r="2.7" fill="#fc5975" stroke="none" />
      </>
    ),
    android: (
      <>
        <path d="M12 20 4 12A5 5 0 0 1 11 5l1 1" stroke="#3cd6ae" strokeWidth="3" />
        <path d="m12 6 1-1a5 5 0 0 1 7 7l-8 8" stroke="#6ab1ff" strokeWidth="3" />
        <path d="m8 11 4 4 4-4" stroke="#e7bd72" />
      </>
    ),
    other: <Watch size={22} x={1} y={1} />,
  };
  return (
    <svg
      className="ws-mark"
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      strokeWidth="1.7"
    >
      {marks[id]}
    </svg>
  );
}

const providers: Source[] = [
  "garmin",
  "apple",
  "samsung",
  "fitbit",
  "oura",
  "whoop",
  "polar",
  "android",
  "other",
];
const guides: Record<Source, [string, string, string]> = {
  garmin: [
    "Garmin Connect",
    "For Body Battery and stress, choose your Garmin summary files together or link an existing Atlas collector.",
    "Daily summary, sleep or Body Battery JSON · latest.json",
  ],
  apple: [
    "Apple Health",
    "On your iPhone, open Health, tap your profile and choose Export All Health Data. Unzip the download, then choose export.xml. For recurring updates, link a daily Health Auto Export summary.",
    "export.xml · Daily summary JSON",
  ],
  samsung: [
    "Samsung Health",
    "Allow Samsung Health to write readings to Health Connect. Choose your readings in Atlas Health on your Android phone.",
    "atlas-health.json",
  ],
  fitbit: [
    "Fitbit / Pixel Watch",
    "Allow your Fitbit or Google Health app to share with Health Connect, then export from Atlas Health. You can also use Fitbit sleep, activity and resting pulse files together.",
    "atlas-health.json · Fitbit JSON",
  ],
  android: [
    "Health Connect",
    "Choose which apps can share readings in Health Connect. Open Atlas Health and export only the readings you want to display.",
    "atlas-health.json",
  ],
  oura: [
    "Oura Ring",
    "Choose your Oura v2 daily readiness, sleep and activity files together, or link a single summary from an existing exporter.",
    "Oura v2 JSON · oura.json",
  ],
  whoop: [
    "WHOOP",
    "Unzip your WHOOP export and choose both files together. WHOOP v2 recovery, cycle and sleep files also work.",
    "physiological_cycles.csv · sleeps.csv · WHOOP JSON",
  ],
  polar: [
    "Polar",
    "Choose Polar AccessLink sleep and daily activity summaries together, or link one file that your exporter updates.",
    "AccessLink JSON · polar.json",
  ],
  other: [
    "Other tracker",
    "Use a daily CSV with a header such as date,steps,sleepMinutes and dates like 2026-10-12. You can also use an Atlas Health snapshot.",
    "Daily CSV · Atlas JSON",
  ],
};

const access:Record<Source,string>={
 garmin:"Atlas reads saved files. A separate local Garmin helper can refresh them from Garmin Connect. It uses an unofficial client. Direct Garmin Health API access requires approval.",
 apple:"HealthKit needs an authorized Apple app. Import a local export, or link a file from a trusted exporter on your iPhone. Atlas has no direct Apple Health sign-in.",
 android:"Atlas Health reads only the types you approve on Android 14 or newer. To keep a file updated, allow background reads on your phone.",
 samsung:"Your Galaxy Watch syncs to Samsung Health on your phone. The Android companion can read only what you share with Health Connect.",
 fitbit:"The Android companion reads permitted Health Connect records. Direct Google Health cloud access would require a separately authorized app.",
 oura:"For regular updates, use Health Connect or an authorized Oura v2 exporter. The optional helper requires an OAuth access token supplied separately.",
 whoop:"WHOOP exports work without an Atlas account. Scheduled file updates require a separate authorized exporter. The optional helper accepts a current WHOOP OAuth token.",
 polar:"Regular exports require an authorized Polar AccessLink client and a registered user, or the Health Connect route where supported.",
 other:"For a new export each day, configure a trusted exporter to update the same file. Only metrics in the Atlas format are recognized."
};
type Props = {
  initialSource?:Source;
  state: State;
  save: (patch: Partial<State>) => Promise<void>;
  run: (action: () => Promise<void>) => Promise<void>;
  refresh: () => void;
  clearError: () => void;
  done: () => void;
};
export function WearableSetup({ state, save, run, refresh, done, clearError, initialSource }: Props) {
  const { data } = state;
  const [device, choose] = useState<Source | null>(initialSource??null);
  const [pending, review] = useState<TwinData | null>(null);
  const [selected, pin] = useState<Metric[]>([]);
  const [selectedOnly, restrict]=useState(!!state.trackerMetrics?.length);
  const [confirm, ask] = useState(false);
  const input = useRef<HTMLInputElement>(null),
    heading = useRef<HTMLHeadingElement>(null);
  const visited = useRef(false);
  const step = pending ? 3 : device ? 2 : 1;
  useEffect(() => {
    if (visited.current) {
      heading.current?.focus({ preventScroll: true });
      heading.current?.closest("dialog")?.scrollTo(0, 0);
    }
    visited.current = true;
  }, [step]);
  const { prefs } = useStudio();
  const linked = data?.handle || data?.local;
  function preview(next: TwinData) {
    pin(suggestPins(state, next));
    restrict(!!state.trackerMetrics?.length || (!!next.capture && !data?.capture));
    review(next);
  }
  async function ingest(files: File[], handle?: FileSystemFileHandle) {
    if (!device || !files.length) return;
    if (files.length > 12) throw Error("Choose up to 12 related files together.");
    const rows: TwinData["rows"] = {};
    for (const file of files) {
      const { rows: batch, capture } = await readHealthFile(file, device);
      if (capture) {
        if (files.length > 1) throw Error("Choose one Atlas Health export at a time to keep phone totals together.");
        preview({ source: device, rows: batch, capture, updated: Date.now(), handle, modified: file.lastModified });
        return;
      }
      for (const id of metricIds) {
        const row = batch[id],
          old = rows[id];
        if (row && (!old || row.day > old.day || (row.day === old.day && (row.at ?? "") >= (old.at ?? ""))))
          rows[id] = row;
      }
    }
    preview({ source: device, rows, updated: Date.now(), handle, modified: files[0].lastModified });
  }
  const android =
    device && ["android", "samsung", "fitbit", "garmin", "other", "oura", "polar"].includes(device);
  const localDevice = device && local && ["garmin", "oura", "whoop", "polar"].includes(device);
  const isLive = pending?.handle || pending?.local;
  return (
    <div className="ws">
      {!device && data && (
        <div className="ws-status">
          <Mark id={data.source} />
          <div>
            <strong>
              {data.manual ? "Manual readings" : data.sample ? "Sample data" : sources[data.source][0]}
            </strong>
            <small>
              {data.manual
                ? "Personal log"
                : data.sample
                  ? "Preview only"
                  : linked
                    ? (state.trackerManual||prefs.refresh === "manual")
                      ? "Manual refresh"
                      : "Auto-check every " + (prefs.refresh === "slow" ? 25 : 5) + " min while visible"
                    : "Imported once"}
              {!data.sample &&
                " · Saved " +
                  new Date(data.updated).toLocaleString(undefined, {
                    timeZone: calendarClock.zone,
                    month: "short",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
            </small>
          </div>
          {linked && (
            <button aria-label="Refresh file" title="Check for changes" onClick={refresh}>
              <RefreshCw size={16} />
            </button>
          )}
          <button onClick={() => ask(!confirm)}>{data.sample ? "Clear sample" : "Disconnect"}</button>
        </div>
      )}
      {!device && data?.capture && <p role="status">{phoneReadingNote(data, !!linked)}</p>}
      {!device && confirm && data && (
        <div className="ws-confirm">
          <p>
            Disconnect the Digital Twin and remove its tracker snapshots from this device? Manual logs,
            backups and the original file stay intact. Stop automatic exports separately.
          </p>
          <button onClick={() => ask(false)}>Cancel</button>
          <button
            onClick={() =>
              void run(async () => {
                await save({ data: undefined });
                ask(false);
              })
            }
          >
            <Trash2 size={15} />
            Remove readings
          </button>
        </div>
      )}
      <ol className="ws-steps" aria-label="Wearable setup">
        {["Device", "Connect", "Readings"].map((label, i) => (
          <li key={label} aria-current={step === i + 1 ? "step" : undefined} data-reached={i < step}>
            <span>{i + 1 < step ? <Check size={12} /> : i + 1}</span>
            {label}
          </li>
        ))}
      </ol>
      <div className="ws-heading">
        {device && (
          <button
            aria-label="Back"
            onClick={() => {
              clearError();
              if (pending) review(null);
              else choose(null);
            }}
          >
            <ArrowLeft size={17} />
          </button>
        )}
        <h3 ref={heading} tabIndex={-1}>
          {pending
            ? "Choose your readings"
            : device
              ? guides[device][0]
              : data && !data.sample
                ? "Change your wearable"
                : "Choose your wearable"}
        </h3>
        {device && <Mark id={device} />}
      </div>
      {!device && (
        <>
          <div className="ws-providers">
            {providers.map((id) => (
              <button
                key={id}
                onClick={() => {
                  clearError();
                  ask(false);
                  choose(id);
                }}
              >
                <Mark id={id} />
                <span>{sources[id][0]}</span>
              </button>
            ))}
          </div>
          <div className="tw-help">
            <LockKeyhole size={16} />
            <span>Readings stay on this device. You can review them before saving.</span>
          </div>
        </>
      )}
      {device && !pending && (
        <>
          <p>{guides[device][1]}</p>
          <details className="ws-android ws-permission">
            <summary>How updates work <ChevronDown size={16}/></summary>
            <p>{access[device]}</p>
            <small>A one-time import stays unchanged. A linked file follows an exporter. Atlas never starts a measurement on your wrist.</small>
          </details>
          <div className="ws-methods">
            {localDevice && (
              <button
                aria-label={"Find local " + (device === "garmin" ? "Garmin" : sources[device][0]) + " data"}
                onClick={() => void run(async () => preview(await desktopReading(device)))}
              >
                <FolderSync />
                <span>
                  <strong>Find local {device === "garmin" ? "Garmin" : sources[device][0]} data</strong>
                  <small>Check this computer for an existing Atlas sync</small>
                </span>
                <ChevronRight />
              </button>
            )}
            {pick && (
              <button
                aria-label="Link a file"
                onClick={() =>
                  void run(async () => {
                    const [handle] = await pick.call(window, {
                      multiple: false,
                      types: [
                        {
                          description: "Wearable data",
                          accept: {
                            "application/json": [".json"],
                            "text/csv": [".csv"],
                            ...(device === "apple" ? { "application/xml": [".xml"] } : {}),
                          },
                        },
                      ],
                    });
                    await ingest([await handle.getFile()], handle);
                  })
                }
              >
                <Link2 />
                <span>
                  <strong>Link a file</strong>
                  <small>
                    {state.trackerManual || prefs.refresh === "manual"
                      ? "Use Refresh file to check for changes."
                      : "Atlas checks every " + (prefs.refresh === "slow" ? 25 : 5) + " minutes while visible."}
                    {" "}Your exporter must update the same file.
                  </small>
                </span>
                <ChevronRight />
              </button>
            )}
            <button aria-label="Import once" onClick={() => input.current?.click()}>
              <FileUp />
              <span>
                <strong>Import once</strong>
                <small>{guides[device][2]}</small>
              </span>
              <ChevronRight />
            </button>
          </div>
          <input
            ref={input}
            hidden
            type="file"
            multiple
            accept={device === "apple" ? ".xml,.json,.csv" : ".json,.csv"}
            onChange={(e) => {
              const files = Array.from(e.target.files ?? []);
              e.target.value = "";
              if (files.length) void run(() => ingest(files));
            }}
          />
          {!pick && (
            <p>To link a changing file, open Atlas in a desktop browser with file linking support.</p>
          )}
          {android && (
            <details className="ws-android" open={device === "android" || device === "samsung"}>
              <summary>
                <Smartphone size={16} />
                Use an Android phone
                <ChevronDown size={16} />
              </summary>
              <ol>
                <li>On Android 14 or newer, let your watch app share data with Health Connect.</li>
                <li>Check Health Connect’s app priorities. Totals can combine your phone and watch.</li>
                <li>
                  In Atlas Health, choose readings. For automatic updates, enable “Keep this file updated” and
                  allow background access. If a reading is missing, use Manage Health Connect access in Atlas Health.
                </li>
                <li>
                  Save to a private folder you can access on this computer. A synced folder may upload a copy.{" "}
                  {pick
                    ? "Link that same file here to follow updates."
                    : "Choose Import once here for a snapshot."}
                </li>
              </ol>
              {device === "garmin" && (
                <p>
                  Health Connect covers basics like sleep and steps. For Body Battery and stress, use a Garmin
                  snapshot.
                </p>
              )}
              {companion && (
                <a href="/atlas-health-test.apk" download>
                  <Download size={15} />
                  Atlas Health for Android · Test APK
                </a>
              )}
            </details>
          )}
        </>
      )}
      {pending && (
        <>
          <div className="ws-summary">
            <CircleCheck size={16} />
            {pending.sample ? "Sample data" : isLive ? "Linked file" : "One-time import"} ·{" "}
            {counted(Object.keys(pending.rows).length, "reading")} found
          </div>
          {pending.capture && <p role="status">{phoneReadingNote(pending, !!isLive)}</p>}
          {pending.capture && data?.capture && Date.parse(pending.capture.through) < Date.parse(data.capture.through) &&
            <p role="alert">This export is older than your saved totals. Saving it can replace newer values for the same day.</p>}
          <p>
            {pending.capture ? "Choose up to six in Home order." : "Select up to six in the order you want them on Home."}{" "}
            {data && !data.sample ? "Saving replaces the current readings and link." : ""}
          </p>
          <div className="ws-readings">
            {[...new Set([...defaults(pending.source), ...metricIds])]
              .filter((id) => pending.rows[id])
              .map((id) => {
                const i = selected.indexOf(id);
                return (
                  <button
                    key={id}
                    aria-pressed={i >= 0}
                    disabled={i < 0 && selected.length >= 6}
                    onClick={() => {
                      pin(i < 0 ? [...selected, id] : selected.filter((k) => k !== id));
                    }}
                  >
                    <span>{i >= 0 ? i + 1 : ""}</span>
                    <div>
                      {metrics[id][0]}
                      {!pending.capture && <small>{pending.rows[id]?.day}</small>}
                    </div>
                    <strong>{displayValue(id, pending.rows[id]?.value, state.imperial)}</strong>
                  </button>
                );
              })}
          </div>
          {!pending.sample&&<div className="ws-private">
            <label>
              <input type="checkbox" checked={selectedOnly} onChange={e=>restrict(e.target.checked)}/>
              Save only selected metrics
            </label>
            <small>
              {selectedOnly
                ? (isLive ? "Only numbered readings are kept, including on future updates." : "Only numbered readings are saved on this device.")
                : "Atlas saves all recognized metrics locally. The numbered ones appear on Home."}
              {!!state.history?.length && data?.source === pending.source && " Existing history stays in Personal for this source."}
              {!!state.history?.length && data?.source !== pending.source && " Changing source clears your saved tracker history."}
            </small>
          </div>}
          <div className="ws-finish">
            <span>{selected.length} of 6 selected</span>
            <button
              className="tw-primary"
              disabled={!selected.length}
              onClick={() =>
                void run(async () => {
                  await save({ data: pending, pins: selected, useManual:false,trend:undefined,
                    trackerMetrics:selectedOnly?[...selected]:undefined });
                  done();
                })
              }
            >
              {pending.sample ? "Use sample data" : "Save to Home"}
              <ArrowRight size={15} />
            </button>
          </div>
        </>
      )}
    </div>
  );
}
