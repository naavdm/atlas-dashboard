import { useState } from "react";
import { Download, HeartPulse, Plus, Upload, Watch } from "lucide-react";
import { counted } from "@shared/wording";
import {
  type HealthLog,
  historyCSV,
  latestReadings,
  recordDays,
  parseDailyLog,
  validMeasurement,
} from "@shared/health-history";
import { displayValue, metricIds, metrics, sources, type Metric } from "@shared/wearables";
import { usePersonal, displayData, type Personal } from "./personal-data";
import { HomeTwin } from "../components/home/HomeTwin";
import { useChoices } from "../components/home/widget-options";
import { Card, Jump, Row } from "./Card";
import { Trend } from "./Charts";
import { useStudio, dayLabel, shift } from "./state";
import { SaveForm, Title, Panel, ErrorLine, Modal, Fold, FormActions, Segments } from "./ui";
import { download } from "./analytics";

function readings(log: HealthLog, id: Metric, start: string, today: string) {
  return log.flatMap(({ day, values }) =>
    values[id] !== undefined && day >= start && day <= today
      ? [{ day, label: dayLabel(day), name: dayLabel(day, true), value: values[id]! }]
      : [],
  );
}
function Measurement({
  manager,
  day,
  id,
  close,
}: {
  manager: Personal;
  day: string;
  id: Metric;
  close: () => void;
}) {
  const { today } = useStudio();
  const [base] = useState(manager.value!);
  const [key, pick] = useState(id);
  const [date, stamp] = useState(day);
  const [n, set] = useState(String(base.manualLog?.find((r) => r.day === day)?.values[id] ?? ""));
  const [error, warn] = useState("");
  const old = base.manualLog ?? [];
  const row = old.find((r) => r.day === date);
  const exists = row?.values[key] !== undefined;
  async function submit(remove = false) {
    if (!remove && (!n || !validMeasurement(key, Number(n))))
      return warn("Enter a valid " + metrics[key][0].toLowerCase() + " value.");
    const manualLog = remove
      ? old
          .map((r) => {
            if (r.day !== date) return r;
            const values = { ...r.values };
            delete values[key];
            return { ...r, values };
          })
          .filter((r) => Object.keys(r.values).length)
      : recordDays(old, [{ day: date, values: { [key]: Number(n) } }]);
    if (!remove && !manualLog.some((r) => r.day === date))
      return warn("Only the latest 366 measurement days are retained.");
    const data = base.data?.manual ? { ...base.data, updated: Date.now() } : base.data;
    if (await manager.save({ manualLog, data, trend: key, useManual: true }, base)) close();
  }
  return (
    <Modal title="Personal measurement" close={close} busy={manager.busy}>
      <SaveForm busy={manager.busy}
        className="st-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <label>
          Metric
          <select
            value={key}
            onChange={(e) => {
              const k = e.target.value as Metric;
              pick(k);
              set(String(row?.values[k] ?? ""));
            }}
          >
            {metricIds.map((k) => (
              <option key={k} value={k}>
                {metrics[k][0]}
              </option>
            ))}
          </select>
        </label>
        <label>
          Reading date
          <input
            type="date"
            min="2000-01-01"
            max={today}
            required
            value={date}
            onChange={(e) => {
              stamp(e.target.value);
              set(String(old.find((r) => r.day === e.target.value)?.values[key] ?? ""));
            }}
          />
        </label>
        <label>
          Value · {metrics[key][1]}
          <input
            data-focus
            type="number"
            step="any"
            min={0}
            max={metrics[key][2]}
            required
            value={n}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        <small>Saved in this browser’s manual log. One value per metric and day, up to 366 days.</small>
        <FormActions
          busy={manager.busy}
          error={error || manager.error}
          save={exists ? "Update reading" : "Save reading"}
          remove={exists ? () => void submit(true) : undefined}
          message="Remove this reading?"
        />
      </SaveForm>
    </Modal>
  );
}
function ImportLog({ manager, close }: { manager: Personal; close: () => void }) {
  const [base] = useState(manager.value!);
  const { today } = useStudio();
  const [log, set] = useState<HealthLog>([]);
  const [error, warn] = useState("");
  const next = recordDays(base.manualLog ?? [], log);
  const overlaps = log.filter((r) =>
    base.manualLog?.some(
      (b) => b.day === r.day && metricIds.some((k) => r.values[k] !== undefined && b.values[k] !== undefined),
    ),
  ).length;
  return (
    <Modal title="Import measurements" close={close} busy={manager.busy}>
      <div className="st-stack">
        <p>
          Daily CSV files stay on this device. Use a date column in YYYY-MM-DD format and numeric metric
          columns. Blank cells are ignored.
        </p>
        <Fold title="Column names and units">
          <code>date,steps,sleepMinutes,restingHeartRate</code>
          {metricIds.map((k) => (
            <div key={k} className="st-row">
              <span>{k}</span>
              <small>{metrics[k][1]}</small>
            </div>
          ))}
        </Fold>
        <label>
          Daily CSV
          <input
            type="file"
            accept=".csv,text/csv"
            onChange={async (e) => {
              set([]);
              warn("");
              const f = e.target.files?.[0];
              if (!f) return;
              if (f.size > 1000000) return warn("Choose a CSV smaller than 1 MB.");
              try {
                set(parseDailyLog(await f.text(), today));
              } catch (e) {
                warn(e instanceof Error ? e.message : "Unable to open CSV.");
              }
            }}
          />
        </label>
        {!!log.length && (
          <p>
            {counted(log.length, "date")} · {overlaps} with matching values to replace. The latest{" "}
            {counted(next.length, "date")} will be kept.
          </p>
        )}
        <ErrorLine error={error || manager.error} />
        <button
          className="st-btn primary"
          disabled={!log.length || manager.busy}
          onClick={async () => {
            const data = base.data?.manual ? { ...base.data, updated: Date.now() } : base.data;
            if (await manager.save({ manualLog: next, data, useManual: true }, base)) close();
          }}
        >
          Merge into manual log
        </button>
      </div>
    </Modal>
  );
}
export function PersonalPage() {
  const m = usePersonal(),
    v = m.value;
  const [period, choose] = useState<"7" | "30" | "90" | "366">("30");
  const [editing, edit] = useState<string>();
  const [importing, show] = useState(false),
    [clear, confirm] = useState<"manual" | "tracker" | "everything" | "shorten">();
  const { today, workspace, prefs,configure } = useStudio();
  const [cutoff,setCutoff]=useState<7|30|90|366>(366);
  if (!v) return <>{m.error ? <ErrorLine error={m.error} /> : <p>Loading personal log…</p>}</>;
  const { manual, log, name, wearable, metric } = displayData(v);
  const rows = readings(log, metric, shift(today, 1 - Number(period)), today);
  const format = (n: number) => displayValue(metric, n, v.imperial);
  const current = rows.at(-1);
  const average = rows.reduce((n, r) => n + r.value, 0) / rows.length;
  const entries = metricIds.filter((k) => log.some((d) => d.values[k] !== undefined));
  const selectables = entries.includes(metric) ? entries : [metric, ...entries];
  const manuallyLinked = !!v.data?.manual;
  return (
    <>
      <Title
        help
        icon={HeartPulse}
        title="Personal"
        tools={
          <>
            <button className="st-btn" onClick={() => show(true)}>
              <Upload size={15} />
              Import CSV
            </button>
            <button
              className="st-btn"
              disabled={!log.length}
              onClick={() => download("atlas-personal-" + today + ".csv", historyCSV(log), "text/csv")}
            >
              <Download size={15} />
              Export CSV
            </button>
            <button className="st-btn primary" onClick={() => edit(today)}>
              <Plus size={16} />
              Log reading
            </button>
          </>
        }
      >
        Personal measurements on this device. New entries never trigger a request to your wearable.
      </Title>
      <ErrorLine error={m.error} />
      <div className="st-split asym">
        <div className="st-stack">
          <Panel
            title="Trends"
            tools={
              <Segments
                values={{ 7: "7 days", 30: "30 days", 90: "90 days", 366: "Year" }}
                value={period}
                label="Personal period"
                select={choose}
              />
            }
          >
            <div className="st-fields">
              <label>
                Data source
                <select
                  disabled={m.busy || !wearable}
                  value={manual ? "manual" : "wearable"}
                  onChange={(e) => void m.save({ useManual: e.target.value === "manual", trend: undefined })}
                >
                  {wearable && <option value="wearable">{sources[wearable.source][0]}</option>}
                  <option value="manual">Manual log</option>
                </select>
              </label>
              <label>
                Home trend
                <select
                  value={metric}
                  disabled={!entries.length || m.busy}
                  onChange={(e) => void m.save({ trend: e.target.value as Metric })}
                >
                  {selectables.map((k) => (
                    <option key={k} value={k}>
                      {metrics[k][0]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {current ? (
              <>
                <div className="st-between">
                  <strong>
                    {format(current.value)} · {current.label}
                  </strong>
                  <small>
                    Mean · {format(average)} across {counted(rows.length, "day")}
                  </small>
                </div>
                {rows.length > 1 && (
                  <Trend data={rows} title={metrics[metric][0] + " readings"} format={format} />
                )}
              </>
            ) : (
              <p>
                No {metrics[metric][0].toLowerCase()} entries in this range. Log a reading or connect your
                tracker.
              </p>
            )}
            <small>{name} · Only recorded dates appear. The Sleep and Health cards follow this source.</small>
          </Panel>
          <Panel title="Reading history">
            <div className="st-history">
              {rows
                .slice()
                .reverse()
                .map((r) => (
                  <div className="st-row" key={r.day}>
                    <span className="grow">{r.name}</span>
                    <strong>{format(r.value)}</strong>
                    {manual && (
                      <button className="st-link" onClick={() => edit(r.day)}>
                        Edit
                      </button>
                    )}
                  </div>
                ))}
              {!rows.length && <small>Nothing recorded in this period.</small>}
            </div>
          </Panel>
        </div>
        <div className="st-stack">
          <Panel title="Digital Twin" icon={Watch}>
            <HomeTwin companyId={workspace.id} launcher />
            {!wearable && !v.data?.sample && !manuallyLinked && !!v.manualLog?.length && (
              <button
                className="st-btn"
                disabled={m.busy}
                onClick={() =>
                  void m.save({
                    data: {
                      source: "other",
                      manual: true,
                      updated: Date.now(),
                      rows: latestReadings(v.manualLog!),
                    },
                  })
                }
              >
                Show manual readings on Twin
              </button>
            )}
            {wearable&&(wearable.handle||wearable.local)&&<div className="st-stack">
              <label className="st-check">
                <input type="checkbox" checked={!!v.trackerManual} disabled={m.busy}
                  onChange={e=>void m.save({trackerManual:e.target.checked})}/>
                Only check my tracker file on request
              </label>
              <small>{prefs.refresh==="manual"?"Automatic refresh is off in Settings.":v.trackerManual?"Use Refresh file in Manage wearables.":"Automatic checks run only while the Digital Twin is visible."} The exporter runs separately.</small>
            </div>}
            {wearable && !v.history && (
              <button
                className="st-btn"
                disabled={m.busy}
                onClick={() => void m.save({ history: [], useManual: false, trend: undefined })}
              >
                Keep tracker history on this device
              </button>
            )}
            {wearable && (
              <small>
                {v.history
                  ? "History on · " + counted(v.history.length, "date")
                  : "History off · latest snapshot only"}
                . Only one reading per metric and date is retained on import or refresh. Disconnecting or
                changing providers clears tracker history.
              </small>
            )}
          </Panel>
          <Panel title="Privacy">
            <p>
              Both logs are kept in this browser, up to 366 dates each. Device backups only include personal
              readings if you select them. CSV exports are unencrypted.
            </p>
            {wearable&&v.trackerMetrics&&<small>Only {counted(v.trackerMetrics.length,"metric")} saved per update. Choose the file again to change this.</small>}
            {wearable&&v.history&&<label>Tracker history limit
              <select value={v.trackerLimit??366} disabled={m.busy} onChange={e=>{
                const limit=Number(e.target.value) as typeof cutoff;
                if((v.history?.length??0)>limit){setCutoff(limit);confirm("shorten")}
                else void m.save({trackerLimit:limit});
              }}>
                {[7,30,90,366].map(x=><option key={x} value={x}>Latest {x} recorded dates</option>)}
              </select>
            </label>}
            {!!v.history && (
              <button className="st-link danger" onClick={() => confirm("tracker")}>
                Turn off and clear tracker history
              </button>
            )}
            {!!v.manualLog?.length && (
              <button className="st-link danger" onClick={() => confirm("manual")}>
                Clear manual log
              </button>
            )}
            {(!!v.data||!!v.manualLog?.length||!!v.history?.length)&&<button className="st-link danger" onClick={()=>confirm("everything")}>Remove all readings on this device</button>}
          </Panel>
        </div>
      </div>
      {editing && <Measurement manager={m} day={editing} id={metric} close={() => edit(undefined)} />}
      {importing && <ImportLog manager={m} close={() => show(false)} />}
      {clear && (
        <Modal compact title="Clear personal history?" close={() => confirm(undefined)} busy={m.busy}>
          <div className="st-stack">
            <p>
              {clear==="everything"?"Remove this workspace’s tracker snapshot, link, history and manual log from this browser? Personal insights will turn off. Files, recovery points and other devices stay unchanged. Manage readings saved in copies under Settings → Backup and recovery.":
               clear==="shorten"?"Keep the latest "+cutoff+" recorded dates and remove "+counted((v.history?.length??0)-cutoff,"older date")+"? The current snapshot stays.":clear === "manual"
                ? "Remove all manual readings and any manual Twin display?"
                : "Turn off history and remove past tracker readings? Your latest linked snapshot stays."}{" "}
              Existing backup files stay intact.
            </p>
            <ErrorLine error={m.error} />
            <button
              className="st-btn danger"
              disabled={m.busy}
              onClick={async () => {
                if (
                  await m.save(
                    clear==="everything"?{data:undefined,history:undefined,manualLog:undefined,trend:undefined,useManual:false,trackerLimit:undefined}:
                    clear==="shorten"?{trackerLimit:cutoff}:clear === "manual"
                      ? { manualLog: undefined, useManual: false, trend: undefined }
                      : { history: undefined },
                  )
                )
                  {
                    if(clear==="everything")configure({personalInsights:false,hiddenInsights:prefs.hiddenInsights.filter(key=>!key.includes(":personal-"))});
                    confirm(undefined);
                  }
              }}
            >
              Confirm removal
            </button>
          </div>
        </Modal>
      )}
    </>
  );
}

export function HealthCard({ sleep = false }: { sleep?: boolean }) {
  const id = sleep ? "sleep" : "health";
  const { today } = useStudio();
  const choices = useChoices(id);
  const days = Number(choices[0]);
  const { value: v, error } = usePersonal();
  if (!v)
    return (
      <Card id={id} page="personal">
        <small>{error || "Reading this device…"}</small>
      </Card>
    );
  const { name, metric, log } = displayData(v);
  const key = sleep ? "sleepMinutes" : metric;
  const rows = readings(log, key, shift(today, 1 - days), today),
    current = rows.at(-1);
  const format = (n: number) => displayValue(key, n, v.imperial);
  return (
    <Card id={id} page="personal" tools={<small>{days} days</small>}>
      {current ? (
        <>
          <small>
            {name} · {current.label}
          </small>
          <div className="ac-highlight">
            <b>{format(current.value)}</b>
            {metrics[key][0]}
          </div>
          {!choices.includes("chart:off") && rows.length > 1 && (
            <Trend title={metrics[key][0] + " by day"} height={72} data={rows} format={format} />
          )}
          {!choices.includes("mean:off") && rows.length > 1 && (
            <Row title={counted(rows.length, "recorded day")}>
              Mean · {format(rows.reduce((n, r) => n + r.value, 0) / rows.length)}
            </Row>
          )}
        </>
      ) : (
        <Jump page="personal">No recent readings · Personal</Jump>
      )}
    </Card>
  );
}
