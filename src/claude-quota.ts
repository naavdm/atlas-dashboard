import { constants } from "node:fs";
import { open, lstat } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import type { QuotaResult } from "./quota";

const snapshot = z.object({
  at: z.number().int().positive(),
  windows: z.array(z.object({
    minutes: z.union([z.literal(300), z.literal(10080)]),
    used: z.number().min(0).max(100),
    reset: z.number().int().positive().max(8_640_000_000_000_000),
  }).strict()).min(1).max(2),
}).strict();

export async function claudeQuota(dir: string): Promise<QuotaResult> {
  if (process.env.ATLAS_CLAUDE !== "1") return { status: "off" };
  try {
    const path = join(dir, "claude-quota.json");
    if (process.platform === "win32" && !(await lstat(path)).isFile()) return { status: "unavailable" };
    const file = await open(path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const info = await file.stat();
      if (!info.isFile() || info.size > 1024 || (process.getuid && (info.uid !== process.getuid() || (info.mode & 0o077))))
        return { status: "unavailable" };
      const { at, windows } = snapshot.parse(JSON.parse(await file.readFile("utf8")));
      const now = Date.now();
      if (at > now || new Set(windows.map(w => w.minutes)).size !== windows.length)
        return { status: "unavailable" };
      const active = windows.filter(w => w.reset > now);
      return active.length ? { status: "ready", at, windows: active } : { status: "waiting" };
    } finally { await file.close(); }
  } catch (error) {
    return { status: (error as NodeJS.ErrnoException).code === "ENOENT" ? "waiting" : "unavailable" };
  }
}
