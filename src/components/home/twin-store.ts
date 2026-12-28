import { defaults, metricIds, type Metric, type ReadingFile, type Readings, type Source } from "@shared/wearables";
import { archiveReadings, latestReadings, type HealthLog } from "@shared/health-history";
import type { TwinPose } from "./HomeTwinFigure";

export type TwinData = ReadingFile & {
  manual?: boolean;
  source: Source;
  updated: number;
  local?: "helper" | "collector" | "oura" | "whoop" | "polar";
  sample?: boolean;
  handle?: FileSystemFileHandle;
  modified?: number;
};
export type Preferences = {
  pose: TwinPose;
  paused: boolean;
  imperial: boolean;
  pins: Metric[];
};
// A single IndexedDB record per workspace. No export into layouts or server sync.
export type State = Preferences & {
  data?: TwinData;
  revision?: string;
  // Device-only controls. File handles and read preferences never cross devices.
  trackerMetrics?: Metric[];
  trackerLimit?: 7 | 30 | 90 | 366;
  trackerManual?: boolean;
  manualLog?: HealthLog;
  history?: HealthLog;
  trend?: Metric;
  useManual?: boolean;
};
export function initial(): State {
  return {
    pose: "confident",
    paused: matchMedia("(prefers-reduced-motion: reduce)").matches,
    imperial: false,
    pins: defaults("garmin"),
  };
}
// Preserve the user's order on a reconnect. Never pin a missing value on first use.
export function suggestPins(state: State, next: TwinData): Metric[] {
  const suggested = [...new Set([...defaults(next.source), ...metricIds])].filter((id) => next.rows[id]);
  const keep =
    state.data?.source === next.source && !state.data.sample && !next.sample
      ? state.pins.filter((id) => next.rows[id])
      : [];
  return keep.length ? keep : suggested.slice(0, 4);
}
export function withHistory(previous: State, next: State): State {
  // Tracker history is opt-in. Disconnects and device changes cannot accidentally
  // combine two different sources. The separate manual log belongs to the owner.
  const result = { ...next };
  if (result.data?.manual) {
    if (result.manualLog?.length) {
      result.data = {
        source: "other",
        manual: true,
        updated: result.data.updated,
        rows: latestReadings(result.manualLog),
      };
      result.pins = result.pins.filter((id) => result.data?.rows[id]);
      if (!result.pins.length) result.pins = metricIds.filter((id) => result.data?.rows[id]).slice(0, 4);
    } else result.data = undefined;
  }
  if(!result.data||result.data.sample||result.data.manual){
    delete result.trackerMetrics;
    delete result.trackerManual;
  } else if(result.trackerMetrics?.length){
    const rows:Readings={};
    for(const id of result.trackerMetrics){
      const value=result.data.rows[id];
      if(value)rows[id]=value;
    }
    result.data={...result.data,rows};
  }
  const current = result.data;
  if (
    !current ||
    current.sample ||
    current.manual ||
    (previous.data && (previous.data.source !== current.source || previous.data.manual))
  )
    delete result.history;
  else if (result.history) result.history = archiveReadings(result.history, current.rows).slice(-(result.trackerLimit??366));
  return result;
}
export function store(id: string, next?: State): Promise<State> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open("atlas-twin", 1);
    open.onupgradeneeded = () => open.result.createObjectStore("workspaces");
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const db = open.result,
        tx = db.transaction("workspaces", next ? "readwrite" : "readonly");
      const records = tx.objectStore("workspaces"),
        request = records.get(id);
      let result: State;
      request.onsuccess = () => {
        result = request.result ?? initial();
        if (next) {
          // A stale tab must never put back a disconnected file or its readings.
          if (result.revision !== next.revision) {
            tx.abort();
            return;
          }
          result = withHistory(result, { ...next, revision: crypto.randomUUID() });
          records.put(result, id);
        }
      };
      tx.oncomplete = () => {
        db.close();
        resolve(result);
      };
      tx.onabort = () => {
        db.close();
        reject(Error("Could not save. Reload this window and try again."));
      };
    };
  });
}
