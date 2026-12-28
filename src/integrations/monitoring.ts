import { execFile } from "node:child_process";
import { join } from "node:path";
import { promisify } from "node:util";
import { type ExternalItem, connectionPayload } from "../shared/connections";
import { counted } from "../shared/wording";
import { SourceFailure, clean, item, list, object, type Context } from "./common";

// Deliberately omit peer names, keys, addresses, user records, DNS and routes.
export function tailSummary(raw: unknown) {
  const value = object(raw);
  if (typeof value.BackendState !== "string")
    throw new SourceFailure("The Tailscale client did not report its state.");
  const states: Record<string, string> = {
    Running: "Running",
    NoState: "No state",
    NeedsLogin: "Sign in",
    NeedsMachineAuth: "Approval needed",
    Starting: "Starting",
    Stopped: "Stopped",
  };
  const name = Object.hasOwn(states, value.BackendState) ? states[value.BackendState] : "Unknown";
  const self = value.Self ? object(value.Self) : {};
  const ready = value.BackendState === "Running";
  const state = ready
    ? self.Online === true
      ? "passed"
      : self.Online === false
        ? "failed"
        : "unknown"
    : name === "Starting"
      ? "pending"
      : "unknown";
  const detail =
    ready && typeof self.Online === "boolean"
      ? self.Online
        ? "Control connected"
        : "Control offline"
      : name;
  const items = [item("status", "Tailscale", "control", { state, detail })];
  let summary = detail;
  if (value.Peer !== undefined && value.Peer !== null) {
    const peers = Object.values(object(value.Peer)).map(object);
    const known = peers.filter((v) => typeof v.Online === "boolean");
    const count = known.filter((v) => v.Online).length;
    const label = count + " / " + known.length + " online";
    if (known.length || !peers.length) {
      summary += " · " + label;
      items.push(item("status", "Peers", "peers", { detail: label, state: "unknown" }));
    }
    if (known.length !== peers.length)
      items.push(
        item("status", "Unknown peer state", "unknown", {
          detail: String(peers.length - known.length),
          state: "unknown",
        }),
      );
  }
  return connectionPayload.parse({ summary, items });
}
export async function tailscale(signal: AbortSignal) {
  const win = process.platform === "win32";
  const path = win
    ? join(
        process.env.ProgramW6432 || process.env.ProgramFiles || "C:\\Program Files",
        "Tailscale",
        "tailscale.exe",
      )
    : "/usr/bin/tailscale";
  try {
    const { stdout } = await promisify(execFile)(path, ["status", "--json"], {
      windowsHide: true,
      timeout: 6000,
      signal,
      maxBuffer: 4 * 1024 * 1024,
      encoding: "utf8",
      env: win ? { SystemRoot: process.env.SystemRoot } : {},
    });
    return tailSummary(JSON.parse(stdout));
  } catch {
    throw new SourceFailure(
      "Could not read Tailscale. Check the standard client installation and connection on this device.",
    );
  }
}
export async function prometheus({ get, warnings }: Context) {
  const response = object(await get("http://127.0.0.1:9090/api/v1/query?query=up&limit=2001"));
  if (response.status !== "success") throw new SourceFailure("Prometheus could not run the up query.");
  const data = object(response.data);
  if (data.resultType !== "vector") throw new SourceFailure("Expected an instant vector from Prometheus.");
  const rows = list(data.result);
  if (rows.length > 2000) warnings.push("Showing the first 2,000 returned scrape targets.");
  if (Array.isArray(response.warnings) && response.warnings.length)
    warnings.push("Prometheus returned a warning. Results may be partial.");
  const jobs = new Map<string, { up: number; down: number; other: number }>();
  let total = 0,
    up = 0;
  for (const entry of rows.slice(0, 2000)) {
    const metric = object(entry.metric);
    const name = clean(metric.job, 120) || "Unlabelled job";
    const g = jobs.get(name) ?? { up: 0, down: 0, other: 0 };
    const v = Array.isArray(entry.value) ? entry.value[1] : null;
    if (v === "1" || v === 1) {
      g.up++;
      up++;
    } else if (v === "0" || v === 0) g.down++;
    else g.other++;
    jobs.set(name, g);
    total++;
  }
  const items: ExternalItem[] = [];
  for (const [name, g] of jobs)
    items.push(
      item("status", name, name, {
        state: g.down ? "failed" : g.other ? "unknown" : "passed",
        detail:
          g.up + " / " + (g.up + g.down + g.other) + " up" + (g.other ? " · " + g.other + " unknown" : ""),
      }),
    );
  return { summary: up + " of " + counted(total, "scrape target") + " up", items };
}
export function kumaSummary(page: unknown, heartbeats: unknown, url: string) {
  const groups = list(object(page).publicGroupList);
  const recent = object(object(heartbeats).heartbeatList);
  const items: ExternalItem[] = [];
  const seen = new Set<string>();
  for (const group of groups) {
    for (const monitor of list(group.monitorList)) {
      const id = clean(monitor.id, 24);
      if (!/^\d+$/.test(id)) throw new SourceFailure("The status page did not return monitor IDs.");
      if (seen.has(id)) continue;
      seen.add(id);
      const records = recent[id] ? list(recent[id]) : [];
      const last = records.at(-1),
        code = last?.status;
      const state = code === 1 ? "passed" : code === 0 ? "failed" : code === 2 ? "pending" : "unknown";
      const label =
        code === 1
          ? "Up"
          : code === 0
            ? "Down"
            : code === 2
              ? "Pending"
              : code === 3
                ? "Maintenance"
                : "No result";
      const ping =
        code === 1 && typeof last?.ping === "number" && last.ping >= 0
          ? " · " + Math.round(last.ping) + " ms"
          : "";
      items.push(item("status", monitor.name, id, { state, detail: label + ping, url }));
    }
  }
  return {
    summary:
      items.filter((i) => i.state === "passed").length +
      " of " +
      counted(items.length, "public monitor") +
      " up",
    items,
  };
}
