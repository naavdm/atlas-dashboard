import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { connectionHealth } from "@shared/connection-health";
import { primeUsage, sourceKey } from "./usage-prime";
import { responsive } from "@shared/usage-steps";
import { workspaceRequest } from "../api/workspace";
import { calendarClock } from "../lib/zoned";
import {
  historyProtocol,
  guardedWatch,
  baselineWatch,
  summaryProtocol,
  sourceSummary,
  sourceWatch,
  decodeSources,
  type ConnectCommand,
  type Connections,
  type Connection,
  type ExternalItem,
} from "@shared/connections";
import { useStudio, useAction, endpoint, dateStamp } from "./state";

function useSourceReader() {
  const {
    workspace: { id },
    timeZone,
  } = useStudio();
  const client = useQueryClient();
  return async (history: boolean, previous?: Connections, cmd?: ConnectCommand, signal?: AbortSignal) => {
    const detail = sourceKey(id, true);
    const key = sourceKey(id);
    const summary = history && !cmd ? client.getQueryData<Connections>(key) : undefined;
    const cached = !history && !cmd ? client.getQueryData<Connections>(detail) : undefined;
    const response = await workspaceRequest(
      endpoint("connections", id),
      cmd ? "POST" : "GET",
      cmd,
      cmd ? 24000 : 10000,
      guardedWatch + sourceWatch(previous, (history ? historyProtocol : summaryProtocol) + baselineWatch),
    );
    const data = await responsive(decodeSources(response, previous), signal);
    if (!history) {
      // A reconnect on a different device can revoke a previously valid
      // source. Do not retain an earlier detail snapshot after learning this.
      if (cached && cached.version !== data.version && client.getQueryData(detail) === cached) {
        client.removeQueries({ queryKey: detail, type: "inactive" });
        void client.invalidateQueries({ queryKey: detail }, { cancelRefetch: false });
      }
      // An older server may return a complete, unprojected response.
      if (data.sources.some((s) => s.intervals || s.data?.usage.length))
        data.sources = data.sources.map(sourceSummary);
      return data;
    }
    if (data.sources.some((s) => s.usageSummary)) throw new Error("Missing usage history.");
    if (data !== previous) await primeUsage({ client, id, timeZone }, { sources: data }, signal);
    // A server restart can leave an open tab with a still-fresh summary
    // but no actual readings. Bring the scheduler up to date immediately
    // on a version change, without rolling back a concurrent summary read.
    if (summary && summary.version !== data.version && !signal?.aborted &&
        client.getQueryData(key) === summary) {
      void client.invalidateQueries({ queryKey: key, exact: true }, { cancelRefetch: false });
      void client.invalidateQueries({ queryKey: ["atlas-home", "todos", id] }, { cancelRefetch: false });
    }
    return data;
  };
}

// Keep the ordinary refresh scheduler, calendar, tasks and setup lightweight.
// A mounted usage consumer opts in to a distinct, fully validated history.
// This is the same offline-capable query policy used by other local stores.
export function useSources(enabled = true, history = false) {
  const {
    workspace: { id },
    prefs,
    masked,
  } = useStudio();
  const client = useQueryClient();
  const read = useSourceReader();
  return useQuery<Connections>({
    queryKey: sourceKey(id, history),
    enabled: enabled && !masked,
    queryFn: ({ queryKey, signal }) =>
      read(history, client.getQueryData<Connections>(queryKey), undefined, signal),
    // The watch protocol already preserves exact identities for unchanged
    // rows. A deep diff after a one-row prepend would walk every column.
    structuralSharing: false,
    staleTime: 12000,
    retry: false,
    refetchOnWindowFocus: !masked && prefs.refresh !== "manual",
  });
}
export const active = (data?: Connections) => data?.sources.filter((s) => s.config.enabled) ?? [];
export const incoming = (data?: Connections) =>
  active(data).flatMap((source) => source.data?.items.map((item) => ({ item, source })) ?? []);
