import { cpus, networkInterfaces, freemem, platform, totalmem, uptime } from "node:os";
import { statfs } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import { type z } from "zod";
import type { systemSchema } from "./shared/connections";

function cpuSnapshot() {
  let total = 0,
    idle = 0;
  const cores = cpus();
  for (const { times } of cores) {
    total += times.idle + times.user + times.nice + times.sys + times.irq;
    idle += times.idle;
  }
  return { total, idle, cores: cores.length };
}
type Status = z.infer<typeof systemSchema>;
let cached: { until: number; value: Promise<Status> } | undefined;
function networks() {
  try {
    const adapters = Object.values(networkInterfaces())
      .map((a) => a?.filter((n) => !n.internal) ?? [])
      .filter((a) => a.length);
    return {
      adapters: adapters.length,
      ipv4: adapters.filter((a) => a.some((n) => n.family === "IPv4")).length,
      ipv6: adapters.filter((a) => a.some((n) => n.family === "IPv6")).length,
    };
  } catch {
    return null;
  }
}
async function sample(dir: string): Promise<Status> {
  const before = cpuSnapshot();
  const processStart = process.cpuUsage();
  const started = process.hrtime.bigint();
  const [disk] = await Promise.all([statfs(dir).catch(() => null), delay(300)]);
  const used = process.cpuUsage(processStart);
  const elapsedUs = Number(process.hrtime.bigint() - started) / 1000;
  const after = cpuSnapshot();
  const total = after.total - before.total;
  return {
    network: networks(),
    platform: platform(),
    atlasCpu: elapsedUs > 0 && after.cores && before.cores === after.cores
      ? Math.min(100, Math.max(0, Math.round(1000 * (used.user + used.system) / (elapsedUs * after.cores)) / 10))
      : null,
    cpus: after.cores || null,
    uptime: uptime(),
    cpu:
      total > 0 && after.cores === before.cores
        ? Math.max(0, Math.min(100, Math.round((1 - (after.idle - before.idle) / total) * 1000) / 10))
        : null,
    memory: totalmem(),
    free: freemem(),
    disk: disk && disk.blocks * disk.bsize,
    available: disk && disk.bavail * disk.bsize,
    rss: process.memoryUsage.rss(),
    at: Date.now(),
    preview: false,
  };
}
export function system(dir: string): Status | Promise<Status> {
  if (process.env.ATLAS_PREVIEW === "1")
    return {
      preview: true,
      platform: "Isolated preview",
      cpu: null,
      cpus: null,
      uptime: process.uptime(),
      memory: null,
      free: null,
      disk: null,
      available: null,
      rss: null,
      at: Date.now(),
    };
  if (!cached || Date.now() > cached.until) cached = { until: Date.now() + 5000, value: sample(dir) };
  return cached.value;
}
