import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { quotaHistory, quotaWeek } from "@shared/quota-history";
import type { QuotaPoint } from "@shared/quota-pace";
import type { QuotaResult } from "../../quota";
import { useQueryClient } from "@tanstack/react-query";
import {
  clearedThrough,
  forgetQuota,
  quotaHistoryKey,
  readerMark,
  temporaryReader,
  watchBoundaries,
  type QuotaProvider,
} from "../../studio/quota-boundary";

function stored(key: string) {
  try {
    const raw = localStorage.getItem(key);
    return raw && raw.length < 640000 ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

// Opt-in collection reuses successful checks from the shared query cache.
// It never starts either reader, adds a polling interval or records a preview.
export function useQuotaArchive(id: string, enabled: boolean) {
  const client = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    return client.getQueryCache().subscribe((event) => {
      if (event.type !== "updated" || event.action.type !== "success") return;
      const [scope, name, workspace, tool] = event.query.queryKey;
      if (
        scope !== "atlas-home" ||
        name !== "quota" ||
        workspace !== id ||
        (tool !== "codex" && tool !== "claude")
      )
        return;
      const result = event.query.state.data as QuotaResult | undefined;
      const mark = readerMark(tool),
        clear = clearedThrough(id, tool);
      const after = Math.max(clear, Math.abs(mark));
      if (mark < 0 || temporaryReader(tool) || result?.status !== "ready" || result.at <= after) return;
      const key = quotaHistoryKey(id, tool);
      const rows = result.windows.map((w) => ({ ...w, at: result.at }));
      const values = quotaHistory(stored(key), rows, Date.now(), after, true).filter((p) => p.at > clear);
      if (!values.length) return;
      try {
        const encoded = JSON.stringify(values);
        if (localStorage.getItem(key) !== encoded) localStorage.setItem(key, encoded);
      } catch {
        /* The visible quota widget falls back to in-memory readings. */
      }
    });
  }, [client, id, enabled]);
}

export function useQuotaHistory(
  id: string,
  tool: QuotaProvider,
  now: number,
  result: QuotaResult | undefined,
  keep: boolean,
  preview: boolean,
  archive = false,
) {
  const key = quotaHistoryKey(id, tool);
  const mark = useSyncExternalStore(watchBoundaries, () => readerMark(tool));
  const clearAt = useSyncExternalStore(watchBoundaries, () => clearedThrough(id, tool));
  const temporary = useSyncExternalStore(watchBoundaries, () => temporaryReader(tool));
  const after = Math.max(clearAt, Math.abs(mark));
  const [history, update] = useState<QuotaPoint[]>([]);
  const [memoryOnly, setMemoryOnly] = useState(false);
  const [clearFailed, setClearFailed] = useState(false);
  // Only keep a second copy if persistence failed. Successful readers must
  // re-read the current history to avoid resurrecting another tab’s clear.
  const unpersisted = useRef<QuotaPoint[]>([]);
  useEffect(() => {
    const clear = () => {
      unpersisted.current = [];
      update([]);
    };
    if (!keep || mark < 0) {
      clear();
      return;
    }
    const read = () =>
      update(
        quotaHistory(stored(key), unpersisted.current, Date.now(), after, archive).filter(
          (p) => p.at > clearAt,
        ),
      );
    read();
    const sync = (e: StorageEvent) => {
      if (e.key === null || (e.key === key && e.newValue === null)) clear();
      else if (e.key === key) read();
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key, keep, mark, after, clearAt, archive]);

  useEffect(() => {
    if (!keep || preview || mark < 0 || result?.status !== "ready" || result.at <= after) return;
    // A native disconnect or a clear may happen between rendering and commit.
    if (mark !== readerMark(tool) || clearAt !== clearedThrough(id, tool)) return;
    const points = result.windows.map(({ minutes, used, reset }) => ({
      minutes,
      used,
      reset,
      at: result.at,
    }));
    const stamp = Date.now();
    const previous = quotaHistory(stored(key), unpersisted.current, stamp, after, archive).filter(
      (p) => p.at > clearAt,
    );
    const values = quotaHistory(previous, points, stamp, after, archive);
    update(values);
    if (temporary) {
      unpersisted.current = values;
      return;
    }
    try {
      const encoded = JSON.stringify(values);
      if (localStorage.getItem(key) !== encoded) localStorage.setItem(key, encoded);
      unpersisted.current = [];
      setMemoryOnly(false);
    } catch {
      unpersisted.current = values;
      setMemoryOnly(true);
    }
  }, [id, tool, key, result, keep, preview, after, clearAt, mark, temporary, archive]);

  const rows = useMemo(
    () =>
      keep && mark >= 0
        ? history.filter((p) => p.at > after && p.at <= now && p.at >= now - (archive ? 4 : 1) * quotaWeek)
        : [],
    [history, now, after, keep, mark, archive],
  );
  return {
    rows,
    disconnected: mark < 0,
    memoryOnly,
    clearFailed,
    after,
    temporary,
    earlier:
      keep &&
      history.some((p) => p.at > clearAt && p.at <= after && p.at >= now - (archive ? 4 : 1) * quotaWeek),
    clear: () => {
      unpersisted.current = [];
      update([]);
      setClearFailed(!forgetQuota(id, tool));
    },
  };
}
