import { openBackup, protectBackup, workspaceHeader as magic } from "../shared/backup-envelope";
import { focusTarget, selectFocusTarget } from "./focus-project";
import { signalDevice, watchDevice } from "./watch-device";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import { counted } from "@shared/wording";
import { maxBackup, portableSchema, type Portable } from "@shared/recovery";
import { metricIds, metrics, sources, type Source } from "@shared/wearables";
import { daysSchema } from "@shared/health-history";
import { day } from "@shared/planner";
import { upgradeLayout } from "@shared/atlas-home-preferences";
import { storageKey } from "../components/home/home-layout";
import { store } from "../components/home/twin-store";
import { prefsKey, savedPreferences, type Preferences } from "./state";

// AES-GCM authenticates both the payload and version. The salt and IV are fresh
// on every export and never contain a workspace identifier.
const encoder = new TextEncoder();
const twin = z
  .object({
    pose: z.enum(["confident", "casual", "arms-crossed"]),
    paused: z.boolean(),
    imperial: z.boolean(),
    pins: z
      .array(z.enum(metricIds))
      .min(1)
      .max(6)
      .refine((ids) => new Set(ids).size === ids.length),
    manualLog: daysSchema.optional(),
    history: daysSchema.optional(),
    trend: z.enum(metricIds).optional(),
    useManual: z.boolean().optional(),
    data: z
      .object({
        manual: z.boolean().optional(),
        updated: z.number().int().min(0).max(8640000000000000),
        source: z.enum(Object.keys(sources) as Source[]),
        rows: z
          .partialRecord(
            z.enum(metricIds),
            z
              .object({ value: z.number().min(0), day, at: z.string().datetime({ offset: true }).optional() })
              .strict(),
          )
          .refine((rows) => metricIds.every((id) => !rows[id] || rows[id].value <= metrics[id][2])),
      })
      .strict()
      .optional(),
  })
  .strict();
const device = z
  .object({
    prefs: savedPreferences,
    note: z.string().max(2000),
    focusProject: z.string().max(48),
    focusProjectId: z.string().uuid().optional(),
    focusAutoSave: z.boolean().optional(),
    twin: twin.optional(),
  })
  .strict();
type Device = z.infer<typeof device>;
const contents = z.object({ archive: portableSchema, device }).strict();
export type BackupContents = z.infer<typeof contents>;

function hasReadings({ twin }: Device) {
  return !!(twin?.data || twin?.manualLog?.length || twin?.history?.length);
}

export function archiveInfo({ archive, device }: BackupContents) {
  const { todos, planner, deadlines } = archive;
  const { note } = device;
  const items = [
    counted(todos.items.length, "task"),
    counted(todos.projects?.length ?? 0, "project"),
    counted(planner.notes.length, "note"),
    note && "Quick note",
    planner.goals.length && counted(planner.goals.length, "goal"),
    planner.routines.length && counted(planner.routines.length, "routine"),
    planner.events.length && counted(planner.events.length, "event"),
    deadlines.items.length && counted(deadlines.items.length, "deadline"),
    planner.time.length && counted(planner.time.length, "time entry", "time entries"),
    planner.usage.length && counted(planner.usage.length, "usage record"),
    planner.widgets.length && counted(planner.widgets.length, "custom widget"),
  ];
  return { personal: hasReadings(device), summary: items.filter(Boolean).join(" · ") };
}

// A local point or a file can contain history even without a current reading.
// Only the Twin display choices carry over unless the owner opts in again.
export function importDevice({ device }: Pick<BackupContents, "device">, readings: boolean): Device {
  if (readings || !device.twin) return device;
  const { pose, paused, imperial, pins } = device.twin;
  return { ...device, twin: { pose, paused, imperial, pins } };
}

export async function collectDevice(id: string, prefs: Preferences, readings: boolean) {
  const target = focusTarget(id);
  const v: Device = {
    // Ask again before displaying personal facts on any restored device.
    prefs: { ...prefs, hiddenInsights: [], personalInsights: false, desktopAlerts: false },
    note: localStorage.getItem("atlas.note:" + storageKey(id)) ?? "",
    focusProject: target.name,
    focusProjectId: target.id,
    focusAutoSave: localStorage.getItem("atlas.focus-save:" + id) !== "off",
  };
  try {
    const { pose, paused, imperial, pins, data, history, manualLog, trend, useManual } = await store(id);
    v.twin = { pose, paused, imperial, pins };
    if (readings) {
      Object.assign(v.twin, { history, manualLog, trend, useManual });
      if (data && !data.sample)
        v.twin.data = { updated: data.updated, source: data.source, rows: data.rows, manual: data.manual };
    }
  } catch {
    if (readings) throw Error("Check access to the Digital Twin and retry.");
  }
  return device.parse(v);
}
export async function writeDevice(id: string, value: Device) {
  const v = device.parse(value);
  if (v.twin) await store(id, v.twin);
  localStorage.setItem(
    prefsKey(id),
    JSON.stringify({ ...v.prefs, hiddenInsights: [], personalInsights: false, desktopAlerts: false }),
  );
  if (v.note) localStorage.setItem("atlas.note:" + storageKey(id), v.note);
  selectFocusTarget(id, v.focusProject, v.focusProjectId);
  if (v.focusAutoSave !== undefined)
    localStorage.setItem("atlas.focus-save:" + id, v.focusAutoSave ? "on" : "off");
}
const pointTopic = "atlas-device-recovery";

