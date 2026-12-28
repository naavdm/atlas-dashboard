import { useState, useEffect } from "react";
import { useStudio, useAction } from "./state";
import { store, type State } from "../components/home/twin-store";
import { sources, metricIds } from "@shared/wearables";
import { archiveReadings, latestReadings } from "@shared/health-history";

export function usePersonal(enabled = true) {
  const {
    workspace: { id },
  } = useStudio();
  const [value, set] = useState<State>();
  const a = useAction();
  useEffect(() => {
    if (!enabled) {
      set(undefined);
      return;
    }
    let live = true;
    const channel = new BroadcastChannel("atlas-twin-" + id);
    const refresh = async () => {
      try {
        const v = await store(id);
        if (live) set(v);
      } catch {
        if (live) a.setError("Enable local device storage and reopen Atlas.");
      }
    };
    void refresh();
    channel.onmessage = refresh;
    document.addEventListener("visibilitychange", refresh);
    return () => {
      live = false;
      channel.close();
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [id, enabled]);
  const save = (patch: Partial<State>, base = value) =>
    a.run(async () => {
      if (!base) throw Error("Read the latest values before saving.");
      const saved = await store(id, { ...base, ...patch });
      set(saved);
      const channel = new BroadcastChannel("atlas-twin-" + id);
      channel.postMessage("reload");
      channel.close();
    });
  return { value: enabled ? value : undefined, save, ...a };
}
export type Personal = ReturnType<typeof usePersonal>;
export function displayData(value: State) {
  const wearable = value.data && !value.data.manual && !value.data.sample ? value.data : undefined;
  const manual = !!value.useManual || !wearable;
  const name = manual ? "Manual log" : sources[wearable!.source][0];
  const log = manual ? (value.manualLog ?? []) : (value.history ?? archiveReadings([], wearable!.rows));
  const recent = latestReadings(log);
  const metric =
    value.trend ?? value.pins.find((k) => recent[k]) ?? metricIds.find((k) => recent[k]) ?? "sleepMinutes";
  return { manual, wearable, log, name, metric, recent };
}
