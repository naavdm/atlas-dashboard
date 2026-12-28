import type { z } from "zod";
import type { systemSchema } from "./connections";

type Host = z.infer<typeof systemSchema>;
export type HostSample = {
  at: number;
  cpu: number | null;
  memory: number | null;
  server: number | null;
  rss: number | null;
};
export type HostSnapshot = Host & { history?: HostSample[] };

// A query cache in one open workspace owns this series. It is never sent to
// the server, written to disk, shared across tabs or extrapolated across gaps.
export function hostSnapshot(status: Host, previous?: HostSnapshot): HostSnapshot {
  if (status.preview) return status;
  const retain =
    previous &&
    !previous.preview &&
    previous.platform === status.platform &&
    previous.cpus === status.cpus &&
    previous.uptime <= status.uptime &&
    previous.at <= status.at;
  const history =
    (retain ? previous.history : undefined)
      ?.filter((p) => p.at < status.at && status.at - p.at <= 3_600_000)
      .slice(-59) ?? [];
  const memory =
    status.memory && status.free !== null && status.free >= 0 && status.free <= status.memory
      ? Math.round((1 - status.free / status.memory) * 1000) / 10
      : null;
  history.push({
    at: status.at,
    cpu: status.cpu,
    memory,
    rss: status.rss,
    server: status.atlasCpu ?? null,
  });
  return { ...status, history };
}