export const isWork = (t: ExternalItem) => ["task", "issue", "review"].includes(t.kind);
export { connectionKey as externalKey } from "@shared/task-link";
export function statusOf(s: Connection) {
  // Without a workspace refresh preference, do not assume periodic reads.
  return connectionHealth(s, Date.now(), "manual").label;
}
// Only schedule a wake-up when a provider requires a delay. The workspace
// clock also corrects the display after a laptop wakes up.
export function useRetryGate(s: Connection) {
  const at = s.retryAt ?? 0;
  const [, wake] = useState(0);
  useEffect(() => {
    const ms = at - Date.now();
    if (ms <= 0) return;
    const timer = setTimeout(() => wake((n) => n + 1), ms + 20);
    return () => clearTimeout(timer);
  }, [at]);
  return at > Date.now();
}
export function retryStamp(at: number) {
  const available = Math.ceil(at / 1000) * 1000;
  const seconds = String(new Date(available).getUTCSeconds()).padStart(2, "0");
  return calendarClock.input(available).replace("T", " ") + ":" + seconds;
}
export function SourceNote({ source: s }: { source: Connection }) {
  const { now, prefs } = useStudio();
  const health = connectionHealth(s, now, prefs.refresh);
  const waiting = useRetryGate(s);
  return (
    <div className="st-source-note">
      <small className={health.needsAction ? "st-warn" : health.state === "connected" ? "st-good" : ""}>
        {health.label}
        {s.updated ? " · " + dateStamp(s.updated) : ""}
      </small>
      {s.error && s.config.enabled && <p className="st-warn">{s.error}</p>}
      {s.config.enabled && waiting && s.retryAt && (
        <small role="status">Next check available · {retryStamp(s.retryAt)}</small>
      )}
      {s.data?.warnings.map((w) => (
        <small key={w}>{w}</small>
      ))}
    </div>
  );
}
export function useConnectionAction() {
  const { workspace } = useStudio();
  const client = useQueryClient();
  const action = useAction();
  const read = useSourceReader();
  const key = sourceKey(workspace.id);
  const detail = sourceKey(workspace.id, true);
  const send = (cmd: ConnectCommand) =>
    action.run(async () => {
      try {
        const history = !!client.getQueriesData({ queryKey: detail, type: "active", exact: true }).length;
        const target = history ? detail : key;
        const previous = client.getQueryData<Connections>(target);
        const summary = client.getQueryData<Connections>(key);
        const data = await read(history, previous, cmd);
        await client.cancelQueries({ queryKey: key });
        if (client.getQueryData(target) !== previous || client.getQueryData(key) !== summary) {
          await client.invalidateQueries({ queryKey: key });
        } else {
          client.setQueryData(target, data);
          if (history) client.setQueryData(key, { ...data, sources: data.sources.map(sourceSummary) });
          else {
            // A view could have opened during a write. Re-read only an
            // active history, and release a closed (possibly revoked) one.
            client.removeQueries({ queryKey: detail, type: "inactive" });
            await client.invalidateQueries({ queryKey: detail });
          }
        }
        const id =
          cmd.action === "refresh" || cmd.action === "calendarVisibility"
            ? cmd.id
            : cmd.action !== "remove"
              ? cmd.config.id
              : null;
        if (
          (cmd.action === "remove" && (!previous || previous.sources.some(
            (s) => s.config.id === cmd.id && s.config.source === "gitlab",
          ))) || data.sources.some(
            (s) => s.config.id === id && (s.config.source === "gitlab" || s.data?.milestones.length || s.data?.items.some(isWork)),
          )
        )
          await client.invalidateQueries({ queryKey: ["atlas-home", "todos", workspace.id] });
      } catch (e) {
        await client.invalidateQueries({ queryKey: key });
        throw e;
      }
    });
  return { ...action, send };
}
// One refresh scheduler per visible workspace. The server coalesces other tabs.
// Snapshots never enter localStorage or the offline backup.
// A server restart forgets session credentials and cached data. A version
// check also picks up changes from other clients without re-reading every log.
export function useConnectionVersion(onEnter = false) {
  const client = useQueryClient();
  const {
    workspace: { id },
    prefs: { refresh },
    masked,
  } = useStudio();
  useEffect(() => {
    if (masked) return;
    let pending = false,
      live = true;
    async function check() {
      const key = sourceKey(id);
      const saved = client.getQueryData<Connections>(key);
      if (!saved || document.hidden || pending) return;
      pending = true;
      try {
        const reply = await workspaceRequest<{ version: string }>(endpoint("connection-version", id));
        if (live && reply.version !== saved.version && client.getQueryData(key) === saved) {
          client.removeQueries({ queryKey: sourceKey(id, true), type: "inactive" });
          // One source refresh can also update opted-in task fields or a
          // repository milestone. Tell open editors before they submit.
          await Promise.all([
            client.invalidateQueries({ queryKey: key }),
            client.invalidateQueries({ queryKey: ["atlas-home", "todos", id] }),
          ]);
        }
      } catch {
        /* Availability handles transport and workspace changes. */
      } finally {
        pending = false;
      }
    }
    if (onEnter) {
      void check();
      return () => {
        live = false;
      };
    }
    if (refresh === "manual") return;
    const timer = setInterval(() => void check(), refresh === "slow" ? 300000 : 60000);
    document.addEventListener("visibilitychange", check);
    return () => {
      live = false;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [id, refresh, onEnter, client, masked]);
}
export function ConnectionSync() {
  useConnectionVersion();
  const { now, prefs } = useStudio();
  const { data } = useSources();
  const { send, busy } = useConnectionAction();
  const attempted = useRef(new Map<string, { at: number; revision?: string }>());
  useEffect(() => {
    if (document.hidden || prefs.refresh === "manual" || busy || !data) return;
    const match = active(data).find((s) => {
      const mins = s.config.minutes;
      const attempt = attempted.current.get(s.config.id);
      const last = Math.max(s.checked ?? 0, attempt && attempt.revision === s.configRevision ? attempt.at : 0);
      return (
        mins > 0 &&
        (s.retryAt ?? 0) <= now &&
        s.auth !== "needed" &&
        now - last >= mins * (prefs.refresh === "slow" ? 5 : 1) * 60000
      );
    });
    if (!match) return;
    attempted.current.set(match.config.id, { at: Date.now(), revision: match.configRevision });
    void send({ action: "refresh", id: match.config.id, expectedRevision: match.configRevision, force: false });
  }, [now, prefs.refresh, busy, data]);
  return null;
}