function transact<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => () => T) {
  return new Promise<T>((resolve, reject) => {
    const fail = () => reject(Error("Check access to device backups and retry."));
    const open = indexedDB.open(pointTopic, 1);
    let blocked = false;
    open.onerror = fail;
    open.onblocked = () => {
      blocked = true;
      fail();
    };
    open.onupgradeneeded = () => {
      if (blocked) open.transaction?.abort();
      else open.result.createObjectStore("points");
    };
    open.onsuccess = () => {
      const db = open.result;
      try {
        if (blocked) return;
        const tx = db.transaction("points", mode);
        tx.onabort = fail;
        const read = work(tx.objectStore("points"));
        tx.oncomplete = () => {
          try {
            resolve(read());
          } catch {
            fail();
          }
        };
      } catch {
        fail();
      } finally {
        // Closing waits for this transaction and releases the connection even
        // on a synchronous IndexedDB error or a subsequently blocked request.
        db.close();
      }
    };
  });
}

export async function devicePoint(id: string, value?: Device): Promise<Device | undefined> {
  const result = await transact(value ? "readwrite" : "readonly", (store) => {
    const op = value ? store.put(value, id) : store.get(id);
    return () => value ?? op.result;
  });
  return result === undefined ? undefined : device.parse(result);
}

// Work only on IDs from the active workspace's points. Read each record at
// most once without pulling every workspace's history into memory. Deletion
// uses one serializable transaction and strips only a known Twin record.
export async function pointReadings(ids: string[], remove = false) {
  const report = await transact(remove ? "readwrite" : "readonly", (store) => {
    const withReadings: string[] = [];
    let invalid = 0,
      index = 0;
    const next = () => {
      if (index === ids.length) return;
      const id = ids[index++];
      const request = store.get(id);
      request.onsuccess = () => {
        if (request.result !== undefined) {
          const saved = device.safeParse(request.result);
          if (!saved.success) invalid++;
          else if (hasReadings(saved.data)) {
            withReadings.push(id);
            if (remove) {
              // Preserve the exact preferences, Quick note and unknown legacy
              // preference fields. Only known reading fields are retired.
              const current = request.result;
              for (const key of ["history", "manualLog", "data", "trend", "useManual"])
                delete current.twin[key];
              store.put(current, id);
            }
          }
        }
        next();
      };
    };
    next();
    return () => ({ withReadings, invalid });
  });
  if (remove && report.withReadings.length) signalDevice(pointTopic);
  return report;
}

type ReviewPoint = { id: string; device?: Device; personal?: boolean; unavailable?: boolean };

// Never reintroduce a removed history from the memory of a second tab.
// Device records stay local. Keep a reviewed point only inside its dialog.
export async function deviceForRestore(point: ReviewPoint, readings: boolean) {
  if (!point.device) return;
  if (readings && point.personal) {
    const current = await devicePoint(point.id);
    if (!current || JSON.stringify(current.twin) !== JSON.stringify(point.device.twin))
      throw Error("Saved readings changed. Reopen this backup before restoring.");
    return importDevice({ device: current }, true);
  }
  return importDevice({ device: point.device }, false);
}

export function useDevicePoint(id?: string, change?: () => void) {
  const [point, setPoint] = useState<ReviewPoint>();
  const onChange = useRef(change);
  useEffect(() => {
    onChange.current = change;
  }, [change]);
  useEffect(() => {
    setPoint(undefined);
    if (!id) return;
    let active = true,
      generation = 0,
      previous: string | undefined;
    const load = async () => {
      const reading = ++generation;
      let next: ReviewPoint;
      try {
        const saved = await devicePoint(id);
        next = saved ? { id, device: saved, personal: hasReadings(saved) } : { id };
      } catch {
        next = { id, unavailable: true };
      }
      if (!active || reading !== generation) return;
      const value = JSON.stringify(next);
      if (previous === value) return;
      if (previous !== undefined) onChange.current?.();
      previous = value;
      setPoint(next);
    };
    const watch = watchDevice(pointTopic, load);
    void load();
    return () => {
      active = false;
      watch.close();
    };
  }, [id]);
  return point?.id === id ? point : undefined;
}

export async function pack(archive: Portable, value: Device, password: string) {
  const payload = encoder.encode(JSON.stringify(contents.parse({ archive, device: value })));
  if (payload.length > maxBackup - 2048) throw Error("The backup exceeds the file limit.");
  return protectBackup(payload, magic, password);
}
export async function unpack(file: File, password: string): Promise<BackupContents> {
  if (file.size > maxBackup || file.size < 52) throw Error("Choose an Atlas backup under 93 MB.");
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!magic.every((v, i) => bytes[i] === v))
    throw Error("Use a supported .atlas file. Layout files belong in Customize Home.");
  const body = await openBackup(bytes, magic, password);
  const result = contents.safeParse(JSON.parse(new TextDecoder().decode(body), upgradeLayout));
  if (!result.success) throw Error("Invalid or incompatible backup.");
  return result.data;
}
